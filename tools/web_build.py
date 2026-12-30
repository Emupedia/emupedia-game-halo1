"""Ninja rules for the web build (``ninja web``).

The web port (port/web/README.md) runs the game as WebAssembly in a
browser. wasm32 is an ILP32 target (32-bit int, long and pointers), as the
game's data formats need, and the Xbox window at 0x80000000 lies inside the
WebAssembly memory, which is made 0x88000000 bytes so that the window is its
top 128 MB (port/linux/src/platform.h). This graph builds

- the game sources and the port's game units (port/linux/game);
- the platform layer shared with Linux (port/linux/src), with the OpenGL ES
  renderer (HALO_GLES, WebGL 2) and HALO_WEB for what a browser does
  differently, less the units a browser has no use for (WEB_EXCLUDE);
- the web runtime (port/web/src): the entry point, which mounts the
  browser's storage, the sockets the game opens among themselves, and the
  memory watch by page contents;
- SDL 3 as an Emscripten port (port/web/halo_sdl3.py), the release the
  other builds use;

and links build/web/site/halo.js and halo.wasm beside the page, its service
worker and the disc image importer (port/web/site), with version.json naming
the build (port/web/stamp_version.py). The site needs nothing else: the
menus, fonts and HUD are embedded as in the other builds, and the player's
own disc image gives the maps.

Calls in WebAssembly must match the callee's type exactly, where x86
shrugged. The link checks every direct call against its callee's type and
fails on a mismatch (wasm-ld's warning made an error, --fatal-warnings),
which the sources then correct (HALO_WEB, or a declaration given its
definition's type); the game files that call variadic functions without a
prototype get one, as on Android (VARIADIC_PROTOTYPE_FILES); calls through
function pointers are adapted in the sources where the type differs. Units
are not optimised together at the link (no -flto): LLVM's link-time
optimisation turns a call whose declared parameter types differ only in
width (a boolean passed where the definition takes a short, which
WebAssembly passes alike) into a trap.
"""

import json
import os
import shutil
from pathlib import Path
from typing import Any, Dict, List, Optional

from .android_build import VARIADIC_PROTOTYPE_FILES
from .embed_assets import hud_assets_build, hud_configure_inputs
from .linux_build import (GAME_FLAGS, NO_BUILTIN_WCS_FLAGS, THIRD_PARTY_INCLUDES, XDK_INCLUDE,
                          common_third_party_objects, compile_launcher, configuration_defines,
                          game_defines_and_includes, game_sources, quote_path, updater_defines, xdk_headers)
from .ninja_syntax import Writer
from . import talking_timer_pack

PORT_DIR = Path("port/web")
LINUX_DIR = Path("port/linux")
ANDROID_DIR = Path("port/android")
PORT_CONFIG = LINUX_DIR / "port.json"
SDL_PORT = PORT_DIR / "halo_sdl3.py"
BUILD_SUPPORT = Path("tools/web_build_support.py")
# (the release port/web/halo_sdl3.py fetches, as the other builds')
SDL_TAG = "release-3.4.16"
# the game's functions the page (port/web/site) calls on its module, besides
# main: tools/test_web_build.py checks that it names them all
PAGE_EXPORTS = ["_main", "_malloc", "_free", "_web_state", "_web_mailbox", "_web_net_receive", "_web_net_peer_lost",
                "_web_p2p_fingerprint", "_web_p2p_described", "_web_p2p_receive"]
# the page's fonts, the menus' own (port/assets/fonts)
SITE_FONTS = ["OpenCE-Regular.ttf", "Overpass-750.ttf", "Overpass-900.ttf"]
# the memory watch by page contents, shared with the Android host
# (port/web/src/web_memory_watch.c)
WATCH_HASH = ANDROID_DIR / "host" / "host_watch_hash.c"

# The Xbox window (port/linux/src/platform.h) is the top 128 MB of the
# WebAssembly memory, 0x80000000 to 0x88000000; the C heap has everything
# below it (port/web/src/web_main.c).
WEB_MEMORY_BYTES = 0x88000000

# The ABI the game was written for, as the other builds reproduce it
# (tools/linux_build.py LINUX_ABI_FLAGS): 16-bit wchar_t, MSVC's extensions,
# common symbols, no optimisations that assume the absence of what MSVC
# tolerated, and no fused multiply-adds (the same results on every port).
# wasm32 aligns doubles and 64-bit integers to 8 bytes already, as MSVC.
WEB_ABI_FLAGS = [
    "-DHALO_GLES=1",
    "-DHALO_WEB=1",
    "-fshort-wchar",
    "-ffp-contract=off",
    "-pthread",
    "-msimd128",
    "-mbulk-memory",
    "-mnontrapping-fptoint",
    "-O2",
    "-g2",
]

