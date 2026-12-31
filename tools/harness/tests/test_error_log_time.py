"""The time that stamps a line of debug.txt (errors.c's write_to_debug_file): time() writes a whole time_t, which is wider than a long on the ports."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from harness import CHECK_FAILED, build, function, mutated, read, run


def generated(fault=None):
    code = function(read('source/cseries/errors.c'), 'write_to_debug_file')
    if fault:
        code = mutated(code, *fault)
    return (('under_test.inc', code),)


def test_the_time_has_room_for_the_librarys_time():
    status, output = run(build('error_log_time', generated()), 'the_time_has_room_for_the_librarys_time')
    assert status == 0, output


def test_negative_control():
    # the game's long, four bytes: time() writes eight over it and what follows it on the stack
    status, output = run(build('error_log_time', generated(fault=('time_t timeptr;', 'long timeptr;'))), 'the_time_has_room_for_the_librarys_time')
    assert status == CHECK_FAILED, output
