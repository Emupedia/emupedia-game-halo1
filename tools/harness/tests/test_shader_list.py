"""The web build's shader list (port/linux/src/shader_list.c): lines of render settings, programs linked as the menu
and each map load and then a few a second, without being waited for, and taken by the draws whose shaders are the
same."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from harness import build, constant, mutated, read, run, structure
import shader_list

# (what shader_list.c takes from xgpu.h, GL and the platform, with the game's own pixel shader key)
XGPU = """#ifndef XGPU_H
#define XGPU_H
#include <stddef.h>
typedef unsigned long DWORD;
typedef unsigned int GLuint;
typedef int GLint;
typedef unsigned int GLenum;
#define GL_VERTEX_SHADER 1
#define GL_FRAGMENT_SHADER 2
#define GL_LINK_STATUS 3
#define D3DRS_PS_MAX {maximum}
{key}
GLuint glCreateProgram(void);
GLuint glCreateShader(GLenum type);
void glShaderSource(GLuint shader, int count, const char *const *strings, const int *lengths);
void glCompileShader(GLuint shader);
void glAttachShader(GLuint program, GLuint shader);
void glDeleteShader(GLuint shader);
void glLinkProgram(GLuint program);
void glGetProgramiv(GLuint program, GLenum what, GLint *value);
void glDeleteProgram(GLuint program);
void platform_log(const char *format, ...);
#endif
"""


def program(source):
    xgpu = XGPU.format(maximum=constant(read("port/include/xdk/xdk_pdb.h"), "D3DRS_PS_MAX"),
                       key=structure(read("port/linux/src/xgpu.h"), "nv2a_pixel_shader_key"))
    return build("shader_list", (
        ("xgpu.h", xgpu),
        ("shader_list.h", read("port/linux/src/shader_list.h")),
        ("under_test.inc", "#define HALO_WEB 1\n" + source),
    ))


def case_run(source, case):
    executable = program(source)
    return run(executable, case, cwd=executable.parent)


@pytest.mark.parametrize("case", ["round_trip", "bad_lines", "submit", "made", "take", "full", "record", "direct",
                                  "budget", "drawn", "level",
                                  "level_without_parallel_linking", "level_that_never_links",
                                  "level_of_quick_links"])
def test_shader_list(case):
    status, output = case_run(read("port/linux/src/shader_list.c"), case)
    assert status == 0, output


@pytest.mark.parametrize("case, before, after", [
    # a key of another build's length read as this one's
    ("bad_lines", "if (*line != ' ')", "if (0)"),
    # a submit that waits for each link
    ("submit", "glLinkProgram(program);",
     "glLinkProgram(program);\n\t{ GLint s; glGetProgramiv(program, GL_LINK_STATUS, &s); }"),
    # a program given to two draws
    ("take", "shader_list_programs[index].program = 0;", ""),
    # a map given another map's programs
    ("submit", "!shader_list_names(maps, shader_list_map_name, start_only)", "0"),
    # a vertex shader made again for each line that has it
    ("submit", "made->vertex_code == vertex_code", "0"),
    # one with another mask taken for it
    ("submit", "made->packed_mask == packed_mask", "1"),
    # a vertex shader compiled again for each program that has it
    ("submit", "if (!vertex->shader)", "if (1)"),
    # a level started by a link without the menu's programs
    ("direct", '!shader_list_names(maps, "ui", start_only)', "1"),
    # a map that links them all while it loads
    ("budget", "emscripten_get_now() - start < budget_ms", "1"),
    # a program a draw linked, linked again
    ("drawn", "shader_list_drawn(vertex_hash, fragment_hash);", ";"),
    # a link every frame, which makes a level's first seconds uneven
    ("budget", "++frame >= SHADER_LIST_FRAMES_PER_LINK", "++frame >= 1"),
    # one link a call while a level waits, however quick
    ("level_of_quick_links", "emscripten_get_now() - slice >= SHADER_LIST_START_SLICE_MS", "1"),
    # a level started before its programs are linked
    ("level", "if (!complete)", "if (complete < 0)"),
    # a level that waits for ever
    ("level_that_never_links", "emscripten_get_now() - shader_list_start.began > SHADER_LIST_START_TIMEOUT_MS", "0"),
])
def test_fault_is_caught(case, before, after):
    status, output = case_run(mutated(read("port/linux/src/shader_list.c"), before, after), case)
    assert status == 1, output


def shipped(text):
    executable = program(read("port/linux/src/shader_list.c"))
    (executable.parent / "web.txt").write_text(text, encoding="latin-1", newline="\n")
    return run(executable, "shipped", cwd=executable.parent)


def test_the_shipped_list():
    status, output = shipped(read("port/assets/shader_list/web.txt"))
    assert status == 0, output


def test_a_list_of_another_key_is_caught():
    lines = read("port/assets/shader_list/web.txt").splitlines()
    recipe, maps = lines[1].rsplit(" ", 1)
    status, output = shipped("\n".join([lines[0], recipe[:-2] + " " + maps]) + "\n")
    assert status == 1, output


def test_the_start_of_each_map_is_marked():
    """The first programs a map draws are marked for that map (map*), one the menu links as well."""
    lines = shader_list.merge([
        log(("1" * 16, "ui"), ("2" * 16, "a10"), ("3" * 16, "a10"), ("4" * 16, "a10")),
        log(("5" * 16, "b30"), ("2" * 16, "b30")),
        log(("6" * 16, "c10"), ("7" * 16, "c10"), ("8" * 16, "c10")),
        log(("9" * 16, "d20")),
        log(("a" * 16, "a10")),
    ], start_size=2)
    assert lines == [
        f"{'1' * 16} 0 e ab ui",
        f"{'2' * 16} 0 e ab ui,a10*,b30*",
        f"{'3' * 16} 0 e ab a10*",
        f"{'4' * 16} 0 e ab a10",
        f"{'5' * 16} 0 e ab b30*",
        f"{'6' * 16} 0 e ab c10*",
        f"{'7' * 16} 0 e ab c10*",
        f"{'8' * 16} 0 e ab c10",
        f"{'9' * 16} 0 e ab d20*",
        f"{'a' * 16} 0 e ab a10",
    ]


def log(*programs):
    return "".join(f"halo-linux: shader recipe: {code} 0 e ab {name}\n" for code, name in programs)


def test_list_from_recordings():
    """A program half the maps or the menu draw is linked at the menu; any other with its maps."""
    lines = shader_list.merge([
        log(("1" * 16, "ui"), ("2" * 16, "bloodgulch"), ("3" * 16, "bloodgulch"), ("2" * 16, "bloodgulch")),
        log(("1" * 16, "sidewinder"), ("3" * 16, "sidewinder"), ("4" * 16, "sidewinder")),
        log(("5" * 16, "chillout"), ("3" * 16, "chillout")),
        log(("6" * 16, "wizard"), ("7" * 16, "longest"), ("8" * 16, "prisoner")),
    ], start_size=0)
    assert lines == [
        f"{'1' * 16} 0 e ab ui",
        f"{'2' * 16} 0 e ab bloodgulch",
        f"{'3' * 16} 0 e ab ui",
        f"{'4' * 16} 0 e ab sidewinder",
        f"{'5' * 16} 0 e ab chillout",
        f"{'6' * 16} 0 e ab wizard",
        f"{'7' * 16} 0 e ab longest",
        f"{'8' * 16} 0 e ab prisoner",
    ]
