"""The fetch of the next campaign level's map while a level is played, in the web build (map_page_download.c's map_page_download_prefetch_next)."""
import re
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from harness import CHECK_FAILED, build, function, mutated, read, run

CASES = ['each_level_asks_for_the_next', 'the_last_level_has_no_next', 'a_map_that_is_there_is_not_asked', 'the_setting_off_asks_nothing', 'not_a_campaign_level']


def campaign():
    """main.c's scenario_paths, as C text: the order that the game plays the campaign in."""
    block = re.search(r"scenario_paths\[10\]\s*=\s*\{(.*?)\};", read('source/main/main.c'), re.S).group(1)
    names = re.findall(r'"([^"]+)"', block)
    assert len(names) == 10, names
    return 'static char const *scenario_paths[10] = { ' + ', '.join('"%s"' % name for name in names) + ' };\n'


def generated(web=True, fault=None):
    code = function(read('port/linux/game/map_page_download.c'), 'map_page_download_prefetch_next')
    if fault:
        code = mutated(code, *fault)
    return (('web.inc', '#define HALO_WEB 1\n' if web else '\n'), ('paths.inc', campaign()), ('under_test.inc', code))


@pytest.mark.parametrize('case', CASES)
def test_case(case):
    status, output = run(build('map_prefetch_next', generated()), case)
    assert status == 0, output


def test_the_campaign_is_the_games_own_order():
    assert campaign().count('levels\\\\') == 10
    assert campaign().index('a10') < campaign().index('a30') < campaign().index('d20') < campaign().index('d40')


def test_not_the_web_build():
    status, output = run(build('map_prefetch_next', generated(web=False)), 'not_web')
    assert status == 0, output


@pytest.mark.parametrize('fault,case', [
    # the setting not looked at
    (('\tif (!level_name || !config_boolean("network.map_prefetch"))\n\t\treturn;\n', '\tif (!level_name)\n\t\treturn;\n'), 'the_setting_off_asks_nothing'),
    # a name that is not a campaign level taken for the first one
    (('\tnext = level == NONE ? NULL : main_get_solo_level_name((short)(level + 1));', '\tnext = main_get_solo_level_name((short)(level + 1));'), 'not_a_campaign_level'),
    # the next level that is the same level
    (('main_get_solo_level_name((short)(level + 1))', 'main_get_solo_level_name(level)'), 'each_level_asks_for_the_next'),
    # the last level that goes back to the first
    (('main_get_solo_level_name((short)(level + 1))', 'main_get_solo_level_name((short)((level + 1) % 10))'), 'the_last_level_has_no_next'),
    # a map whose file is there that is asked for
    (('cache_files_precache_map_loaded(next) || cache_files_map_file_present(next)', 'cache_files_precache_map_loaded(next)'), 'a_map_that_is_there_is_not_asked'),
    # a map that is loaded that is asked for
    (('cache_files_precache_map_loaded(next) || cache_files_map_file_present(next)', 'cache_files_map_file_present(next)'), 'a_map_that_is_there_is_not_asked'),
    # no name
    (('if (!level_name || !config_boolean(', 'if (!config_boolean('), 'not_a_campaign_level'),
])
def test_negative_control(fault, case):
    status, output = run(build('map_prefetch_next', generated(fault=fault)), case)
    assert status == CHECK_FAILED, output
