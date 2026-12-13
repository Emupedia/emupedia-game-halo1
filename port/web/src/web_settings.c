/*
WEB_SETTINGS.C

The setting mailbox of the web build (web_settings.h): the page reads and sets
the game's settings, and pauses a game played alone, through words of the
game's memory that the game thread looks at once for each frame it shows
(web_frame_shown, web_main.c). The game thread does what the game's own
Settings screens do, so the page never calls into the game: its files
(the browser's storage) are the game thread's.

A name is the page's to use when it is in audio, display, input or controls,
but for the window and its fullscreen, which the page has its own control of.
Whether a value is of the setting's type is checked here; whether it is in a
range is the page's (the game pins what it reads).
*/

#include <emscripten.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>

#include "web_settings.h"
#include "port_config.h"

/* the game's functions, as it declares them (game.h, game_time.c, cinematics.h,
ui_widget.h, sdl_platform.h) */
unsigned char game_time_initialized(void);
unsigned char game_in_progress(void);
unsigned char game_time_menu_scene(void);
short game_connection(void);
unsigned char cinematic_in_progress(void);
unsigned char game_time_get_paused(void);
void game_time_set_paused(unsigned char paused);
unsigned char ui_widget_port_pauses_game_time(void);
void platform_display_apply(void);

/* the connection of a game played on this machine (game.h) */
#define GAME_CONNECTION_LOCAL 0

static volatile int32_t mailbox[WEB_SETTINGS_WORDS];

/* the counter of the last request done, and whether the clock is paused by the
page's request (the player's own pause is not the page's to end) */
static int32_t last_request;
static int page_paused;

EMSCRIPTEN_KEEPALIVE volatile int32_t *web_mailbox(void)
{
	return mailbox;
}

/* ---------- names and values */

static int name_allowed(const char *name)
{
	static const char *const sections[] = { "audio.", "display.", "input.", "controls." };
	static const char *const window[] = { "display.mode", "display.fullscreen", "display.resolution", "display.window_size",
		"display.window_scale", "display.screen_width" };
	size_t index;
	int in_section = 0;

	for (index = 0; index < sizeof(sections) / sizeof(sections[0]); index++)
		if (!strncmp(name, sections[index], strlen(sections[index])))
			in_section = 1;
	for (index = 0; index < sizeof(window) / sizeof(window[0]); index++)
		if (!strcmp(name, window[index]))
			in_section = 0;
	return in_section;
}

/* the setting's type ("boolean", "integer", "real" or "string"), or 0 when there is no such setting */
static int setting_type(const char *name, char *type, size_t size)
{
	struct config_setting_info info;
	int index;

	for (index = 0; config_setting_info(index, &info); index++)
	{
		if (!strcmp(info.name, name))
		{
			strncpy(type, info.type, size - 1);
			type[size - 1] = '\0';
			return 1;
		}
	}
	return 0;
}

static size_t count_digits(const char *text)
{
	size_t count = 0;

	while (text[count] >= '0' && text[count] <= '9')
		count++;
	return count;
}

/* -digits, up to 18 of them: what the settings file reads as an integer */
static int value_is_integer(const char *value)
{
	size_t digits;

	if (*value == '-')
		value++;
	digits = count_digits(value);
	return digits >= 1 && digits <= 18 && !value[digits];
}

/* -digits, or -digits.digits (TOML's own reals), of at most 24 characters */
static int value_is_real(const char *value)
{
	size_t digits;

	if (strlen(value) > 24)
		return 0;
	if (*value == '-')
		value++;
	digits = count_digits(value);
	if (!digits)
		return 0;
	value += digits;
	if (*value == '.')
	{
		value++;
		digits = count_digits(value);
		if (!digits)
			return 0;
		value += digits;
	}
	return !*value;
}

/* UTF-8 as RFC 3629 has it (no overlong forms, no surrogates, nothing above U+10FFFF), and no byte below 0x20:
what config.toml can be given as a string, since config_write writes the bytes as they are */
static int value_is_text(const char *value)
{
	const unsigned char *byte = (const unsigned char *)value;

	while (*byte)
	{
		unsigned long code, minimum;
		int extra;

		if (*byte < 0x20)
			return 0;
		if (*byte < 0x80)
		{
			byte++;
			continue;
		}
		if (*byte >= 0xC2 && *byte <= 0xDF)
		{
			extra = 1;
			code = *byte & 0x1F;
			minimum = 0x80;
		}
		else if (*byte >= 0xE0 && *byte <= 0xEF)
		{
			extra = 2;
			code = *byte & 0x0F;
			minimum = 0x800;
		}
		else if (*byte >= 0xF0 && *byte <= 0xF4)
		{
			extra = 3;
			code = *byte & 0x07;
			minimum = 0x10000;
		}
		else
			return 0;
		for (byte++; extra > 0; extra--, byte++)
		{
			if ((*byte & 0xC0) != 0x80)
				return 0;
			code = (code << 6) | (*byte & 0x3F);
		}
		if (code < minimum || code > 0x10FFFF || (code >= 0xD800 && code <= 0xDFFF))
			return 0;
	}
	return 1;
}

