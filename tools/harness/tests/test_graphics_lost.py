"""The web build when the browser takes the graphics context away (web_main.c's web_graphics_lost): the game stops where it is, silent, and the page is told."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from harness import CHECK_FAILED, build, function, mutated, read, run


def generated(fault=None):
    code = function(read('port/web/src/web_main.c'), 'web_graphics_lost')
    if fault:
        code = mutated(code, *fault)
    return (('under_test.inc', code),)


def test_the_game_stops_and_the_page_is_told():
    status, output = run(build('graphics_lost', generated()), 'the_game_stops_and_the_page_is_told')
    assert status == 0, output


@pytest.mark.parametrize('fault', [
    # the game goes on, and may save over a checkpoint with nothing to see
    ('\temscripten_pause_main_loop();\n', ''),
    # its sounds go on under the page's message
    ('\tdsound_sdl_silence();\n', ''),
    # the player is left with a black picture
    ('web_js_post(3,', 'web_js_post(0,'),
])
def test_negative_control(fault):
    status, output = run(build('graphics_lost', generated(fault=fault)), 'the_game_stops_and_the_page_is_told')
    assert status == CHECK_FAILED, output


def test_the_context_is_watched_once_it_is_current():
    code = function(read('port/linux/src/sdl_platform.c'), 'platform_video_initialize')
    made = code.find('SDL_GL_MakeCurrent(platform_window, platform_gl_context);')
    watched = code.find('web_js_watch_graphics();')
    assert 0 <= made < watched, (made, watched)
    assert code.rfind('#ifdef HALO_WEB', made, watched) > 0, 'the watch is the web build\'s alone'
