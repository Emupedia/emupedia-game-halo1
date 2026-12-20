"""The quit that the player asks for (sdl_platform.c's platform_exit_as_asked): the web page is told before the game exits, and both ways of asking end in it."""
import re
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from harness import CHECK_FAILED, build, function, mutated, read, run


def generated(web=True, fault=None):
    code = function(read('port/linux/src/sdl_platform.c'), 'platform_exit_as_asked')
    if fault:
        code = mutated(code, *fault)
    return (('web.inc', '#define HALO_WEB 1\n' if web else '\n'), ('under_test.inc', code))


def test_the_page_is_told_before_the_game_exits():
    status, output = run(build('platform_quit', generated()), 'the_page_is_told_before_the_game_exits')
    assert status == 0, output


def test_not_the_web_build():
    status, output = run(build('platform_quit', generated(web=False)), 'not_web')
    assert status == 0, output


@pytest.mark.parametrize('fault', [
    # the page not told
    ('\tweb_js_post(4, "quit");\n', ''),
    # the page told after the exit, which never returns
    ('\tweb_js_post(4, "quit");\n#endif\n\texit(EXIT_SUCCESS);', '#endif\n\texit(EXIT_SUCCESS);\n\tweb_js_post(4, "quit");'),
    # another kind of line
    ('web_js_post(4, "quit")', 'web_js_post(3, "quit")'),
])
def test_negative_control(fault):
    status, output = run(build('platform_quit', generated(fault=fault)), 'the_page_is_told_before_the_game_exits')
    assert status == CHECK_FAILED, output


def body(source, name):
    return function(source, name)


def test_the_menus_quit_ends_in_it():
    """the menus' Quit (platform_request_quit) is an SDL quit event, which the event loop answers; it must end in the function, not in a bare exit"""
    source = read('port/linux/src/sdl_platform.c')
    case = re.search(r'case SDL_EVENT_QUIT:\s*pthread_mutex_unlock\(&input_lock\);\s*platform_log\("window closed"\);\s*(\w+)\(', source)
    assert case, 'the window-closed case of the event loop is not as the test expects'
    assert case.group(1) == 'platform_exit_as_asked', case.group(1)


def test_the_xbox_menus_exit_to_the_dashboard_ends_in_it():
    """XLaunchNewImage (what the Xbox menus' exit to the dashboard comes to) never returns on the Xbox: here it ends in the same function"""
    code = body(read('port/linux/src/xbox_xapi.c'), 'XLaunchNewImageA')
    assert 'platform_exit_as_asked();' in code and 'exit(' not in code, code