WEB_CODE_FLAGS = [
    "-fms-extensions",
    "-fcommon",
    "-fno-strict-aliasing",
    "-fwrapv",
    "-fno-delete-null-pointer-checks",
    *NO_BUILTIN_WCS_FLAGS,
]

# game files that call C library functions without a prototype, whose
# WebAssembly types differ from the undeclared ones (time_t is 64-bit)
PROTOTYPE_FILES = {
    "source/bungie_net/common/random_numbers.c": "time.h",
}

# platform units a browser does without (updater.c and xiso.c compile to
# nothing there: the site updates itself, and the page reads the disc image)
# the pack of the game's pictures, fonts and menus in the data file
# (port/web/src/web_art.h: WEB_ART_PATH)
WEB_ART_NAME = "web_art.bin"

# what the programs linked as maps load are made from (port/linux/src/shader_list.c)
WEB_SHADER_LIST = Path("port/assets/shader_list/web.txt")

WEB_EXCLUDE = {
    "memory_watch.c",       # page protection: port/web/src/web_memory_watch.c
    "posix_net.c",          # sockets: port/web/src/web_net.c
    "posix_update.c",       # the self-updater's downloads
    "posix_upnp.c",         # internet play's router (port/web/src/web_stubs.c)
    "posix_trace_marker.c", # a Linux GPU driver's trace markers
    "posix_dtls.c",         # internet play's WebRTC: the browser's own
    "p2p_webrtc.c",         # (port/web/src/web_p2p.c)
}

# the web runtime's units that, like posix_*.c, are the C library's side of
# the platform layer, with its own ABI
WEB_POSIX_SOURCES = {"web_main.c", "web_net.c", "web_stubs.c", "web_touch.c", "web_mcc_storage.c", "web_settings.c", "web_map_download.c", "web_fibers.c", "web_art.c"}

# The second build (ninja web_st, halo-st.js): the game for a page that has no
# threads, which a page inside another page that is not cross-origin isolated
# is (SharedArrayBuffer, and so threads, need every page above to be). Its
# threads are fibers that Asyncify suspends (port/web/src/web_fibers.c), and
# nothing else of the game differs: the sources are the same, compiled again
# without -pthread and with HALO_WEB_NOTHREADS.
SINGLE_SUFFIX = "-st"
# units only the build with threads has no use for, and the other way about
WEB_SINGLE_ONLY = {"web_fibers.c"}
# the C library's threads and waits that web_fibers.c replaces, and the main
# loop that it runs as the root fiber's own loop (the browser's timers would
# start an iteration while another fiber waits for the page)
WEB_FIBER_WRAPS = [
    "pthread_create", "pthread_join", "pthread_detach", "pthread_exit",
    "pthread_mutex_init", "pthread_mutex_lock", "pthread_mutex_trylock", "pthread_mutex_unlock", "pthread_mutex_destroy",
    "pthread_cond_wait", "pthread_cond_timedwait", "pthread_cond_signal", "pthread_cond_broadcast",
    "sched_yield", "nanosleep", "clock_nanosleep", "usleep", "sleep", "emscripten_futex_wait",
    "emscripten_set_main_loop", "emscripten_cancel_main_loop", "emscripten_pause_main_loop",
]


def find_emcc(sln: Any) -> Optional[str]:
    """--web-emcc's, emcc on the PATH, or ~/emsdk's"""
    explicit = getattr(sln, "web_emcc", None)
    if explicit:
        return explicit
    found = shutil.which("emcc")
    if found:
        return found
    for root in (os.environ.get("EMSDK"), str(Path.home() / "emsdk")):
        if not root:
            continue
        for name in (("emcc.exe", "emcc.bat") if os.name == "nt" else ("emcc",)):
            candidate = Path(root) / "upstream" / "emscripten" / name
            if candidate.is_file():
                return str(candidate)
    return None


def site_sources() -> List[Path]:
    """the page's files (port/web/site), copied beside halo.js"""
    return sorted(path for path in (PORT_DIR / "site").rglob("*") if path.is_file())


def web_configure_inputs() -> List[Path]:
    return [Path(__file__), BUILD_SUPPORT, PORT_DIR / "src", PORT_DIR / "site", PORT_DIR / "site" / "icons", SDL_PORT,
            *hud_configure_inputs()]


