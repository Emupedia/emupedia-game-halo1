/*
GRAPHICS_LOST.C (test)

The web build's answer to a lost graphics context (web_main.c's web_graphics_lost, which web_library.js's
listener on the canvas calls). The main loop, the sound and the page's line are fakes that count their calls;
the function comes from test_graphics_lost.py's under_test.inc.
*/

#include "harness.h"

/* ---------- the fakes */

#define EMSCRIPTEN_KEEPALIVE

static int pauses, silences, posts, posted_kind = -1;
static char posted_text[256];

static void emscripten_pause_main_loop(void)
{
	pauses++;
}

static void dsound_sdl_silence(void)
{
	silences++;
}

static void web_js_post(int kind, char const *text)
{
	posts++;
	posted_kind = kind;
	snprintf(posted_text, sizeof(posted_text), "%s", text);
}

#include "under_test.inc"

int main(int argc, char **argv)
{
	const char *case_name = argc > 1 ? argv[1] : "";

	CASE("the_game_stops_and_the_page_is_told")
	{
		web_graphics_lost();
		CHECK(pauses == 1, "the main loop is paused: no more of the game, and no save of it (%d)", pauses);
		CHECK(silences == 1, "the sound is stopped (%d)", silences);
		CHECK(posts == 1 && posted_kind == 3, "the page gets one line, kind 3, its fatal message with Reload (%d lines, kind %d)", posts, posted_kind);
		CHECK(strstr(posted_text, "Reload"), "the message says what to do (\"%s\")", posted_text);
	}
	else return 2;
	return 0;
}
