/*
MAP_PAGE_DOWNLOAD.C (test)

The look at the page's download of a stock map this machine lacks
(port/linux/game/map_page_download.c's map_page_download_poll and its leave),
with the web layer's request, the cache files' look at the file, the level
names, the clock and the error display as fakes that count their calls, from
test_map_page_download.py's web.inc (the request's states, the answers of the
look, the time to wait for a file to be seen, and HALO_WEB when the build is the
web's) and under_test.inc.
*/

#include "harness.h"
#include "web.inc"

#include <wchar.h>

/* ---------- the fakes */

static int state, asks, takes, shows, aborts, file_present, ask_answers = 1;
static unsigned long now_ms;
static char asked_name[256];
static char reason[WEB_MAP_DOWNLOAD_MESSAGE_BYTES];
static wchar_t shown[512];

int web_map_download_ask(char const *name)
{
	asks++;
	snprintf(asked_name, sizeof(asked_name), "%s", name);
	if (ask_answers)
		state = _web_map_download_asked;
	return ask_answers;
}

int web_map_download_state(char const *name, char *message, unsigned long size)
{
	(void)name;
	if (message && size)
		snprintf(message, size, "%s", state == _web_map_download_failed ? reason : "");
	return state;
}

void web_map_download_take(char const *name)
{
	(void)name;
	takes++;
	if (state == _web_map_download_done || state == _web_map_download_failed || state == _web_map_download_cancelled)
		state = _web_map_download_none;
}

boolean cache_files_map_file_present(char const *map_name)
{
	(void)map_name;
	return file_present;
}

boolean custom_edition_level_name(char const *name)
{
	return !strncmp(name, "custom_maps\\", 12);
}

boolean mcc_level_name(char const *name)
{
	return !strncmp(name, "mcc_maps\\", 9);
}

void display_error_text_when_main_menu_loaded(wchar_t const *text)
{
	shows++;
	wcsncpy(shown, text, sizeof(shown) / sizeof(shown[0]) - 1);
}

void network_game_abort(void)
{
	aborts++;
}

unsigned long system_milliseconds(void)
{
	return now_ms;
}

void platform_log(char const *format, ...)
{
	(void)format;
}

#define NUMBEROF(array) (sizeof(array) / sizeof((array)[0]))

#include "under_test.inc"

static void reset(void)
{
	state = _web_map_download_none;
	asks = takes = shows = aborts = file_present = 0;
	ask_answers = 1;
	now_ms = 100000;
	asked_name[0] = reason[0] = 0;
	shown[0] = 0;
}

