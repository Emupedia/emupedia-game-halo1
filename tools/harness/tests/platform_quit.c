/*
PLATFORM_QUIT.C (test)

The game's quit as the player asks for it (sdl_platform.c's platform_exit_as_asked: the menus' Quit and the
Xbox menus' exit to the dashboard). In the web build the page is told first (kind 4, "quit"), which starts the
page again, because a worker's exit does not end the page's game. The page's line and exit() are fakes that
count their calls and say in which order they came, from test_platform_quit.py's web.inc (HALO_WEB when the
build is the web's) and under_test.inc.
*/

#include "harness.h"
#include "web.inc"
#include <setjmp.h>

/* ---------- the fakes */

static int posts, posted_kind = -1, post_order, exit_order, exit_code = -1, order;
static char posted_text[32];
static jmp_buf left;

void web_js_post(int kind, char const *text)
{
	posts++;
	posted_kind = kind;
	snprintf(posted_text, sizeof(posted_text), "%s", text);
	post_order = ++order;
}

static void fake_exit(int code)
{
	exit_code = code;
	exit_order = ++order;
	longjmp(left, 1);
}

#define exit fake_exit
#include "under_test.inc"
#undef exit

static void quit(void)
{
	posts = order = post_order = exit_order = 0;
	posted_kind = exit_code = -1;
	posted_text[0] = 0;
	if (!setjmp(left))
		platform_exit_as_asked();
}

int main(int argc, char **argv)
{
	const char *case_name = argc > 1 ? argv[1] : "";

	CASE("the_page_is_told_before_the_game_exits")
	{
		quit();
		CHECK(posts == 1 && posted_kind == 4 && !strcmp(posted_text, "quit"), "the page gets one line, kind 4 \"quit\" (%d lines, kind %d, \"%s\")", posts, posted_kind, posted_text);
		CHECK(exit_code == 0, "the game exits with success (%d)", exit_code);
		CHECK(post_order && exit_order && post_order < exit_order, "the page is told before the exit, which does not return (%d then %d)", post_order, exit_order);
	}
	else CASE("not_web")
	{
#ifdef HALO_WEB
		CHECK(0, "this case is for the build that is not the web's");
#else
		quit();
		CHECK(posts == 0 && exit_code == 0, "no page, no line: the game just exits (%d lines, exit %d)", posts, exit_code);
#endif
	}
	else return 2;
	return 0;
}
