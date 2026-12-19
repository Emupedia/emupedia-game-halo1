"""The places of main.c that start a level from a name that was chosen, in the web build: the level starts now, the menu waits for its map, or the game goes back to the menu."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from harness import CHECK_FAILED, build, function, mutated, read, run

CASES = ['change_back_from_the_menu', 'change_now_from_the_menu', 'change_wait_holds_the_menu_once', 'change_wait_from_a_level_goes_to_the_menu', 'change_wait_then_now',
         'change_wait_then_back', 'change_from_the_menu_after_the_fade', 'change_checked_before_the_fade_only', 'change_now_from_a_level', 'change_back_from_a_level', 'setup_back', 'setup_wait', 'setup_now',
         'setup_at_the_menu_or_film_asks_nothing', 'the_menu_begins_the_kept_level_again', 'the_menu_begins_a_kept_level_that_may_take_a_saved_game', 'the_menu_without_a_kept_level_is_as_it_was']


def generated(fault=None):
    source = read('source/main/main.c')
    code = '\n'.join(function(source, name) for name in ('main_set_map_name', 'main_load_last_solo_map', 'main_change_map_name', 'main_setup_connection'))
    if fault:
        code = mutated(code, *fault)
    return (('under_test.inc', code),)


@pytest.mark.parametrize('case', CASES)
def test_case(case):
    status, output = run(build('main_level_start', generated()), case)
    assert status == 0, output


@pytest.mark.parametrize('fault,case', [
    # a level that goes back to the menu and goes on to the fade and the precache
    (('\t\t\tmain_goto_main_menu();\n\t\t\treturn;\n', '\t\t\tmain_goto_main_menu();\n'), 'change_back_from_the_menu'),
    # a level that goes back and is not dropped from the deferred change
    (('\t\t\tmain_globals.defer_map_change = FALSE;\n\t\t\tmain_goto_main_menu();', '\t\t\tmain_goto_main_menu();'), 'change_back_from_a_level'),
    # a wait that goes on to the fade
    (('\t\t\treturn;\n\t\t}\n\t\tif (menu_held)', '\t\t}\n\t\tif (menu_held)'), 'change_wait_holds_the_menu_once'),
    # a wait that holds the menu in every frame
    (('if (!menu_held)', 'if (1)'), 'change_wait_holds_the_menu_once'),
    # a wait that holds a level that is played, and does not go to the menu
    (('if (main_globals.main_menu_scenario_loaded)', 'if (1)'), 'change_wait_from_a_level_goes_to_the_menu'),
    # a level that waits at no menu, whose name is not kept, so that it is lost when the menu loads
    (('\t\t\t\tmap_page_download_keep_startup_level(main_globals.soloplayer_map_name, main_globals.allow_persistent_storage);\n', ''), 'change_wait_from_a_level_goes_to_the_menu'),
    # a level that waits at no menu and is begun again with a saved game that it was not to take
    (('main_globals.soloplayer_map_name, main_globals.allow_persistent_storage);\n\t\t\t\tmain_globals.defer_map_change', 'main_globals.soloplayer_map_name, TRUE);\n\t\t\t\tmain_globals.defer_map_change'), 'change_wait_from_a_level_goes_to_the_menu'),
    # a level that waits at no menu and does not go to it: the level that was played goes on
    (('\t\t\t\tmain_goto_main_menu();\n\t\t\t}\n\t\t\treturn;', '\t\t\t}\n\t\t\treturn;'), 'change_wait_from_a_level_goes_to_the_menu'),
    # a menu that is not let go when the map is whole
    (('\t\t\tmenu_held = FALSE;\n\t\t\tui_widgets_inhibit_processing(FALSE);\n', '\t\t\tmenu_held = FALSE;\n'), 'change_wait_then_now'),
    # a menu that is not let go when the map is not coming
    (('\t\t\tmenu_held = FALSE;\n\t\t\tui_widgets_inhibit_processing(FALSE);\n', '\t\t\tmenu_held = FALSE;\n'), 'change_wait_then_back'),
    # a menu that is let go, and held again by nothing, so that it is let go twice
    (('\t\tif (menu_held)\n\t\t{\n\t\t\tmenu_held = FALSE;', '\t\t{\n\t\t\tmenu_held = FALSE;'), 'change_wait_then_back'),
    # the map looked for in every frame of the fade
    (('if (!main_globals.map_change_load_timer)\n\t{\n\t\tshort start', 'if (1)\n\t{\n\t\tshort start'), 'change_checked_before_the_fade_only'),
    # no look at the start-up level
    (('\tif (!main_globals.want_to_be_at_main_menu && !main_globals.playback_last_recording)', '\tif (0)'), 'setup_back'),
    # a look at a start that wants the menu already
    (('\tif (!main_globals.want_to_be_at_main_menu && !main_globals.playback_last_recording)', '\tif (!main_globals.playback_last_recording)'), 'setup_at_the_menu_or_film_asks_nothing'),
    # a start-up level that is coming and whose name is not kept
    (('\t\t\tmap_page_download_keep_startup_level(main_globals.soloplayer_map_name, main_globals.allow_persistent_storage);\n\t\t\tmain_globals.want_to_be_at_main_menu = TRUE;\n', '\t\t\tmain_globals.want_to_be_at_main_menu = TRUE;\n'), 'setup_wait'),
    # a start-up level that is kept without the saved game that it may take
    ((', main_globals.allow_persistent_storage);\n\t\t\tmain_globals.want_to_be_at_main_menu = TRUE;\n', ', FALSE);\n\t\t\tmain_globals.want_to_be_at_main_menu = TRUE;\n'), 'setup_wait'),
    # a start-up level that is coming and goes on to the precache
    (('\t\t\tmain_globals.want_to_be_at_main_menu = TRUE;\n\t\t\tbreak;\n\t\tcase _map_page_download_level_start_back:', '\t\t\tbreak;\n\t\tcase _map_page_download_level_start_back:'), 'setup_wait'),
    # a level that is loaded and does not fetch the map of the next one (from the menu, after the fade; from a level; at start-up)
    (('\t\t\tmap_page_download_prefetch_next(options.map_name);\n', ''), 'change_from_the_menu_after_the_fade'),
    (('\t\t\tmap_page_download_prefetch_next(options.map_name);\n', ''), 'change_now_from_a_level'),
    (('\t\tmap_page_download_prefetch_next(options.map_name);\n\t}\n', '\t}\n'), 'setup_now'),
    # a fetch of the next map for a level that went back to the menu
    (('\t\t\tmain_goto_main_menu();\n\t\t\treturn;\n', '\t\t\tmain_goto_main_menu();\n\t\t\tmap_page_download_prefetch_next(main_globals.soloplayer_map_name);\n\t\t\treturn;\n'), 'change_back_from_a_level'),
    # the menu that does not begin the kept level again
    (('\t\tif (map_page_download_take_startup_level(map_name, sizeof(map_name), &allow_persistent_storage))\n\t\t{\n\t\t\tmain_set_map_name(map_name);\n\t\t\tmain_globals.allow_persistent_storage = allow_persistent_storage;\n\t\t}\n', ''), 'the_menu_begins_the_kept_level_again'),
    # a kept level that is begun again with the saved game that main_set_map_name allows, though it was begun anew
    (('\t\t\tmain_globals.allow_persistent_storage = allow_persistent_storage;\n', ''), 'the_menu_begins_the_kept_level_again'),
    # a kept level that may take a saved game and does not
    (('\t\t\tmain_globals.allow_persistent_storage = allow_persistent_storage;\n', '\t\t\tmain_globals.allow_persistent_storage = FALSE;\n'), 'the_menu_begins_a_kept_level_that_may_take_a_saved_game'),
])
def test_negative_control(fault, case):
    status, output = run(build('main_level_start', generated(fault=fault)), case)
    assert status == CHECK_FAILED, output
