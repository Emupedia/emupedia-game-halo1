/*
WEB_MAP_DOWNLOAD.H

The request for a map of the web build: the game asks the page to download a
stock map whose file is not in the browser's storage, and learns from words of
its own memory how that goes (web_map_download.c). The page's side is
Module.haloMapDownload(name, report), which web_map_download_library.js calls
(wasm/web/map-download-game.js is the Emupedia page's). The game thread never
waits for the page: the call is an asynchronous proxy and the answer is read
when the game next asks. One request is out at a time; a request for another
map replaces it, and the answer of the replaced one is ignored.

A request's words (the library writes them, the game reads them, and the
library's own test reads this file): the generation of the request, written by
the game before the call; the state, written by the page after the message.
*/

#ifndef WEB_MAP_DOWNLOAD_H
#define WEB_MAP_DOWNLOAD_H

/* the state of the request for a map */
enum
{
	/* no request, or the game has taken the answer */
	_web_map_download_none = 0,
	/* the page was asked and has not answered */
	_web_map_download_asked = 1,
	/* the page is downloading it */
	_web_map_download_fetching = 2,
	/* the file is whole, under its name, in the storage */
	_web_map_download_done = 3,
	/* it could not be downloaded; the page's reason is the message */
	_web_map_download_failed = 4,
	/* the page does not download this map (no handler, no manifest, not in
	it): the game goes on as if there were no page to ask */
	_web_map_download_declined = 5,
	/* the player pressed Cancel on the page: not a failure, and no reason to tell; the game goes on as if it had not
	asked (a level that waits goes back to the menu, a map that was asked for ahead is forgotten), and asks again when
	the map is wanted */
	_web_map_download_cancelled = 6,
};

/* the request's words: word 0 the generation, word 1 the state, then the
reason as UTF-8 text at a byte offset */
#define WEB_MAP_DOWNLOAD_MESSAGE_OFFSET 8
#define WEB_MAP_DOWNLOAD_MESSAGE_BYTES 192
/* the longest level name, with its end */
#define WEB_MAP_DOWNLOAD_NAME_BYTES 128

/* how long after a failure the same map is not asked for again, in
milliseconds: a game that is left is not asked again by a call that is still
on its way, and a player who picks the map again a moment later is not made
to wait long */
#ifndef WEB_MAP_DOWNLOAD_QUIET_MS
#define WEB_MAP_DOWNLOAD_QUIET_MS 5000
#endif

/* asks the page to download the map named `name` (the level name as the game
has it); answers 1 when the page is asked or already has that name out, and 0
when it was not asked: the name is empty or too long, the page declined it
before, or it failed less than WEB_MAP_DOWNLOAD_QUIET_MS ago */
int web_map_download_ask(char const *name);

/* the same, for a map that the game wants for later (the next campaign level, while a level is played): the page says
so to the player ("Next level"), and may make the player wait for nothing */
int web_map_download_ask_ahead(char const *name);

/* the state of the last request when it was for `name`, else
_web_map_download_none. With _web_map_download_failed, `message` (when it is
given, and `size` is more than 0) gets the page's reason, cut to fit; in
every other case it gets an empty text */
int web_map_download_state(char const *name, char *message, unsigned long size);

/* the game has taken the answer: a done, cancelled or failed request is none again (a
failure keeps the same map from being asked for for the quiet time). A
declined one stays declined, so that the page is not asked again each time the
game asks whether it has its map */
void web_map_download_take(char const *name);

#endif
