"""What a level that is about to start does about its map in the web build (map_page_download.c's map_page_download_level_start, with the step that it shares with the lobby's look)."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from harness import CHECK_FAILED, build, constant, enum_with, function, mutated, read, run

CASES = ['now_file_there', 'now_loaded', 'not_stock', 'asks_once_and_waits', 'file_seen_while_fetching', 'done_and_seen', 'done_and_never_seen', 'failed', 'declined', 'refused',
         'cancelled_while_waiting', 'cancelled_ahead_is_forgotten', 'the_wait_ends_with_the_level']


def generated(web=True, fault=None):
    web_header = read('port/web/src/web_map_download.h')
    header = read('port/linux/game/map_page_download.h')
    source = read('port/linux/game/map_page_download.c')
    code = '\n'.join(function(source, name) for name in ('map_page_download_say', 'map_page_download_step', 'map_page_download_level_start'))
    if fault:
        code = mutated(code, *fault)
    states = (enum_with(web_header, '_web_map_download_none') + '\n#define WEB_MAP_DOWNLOAD_MESSAGE_BYTES %d\n' % constant(web_header, 'WEB_MAP_DOWNLOAD_MESSAGE_BYTES')
              + '#define WEB_MAP_DOWNLOAD_NAME_BYTES %d\n' % constant(web_header, 'WEB_MAP_DOWNLOAD_NAME_BYTES')
              + enum_with(header, '_map_page_download_no') + '\n' + enum_with(header, '_map_page_download_level_start_now') + '\n'
              + enum_with(source, '_map_page_download_step_there') + '\n#define MAP_PAGE_DOWNLOAD_VISIBLE_MS %d\n' % constant(header, 'MAP_PAGE_DOWNLOAD_VISIBLE_MS'))
    return (('web.inc', ('#define HALO_WEB 1\n' if web else '') + states + '#include <stdarg.h>\n'),
            ('under_test.inc', code))


@pytest.mark.parametrize('case', CASES)
def test_case(case):
    status, output = run(build('map_level_start', generated()), case)
    assert status == 0, output


def test_not_the_web_build():
    status, output = run(build('map_level_start', generated(web=False)), 'not_web')
    assert status == 0, output


@pytest.mark.parametrize('fault,case', [
    # a Cancel by the player that is told to the player as if the page had failed
    (('\t\tplatform_log("level map: back to the menu, the download of %s was cancelled", map_name);\n\t\twaiting_for[0] = \'\\0\';\n',
      '\t\tplatform_log("level map: back to the menu, the download of %s was cancelled", map_name);\n\t\twaiting_for[0] = \'\\0\';\n\t\tmap_page_download_say(map_name, NULL);\n'), 'cancelled_while_waiting'),
    # a Cancel of a map that was fetched ahead that sends the level back to the menu
    (('if (step == _map_page_download_step_cancelled && !was_waiting)', 'if (0 && step == _map_page_download_step_cancelled && !was_waiting)'), 'cancelled_ahead_is_forgotten'),
    # a Cancel of the map that the level waits for that is forgotten and asked for again
    (('if (step == _map_page_download_step_cancelled && !was_waiting)', 'if (step == _map_page_download_step_cancelled)'), 'cancelled_while_waiting'),
    # a wait that does not forget that it ended, so that a later Cancel is taken for the player's
    (('\twaiting_for[0] = \'\\0\';\n\treturn _map_page_download_level_start_now;', '\treturn _map_page_download_level_start_now;'), 'the_wait_ends_with_the_level'),
    # a file seen under the map's name taken for the map while the page is fetching it: its test first
    (('\tif (state == _web_map_download_asked || state == _web_map_download_fetching)\n\t\treturn _map_page_download_step_waiting;',
      '\tif (cache_files_map_file_present(map_name))\n\t\treturn _map_page_download_step_there;\n\tif (state == _web_map_download_asked || state == _web_map_download_fetching)\n\t\treturn _map_page_download_step_waiting;'),
     'file_seen_while_fetching'),
    # a failure that is not taken, so that it is shown again at the next look
    (('\t\tweb_map_download_take(map_name);\n\t\treturn _map_page_download_step_failed;', '\t\treturn _map_page_download_step_failed;'), 'failed'),
    # a failure that leaves the network game, as a lobby's does
    (('\t\tmap_page_download_say(map_name, message);\n\t\treturn _map_page_download_level_start_back;', '\t\tmap_page_download_say(map_name, message);\n\t\tnetwork_game_abort();\n\t\treturn _map_page_download_level_start_back;'), 'failed'),
    # a declined map that goes on to the precache that ends in the damaged disc error
    (('\tif (state == _web_map_download_declined)\n\t\treturn _map_page_download_step_refused;', '\tif (state == _web_map_download_declined)\n\t\treturn _map_page_download_step_there;'), 'declined'),
    # a map that is not told about when it is refused
    (('\t\tmap_page_download_say(map_name, NULL);\n\t\treturn _map_page_download_level_start_back;', '\t\treturn _map_page_download_level_start_back;'), 'refused'),
    # a file that is not seen the moment the page says done: given up at once
    (('\t\tif (system_milliseconds() - done_at < MAP_PAGE_DOWNLOAD_VISIBLE_MS)', '\t\tif (0 && system_milliseconds() - done_at < MAP_PAGE_DOWNLOAD_VISIBLE_MS)'), 'done_and_never_seen'),
    # a file that is never seen: waited for for ever
    (('\t\tif (system_milliseconds() - done_at < MAP_PAGE_DOWNLOAD_VISIBLE_MS)', '\t\tif (1 || system_milliseconds() - done_at < MAP_PAGE_DOWNLOAD_VISIBLE_MS)'), 'done_and_never_seen'),
    # a Custom Edition map asked for
    (('custom_edition_level_name(map_name) || ', ''), 'not_stock'),
    # a map that is loaded in a cache slot taken for a missing one
    ((' || cache_files_precache_map_loaded(map_name))\n\t\treturn _map_page_download_level_start_now;', ')\n\t\treturn _map_page_download_level_start_now;'), 'now_loaded'),
    # the wait that is logged in every frame
    (('\t\tif (!was_waiting)\n\t\t{\n\t\t\tplatform_log(', '\t\tif (1)\n\t\t{\n\t\t\tplatform_log('), 'asks_once_and_waits'),
])
def test_negative_control(fault, case):
    status, output = run(build('map_level_start', generated(fault=fault)), case)
    assert status == CHECK_FAILED, output