static int value_fits(const char *type, const char *value)
{
	if (!strcmp(type, "boolean"))
		return !strcmp(value, "true") || !strcmp(value, "false");
	if (!strcmp(type, "integer"))
		return value_is_integer(value);
	if (!strcmp(type, "real"))
		return value_is_real(value);
	return value_is_text(value);
}

/* ---------- a request */

/* does the request in text ("set NAME VALUE" or "get NAME": it is changed) and answers its status; reply
gets the value the setting has afterwards, as text */
static int do_request(char *text, char *reply)
{
	char type[16];
	char *name, *value = NULL, *space;
	unsigned long before;
	int is_set, written, moved;

	space = strchr(text, ' ');
	if (!space)
		return _web_settings_no_such_setting;
	*space = '\0';
	name = space + 1;
	space = strchr(name, ' ');
	if (space)
	{
		*space = '\0';
		value = space + 1;
	}
	is_set = !strcmp(text, "set");
	if (!is_set && strcmp(text, "get"))
		return _web_settings_no_such_setting;
	if (!*name)
		return _web_settings_no_such_setting;
	if (!name_allowed(name))
		return _web_settings_not_allowed;
	if (!setting_type(name, type, sizeof(type)))
		return _web_settings_no_such_setting;
	if (!is_set)
	{
		config_text(name, reply, WEB_SETTINGS_TEXT_BYTES);
		return _web_settings_done;
	}
	if (!value || !value_fits(type, value))
		return _web_settings_bad_value;
	before = config_changes();
	written = config_write(name, value);
	moved = config_changes() != before;
	/* (a refusal that changed nothing: the value does not fit) */
	if (!written && !moved)
		return _web_settings_bad_value;
	/* (what the Settings screens do after the display's) */
	if (!strncmp(name, "display.", 8))
		platform_display_apply();
	config_text(name, reply, WEB_SETTINGS_TEXT_BYTES);
	return written ? _web_settings_done : _web_settings_not_kept;
}

static void poll_request(int32_t request)
{
	char text[WEB_SETTINGS_TEXT_BYTES], reply[WEB_SETTINGS_TEXT_BYTES];
	int status;

	/* (the page wrote the text before the counter, and may not end it with a NUL) */
	memcpy(text, (const void *)&mailbox[_web_settings_request_text], WEB_SETTINGS_TEXT_BYTES);
	text[WEB_SETTINGS_TEXT_BYTES - 1] = '\0';
	memset(reply, 0, sizeof(reply));
	status = do_request(text, reply);
	reply[WEB_SETTINGS_TEXT_BYTES - 1] = '\0';
	memcpy((void *)&mailbox[_web_settings_reply_text], reply, WEB_SETTINGS_TEXT_BYTES);
	__atomic_store_n(&mailbox[_web_settings_status], status, __ATOMIC_RELAXED);
	__atomic_store_n(&mailbox[_web_settings_changes], (int32_t)config_changes(), __ATOMIC_RELAXED);
	/* (the answer is published last: the page reads the rest once the counter is its own) */
	__atomic_store_n(&mailbox[_web_settings_reply], request, __ATOMIC_RELEASE);
	last_request = request;
}

/* ---------- the pause */

/* a level is played on this machine: not the main menu (a map that the game runs with a clock too), a network game
(however few have joined), a film or a cinematic. The clock is asked after the game has one: game_in_progress
dereferences its globals, and frames are shown before they are made. */
static int played_alone(void)
{
	return game_time_initialized() && game_in_progress() && !game_time_menu_scene() &&
		game_connection() == GAME_CONNECTION_LOCAL && !cinematic_in_progress();
}

static void poll_pause(void)
{
	int ask = __atomic_exchange_n(&mailbox[_web_settings_pause_request], _web_pause_ask_none, __ATOMIC_ACQ_REL);
	int state;

	if (!played_alone())
	{
		page_paused = 0;
		state = _web_pause_impossible;
	}
	else
	{
		if (ask == _web_pause_ask_pause && !game_time_get_paused())
		{
			game_time_set_paused(1);
			page_paused = 1;
		}
		else if (ask == _web_pause_ask_resume)
		{
			/* (only the page's own pause; a menu that pauses the clock counts its
			own opening and closing, and has the clock going when it is closed) */
			if (page_paused && game_time_get_paused() && !ui_widget_port_pauses_game_time())
				game_time_set_paused(0);
			page_paused = 0;
		}
		if (!game_time_get_paused())
		{
			/* (the player paused and resumed, or a menu closed: the page's pause is over) */
			page_paused = 0;
			state = _web_pause_running;
		}
		else
			state = page_paused ? _web_pause_by_page : _web_pause_otherwise;
	}
	__atomic_store_n(&mailbox[_web_settings_pause_state], state, __ATOMIC_RELAXED);
}

void web_settings_poll(void)
{
	int32_t request = __atomic_load_n(&mailbox[_web_settings_request], __ATOMIC_ACQUIRE);

	__atomic_store_n(&mailbox[_web_settings_changes], (int32_t)config_changes(), __ATOMIC_RELAXED);
	if (request != last_request)
		poll_request(request);
	poll_pause();
}
