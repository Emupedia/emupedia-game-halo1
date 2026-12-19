/*
MAP_PAGE_DOWNLOAD.C

The web build's page can download a stock map that this machine lacks, when the
game's lobby names it or the game that is joined is on it (wasm/web/map-download-game.js,
port/web/src/web_map_download.c). The game thread never waits for the page: it asks, answers
"not yet" to the precache and the join, and looks again the next time it is asked, as
for a Custom Edition map that is downloaded from the host (map_share.c).
*/

#include "cseries.h"
#include "cache/cache_files.h"
#include "interface/ui_widget.h"
#include "networking/network_game_globals.h"
#include "custom_edition_cache.h"
#include "mcc_cache.h"
#include "map_page_download.h"
#ifdef HALO_WEB
#include "../../web/src/web_map_download.h"
#endif

#include <stdio.h>
#include <string.h>

#ifdef HALO_WEB
/* the player is told, when the main menu comes, why this machine has not the map, and the network game
is left, as when the download of a map from the host fails (map_share.c). `reason` is the page's, or NULL
for a page that cannot download it, which gets the message that a game that has no page gives
(cache_files_map_present). */
static void map_page_download_leave(
	char const *map_name,
	char const *reason)
{
	void platform_log(char const *format, ...);
	wchar_t text[WEB_MAP_DOWNLOAD_MESSAGE_BYTES + 128];
	char line[WEB_MAP_DOWNLOAD_MESSAGE_BYTES + 128];
	char const *leaf = strrchr(map_name, '\\');
	short index;

	leaf = leaf ? leaf + 1 : map_name;
	if (reason && reason[0])
		snprintf(line, sizeof(line), "You don't have the map %.64s.map, and it could not be downloaded.\r\n\r\n%s", leaf, reason);
	else
		snprintf(line, sizeof(line), "You don't have the map %.64s.map. If you have it, copy it into maps.", leaf);
	platform_log("map download: leaving the game, no map %s (%s)", map_name, reason && reason[0] ? reason : "not downloaded");
	for (index = 0; line[index] && index < NUMBEROF(text) - 1; index++)
		text[index] = (wchar_t)(unsigned char)line[index];
	text[index] = 0;
	display_error_text_when_main_menu_loaded(text);
	network_game_abort();
}
#endif

short map_page_download_poll(
	char const *map_name)
{
#ifdef HALO_WEB
	static boolean done_seen;
	static unsigned long done_at;
	char message[WEB_MAP_DOWNLOAD_MESSAGE_BYTES];
	int state;

	if (!map_name || !map_name[0] || custom_edition_level_name(map_name) || mcc_level_name(map_name) ||
		strlen(map_name) >= WEB_MAP_DOWNLOAD_NAME_BYTES)
		return _map_page_download_no;
	state = web_map_download_state(map_name, message, sizeof(message));
	/* the page has it: a file that is seen under the map's name is not the
	map yet (a browser with no move() writes it in place), so it is not looked for */
	if (state == _web_map_download_asked || state == _web_map_download_fetching)
		return _map_page_download_waiting;
	if (state == _web_map_download_failed)
	{
		map_page_download_leave(map_name, message);
		web_map_download_take(map_name);
		return _map_page_download_left;
	}
	if (state == _web_map_download_done)
	{
		if (cache_files_map_file_present(map_name))
		{
			done_seen = FALSE;
			web_map_download_take(map_name);
			return _map_page_download_no;
		}
		/* (the page has added the file, and the storage has not shown it to the game yet: a moment) */
		if (!done_seen)
		{
			done_seen = TRUE;
			done_at = system_milliseconds();
		}
		if (system_milliseconds() - done_at < MAP_PAGE_DOWNLOAD_VISIBLE_MS)
			return _map_page_download_waiting;
		done_seen = FALSE;
		web_map_download_take(map_name);
		map_page_download_leave(map_name, NULL);
		return _map_page_download_left;
	}
	if (state == _web_map_download_declined)
	{
		map_page_download_leave(map_name, NULL);
		return _map_page_download_left;
	}
	if (cache_files_map_file_present(map_name))
		return _map_page_download_no;
	if (!web_map_download_ask(map_name))
	{
		/* (it declined this map or failed a moment ago) */
		map_page_download_leave(map_name, NULL);
		return _map_page_download_left;
	}
	return _map_page_download_waiting;
#else
	return _map_page_download_no;
#endif
}
