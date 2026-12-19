/* The look at the web page's download of a map this machine lacks
 * (map_page_download.c): where cache_files.c asks whether a stock map is there
 * (a client joining a game, and every machine of a game that is being set up),
 * it asks this as well, and a map that the page is downloading is waited for as a
 * Custom Edition map that is being downloaded from the host is. A level that is
 * about to start from a name that was chosen (the menu's Campaign, `?map=`, the
 * next level of a campaign) asks the page for its map too, and waits at the menu
 * for it. Only the web build has a page to ask (port/web/src/web_map_download.h);
 * elsewhere the answer is always that there is nothing to wait for. */
#ifndef MAP_PAGE_DOWNLOAD_H
#define MAP_PAGE_DOWNLOAD_H

/* what the caller does about the map */
enum
{
	/* nothing to wait for: the caller goes on as it would with no page (the map's file is there, or it is not
	 * a map that the page could download) */
	_map_page_download_no = 0,
	/* the page has the map, or has just said that it is whole and the storage has not shown it to the game
	 * yet: not there yet, and the caller does not go on to the precache */
	_map_page_download_waiting,
	/* the page could not or would not give the map: the player is told at the main menu, the network game is
	 * being left, and the caller does not go on to the precache (which would end in the damaged disc error) */
	_map_page_download_left,
};

/* how long a file that the page says is whole is waited for to be seen by the game, in milliseconds: the
 * browser's storage shows a file that was not there to the game a moment after the page adds it */
#define MAP_PAGE_DOWNLOAD_VISIBLE_MS 5000

/* What to do about the stock map `map_name`, asking the page to download it when its file is not there and
 * nothing is out for it. A file that is seen under the map's name while the page still has the download is not
 * the map. A failed download, a page that declines the map (OpenCE's own page has no handler), a player's Cancel
 * and a file that is never seen end the same way: the player is told why at the main menu, with the game's own
 * message when there is no reason, and the network game is left, as for a map downloaded from the host
 * (map_share.c). */
short map_page_download_poll(
	char const *map_name);

/* what a level that is about to start does */
enum
{
	/* start the level: its map is there or loaded, or it is not a map that the page could download */
	_map_page_download_level_start_now = 0,
	/* the map is coming: the level starts when it is whole, and the caller asks again at its next frame */
	_map_page_download_level_start_wait,
	/* the map is not coming: the caller goes back to the menus. The player has been told why (the page's
	 * reason, or the game's own message), except after the player's own Cancel, which says nothing */
	_map_page_download_level_start_back,
};

/* What the level `map_name`, which is about to start from a name that was chosen (the menu's Campaign, `?map=`,
 * the next level of a campaign), does about its map: the web build, a stock map's name, not loaded in a cache
 * slot, and its file is not there. The page is asked once to download it, and the answer is `wait` until it is
 * whole and seen, then `now`. The map that the page cannot give (it failed, declined, or was asked a moment after it
 * failed) is `back`, with the message queued for the main menu (not the damaged disc error, whose precache never
 * returns); the network game is not touched. A Cancel by the player while the level waited is `back` with no
 * message. A Cancel of a map that was fetched ahead (map_page_download_prefetch_next) is forgotten, and the map is
 * asked for again. In every other build the answer is `now`. */
short map_page_download_level_start(
	char const *map_name);

/* While a campaign level is played: the page is asked to download the map of the next level (the game's own order,
 * a10 to d40), when it is not there, so that it is there when the player gets to it; the answer is not read until the
 * level start of that map (map_page_download_level_start), which waits for it, or goes back with the page's reason.
 * Nothing for the last level, a map that is not a campaign level's, a next map that is there, or with the setting
 * `network.map_prefetch` off. In every other build, nothing. */
void map_page_download_prefetch_next(
	char const *level_name);

/* A level whose map is coming, and that is not at a menu that can wait for it (one named at start-up, or the next
 * level of a campaign that is begun from the level that was played), is kept while the main menu loads, because the
 * menu's own load of the last level played replaces the level's name. The first keeps `map_name`, and whether it
 * may take a saved game (main_globals.allow_persistent_storage: the next level of a campaign is begun anew); the
 * second gives them back, once, in `name` (of `size` bytes) and `allow_persistent_storage`, and answers whether there
 * was one. */
void map_page_download_keep_startup_level(
	char const *map_name,
	boolean allow_persistent_storage);

boolean map_page_download_take_startup_level(
	char *name,
	long size,
	boolean *allow_persistent_storage);

#endif