int main(int argc, char **argv)
{
	const char *case_name = argc > 1 ? argv[1] : "";
	char const *stock = "levels\\test\\bloodgulch\\bloodgulch";

	reset();
	CASE("asks_once")
	{
		CHECK(map_page_download_poll(stock) == _map_page_download_waiting, "a stock map that is not there is waited for, once the page is asked");
		CHECK(asks == 1 && !strcmp(asked_name, stock), "it asked the page for that map, once (%d)", asks);
		CHECK(map_page_download_poll(stock) == _map_page_download_waiting && asks == 1, "and it does not ask again while the page has it");
	}
	else CASE("file_seen_while_fetching")
	{
		state = _web_map_download_fetching;
		file_present = 1;
		CHECK(map_page_download_poll(stock) == _map_page_download_waiting, "a file under the map's name is not the map while the page is still fetching it");
		state = _web_map_download_asked;
		CHECK(map_page_download_poll(stock) == _map_page_download_waiting && asks == 0, "nor while the page was only asked, and nothing is asked again");
	}
	else CASE("done_and_seen")
	{
		state = _web_map_download_done;
		file_present = 1;
		CHECK(map_page_download_poll(stock) == _map_page_download_no && takes == 1 && asks == 0 && shows == 0, "done with the file there: the game goes on to precache it, and the answer is taken");
	}
	else CASE("done_and_not_seen_yet")
	{
		/* (the page says the file is whole, and the game's storage has not shown it yet: it is waited for, for a moment, not given up) */
		state = _web_map_download_done;
		CHECK(map_page_download_poll(stock) == _map_page_download_waiting && takes == 0 && shows == 0, "done, and no file to be seen yet: waited for");
		now_ms += MAP_PAGE_DOWNLOAD_VISIBLE_MS - 1;
		CHECK(map_page_download_poll(stock) == _map_page_download_waiting && takes == 0, "still waited for just before the time is up");
		file_present = 1;
		CHECK(map_page_download_poll(stock) == _map_page_download_no && takes == 1, "and it goes on to precache when it is seen");
	}
	else CASE("done_and_never_seen")
	{
		state = _web_map_download_done;
		CHECK(map_page_download_poll(stock) == _map_page_download_waiting, "done, and no file to be seen yet: waited for");
		now_ms += MAP_PAGE_DOWNLOAD_VISIBLE_MS;
		CHECK(map_page_download_poll(stock) == _map_page_download_left, "a file that is never seen: the game is left");
		CHECK(takes == 1 && shows == 1 && aborts == 1 && wcsstr(shown, L"You don't have the map bloodgulch.map"), "with the game's old message, once, and the answer taken (%d %d %d)", takes, shows, aborts);
	}
	else CASE("failed")
	{
		state = _web_map_download_failed;
		snprintf(reason, sizeof(reason), "There is no room for it.");
		ask_answers = 0;
		CHECK(map_page_download_poll(stock) == _map_page_download_left, "a failed download leaves the game, and the caller does not go on to precache");
		CHECK(shows == 1 && aborts == 1 && takes == 1, "the reason is shown, the game is left and the answer is taken, once (%d %d %d)", shows, aborts, takes);
		CHECK(wcsstr(shown, L"There is no room for it.") && wcsstr(shown, L"bloodgulch"), "the player is told which map and why");
		CHECK(map_page_download_poll(stock) == _map_page_download_left, "a look inside the quiet time still does not go on to precache");
	}
	else CASE("declined")
	{
		state = _web_map_download_declined;
		CHECK(map_page_download_poll(stock) == _map_page_download_left, "a map that the page declined leaves the game, and the caller does not go on to precache");
		CHECK(asks == 0 && shows == 1 && aborts == 1, "the page is not asked again, and the game says what it said before the page was asked, once (%d %d %d)", asks, shows, aborts);
		CHECK(wcsstr(shown, L"You don't have the map bloodgulch.map. If you have it, copy it into maps."), "the game's old message");
	}
	else CASE("cancelled")
	{
		state = _web_map_download_cancelled;
		CHECK(map_page_download_poll(stock) == _map_page_download_left, "a download that the player cancelled leaves the game too: a lobby cannot go on without its map");
		CHECK(takes == 1 && shows == 1 && aborts == 1 && asks == 0, "the answer is taken, the game says what it said before there was a page, once, and the page is not asked again (%d %d %d %d)", takes, shows, aborts, asks);
		CHECK(wcsstr(shown, L"You don't have the map bloodgulch.map. If you have it, copy it into maps."), "the game's old message");
	}
	else CASE("file_there")
	{
		file_present = 1;
		CHECK(map_page_download_poll(stock) == _map_page_download_no && asks == 0, "a map whose file is there is not asked for");
	}
	else CASE("refused")
	{
		ask_answers = 0;
		CHECK(map_page_download_poll(stock) == _map_page_download_left && asks == 1 && shows == 1 && aborts == 1, "a request that the web layer refuses (it declined or failed a moment ago) leaves the game too");
	}
	else CASE("not_stock")
	{
		char too_long[WEB_MAP_DOWNLOAD_NAME_BYTES + 1];

		memset(too_long, 'a', sizeof(too_long) - 1);
		too_long[sizeof(too_long) - 1] = '\0';
		CHECK(map_page_download_poll("custom_maps\\mymap") == _map_page_download_no && map_page_download_poll("mcc_maps\\123\\level") == _map_page_download_no &&
			map_page_download_poll("") == _map_page_download_no && map_page_download_poll(NULL) == _map_page_download_no &&
			map_page_download_poll(too_long) == _map_page_download_no && asks == 0 && shows == 0,
			"a Custom Edition map, an MCC map, a name too long for the page and no name are never asked for, and the game goes on as it did");
	}
	else CASE("not_web")
	{
#ifdef HALO_WEB
		CHECK(0, "this case is for the build that is not the web's");
#else
		CHECK(map_page_download_poll(stock) == _map_page_download_no && asks == 0 && takes == 0 && shows == 0, "no page to ask, no wait");
#endif
	}
	else return 2;
	return 0;
}
