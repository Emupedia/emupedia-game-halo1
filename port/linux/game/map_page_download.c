/*
MAP_PAGE_DOWNLOAD.C

The web build's page can download a stock map that this machine lacks, when the
game's lobby names it, the game that is joined is on it, or a level that is chosen
needs it (wasm/web/map-download-game.js, port/web/src/web_map_download.c). The game
thread never waits for the page: it asks, answers "not yet" to the precache, the join
and the level start, and looks again the next time it is asked, as for a Custom
Edition map that is downloaded from the host (map_share.c).
*/

#include "cseries.h"
#include "cache/cache_files.h"
#include "interface/ui_widget.h"
#include "main/main.h"
#include "networking/network_game_globals.h"
#include "custom_edition_cache.h"
#include "mcc_cache.h"
#include "map_page_download.h"
#include "../src/port_config.h"
#ifdef HALO_WEB
#include "../../web/src/web_map_download.h"
#endif

#include <stdio.h>
#include <string.h>

#ifdef HALO_WEB
/* the player is told, when the main menu comes, why this machine has not the map. `reason` is the page's, or NULL
for a map that was not downloaded, which gets the message that a game that has no page gives
(cache_files_map_present). */
static void map_page_download_say(
	char const *map_name,
	char const *reason)
{
	wchar_t text[WEB_MAP_DOWNLOAD_MESSAGE_BYTES + 128];
	char line[WEB_MAP_DOWNLOAD_MESSAGE_BYTES + 128];
	char const *leaf = strrchr(map_name, '\\');
	short index;

	leaf = leaf ? leaf + 1 : map_name;
	if (reason && reason[0])
		snprintf(line, sizeof(line), "You don't have the map %.64s.map, and it could not be downloaded.\r\n\r\n%s", leaf, reason);
	else
		snprintf(line, sizeof(line), "You don't have the map %.64s.map. If you have it, copy it into maps.", leaf);
	for (index = 0; line[index] && index < NUMBEROF(text) - 1; index++)
		text[index] = (wchar_t)(unsigned char)line[index];
	text[index] = 0;
	display_error_text_when_main_menu_loaded(text);
}

/* the player is told why, and the network game is left, as when the download of a map from the host
fails (map_share.c) */
static void map_page_download_leave(
	char const *map_name,
	char const *reason)
{
	void platform_log(char const *format, ...);

	platform_log("map download: leaving the game, no map %s (%s)", map_name, reason && reason[0] ? reason : "not downloaded");
	map_page_download_say(map_name, reason);
	network_game_abort();
}

/* what the page's download of a stock map comes to, for a caller that wants the map (the lobby's look and the
level start) */
enum
{
	/* nothing to wait for: the file is there, or this is not a map that the page could download */
	_map_page_download_step_there = 0,
	/* the page has it, or has just been asked for it */
	_map_page_download_step_waiting,
	/* the page could not get it: its reason is the message */
	_map_page_download_step_failed,
	/* the page declines it, was not asked (it declined or failed a moment ago), or the file is never seen */
	_map_page_download_step_refused,
	/* the player pressed Cancel on the page */
	_map_page_download_step_cancelled,
};

/* the page's answer for `map_name`, asking it when the file is not there and nothing is out for it; a failure or a
cancel is taken (the next look starts again), and `message` (`size` bytes) gets the reason of a failure */
static short map_page_download_step(
	char const *map_name,
	char *message,
	unsigned long size)
{
	static boolean done_seen;
	static unsigned long done_at;
	int state;

	if (!map_name || !map_name[0] || custom_edition_level_name(map_name) || mcc_level_name(map_name) ||
		strlen(map_name) >= WEB_MAP_DOWNLOAD_NAME_BYTES)
		return _map_page_download_step_there;
	state = web_map_download_state(map_name, message, size);
	/* the page has it: a file that is seen under the map's name is not the
	map yet (a browser with no move() writes it in place), so it is not looked for */
	if (state == _web_map_download_asked || state == _web_map_download_fetching)
		return _map_page_download_step_waiting;
	if (state == _web_map_download_failed)
	{
		web_map_download_take(map_name);
		return _map_page_download_step_failed;
	}
	if (state == _web_map_download_cancelled)
	{
		web_map_download_take(map_name);
		return _map_page_download_step_cancelled;
	}
	if (state == _web_map_download_done)
	{
		if (cache_files_map_file_present(map_name))
		{
			done_seen = FALSE;
			web_map_download_take(map_name);
			return _map_page_download_step_there;
		}
		/* (the page has added the file, and the storage has not shown it to the game yet: a moment) */
		if (!done_seen)
		{
			done_seen = TRUE;
			done_at = system_milliseconds();
		}
		if (system_milliseconds() - done_at < MAP_PAGE_DOWNLOAD_VISIBLE_MS)
			return _map_page_download_step_waiting;
		done_seen = FALSE;
		web_map_download_take(map_name);
		return _map_page_download_step_refused;
	}
	if (state == _web_map_download_declined)
		return _map_page_download_step_refused;
	if (cache_files_map_file_present(map_name))
		return _map_page_download_step_there;
	if (!web_map_download_ask(map_name))
		return _map_page_download_step_refused;
	return _map_page_download_step_waiting;
}

