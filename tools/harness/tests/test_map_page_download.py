"""The look at the page's download of a stock map this machine lacks (map_page_download.c's map_page_download_poll, the step that it shares with the level start, and its leave)."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from harness import CHECK_FAILED, build, constant, enum_with, function, mutated, read, run


def generated(web=True, fault=None):
    web_header = read('port/web/src/web_map_download.h')
    header = read('port/linux/game/map_page_download.h')
    source = read('port/linux/game/map_page_download.c')
    code = '\n'.join(function(source, name) for name in ('map_page_download_say', 'map_page_download_leave', 'map_page_download_step', 'map_page_download_poll'))
    if fault:
        code = mutated(code, *fault)
    states = (enum_with(web_header, '_web_map_download_none') + '\n#define WEB_MAP_DOWNLOAD_MESSAGE_BYTES %d\n' % constant(web_header, 'WEB_MAP_DOWNLOAD_MESSAGE_BYTES')
              + '#define WEB_MAP_DOWNLOAD_NAME_BYTES %d\n' % constant(web_header, 'WEB_MAP_DOWNLOAD_NAME_BYTES')
              + enum_with(header, '_map_page_download_no') + '\n' + enum_with(source, '_map_page_download_step_there')
              + '\n#define MAP_PAGE_DOWNLOAD_VISIBLE_MS %d\n' % constant(header, 'MAP_PAGE_DOWNLOAD_VISIBLE_MS'))
    return (('web.inc', ('#define HALO_WEB 1\n' if web else '') + states),
            ('under_test.inc', code))


@pytest.mark.parametrize('case', ['asks_once', 'file_seen_while_fetching', 'done_and_seen', 'done_and_not_seen_yet', 'done_and_never_seen', 'failed', 'declined', 'cancelled',
                                  'file_there', 'refused', 'not_stock'])
def test_case(case):
    status, output = run(build('map_page_download', generated()), case)
    assert status == 0, output


def test_not_the_web_build():
    status, output = run(build('map_page_download', generated(web=False)), 'not_web')
    assert status == 0, output


@pytest.mark.parametrize('fault,case', [
    # a file seen under the map's name taken for the map while the page is fetching it: its test first
    (('\tif (state == _web_map_download_asked || state == _web_map_download_fetching)\n\t\treturn _map_page_download_step_waiting;',
      '\tif (cache_files_map_file_present(map_name))\n\t\treturn _map_page_download_step_there;\n\tif (state == _web_map_download_asked || state == _web_map_download_fetching)\n\t\treturn _map_page_download_step_waiting;'),
     'file_seen_while_fetching'),
    # a declined map that does not leave the game, and so goes on to the precache that ends in the damaged disc error
    (('\tif (state == _web_map_download_declined)\n\t\treturn _map_page_download_step_refused;', '\tif (state == _web_map_download_declined)\n\t\treturn _map_page_download_step_there;'), 'declined'),
    # a failure that goes on to the precache
    (('\t\tmap_page_download_leave(map_name, message);\n\t\treturn _map_page_download_left;', '\t\tmap_page_download_leave(map_name, message);\n\t\treturn _map_page_download_no;'), 'failed'),
    # a failure that leaves the game where it is
    (('\tnetwork_game_abort();\n', ''), 'failed'),
    # a failure that is not taken, so that it is shown again at the next look
    (('\t\tweb_map_download_take(map_name);\n\t\treturn _map_page_download_step_failed;', '\t\treturn _map_page_download_step_failed;'), 'failed'),
    # a Cancel that does not leave the game, which goes on to the precache
    (('\tcase _map_page_download_step_cancelled:\n', ''), 'cancelled'),
    # a Cancel that is not taken
    (('\t\tweb_map_download_take(map_name);\n\t\treturn _map_page_download_step_cancelled;', '\t\treturn _map_page_download_step_cancelled;'), 'cancelled'),
    # a file that is not seen the moment the page says done: given up at once
    (('\t\tif (system_milliseconds() - done_at < MAP_PAGE_DOWNLOAD_VISIBLE_MS)', '\t\tif (0 && system_milliseconds() - done_at < MAP_PAGE_DOWNLOAD_VISIBLE_MS)'), 'done_and_not_seen_yet'),
    # a file that is never seen: waited for for ever
    (('\t\tif (system_milliseconds() - done_at < MAP_PAGE_DOWNLOAD_VISIBLE_MS)', '\t\tif (1 || system_milliseconds() - done_at < MAP_PAGE_DOWNLOAD_VISIBLE_MS)'), 'done_and_never_seen'),
    # a request that the web layer refuses, which goes on to the precache
    (('\tif (!web_map_download_ask(map_name))\n\t\treturn _map_page_download_step_refused;', '\tif (!web_map_download_ask(map_name))\n\t\treturn _map_page_download_step_there;'), 'refused'),
    # a Custom Edition map asked for
    (('custom_edition_level_name(map_name) || ', ''), 'not_stock'),
])
def test_negative_control(fault, case):
    status, output = run(build('map_page_download', generated(fault=fault)), case)
    assert status == CHECK_FAILED, output
