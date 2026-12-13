/*
WEB_SETTINGS_TEST.C

The setting mailbox of the web build (port/web/src/web_settings.c) with the
engine's functions as fakes: a table of settings, a game that is played alone
or is not, a clock that is paused or is not. Each case prints "ok <name>" or
"FAIL <name>", and the program's last line says how many failed
(port/web/tests/web_settings.test.js builds and runs it).
*/

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "web_settings.h"
#include "port_config.h"

/* ---------- the engine's functions, as fakes (the prototypes of web_settings.c) */

struct fake_setting
{
	const char *name;
	const char *type;
	char value[160];
};

static struct fake_setting settings[] = {
	{ "audio.music_volume", "real", "1.0" },
	{ "audio.effects_volume", "real", "1.0" },
	{ "display.fov", "real", "0.0" },
	{ "display.max_fps", "integer", "0" },
	{ "display.vsync", "boolean", "true" },
	{ "display.resolution_scaling", "string", "native" },
	{ "display.mode", "string", "windowed" },
	{ "display.fullscreen", "boolean", "false" },
	{ "display.resolution", "string", "1280x720" },
	{ "display.window_size", "string", "1280x960" },
	{ "display.window_scale", "real", "1.0" },
	{ "display.screen_width", "integer", "0" },
	{ "input.invert_mouse", "boolean", "false" },
	{ "input.touch_controls", "string", "auto" },
	{ "controls.jump", "string", "space" },
	{ "server.password", "string", "hunter2" },
	{ "network.port", "integer", "2302" },
};
#define SETTING_COUNT (sizeof(settings) / sizeof(settings[0]))

/* how the fake config_write behaves: 0 sets the value; 1 sets it, moves
config_changes() and fails (config.toml could not be written); 2 refuses it */
static int write_mode;
static unsigned long change_count;
static int write_count, apply_count, pause_calls;
static char last_name[160], last_value[160], order[256];
static int32_t reply_during_apply;

static int time_initialized_flag, game_in_progress_flag, menu_scene_flag, game_connection_value, cinematic_flag, paused_flag, widget_flag;
/* calls of the game's functions that need its clock, made before it has one (game_in_progress dereferences its globals) */
static int violations;
static int last_paused_argument = -1;

static struct fake_setting *find(const char *name)
{
	size_t index;

	for (index = 0; index < SETTING_COUNT; index++)
		if (!strcmp(settings[index].name, name))
			return &settings[index];
	return NULL;
}

int config_text(const char *name, char *text, size_t size)
{
	struct fake_setting *setting = find(name);

	if (!setting)
		return 0;
	snprintf(text, size, "%s", setting->value);
	return 1;
}

int config_setting_info(int index, struct config_setting_info *info)
{
	if (index < 0 || (size_t)index >= SETTING_COUNT)
		return 0;
	memset(info, 0, sizeof(*info));
	info->name = settings[index].name;
	info->type = settings[index].type;
	return 1;
}

int config_write(const char *name, const char *value)
{
	struct fake_setting *setting = find(name);

	write_count++;
	snprintf(last_name, sizeof(last_name), "%s", name);
	snprintf(last_value, sizeof(last_value), "%s", value);
	strcat(order, "w");
	if (!setting || write_mode == 2)
		return 0;
	snprintf(setting->value, sizeof(setting->value), "%s", value);
	change_count++;
	return write_mode == 0;
}

unsigned long config_changes(void)
{
	return change_count;
}

void platform_display_apply(void)
{
	apply_count++;
	strcat(order, "a");
	reply_during_apply = web_mailbox()[_web_settings_reply];
}

static int need_clock(void)
{
	if (!time_initialized_flag)
		violations++;
	return 1;
}

unsigned char game_time_initialized(void) { return (unsigned char)time_initialized_flag; }
unsigned char game_time_menu_scene(void) { return (unsigned char)menu_scene_flag; }
unsigned char game_in_progress(void) { need_clock(); return (unsigned char)game_in_progress_flag; }
short game_connection(void) { return (short)game_connection_value; }
unsigned char cinematic_in_progress(void) { return (unsigned char)cinematic_flag; }
unsigned char game_time_get_paused(void) { need_clock(); return (unsigned char)paused_flag; }
unsigned char ui_widget_port_pauses_game_time(void) { return (unsigned char)widget_flag; }

void game_time_set_paused(unsigned char paused)
{
	pause_calls++;
	last_paused_argument = paused;
	paused_flag = paused;
}

