/*
ERROR_LOG_TIME.C (test)

The time that stamps a line of debug.txt (errors.c's write_to_debug_file). The C library's time_t is wider
than the game's long on the ports, so a long given to time() is written past its end: the fake time() notes
how much room it was given. The function comes from test_error_log_time.py's under_test.inc.
*/

#include "harness.h"

/* ---------- the fakes */

#define DEBUG_FILE_PORT_MAXIMUM_SIZE (64L * 1024 * 1024)

static FILE *debug_file_port;
static long debug_file_port_size;
static char debug_file_port_last_line[1024];
static unsigned long debug_file_port_repeat_count;
static volatile long debug_file_port_lock;

static size_t time_room;
static char written_prefix[32];

static int halo_server_mode(void)
{
	return 0;
}

static int halo_server_debug_echo(void)
{
	return 0;
}

static long csstrlen(char const *string)
{
	return (long)strlen(string);
}

static int csstrcmp(char const *a, char const *b)
{
	return strcmp(a, b);
}

static char *csstrcpy(char *destination, char const *source)
{
	return strcpy(destination, source);
}

static void debug_file_port_write(FILE *file, char const *prefix, char const *string)
{
	(void)file;
	(void)string;
	snprintf(written_prefix, sizeof(written_prefix), "%s", prefix);
}

static struct tm fake_moment;

static struct tm *fake_localtime(void const *when)
{
	(void)when;
	fake_moment.tm_mon = 0;
	fake_moment.tm_mday = 2;
	fake_moment.tm_year = 126;
	fake_moment.tm_hour = 3;
	fake_moment.tm_min = 4;
	fake_moment.tm_sec = 5;
	return &fake_moment;
}

/* (only what the pointer's type has room for is written: its size is what is checked) */
#define time(when) (time_room = sizeof(*(when)), memset((when), 0, sizeof(*(when))))
#define localtime(when) fake_localtime(when)
#include "under_test.inc"
#undef time
#undef localtime

int main(int argc, char **argv)
{
	const char *case_name = argc > 1 ? argv[1] : "";

	CASE("the_time_has_room_for_the_librarys_time")
	{
		debug_file_port = stdout;
		write_to_debug_file("a line\n", TRUE);
		CHECK(!strcmp(written_prefix, "01.02.26 03:04:05  "), "the line is stamped (\"%s\")", written_prefix);
		CHECK(time_room == sizeof(time_t), "time() is given room for a time_t (%u bytes of %u)", (unsigned)time_room, (unsigned)sizeof(time_t));
	}
	else return 2;
	return 0;
}
