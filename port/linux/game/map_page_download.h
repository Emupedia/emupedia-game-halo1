/* The look at the web page's download of a map this machine lacks
 * (map_page_download.c): where cache_files.c asks whether a stock map is there
 * (a client joining a game, and every machine of a game that is being set up),
 * it asks this as well, and a map that the page is downloading is waited for as a
 * Custom Edition map that is being downloaded from the host is. Only the web
 * build has a page to ask (port/web/src/web_map_download.h); elsewhere the
 * answer is always that there is nothing to wait for. */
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
 * the map. A failed download, a page that declines the map (OpenCE's own page has no handler) and a file that
 * is never seen end the same way: the player is told why at the main menu, with the game's own message when
 * there is no reason, and the network game is left, as for a map downloaded from the host (map_share.c). */
short map_page_download_poll(
	char const *map_name);

#endif
