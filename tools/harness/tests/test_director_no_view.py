"""The perspective a mirror's view asks for (director.c's director_get_perspective): it has no local player, so no director to read or write, on any map."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from harness import CHECK_FAILED, build, enum_with, function, mutated, read, run


def generated(fault=None):
    director = read('source/camera/director.c')
    code = '\n'.join([
        enum_with(read('source/camera/director.h'), '_director_perspective_first_person'),
        function(director, 'director_get'),
        function(director, 'director_get_perspective'),
    ])
    if fault:
        code = mutated(code, *fault)
    return (('under_test.inc', code),)


@pytest.mark.parametrize('case', ['a_mirror_on_an_xbox_map', 'a_mirror_on_a_custom_edition_map', 'a_players_own_view'])
def test_perspective(case):
    status, output = run(build('director_no_view', generated()), case)
    assert status == 0, output


def test_negative_control():
    # only Custom Edition's mirrors excused: an Xbox map's mirror asks for the director of player NONE
    status, output = run(build('director_no_view', generated(fault=(
        'if (local_player_index == NONE)', 'if (local_player_index == NONE && custom_edition_cache_tags_loaded())'))),
        'a_mirror_on_an_xbox_map')
    assert status == CHECK_FAILED, output
