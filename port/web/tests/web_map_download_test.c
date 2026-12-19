/*
WEB_MAP_DOWNLOAD_TEST.C

The web build's request for a map (port/web/src/web_map_download.c) with the page as a fake: web_js_map_download
records what the game asked, and answer() writes into the request's words as the page's library does (and refuses an
answer for a request that is no longer the current one, as the library does). Each case prints "ok <name>" or
"FAIL <name>", and the program's last line says how many failed (port/web/tests/web_map_download.test.js builds
and runs it).
*/

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include "web_map_download.h"

/* ---------- the page, as a fake */

static int calls;
static int last_ahead;
static int32_t last_generation;
static int32_t *last_box;
static char last_name[WEB_MAP_DOWNLOAD_NAME_BYTES];

void web_js_map_download(const char *name, int32_t *box, int generation, int ahead)
{
	calls++;
	last_ahead = ahead;
	last_generation = generation;
	last_box = box;
	snprintf(last_name, sizeof(last_name), "%s", name);
}

/* the page answers request `generation` (the library writes nothing for one that is no longer the current) */
static void answer(int32_t generation, int state, const char *message)
{
	if (last_box[0] != generation)
		return;
	if (message)
		snprintf((char *)last_box + WEB_MAP_DOWNLOAD_MESSAGE_OFFSET, WEB_MAP_DOWNLOAD_MESSAGE_BYTES, "%s", message);
	last_box[1] = state;
}

/* ---------- the cases */

static int case_failures, failures;

#define CHECK(condition) do { if (!(condition)) { printf("  check failed: %s (line %d)\n", #condition, __LINE__); case_failures++; } } while (0)

static int state_of(const char *name)
{
	return web_map_download_state(name, NULL, 0);
}

static void settle(void)
{
	/* a name that earlier cases left behind must not be the one asked now: ask for something else and let it be declined */
	const char *other = "levels\\test\\settle\\settle";

	if (web_map_download_ask(other))
	{
		answer(last_generation, _web_map_download_declined, NULL);
		web_map_download_take(other);
	}
}

static void ask_once(void)
{
	const char *name = "levels\\test\\one\\one";

	settle();
	calls = 0;
	CHECK(web_map_download_ask(name) == 1);
	CHECK(calls == 1);
	CHECK(!strcmp(last_name, name));
	CHECK(last_box[0] == last_generation);
	CHECK(state_of(name) == _web_map_download_asked);
	web_map_download_take(name);
}

static void asked_again_while_out(void)
{
	const char *name = "levels\\test\\two\\two";

	settle();
	calls = 0;
	CHECK(web_map_download_ask(name) == 1);
	CHECK(web_map_download_ask(name) == 1);
	CHECK(calls == 1);
	answer(last_generation, _web_map_download_fetching, NULL);
	CHECK(state_of(name) == _web_map_download_fetching);
	CHECK(web_map_download_ask(name) == 1);
	CHECK(calls == 1);
}

static void another_name_replaces(void)
{
	const char *first = "levels\\test\\first\\first", *second = "levels\\test\\second\\second";
	int32_t first_generation, second_generation;

	settle();
	calls = 0;
	CHECK(web_map_download_ask(first) == 1);
	first_generation = last_generation;
	CHECK(web_map_download_ask(second) == 1);
	second_generation = last_generation;
	CHECK(calls == 2);
	CHECK(second_generation != first_generation);
	CHECK(!strcmp(last_name, second));
	/* (the first request's answer comes late, and the page's library refuses it: here the fake page does the refusing, so what this checks is that the
	game's side still reads the second request's words as asked; web_map_download_library.test.js is the test of the refusal itself) */
	answer(first_generation, _web_map_download_done, NULL);
	CHECK(state_of(second) == _web_map_download_asked);
	CHECK(state_of(first) == _web_map_download_none);
	answer(second_generation, _web_map_download_fetching, NULL);
	CHECK(state_of(second) == _web_map_download_fetching);
}

static void done_then_taken(void)
{
	const char *name = "levels\\test\\done\\done";
	int32_t before;

	settle();
	calls = 0;
	CHECK(web_map_download_ask(name) == 1);
	before = last_generation;
	answer(last_generation, _web_map_download_done, NULL);
	CHECK(state_of(name) == _web_map_download_done);
	web_map_download_take(name);
	CHECK(state_of(name) == _web_map_download_none);
	CHECK(web_map_download_ask(name) == 1);
	CHECK(calls == 2);
	CHECK(last_generation != before);
}

static void failed_gives_the_reason_and_waits(void)
{
	const char *name = "levels\\test\\failed\\failed", *other = "levels\\test\\other\\other";
	char message[64];

	settle();
	calls = 0;
	CHECK(web_map_download_ask(name) == 1);
	answer(last_generation, _web_map_download_failed, "The page said no.");
	CHECK(web_map_download_state(name, message, sizeof(message)) == _web_map_download_failed);
	CHECK(!strcmp(message, "The page said no."));
	web_map_download_take(name);
	CHECK(state_of(name) == _web_map_download_none);
	/* (inside the quiet time the same name is not asked again, and another one is) */
	CHECK(web_map_download_ask(name) == 0);
	CHECK(calls == 1);
	CHECK(web_map_download_ask(other) == 1);
	CHECK(calls == 2);
	web_map_download_take(other);
	usleep(WEB_MAP_DOWNLOAD_QUIET_MS * 1000 + 30000);
	CHECK(web_map_download_ask(name) == 1);
	CHECK(calls == 3);
}

