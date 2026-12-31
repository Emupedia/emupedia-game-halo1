"""The web build when the browser gives the game no graphics at the start (web_main.c's web_graphics_refused): the page is told and the game ends, rather than running with nothing shown."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from harness import CHECK_FAILED, build, function, mutated, read, run


def generated(fault=None):
    code = function(read('port/web/src/web_main.c'), 'web_graphics_refused')
    if fault:
        code = mutated(code, *fault)
    return (('under_test.inc', code),)


def test_the_page_is_told_and_the_game_ends():
    status, output = run(build('graphics_refused', generated()), 'the_page_is_told_and_the_game_ends')
    assert status == 0, output


@pytest.mark.parametrize('fault', [
    # the page stays on "Loading the menus..." for good
    ('web_js_post(3,', 'web_js_post(0,'),
    # the game runs on with nothing to see
    ('\texit(EXIT_FAILURE);\n', ''),
])
def test_negative_control(fault):
    status, output = run(build('graphics_refused', generated(fault=fault)), 'the_page_is_told_and_the_game_ends')
    assert status == CHECK_FAILED, output


def test_both_failures_of_the_start_tell_the_page():
    code = function(read('port/linux/src/d3d8_gl.c'), 'Direct3D_CreateDevice')
    started = code.find('if (!config_boolean("debug.null_renderer") && platform_video_initialize(width, height))')
    headless = code.find('Direct3D: running without a window')
    assert 0 <= started < headless, (started, headless)
    # once where the window or its context fails, once where the renderer cannot be set up on it
    assert code[started:headless].count('web_graphics_refused();') == 2, code[started:headless]
