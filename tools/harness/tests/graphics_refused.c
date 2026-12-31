/*
GRAPHICS_REFUSED.C (test)

The web build when the browser gives the game no graphics at the start (web_main.c's web_graphics_refused,
which d3d8_gl.c calls). The page's line and the exit are fakes that count their calls; the function comes
from test_graphics_refused.py's under_test.inc.
*/

#include "harness.h"

#include <stdlib.h>

/* ---------- the fakes */

#define EMSCRIPTEN_KEEPALIVE

static int posts, posted_kind = -1, exits, exit_status, posts_at_exit;
static char posted_text[256];

static void web_js_post(int kind, char const *text)
{
	posts++;
	posted_kind = kind;
	snprintf(posted_text, sizeof(posted_text), "%s", text);
}

static void fake_exit(int status)
{
	exits++;
	exit_status = status;
	posts_at_exit = posts;
}

#define exit(status) fake_exit(status)
#include "under_test.inc"
#undef exit

int main(int argc, char **argv)
{
	const char *case_name = argc > 1 ? argv[1] : "";

	CASE("the_page_is_told_and_the_game_ends")
	{
		web_graphics_refused();
		CHECK(posts == 1 && posted_kind == 3, "the page gets one line, kind 3, its fatal message with Reload (%d lines, kind %d)", posts, posted_kind);
		CHECK(strstr(posted_text, "Reload"), "the message says what to do (\"%s\")", posted_text);
		CHECK(exits == 1 && exit_status != 0, "the game ends rather than running with nothing shown (%d exits, status %d)", exits, exit_status);
		CHECK(posts_at_exit == 1, "the page is told before the game ends (%d lines by then)", posts_at_exit);
	}
	else return 2;
	return 0;
}