def generate_web_build(n: Writer, sln: Any, single: bool = False) -> None:
    """The graph of the build with threads (ninja web), or, with single, of the build for a page
    that has none (ninja web_st): its own objects and link, the rules and SDL's port are the first's"""
    if not PORT_CONFIG.is_file() or not (PORT_DIR / "src").is_dir():
        return
    emcc = find_emcc(sln)
    if not emcc:
        if not single:
            n.comment("Web build: no Emscripten found (put emcc on the PATH, or pass --web-emcc)")
        return
    config: Dict[str, Any] = json.loads(PORT_CONFIG.read_text(encoding="utf-8"))
    release = getattr(sln, "port_release", False)

    label = "web_st" if single else "web"
    build_dir: Path = sln.build_dir / label
    obj_dir = build_dir / "obj"
    site_dir = build_dir / "site"
    semantics_header = sln.build_dir / "linux" / "halo_msvc_semantics.h"
    platform_semantics_header = sln.build_dir / "linux" / "platform_msvc_semantics.h"
    prefix_header = LINUX_DIR / "include" / "halo_linux_prefix.h"
    sdl_flag = f"--use-port={SDL_PORT}"

    # SDL's headers come with its port, which emcc fetches and builds the
    # first time a unit asks for it: one unit does that first (pool console:
    # its download shows), so that the others do not race for it
    # (and its license, from its source, for licenses.txt)
    sdl_stamp = sln.build_dir / "web" / "sdl3.stamp"
    sdl_license = sln.build_dir / "web" / "SDL3-LICENSE.txt"
    if not single:
        n.comment("Web build (ninja web); see port/web/README.md")
        n.variable("web_emcc", quote_path(emcc))
        n.rule(
            name="web_cc",
            command=f"{compile_launcher(sln)}$web_emcc -MMD -MF $out.d $cflags -c $in -o $out",
            description="WEB CC $out",
            depfile="$out.d",
            deps="gcc",
        )
        n.rule(
            name="web_sdl3",
            command=f'$python {BUILD_SUPPORT} sdl --emcc $web_emcc --port {SDL_PORT} '
                    f'--stamp $out --license {quote_path(sdl_license)} --tag {SDL_TAG}',
            description="WEB SDL3 (Emscripten port, fetched and built once)",
            pool="console",
        )
        n.build(outputs=sdl_stamp, implicit_outputs=[sdl_license], rule="web_sdl3", implicit=[SDL_PORT, BUILD_SUPPORT])
    else:
        n.comment("Web build for a page with no threads (ninja web_st); see port/web/README.md")

    abi_flags = [flag for flag in WEB_ABI_FLAGS if flag != "-pthread"] + ["-DHALO_WEB_NOTHREADS=1"] if single else WEB_ABI_FLAGS
    abi = " ".join(abi_flags + configuration_defines(sln))
    code = " ".join(WEB_CODE_FLAGS)
    implicit_headers = [*xdk_headers(), prefix_header, semantics_header, platform_semantics_header, sdl_stamp]
    objects: List[Path] = []

    def add_object(source: Path, cflags: str) -> None:
        relative = source.relative_to(build_dir) if str(source).startswith(str(build_dir)) else source
        obj = obj_dir / relative.with_suffix(".o")
        n.build(outputs=obj, rule="web_cc", inputs=source, implicit=implicit_headers, variables={"cflags": cflags})
        objects.append(obj)

    # ---------- the game

    game_cflags = " ".join([
        abi, code, " ".join(GAME_FLAGS),
        f"-include {prefix_header}", f"-include {semantics_header}",
        f"-I{LINUX_DIR}/include",
        # the headers of the port's own game units (port/linux/game)
        f"-iquote {Path(config['game_sources'])}",
        game_defines_and_includes(config), f"-idirafter {XDK_INCLUDE}",
    ])
    for source in game_sources(config):
        name = source.as_posix()
        cflags = game_cflags
        if name == "source/main/main.c":
            cflags += " " + updater_defines(release)
        if name in VARIADIC_PROTOTYPE_FILES:
            cflags += f" -include {ANDROID_DIR}/include/halo_android_variadic_prototypes.h"
        if name in PROTOTYPE_FILES:
            cflags += f" -include {PROTOTYPE_FILES[name]}"
        if name == "source/shell/shell_xbox.c":
            # the game starts once the browser's storage is mounted
            # (port/web/src/web_main.c)
            cflags += " -Dmain=halo_game_main"
        add_object(source, cflags)
    for source in sorted(Path(config["game_sources"]).glob("*.c")):
        add_object(source, game_cflags)

    # ---------- the platform layer and the web runtime

    platform_dir = Path(config["platform_sources"])
    platform_cflags = " ".join([
        abi, code, sdl_flag, "-std=gnu11", "-D_GNU_SOURCE", "-DHALO_LINUX_PLATFORM_LAYER", "-w",
        f"-include {prefix_header}", f"-include {platform_semantics_header}",
        f"-I{platform_dir}", f"-I{LINUX_DIR}/include", f"-I{PORT_DIR}/src", f"-I{ANDROID_DIR}/host",
        *THIRD_PARTY_INCLUDES,
        "-Isource -Isource/cseries", f"-idirafter {XDK_INCLUDE}",
    ])
    # posix_*.c talk to the C library only, with its own ABI (as on Linux)
    posix_cflags = " ".join([
        abi, "-std=gnu11", "-D_GNU_SOURCE", "-D_FILE_OFFSET_BITS=64", "-w", f"-I{platform_dir}",
    ])
    for source in sorted(platform_dir.glob("*.c")):
        if source.name in WEB_EXCLUDE:
            continue
        add_object(source, posix_cflags if source.name.startswith("posix_") else platform_cflags)
    # (the game's pictures, fonts and menus go beside the program, in the data
    # file that the page loads with it, not inside it: port/web/src/web_art.h)
    art = build_dir / "generated" / WEB_ART_NAME
    for source in hud_assets_build(n, label, build_dir / "generated" / "hud_hires_assets.c", web_pack=art):
        add_object(source, platform_cflags)
    for source in sorted((PORT_DIR / "src").glob("*.c")):
        if source.name in WEB_SINGLE_ONLY and not single:
            continue
        add_object(source, posix_cflags if source.name in WEB_POSIX_SOURCES else platform_cflags)
    add_object(WATCH_HASH, " ".join([abi, "-std=gnu11", "-w"]))

    # ---------- third-party libraries, as the other builds have them

    for source, cflags in common_third_party_objects(abi):
        add_object(source, cflags)

    # ---------- the link

    library_js = PORT_DIR / "src" / "web_library.js"
    mcc_library_js = PORT_DIR / "src" / "web_mcc_library.js"
    map_download_library_js = PORT_DIR / "src" / "web_map_download_library.js"
    single_library_js = PORT_DIR / "src" / "web_st_library.js"
    pre_js = PORT_DIR / "src" / "web_pre.js"
    suffix = SINGLE_SUFFIX if single else ""
    halo_js = site_dir / f"halo{suffix}.js"
    halo_wasm = site_dir / f"halo{suffix}.wasm"
    halo_data = site_dir / f"halo{suffix}.data"
    timer = talking_timer_pack.build(n, label, build_dir)
    if single:
        thread_flags = [
            # no threads: the game's own, the file system's waits and the page's
            # frames are stacks that Asyncify suspends, one running at a time
            "-sASYNCIFY=1",
            "-sASYNCIFY_STACK_SIZE=262144",
            # (the page's frame, web_st_library.js: a function that Asyncify
            # suspends the game in is listed, or the game goes on at once)
            "-sASYNCIFY_IMPORTS=web_js_next_frame",
            *[f"-Wl,--wrap={name}" for name in WEB_FIBER_WRAPS],
        ]
        # (the game's main loop and files wait for the page: the page's thread, not a worker's)
        libraries = [library_js, mcc_library_js, map_download_library_js, single_library_js]
    else:
        thread_flags = [
            # the game's main on a thread of its own, where it may block; the
            # page's thread only passes events
            "-sPROXY_TO_PTHREAD=1",
            # (the game's threads, SDL's, the file system's: about ten at once)
            "-sPTHREAD_POOL_SIZE=16",
            "-sOFFSCREENCANVAS_SUPPORT=1",
            "-sOFFSCREENCANVASES_TO_PTHREAD=#canvas",
        ]
        libraries = [library_js, mcc_library_js, map_download_library_js]
    link_flags = [
        "-O2", "-g2", *([] if single else ["-pthread"]), sdl_flag,
        # a call that does not match its callee's type is an error, not a
        # trap when it runs
        "-Wl,--fatal-warnings",
        *thread_flags,
        "-sMIN_WEBGL_VERSION=2",
        "-sMAX_WEBGL_VERSION=2",
        "-sGL_ENABLE_GET_PROC_ADDRESS=1",
        "-sWASMFS=1",
        f"--preload-file {timer.as_posix()}@/{talking_timer_pack.NAME}",
        f"--preload-file {art.as_posix()}@/{WEB_ART_NAME}",
        f"--preload-file {WEB_SHADER_LIST.as_posix()}@/shader_list.txt",
        "-lopfs.js",
        f"-sINITIAL_MEMORY={WEB_MEMORY_BYTES}",
        "-sALLOW_MEMORY_GROWTH=0",
        # Bounded readers handle allocation failure; do not abort the browser
        # before their normal load-failure cleanup can run.
        "-sABORTING_MALLOC=0",
        # (the game recurses deeply in places: scripts, the BSP's walks)
        "-sSTACK_SIZE=8MB",
        *([] if single else ["-sDEFAULT_PTHREAD_STACK_SIZE=2MB"]),
        "-sEXIT_RUNTIME=0",
        "-sENVIRONMENT=web,worker",
        "-sERROR_ON_UNDEFINED_SYMBOLS=1",
        # the page gives the game its arguments and reads its output
        "-sMODULARIZE=1",
        "-sEXPORT_NAME=createHalo",
        # (the memory, which the page reads web_state's words from, and what
        # the page hands the room's frames to the game with: net.js)
        "-sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPU32",
        # (and what the page calls on the module: the frames shown, which hide
        # its loading notice, the room's frames and internet play's
        # connections; EMSCRIPTEN_KEEPALIVE alone keeps a function in the wasm,
        # not on the module, since Emscripten 4)
        "-sEXPORTED_FUNCTIONS=" + ",".join(PAGE_EXPORTS),
        f"-sASSERTIONS={0 if release else 1}",
        # function names in stack traces (the name section only)
        "--profiling-funcs",
        *[f"--js-library {library}" for library in libraries],
        f"--pre-js {pre_js}",
    ]
    link_rule = "web_st_link" if single else "web_link"
    n.rule(
        name=link_rule,
        command="$web_emcc $ldflags -o $out @$out.rsp",
        description="WEB LINK $out",
        rspfile="$out.rsp",
        # Emscripten parses response files as shell words even on Windows.
        # Native backslashes are escapes there; quote portable paths so both
        # separators and source directories containing spaces survive.
        rspfile_content=" ".join(f'"{obj.as_posix()}"' for obj in objects),
    )
    n.build(outputs=halo_js, implicit_outputs=[halo_wasm, halo_data], rule=link_rule, inputs=objects,
            implicit=[timer, art, WEB_SHADER_LIST, *libraries, pre_js, SDL_PORT, sdl_stamp],
            variables={"ldflags": " ".join(link_flags)})

    # ---------- the site: the page, its service worker and the importer

    if single:
        # the page is the build with threads' (the same page runs either); what this build
        # adds is the worker that holds the game's files
        n.rule(name="web_st_copy", command=f'$python {BUILD_SUPPORT} copy $in $out', description="WEB STAGE $out")
        worker = site_dir / "opfs-worker.js"
        n.build(outputs=worker, rule="web_st_copy", inputs=PORT_DIR / "site" / "opfs-worker.js", implicit=[BUILD_SUPPORT])
        n.build(outputs="web_st", rule="phony", inputs=[halo_js, halo_wasm, halo_data, worker])
        n.newline()
        return
    n.rule(name="web_copy", command=f'$python {BUILD_SUPPORT} copy $in $out', description="WEB STAGE $out")
    site_files: List[Path] = [halo_data]
    for source in site_sources():
        target = site_dir / source.relative_to(PORT_DIR / "site")
        n.build(outputs=target, rule="web_copy", inputs=source, implicit=[BUILD_SUPPORT])
        site_files.append(target)
    for name in SITE_FONTS:
        target = site_dir / "fonts" / name
        n.build(outputs=target, rule="web_copy", inputs=Path("port/assets/fonts") / name, implicit=[BUILD_SUPPORT])
        site_files.append(target)
    licenses = site_dir / "licenses.txt"
    n.rule(
        name="web_licenses",
        command=f"$python {PORT_DIR}/licenses.py $out {sdl_license}",
        description="WEB LICENSES $out",
    )
    n.build(outputs=licenses, rule="web_licenses", implicit=[PORT_DIR / "licenses.py", Path("LICENSE"), sdl_license,
            Path("port/third_party/dualsense/TriggerEffectGenerator-LICENSE.txt"),
            Path("port/third_party/bcdec/LICENSE"), talking_timer_pack.NOTICE])
    site_files.append(licenses)
    n.rule(
        name="web_version",
        command=f"$python {PORT_DIR}/stamp_version.py --flavor {'release' if release else 'debug'} $out $in",
        description="WEB VERSION $out",
    )
    version_file = site_dir / "version.json"
    n.build(outputs=version_file, rule="web_version", inputs=[halo_js, halo_wasm, *site_files],
            implicit=[PORT_DIR / "stamp_version.py", Path("port/linux/include/halo_port_limits.h")])
    n.build(outputs="web", rule="phony", inputs=[halo_js, halo_wasm, version_file, *site_files])
    n.newline()
