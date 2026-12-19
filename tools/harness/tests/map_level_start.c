/*
MAP_LEVEL_START.C (test)

What the web build does when a level is about to start from a name that was
chosen (port/linux/game/map_page_download.c's map_page_download_level_start, with
the step it shares with the lobby's look, and the say that it shares its words
with): start now, wait for the page's download of the map, or go back to the menu,
told why or, after the player's Cancel, told nothing. The web layer's request (a
page that the case answers for), the cache files' look at a map, the level names,
the error display, the network game, the clock and the log are fakes that count
their calls, from test_map_level_start.py's web.inc (the request's states, the
answers of the look, the time to wait for a file to be seen, and HALO_WEB when the
build is the web's) and under_test.inc.
*/

#include "harness.h"
#include "web.inc"

#include <wchar.h>

/* ---------- the fakes */

static int state, asks, takes, shows, aborts, logs, loaded, file_present, ask_answers = 1;
static unsigned long now_ms;
static char reason[WEB_MAP_DOWNLOAD_MESSAGE_BYTES];
static char logged[256];
static wchar_t shown[512];

int web_map_download_ask(char const *name)
{
	(void)name;
	asks++;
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

boolean cache_files_precache_map_loaded(char const *map_name)
{
	(void)map_name;
	return loaded;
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
	va_list arguments;

	logs++;
	va_start(arguments, format);
	vsnprintf(logged, sizeof(logged), format, arguments);
	va_end(arguments);
}

#define NUMBEROF(array) (sizeof(array) / sizeof((array)[0]))

#include "under_test.inc"

static void reset(void)
{
	state = _web_map_download_none;
	asks = takes = shows = aborts = logs = loaded = file_present = 0;
	ask_answers = 1;
	now_ms = 100000;
	reason[0] = logged[0] = 0;
	shown[0] = 0;
}

int main(int argc, char **argv)
{
	const char *case_name = argc > 1 ? argv[1] : "";
	char const *level = "levels\\a10\\a10";

	reset();
	CASE("now_file_there")
	{
		file_present = 1;
		CHECK(map_page_download_level_start(level) == _map_page_download_level_start_now, "a level whose file is there starts now");
		CHECK(asks == 0 && shows == 0 && logs == 0, "and the page is not asked, and nothing is said or logged (%d %d %d)", asks, shows, logs);
	}
	else CASE("now_loaded")
	{
		loaded = 1;
		CHECK(map_page_download_level_start(level) == _map_page_download_level_start_now && asks == 0 && shows == 0, "a map that is loaded in a cache slot starts now, whatever its file");
	}
	else CASE("not_stock")
	{
		char too_long[WEB_MAP_DOWNLOAD_NAME_BYTES + 1];

		memset(too_long, 'a', sizeof(too_long) - 1);
		too_long[sizeof(too_long) - 1] = '\0';
		CHECK(map_page_download_level_start("custom_maps\\mymap") == _map_page_download_level_start_now && map_page_download_level_start("mcc_maps\\123\\level") == _map_page_download_level_start_now &&
			map_page_download_level_start("") == _map_page_download_level_start_now && map_page_download_level_start(NULL) == _map_page_download_level_start_now &&
			map_page_download_level_start(too_long) == _map_page_download_level_start_now && asks == 0 && shows == 0 && logs == 0,
			"a Custom Edition map, an MCC map, a name too long for the page and no name are never judged: they start as they did");
	}
	else CASE("asks_once_and_waits")
	{
		CHECK(map_page_download_level_start(level) == _map_page_download_level_start_wait, "a level whose map is not there waits, once the page is asked");
		CHECK(asks == 1 && logs == 1 && strstr(logged, "levels\\a10\\a10"), "the page was asked once, and the log says which map is waited for (%d %d %s)", asks, logs, logged);
		CHECK(map_page_download_level_start(level) == _map_page_download_level_start_wait && asks == 1 && logs == 1, "it goes on waiting, without asking or logging again, while the page has it");
		CHECK(shows == 0 && aborts == 0, "and the player is told nothing");
	}
	else CASE("file_seen_while_fetching")
	{
		state = _web_map_download_fetching;
		file_present = 1;
		CHECK(map_page_download_level_start(level) == _map_page_download_level_start_wait, "a file under the map's name is not the map while the page is still fetching it");
		state = _web_map_download_asked;
		CHECK(map_page_download_level_start(level) == _map_page_download_level_start_wait && asks == 0, "nor while the page was only asked, and nothing is asked again");
	}
	else CASE("done_and_seen")
	{
		state = _web_map_download_done;
		file_present = 1;
		CHECK(map_page_download_level_start(level) == _map_page_download_level_start_now && takes == 1 && asks == 0 && shows == 0, "done with the file there: the level starts, and the answer is taken");
		CHECK(map_page_download_level_start(level) == _map_page_download_level_start_now && asks == 0, "and the next look finds the file");
	}
	else CASE("done_and_never_seen")
	{
		state = _web_map_download_done;
		CHECK(map_page_download_level_start(level) == _map_page_download_level_start_wait && takes == 0 && shows == 0, "done, and no file to be seen yet: waited for");
		now_ms += MAP_PAGE_DOWNLOAD_VISIBLE_MS - 1;
		CHECK(map_page_download_level_start(level) == _map_page_download_level_start_wait, "still waited for just before the time is up");
		now_ms += 1;
		CHECK(map_page_download_level_start(level) == _map_page_download_level_start_back, "a file that is never seen: back to the menu");
		CHECK(takes == 1 && shows == 1 && aborts == 0 && wcsstr(shown, L"You don't have the map a10.map. If you have it, copy it into maps."), "with the game's own message, once, and the network game is not touched (%d %d %d)", takes, shows, aborts);
	}
	else CASE("failed")
	{
		state = _web_map_download_failed;
		snprintf(reason, sizeof(reason), "There is no room for it.");
		ask_answers = 0;
		CHECK(map_page_download_level_start(level) == _map_page_download_level_start_back, "a failed download sends the game back to the menu");
		CHECK(shows == 1 && aborts == 0 && takes == 1, "the reason is shown once, the answer is taken and the network game is not touched (%d %d %d)", shows, aborts, takes);
		CHECK(wcsstr(shown, L"There is no room for it.") && wcsstr(shown, L"a10"), "the player is told which map and why");
		CHECK(map_page_download_level_start(level) == _map_page_download_level_start_back && shows == 2 && wcsstr(shown, L"If you have it, copy it into maps."), "a look inside the quiet time goes back too, with the game's own message");
	}
	else CASE("declined")
	{
		state = _web_map_download_declined;
		CHECK(map_page_download_level_start(level) == _map_page_download_level_start_back, "a map that the page declined sends the game back to the menu");
		CHECK(asks == 0 && shows == 1 && aborts == 0 && wcsstr(shown, L"You don't have the map a10.map. If you have it, copy it into maps."), "the page is not asked again, and the game says what it said before there was a page, once (%d %d %d)", asks, shows, aborts);
	}
	else CASE("refused")
	{
		ask_answers = 0;
		CHECK(map_page_download_level_start(level) == _map_page_download_level_start_back && asks == 1 && shows == 1 && aborts == 0, "a request that the web layer refuses (it declined or failed a moment ago) goes back too");
	}
	else CASE("cancelled_while_waiting")
	{
		CHECK(map_page_download_level_start(level) == _map_page_download_level_start_wait && asks == 1, "waiting for the page");
		state = _web_map_download_cancelled;
		CHECK(map_page_download_level_start(level) == _map_page_download_level_start_back, "the player pressed Cancel: back to the menu");
		CHECK(shows == 0 && aborts == 0 && takes == 1, "told nothing, the network game not touched, and the answer taken (%d %d %d)", shows, aborts, takes);
		CHECK(map_page_download_level_start(level) == _map_page_download_level_start_wait && asks == 2, "picking the level again asks the page again, at once");
	}
	else CASE("cancelled_ahead_is_forgotten")
	{
		/* (a map that the game asked for to have it later, and the player cancelled while playing: the level that wants it now is not sent back for it) */
		state = _web_map_download_cancelled;
		CHECK(map_page_download_level_start(level) == _map_page_download_level_start_wait && asks == 1 && takes == 1 && shows == 0, "a Cancel that the level did not wait for is forgotten and the map is asked for again (%d %d %d)", asks, takes, shows);
	}
	else CASE("the_wait_ends_with_the_level")
	{
		CHECK(map_page_download_level_start(level) == _map_page_download_level_start_wait, "waiting");
		file_present = 1;
		state = _web_map_download_done;
		CHECK(map_page_download_level_start(level) == _map_page_download_level_start_now, "done: the level starts");
		file_present = 0;
		state = _web_map_download_cancelled;
		CHECK(map_page_download_level_start(level) == _map_page_download_level_start_wait && asks == 2, "and a Cancel after that is a cancel of something that was not waited for any more: forgotten, and the map asked for again (%d)", asks);
	}
	else CASE("not_web")
	{
#ifdef HALO_WEB
		CHECK(0, "this case is for the build that is not the web's");
#else
		CHECK(map_page_download_level_start(level) == _map_page_download_level_start_now && asks == 0 && shows == 0 && logs == 0, "no page, no judgement: the original error stays");
#endif
	}
	else return 2;
	return 0;
}