/* ---------- the page's side */

static int32_t counter;
static int failures, case_failures;

#define CHECK(condition) \
	do \
	{ \
		if (!(condition)) \
		{ \
			printf("  failed: %s (line %d)\n", #condition, __LINE__); \
			case_failures++; \
		} \
	} while (0)

static volatile int32_t *mailbox(void)
{
	return web_mailbox();
}

static char *request_area(void)
{
	return (char *)(mailbox() + _web_settings_request_text);
}

static const char *reply_text(void)
{
	return (const char *)(mailbox() + _web_settings_reply_text);
}

/* a request of any bytes (the page writes the text, then the counter) */
static int ask_bytes(const char *bytes, size_t length)
{
	memset(request_area(), 0, WEB_SETTINGS_TEXT_BYTES);
	memcpy(request_area(), bytes, length < WEB_SETTINGS_TEXT_BYTES ? length : WEB_SETTINGS_TEXT_BYTES);
	mailbox()[_web_settings_request] = ++counter;
	web_settings_poll();
	return mailbox()[_web_settings_status];
}

static int ask(const char *text)
{
	return ask_bytes(text, strlen(text));
}

static void poll_with_pause_request(int code)
{
	mailbox()[_web_settings_pause_request] = code;
	web_settings_poll();
}

/* the engine as it is when a level is played alone and the settings as they are
at the start, and the page's mark of a pause it made dropped */
static void reset(void)
{
	size_t index;
	static const char *const start[] = { "1.0", "1.0", "0.0", "0", "true", "native", "windowed", "false", "1280x720",
		"1280x960", "1.0", "0", "false", "auto", "space", "hunter2", "2302" };

	time_initialized_flag = 1;
	game_in_progress_flag = 0;
	web_settings_poll();
	violations = 0;
	for (index = 0; index < SETTING_COUNT; index++)
		snprintf(settings[index].value, sizeof(settings[index].value), "%s", start[index]);
	write_mode = 0;
	write_count = apply_count = pause_calls = 0;
	last_name[0] = last_value[0] = order[0] = '\0';
	last_paused_argument = -1;
	reply_during_apply = -1;
	game_in_progress_flag = 1;
	game_connection_value = 0;
	cinematic_flag = paused_flag = widget_flag = menu_scene_flag = 0;
}

/* ---------- the cases */

static void set_done(void)
{
	reset();
	CHECK(ask("set audio.music_volume 0.5") == _web_settings_done);
	CHECK(mailbox()[_web_settings_reply] == counter);
	CHECK(write_count == 1 && !strcmp(last_name, "audio.music_volume") && !strcmp(last_value, "0.5"));
	CHECK(!strcmp(reply_text(), "0.5"));
	CHECK(mailbox()[_web_settings_changes] == (int32_t)change_count);
}

static void get_done(void)
{
	reset();
	CHECK(ask("get display.fov") == _web_settings_done);
	CHECK(!strcmp(reply_text(), "0.0"));
	CHECK(write_count == 0);
	CHECK(mailbox()[_web_settings_reply] == counter);
}

static void no_such_setting(void)
{
	reset();
	CHECK(ask("get audio.nothing") == _web_settings_no_such_setting);
	CHECK(ask("set audio.nothing 1") == _web_settings_no_such_setting);
	CHECK(ask("shut up") == _web_settings_no_such_setting);
	CHECK(ask("get") == _web_settings_no_such_setting);
	CHECK(ask("get ") == _web_settings_no_such_setting);
	CHECK(ask("set") == _web_settings_no_such_setting);
	CHECK(ask("") == _web_settings_no_such_setting);
	CHECK(write_count == 0);
}

static void not_allowed(void)
{
	static const char *const names[] = { "display.mode", "display.fullscreen", "display.resolution", "display.window_size",
		"display.window_scale", "display.screen_width", "server.password", "network.port", "foo.bar", "debug.exit_after" };
	static const char *const verbs[] = { "get", "set" };
	size_t name, verb;
	char text[128];

	reset();
	for (name = 0; name < sizeof(names) / sizeof(names[0]); name++)
		for (verb = 0; verb < 2; verb++)
		{
			snprintf(text, sizeof(text), "%s %s 1", verbs[verb], names[name]);
			if (ask(text) != _web_settings_not_allowed)
			{
				printf("  not refused: %s\n", text);
				case_failures++;
			}
		}
	CHECK(write_count == 0);
	CHECK(!strcmp(find("server.password")->value, "hunter2"));
}

static void bad_value(void)
{
	static const char *const bad[] = { "set display.max_fps abc", "set display.max_fps 12.5", "set display.max_fps ",
		"set display.fov", "set audio.music_volume x", "set audio.music_volume 1e5", "set display.vsync maybe",
		"set input.touch_controls a\001b", "set display.max_fps 1234567890123456789", "set audio.music_volume -",
		"set audio.music_volume .5", "set audio.music_volume 1.", "set display.vsync TRUE", "set display.max_fps --1" };
	static const char *const good[] = { "set display.max_fps -1", "set display.max_fps 0", "set display.max_fps 144",
		"set display.vsync true", "set display.vsync false", "set audio.music_volume -0.25", "set display.fov 0",
		"set display.fov 100", "set display.resolution_scaling native", "set input.touch_controls on" };
	size_t index;

	reset();
	for (index = 0; index < sizeof(bad) / sizeof(bad[0]); index++)
		if (ask(bad[index]) != _web_settings_bad_value)
		{
			printf("  not refused as a bad value: %s\n", bad[index]);
			case_failures++;
		}
	CHECK(write_count == 0);
	for (index = 0; index < sizeof(good) / sizeof(good[0]); index++)
	{
		int status = ask(good[index]);

		if (status != _web_settings_done)
		{
			printf("  not accepted (status %d): %s\n", status, good[index]);
			case_failures++;
		}
	}
	CHECK(write_count == (int)(sizeof(good) / sizeof(good[0])));
}

static void display_applies(void)
{
	reset();
	CHECK(ask("set display.vsync false") == _web_settings_done);
	CHECK(apply_count == 1);
	CHECK(!strcmp(order, "wa"));
	/* (the answer is published last: while the work is done the page still sees the earlier counter) */
	CHECK(reply_during_apply == counter - 1);
	CHECK(mailbox()[_web_settings_reply] == counter);
	CHECK(ask("set audio.music_volume 1") == _web_settings_done);
	CHECK(ask("get display.vsync") == _web_settings_done);
	CHECK(apply_count == 1);
}

static void counter_once(void)
{
	reset();
	CHECK(ask("set audio.music_volume 0.4") == _web_settings_done);
	CHECK(write_count == 1);
	web_settings_poll();
	web_settings_poll();
	CHECK(write_count == 1);
	CHECK(ask("set audio.music_volume 0.4") == _web_settings_done);
	CHECK(write_count == 2);
	CHECK(mailbox()[_web_settings_reply] == counter);
}

static void bounds(void)
{
	char bytes[WEB_SETTINGS_TEXT_BYTES];
	char long_value[260];
	int status;

	reset();
	memset(bytes, 'a', sizeof(bytes));
	CHECK(ask_bytes(bytes, sizeof(bytes)) == _web_settings_no_such_setting);
	CHECK(reply_text()[WEB_SETTINGS_TEXT_BYTES - 1] == '\0');
	/* (a request that fills the whole area: its string is cut at the last byte, which is a NUL) */
	snprintf(long_value, sizeof(long_value), "set input.touch_controls ");
	memset(long_value + strlen(long_value), 'x', 200);
	long_value[25 + 200] = '\0';
	status = ask(long_value);
	CHECK(status == _web_settings_done || status == _web_settings_bad_value);
	CHECK(strlen(last_value) <= WEB_SETTINGS_TEXT_BYTES - 1);
	CHECK(reply_text()[WEB_SETTINGS_TEXT_BYTES - 1] == '\0');
	/* (a value longer than the reply's area is cut, and the answer ends in a NUL) */
	memset(find("input.touch_controls")->value, 'y', 150);
	find("input.touch_controls")->value[150] = '\0';
	CHECK(ask("get input.touch_controls") == _web_settings_done);
	CHECK(strlen(reply_text()) == WEB_SETTINGS_TEXT_BYTES - 1);
	CHECK(reply_text()[WEB_SETTINGS_TEXT_BYTES - 1] == '\0');
	/* (the words between the pause words and the request's text are the page's and the game's to leave alone) */
	CHECK(mailbox()[6] == 0 && mailbox()[7] == 0);
}

static void not_kept(void)
{
	reset();
	write_mode = 1;
	CHECK(ask("set audio.music_volume 0.3") == _web_settings_not_kept);
	CHECK(!strcmp(find("audio.music_volume")->value, "0.3"));
	write_mode = 2;
	CHECK(ask("set audio.music_volume 0.2") == _web_settings_bad_value);
	CHECK(!strcmp(find("audio.music_volume")->value, "0.3"));
}

static void pause_alone(void)
{
	reset();
	game_in_progress_flag = 0;
	poll_with_pause_request(_web_pause_ask_pause);
	CHECK(mailbox()[_web_settings_pause_state] == _web_pause_impossible && pause_calls == 0);
	game_in_progress_flag = 1;
	game_connection_value = 1;
	poll_with_pause_request(_web_pause_ask_pause);
	CHECK(mailbox()[_web_settings_pause_state] == _web_pause_impossible && pause_calls == 0);
	game_connection_value = 2;
	poll_with_pause_request(_web_pause_ask_pause);
	CHECK(mailbox()[_web_settings_pause_state] == _web_pause_impossible && pause_calls == 0);
	game_connection_value = 3;
	poll_with_pause_request(_web_pause_ask_pause);
	CHECK(mailbox()[_web_settings_pause_state] == _web_pause_impossible && pause_calls == 0);
	game_connection_value = 0;
	cinematic_flag = 1;
	poll_with_pause_request(_web_pause_ask_pause);
	CHECK(mailbox()[_web_settings_pause_state] == _web_pause_impossible && pause_calls == 0);
	cinematic_flag = 0;
	poll_with_pause_request(_web_pause_ask_pause);
	CHECK(mailbox()[_web_settings_pause_state] == _web_pause_by_page);
	CHECK(pause_calls == 1 && last_paused_argument == 1 && paused_flag == 1);
}

static void pause_not_the_players(void)
{
	reset();
	paused_flag = 1;
	poll_with_pause_request(_web_pause_ask_pause);
	CHECK(mailbox()[_web_settings_pause_state] == _web_pause_otherwise && pause_calls == 0);
	poll_with_pause_request(_web_pause_ask_resume);
	CHECK(mailbox()[_web_settings_pause_state] == _web_pause_otherwise && pause_calls == 0 && paused_flag == 1);
	paused_flag = 0;
	/* (the page pauses, then the player pauses and resumes: the page's pause is over) */
	poll_with_pause_request(_web_pause_ask_pause);
	CHECK(mailbox()[_web_settings_pause_state] == _web_pause_by_page && pause_calls == 1);
	paused_flag = 0;
	poll_with_pause_request(_web_pause_ask_resume);
	CHECK(mailbox()[_web_settings_pause_state] == _web_pause_running && pause_calls == 1);
	/* (and the mark is gone: a pause now is the player's) */
	paused_flag = 1;
	web_settings_poll();
	CHECK(mailbox()[_web_settings_pause_state] == _web_pause_otherwise);
}

static void resume_taken_up(void)
{
	reset();
	poll_with_pause_request(_web_pause_ask_pause);
	poll_with_pause_request(_web_pause_ask_resume);
	CHECK(pause_calls == 2 && last_paused_argument == 0 && paused_flag == 0);
	CHECK(mailbox()[_web_settings_pause_state] == _web_pause_running);
	/* (a menu that pauses the clock is open: the page does not undo it, and its pause is over) */
	reset();
	poll_with_pause_request(_web_pause_ask_pause);
	widget_flag = 1;
	poll_with_pause_request(_web_pause_ask_resume);
	CHECK(pause_calls == 1 && paused_flag == 1);
	CHECK(mailbox()[_web_settings_pause_state] == _web_pause_otherwise);
	widget_flag = 0;
	poll_with_pause_request(_web_pause_ask_resume);
	CHECK(pause_calls == 1 && paused_flag == 1);
	CHECK(mailbox()[_web_settings_pause_state] == _web_pause_otherwise);
	/* (taking up what the page did not pause does nothing) */
	reset();
	poll_with_pause_request(_web_pause_ask_resume);
	CHECK(pause_calls == 0);
}

static void state_each_frame(void)
{
	reset();
	web_settings_poll();
	CHECK(mailbox()[_web_settings_pause_state] == _web_pause_running);
	paused_flag = 1;
	web_settings_poll();
	CHECK(mailbox()[_web_settings_pause_state] == _web_pause_otherwise);
	paused_flag = 0;
	web_settings_poll();
	CHECK(mailbox()[_web_settings_pause_state] == _web_pause_running);
	game_in_progress_flag = 0;
	web_settings_poll();
	CHECK(mailbox()[_web_settings_pause_state] == _web_pause_impossible);
	/* (the request is taken whatever it was: the page asks once) */
	poll_with_pause_request(_web_pause_ask_pause);
	CHECK(mailbox()[_web_settings_pause_request] == 0);
	game_in_progress_flag = 1;
	poll_with_pause_request(_web_pause_ask_pause);
	CHECK(mailbox()[_web_settings_pause_request] == 0);
}

/* the first frames are shown before the game has a clock: nothing of the game's is asked then */
static void before_the_game_has_a_clock(void)
{
	reset();
	time_initialized_flag = 0;
	poll_with_pause_request(_web_pause_ask_pause);
	CHECK(mailbox()[_web_settings_pause_state] == _web_pause_impossible);
	CHECK(pause_calls == 0 && violations == 0);
	web_settings_poll();
	CHECK(violations == 0);
	/* (settings need no clock) */
	CHECK(ask("get display.fov") == _web_settings_done);
	CHECK(violations == 0);
}

/* the main menu is a map the game runs with a clock, but it is not a level that is played: nothing of it is paused */
static void not_at_the_main_menu(void)
{
	reset();
	menu_scene_flag = 1;
	poll_with_pause_request(_web_pause_ask_pause);
	CHECK(mailbox()[_web_settings_pause_state] == _web_pause_impossible);
	CHECK(pause_calls == 0);
	menu_scene_flag = 0;
	poll_with_pause_request(_web_pause_ask_pause);
	CHECK(mailbox()[_web_settings_pause_state] == _web_pause_by_page);
	/* (a level that ends in the main menu: the page's pause is over with it) */
	menu_scene_flag = 1;
	web_settings_poll();
	CHECK(mailbox()[_web_settings_pause_state] == _web_pause_impossible);
	menu_scene_flag = 0;
	web_settings_poll();
	CHECK(mailbox()[_web_settings_pause_state] == _web_pause_otherwise);
}

/* text that is not UTF-8 would be written into config.toml as it is: refused. Text that is, is a value like any other */
static void non_ascii(void)
{
	static const char *const good[] = { "set input.touch_controls \xC3\xA9", "set input.touch_controls \xE2\x82\xAC uro", "set input.touch_controls \xF0\x9F\x98\x80" };
	static const char *const bad[] = { "set input.touch_controls \xC3", "set input.touch_controls \xFF", "set input.touch_controls \xC0\x80",
		"set input.touch_controls \xED\xA0\x80", "set input.touch_controls \xF4\x90\x80\x80", "set input.touch_controls \x80",
		"set input.touch_controls a\xE2\x82", "set display.max_fps \xC3\xA9", "set audio.music_volume 1\xC2\xA0" };
	size_t index;

	reset();
	for (index = 0; index < sizeof(good) / sizeof(good[0]); index++)
		if (ask(good[index]) != _web_settings_done)
		{
			printf("  not accepted: %s\n", good[index]);
			case_failures++;
		}
	CHECK(write_count == (int)(sizeof(good) / sizeof(good[0])));
	CHECK(!strcmp(reply_text(), "\xF0\x9F\x98\x80"));
	write_count = 0;
	for (index = 0; index < sizeof(bad) / sizeof(bad[0]); index++)
		if (ask(bad[index]) != _web_settings_bad_value)
		{
			printf("  not refused: %s\n", bad[index]);
			case_failures++;
		}
	CHECK(write_count == 0);
	/* (and a value that is there is given back whole) */
	snprintf(find("input.touch_controls")->value, sizeof(find("input.touch_controls")->value), "%s", "\xC3\xA9t\xC3\xA9");
	CHECK(ask("get input.touch_controls") == _web_settings_done);
	CHECK(!strcmp(reply_text(), "\xC3\xA9t\xC3\xA9"));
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
	run("set_done", set_done);
	run("get_done", get_done);
	run("no_such_setting", no_such_setting);
	run("not_allowed", not_allowed);
	run("bad_value", bad_value);
	run("display_applies", display_applies);
	run("counter_once", counter_once);
	run("bounds", bounds);
	run("not_kept", not_kept);
	run("pause_alone", pause_alone);
	run("pause_not_the_players", pause_not_the_players);
	run("resume_taken_up", resume_taken_up);
	run("state_each_frame", state_each_frame);
	run("before_the_game_has_a_clock", before_the_game_has_a_clock);
	run("not_at_the_main_menu", not_at_the_main_menu);
	run("non_ascii", non_ascii);
	printf("done %d failed\n", failures);
	return failures ? 1 : 0;
}
