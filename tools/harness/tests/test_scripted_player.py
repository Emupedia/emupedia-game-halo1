"""The automated tests' scripted player (xinput_sdl.c, debug.test_input) plays while a game runs, and keeps its hands off the menus: there a button of its own pressed whatever the
menu had chosen, and a lobby's ADD PLAYER holds the start, so that a network test's one request for it was lost and both machines waited."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from harness import CHECK_FAILED, build, constant, enum_with, function, mutated, read, run

CASES = ['plays_in_a_game', 'keeps_its_hands_off_the_menus', 'keeps_its_hands_off_with_no_game', 'looks_only_in_a_game',
         'menu_presses_still_reach_the_menus', 'forced_presses_still_reach_the_menus']
BUTTONS = ['XINPUT_GAMEPAD_' + name for name in
           ['A', 'B', 'X', 'Y', 'LEFT_TRIGGER', 'RIGHT_TRIGGER', 'DPAD_UP', 'DPAD_DOWN', 'DPAD_LEFT', 'DPAD_RIGHT', 'START', 'BACK', 'BLACK', 'WHITE']]


def generated(fault=None):
    xinput = read('port/linux/src/xinput_sdl.c')
    network_test = read('port/linux/game/network_test.c')
    header = read('port/include/xdk/xdk_xbox.h')
    constants = ''.join(f'#define {name} {constant(header, name)}\n' for name in BUTTONS)
    constants += enum_with(read('port/linux/include/halo_keyboard.h'), 'HALO_CHAT_PAD_UP') + '\n'
    code = '\n'.join([function(network_test, name) for name in ['network_test_game_seconds', 'network_test_playing']]
                     + [function(xinput, name) for name in ['test_input_seconds', 'test_input_press', 'test_input_menu_gamepad', 'test_input_gamepad']])
    if fault:
        code = mutated(code, *fault)
    return (('constants.inc', constants), ('under_test.inc', code))


@pytest.mark.parametrize('case', CASES)
def test_scripted_player(case):
    status, output = run(build('scripted_player', generated()), case)
    assert status == 0, output


@pytest.mark.parametrize('before, after', [
    # the bot plays the menus
    ('seed < 0 || !network_test_playing()', 'seed < 0'),
    # the main menu's scene taken for a game
    (' && !game_time_menu_scene()', ''),
])
def test_negative_control(before, after):
    status, output = run(build('scripted_player', generated((before, after))), 'keeps_its_hands_off_the_menus')
    assert status == CHECK_FAILED, output