static void declined_is_kept(void)
{
	const char *name = "levels\\test\\declined\\declined", *other = "levels\\test\\another\\another";

	settle();
	calls = 0;
	CHECK(web_map_download_ask(name) == 1);
	answer(last_generation, _web_map_download_declined, NULL);
	web_map_download_take(name);
	CHECK(state_of(name) == _web_map_download_declined);
	CHECK(web_map_download_ask(name) == 0);
	CHECK(calls == 1);
	CHECK(web_map_download_ask(other) == 1);
	CHECK(calls == 2);
}

static void state_of_another_name(void)
{
	const char *name = "levels\\test\\here\\here";
	char message[16] = "junk";

	settle();
	CHECK(web_map_download_ask(name) == 1);
	CHECK(web_map_download_state("levels\\test\\not_here\\not_here", message, sizeof(message)) == _web_map_download_none);
	CHECK(message[0] == '\0');
	CHECK(state_of("") == _web_map_download_none);
}

static void names_that_are_not_asked(void)
{
	char too_long[WEB_MAP_DOWNLOAD_NAME_BYTES + 1];

	settle();
	calls = 0;
	memset(too_long, 'a', sizeof(too_long) - 1);
	too_long[sizeof(too_long) - 1] = '\0';
	CHECK(web_map_download_ask(too_long) == 0);
	CHECK(web_map_download_ask("") == 0);
	CHECK(web_map_download_ask(NULL) == 0);
	CHECK(calls == 0);
	/* (the longest that fits is asked) */
	too_long[WEB_MAP_DOWNLOAD_NAME_BYTES - 1] = '\0';
	CHECK(web_map_download_ask(too_long) == 1);
	CHECK(calls == 1);
}

static void message_is_cut_to_the_buffer(void)
{
	const char *name = "levels\\test\\cut\\cut";
	char message[8];

	settle();
	CHECK(web_map_download_ask(name) == 1);
	answer(last_generation, _web_map_download_failed, "a reason that is longer than the buffer");
	CHECK(web_map_download_state(name, message, sizeof(message)) == _web_map_download_failed);
	CHECK(!strcmp(message, "a reaso"));
	web_map_download_take(name);
}

static void cancelled_is_read_and_asked_again_at_once(void)
{
	const char *name = "levels\\test\\cancelled\\cancelled";
	char message[16] = "junk";
	int32_t before;

	settle();
	calls = 0;
	CHECK(web_map_download_ask(name) == 1);
	before = last_generation;
	answer(last_generation, _web_map_download_cancelled, NULL);
	CHECK(web_map_download_state(name, message, sizeof(message)) == _web_map_download_cancelled);
	CHECK(message[0] == '\0');
	/* (a cancel is the player's, not a failure: there is no quiet time) */
	web_map_download_take(name);
	CHECK(state_of(name) == _web_map_download_none);
	CHECK(web_map_download_ask(name) == 1);
	CHECK(calls == 2);
	CHECK(last_generation != before);
	/* (and a cancel that the game has not taken yet does not stand in the way either) */
	answer(last_generation, _web_map_download_cancelled, NULL);
	CHECK(web_map_download_ask(name) == 1);
	CHECK(calls == 3);
}

static void ahead_is_told_to_the_page(void)
{
	const char *later = "levels\\test\\later\\later", *now = "levels\\test\\now\\now";

	settle();
	calls = 0;
	CHECK(web_map_download_ask_ahead(later) == 1);
	CHECK(last_ahead == 1);
	CHECK(web_map_download_ask(now) == 1);
	CHECK(last_ahead == 0);
	/* (a map that is out is not asked for again, whichever way it is asked for) */
	CHECK(web_map_download_ask_ahead(now) == 1);
	CHECK(calls == 2);
	CHECK(web_map_download_ask_ahead("") == 0);
	CHECK(web_map_download_ask_ahead(NULL) == 0);
	CHECK(calls == 2);
}

static void run(const char *name, void (*body)(void))
{
	case_failures = 0;
	body();
	if (case_failures)
	{
		printf("FAIL %s\n", name);
		failures++;
	}
	else
		printf("ok %s\n", name);
}

int main(void)
{
	run("ask_once", ask_once);
	run("asked_again_while_out", asked_again_while_out);
	run("another_name_replaces", another_name_replaces);
	run("done_then_taken", done_then_taken);
	run("failed_gives_the_reason_and_waits", failed_gives_the_reason_and_waits);
	run("declined_is_kept", declined_is_kept);
	run("state_of_another_name", state_of_another_name);
	run("names_that_are_not_asked", names_that_are_not_asked);
	run("message_is_cut_to_the_buffer", message_is_cut_to_the_buffer);
	run("cancelled_is_read_and_asked_again_at_once", cancelled_is_read_and_asked_again_at_once);
	run("ahead_is_told_to_the_page", ahead_is_told_to_the_page);
	printf("done %d failed\n", failures);
	return failures ? 1 : 0;
}