/* a level that is begun again at the main menu while its map comes (map_page_download_keep_startup_level), and
whether it takes a saved game */
static char startup_level[WEB_MAP_DOWNLOAD_NAME_BYTES];
static boolean startup_level_allows_saved_game;
#endif

short map_page_download_poll(
	char const *map_name)
{
#ifdef HALO_WEB
	char message[WEB_MAP_DOWNLOAD_MESSAGE_BYTES];

	switch (map_page_download_step(map_name, message, sizeof(message)))
	{
	case _map_page_download_step_waiting:
		return _map_page_download_waiting;
	case _map_page_download_step_failed:
		map_page_download_leave(map_name, message);
		return _map_page_download_left;
	case _map_page_download_step_refused:
	case _map_page_download_step_cancelled:
		/* (a game cannot go on without the map, and the player's Cancel is as good as the page's no) */
		map_page_download_leave(map_name, NULL);
		return _map_page_download_left;
	}
	return _map_page_download_no;
#else
	return _map_page_download_no;
#endif
}

short map_page_download_level_start(
	char const *map_name)
{
#ifdef HALO_WEB
	void platform_log(char const *format, ...);
	static char waiting_for[WEB_MAP_DOWNLOAD_NAME_BYTES];
	char message[WEB_MAP_DOWNLOAD_MESSAGE_BYTES];
	boolean was_waiting;
	short step;

	if (!map_name || !map_name[0] || strlen(map_name) >= sizeof(waiting_for) || cache_files_precache_map_loaded(map_name))
		return _map_page_download_level_start_now;
	was_waiting = !strcmp(waiting_for, map_name);
	step = map_page_download_step(map_name, message, sizeof(message));
	/* (a Cancel of a map that the level did not wait for, one that was fetched ahead, is forgotten: the level wants it now) */
	if (step == _map_page_download_step_cancelled && !was_waiting)
		step = map_page_download_step(map_name, message, sizeof(message));
	switch (step)
	{
	case _map_page_download_step_waiting:
		if (!was_waiting)
		{
			platform_log("level map: waiting for the page to download %s", map_name);
			snprintf(waiting_for, sizeof(waiting_for), "%s", map_name);
		}
		return _map_page_download_level_start_wait;
	case _map_page_download_step_failed:
		platform_log("level map: back to the menu, the page could not download %s (%s)", map_name, message);
		waiting_for[0] = '\0';
		map_page_download_say(map_name, message);
		return _map_page_download_level_start_back;
	case _map_page_download_step_refused:
		platform_log("level map: back to the menu, no map %s", map_name);
		waiting_for[0] = '\0';
		map_page_download_say(map_name, NULL);
		return _map_page_download_level_start_back;
	case _map_page_download_step_cancelled:
		platform_log("level map: back to the menu, the download of %s was cancelled", map_name);
		waiting_for[0] = '\0';
		return _map_page_download_level_start_back;
	}
	waiting_for[0] = '\0';
	return _map_page_download_level_start_now;
#else
	return _map_page_download_level_start_now;
#endif
}

void map_page_download_prefetch_next(
	char const *level_name)
{
#ifdef HALO_WEB
	short main_get_solo_level_from_name(char const *name);
	short level;
	char const *next;

	if (!level_name || !config_boolean("network.map_prefetch"))
		return;
	level = main_get_solo_level_from_name(level_name);
	next = level == NONE ? NULL : main_get_solo_level_name((short)(level + 1));
	if (!next || cache_files_precache_map_loaded(next) || cache_files_map_file_present(next))
		return;
	/* (the answer is read by the level start of that map, when the player gets there) */
	web_map_download_ask_ahead(next);
#else
	(void)level_name;
#endif
}

void map_page_download_keep_startup_level(
	char const *map_name,
	boolean allow_persistent_storage)
{
#ifdef HALO_WEB
	snprintf(startup_level, sizeof(startup_level), "%s", map_name ? map_name : "");
	startup_level_allows_saved_game = allow_persistent_storage;
#else
	(void)map_name;
	(void)allow_persistent_storage;
#endif
}

boolean map_page_download_take_startup_level(
	char *name,
	long size,
	boolean *allow_persistent_storage)
{
#ifdef HALO_WEB
	if (!startup_level[0] || size <= 0)
		return FALSE;
	snprintf(name, (size_t)size, "%s", startup_level);
	*allow_persistent_storage = startup_level_allows_saved_game;
	startup_level[0] = '\0';
	return TRUE;
#else
	(void)name;
	(void)size;
	(void)allow_persistent_storage;
	return FALSE;
#endif
}
