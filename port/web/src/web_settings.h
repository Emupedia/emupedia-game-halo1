/*
WEB_SETTINGS.H

The setting mailbox: 32-bit words of the game's memory, through which the page
(wasm/web/settings-link.js) reads and sets the game's settings while it runs,
and asks for a game played alone to be paused (web_settings.c). The page finds
the words with web_mailbox and knows them by these indices: change them
together with settings-link.js (its test reads this file).

A request is a text in the request's area, a counter written after it: the
game does it once for each frame it shows, writes the answer's status and
text, and the counter of that request last. One request at a time.
*/

#ifndef WEB_SETTINGS_H
#define WEB_SETTINGS_H

#include <stdint.h>

enum
{
	/* the page's: a counter (from 1) of the requests, written after the text */
	_web_settings_request = 0,
	/* the game's: the counter of the last request it answered */
	_web_settings_reply = 1,
	/* the game's: how that request went (below) */
	_web_settings_status = 2,
	/* the game's: config_changes(), the count of settings changed (by the
	game's own Settings screens too), written every frame */
	_web_settings_changes = 3,
	/* the page's: _web_pause_ask_*, which the game takes (and clears) */
	_web_settings_pause_request = 4,
	/* the game's: _web_pause_*, every frame */
	_web_settings_pause_state = 5,
	/* (6 and 7 are not used) */
	/* the page's: "set NAME VALUE" or "get NAME", WEB_SETTINGS_TEXT_BYTES long;
	the game's: the value the setting has, as text. A request is at most
	WEB_SETTINGS_TEXT_BYTES - 1 bytes (a string value is UTF-8 and has no byte
	below 0x20); a value of more bytes than that comes back cut at that, and
	still "done": no setting that the page may use has one */
	_web_settings_request_text = 8,
	_web_settings_reply_text = 40,
	WEB_SETTINGS_TEXT_BYTES = 128,
	WEB_SETTINGS_WORDS = 72,
};

/* the status of a request (4 is the page's own: a request that was not
answered in time) */
enum
{
	_web_settings_done = 0,
	_web_settings_no_such_setting = 1,
	/* a name outside the sections the page may use */
	_web_settings_not_allowed = 2,
	/* the value is not of the setting's type, or does not fit */
	_web_settings_bad_value = 3,
	/* the setting is set, but config.toml could not be written */
	_web_settings_not_kept = 5,
};

/* what the page asks of the clock (word _web_settings_pause_request) */
enum
{
	_web_pause_ask_none = 0,
	/* the page is hidden: pause a game played alone */
	_web_pause_ask_pause = 1,
	/* the player is back: take up the pause the page made, and only that */
	_web_pause_ask_resume = 2,
};

/* the clock (word _web_settings_pause_state) */
enum
{
	_web_pause_running = 0,
	_web_pause_by_page = 1,
	/* by the player or a menu */
	_web_pause_otherwise = 2,
	/* not a game played alone (no level, a network game, a film, a cinematic) */
	_web_pause_impossible = 3,
};

/* the game thread, once for each frame it shows (web_main.c) */
void web_settings_poll(void);

/* the words: the page's _web_mailbox */
volatile int32_t *web_mailbox(void);

#endif
