/*
WEB_MAIN.C

The web build's entry point, and the WebAssembly memory's layout.

main runs on a thread of its own (Emscripten's PROXY_TO_PTHREAD), where it
may block as the game does. It mounts the site's Origin Private File System,
where the page put the game's maps folder (port/web/site/xiso-worker.js) and
where the saved games and config.toml are kept, at /data; then it starts the
game (shell_xbox.c's main, renamed halo_game_main by tools/web_build.py).
*/

#include <emscripten.h>
#include <emscripten/wasmfs.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

#ifdef HALO_WEB_NOTHREADS
#include "web_fibers.h"
#endif
#include "web_art.h"
#include "web_shared.h"
#include "web_memory.h"
#include "web_settings.h"

int halo_game_main(void);
/* web_net.c: the arguments, for posix_command_line_argument */
void web_net_arguments(int count, char **values);
/* web_library.js: a line for the page (kind 0 a status, 2 an invite link, 3 a
fatal error) */
void web_js_post(int kind, const char *text);

/* ---------- what the page reads and writes (web_shared.h) */

volatile int32_t web_shared[WEB_SHARED_WORDS];

EMSCRIPTEN_KEEPALIVE volatile int32_t *web_state(void)
{
	return web_shared;
}

void web_frame_shown(void)
{
	__atomic_add_fetch(&web_shared[_web_frames_shown], 1, __ATOMIC_RELAXED);
#ifdef HALO_WEB_NOTHREADS
	/* the game's other threads, which have no threads of their own here
	(web_fibers.c) */
	web_fibers_pump();
#endif
	/* the page's requests for a setting or a pause (web_settings.h) */
	web_settings_poll();
}

/* ---------- the graphics context */

/* dsound_sdl.c */
void dsound_sdl_silence(void);

/* the browser took the WebGL context away (a driver reset, waking from sleep,
too many 3D pages): every texture, program and buffer of the renderer's went
with it. The game stops where it is, before it saves anything more, and the
page says so with its button to reload (app.js's fatal message). Its loop is
paused rather than cancelled, so that nothing runs after it, not even the
game's shutdown. web_library.js calls this on the thread that runs the game */
EMSCRIPTEN_KEEPALIVE void web_graphics_lost(void)
{
	emscripten_pause_main_loop();
	dsound_sdl_silence();
	web_js_post(3, "The browser took the graphics away from the game (a driver reset, sleep or too many 3D pages can do this). Reload the page to play again. Your saved games and settings are as they were.");
}

/* the browser gave the game no graphics at the start (no WebGL 2 context, or
the renderer could not be set up on it): the game would run on with nothing to
show, and the page stay on its loading notice. Nothing has been played or saved
yet, so the page is told and the game ends. d3d8_gl.c calls this */
void web_graphics_refused(void)
{
	web_js_post(3, "The browser could not start the game's graphics (too many 3D pages or a graphics driver fault can do this). Reload the page to try again, and if it happens again, restart the browser.");
	exit(EXIT_FAILURE);
}

/* ---------- start */

/* a setting from the browser, unless the page's arguments gave it */
static void set_default(const char *name, const char *value)
{
	setenv(name, value, 0);
}

int main(int argc, char **argv)
{
	backend_t opfs;
	int index;

	/* --NAME=value arguments from the page (port/web/site/app.js) become
	environment variables, which come before config.toml
	(port/linux/src/port_config.c); the others are the command line's */
	for (index = 1; index < argc; index++)
	{
		const char *equals = strchr(argv[index], '=');

		if (!strncmp(argv[index], "--", 2) && equals && equals - argv[index] - 2 < 128)
		{
			char name[128];
			size_t length = (size_t)(equals - argv[index] - 2);

			memcpy(name, argv[index] + 2, length);
			name[length] = '\0';
			setenv(name, equals + 1, 1);
		}
	}

	opfs = wasmfs_create_opfs_backend();
	if (!opfs || wasmfs_create_directory("/data", 0777, opfs) != 0)
	{
		web_js_post(3, "The browser's private storage (OPFS) cannot be opened.");
		return EXIT_FAILURE;
	}
	mkdir("/data/save", 0777);

	set_default("HALO_DATA_ROOT", "/data");
	set_default("HALO_SAVE_ROOT", "/data/save");
	/* the canvas fills the page, which the page's own button takes
	fullscreen (a page may only do so from a click) */
	set_default("HALO_DISPLAY_MODE", "windowed");
	web_memory_initialize();
	/* the game's pictures, fonts and menus, which the site keeps beside the
	program (web_art.h) */
	if (!web_art_load(WEB_ART_PATH))
	{
		web_js_post(3, "The game's pictures do not match the program. Reload the page, or press Update if it offers to.");
		return EXIT_FAILURE;
	}
	/* (an invite link among them is joined: port/linux/src/p2p.c) */
	web_net_arguments(argc, argv);
	web_js_post(0, "starting");
	return halo_game_main();
}
