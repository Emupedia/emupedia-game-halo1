/*
MAIN_LEVEL_START.C (test)

The places of main.c that start a level from a name that was chosen
(main_change_map_name: the menu's Campaign, the next level of a campaign;
main_setup_connection: a map named at start-up; main_load_last_solo_map, which
the menu runs once it is up) and what each does about the level's map
(port/linux/game/map_page_download.c's map_page_download_level_start): the level
starts now, or the menu waits for the map (held, and not faded), or the game goes
back to the main menu and the level is not started. The functions are taken from
main.c; the main globals, the menu, the fade, the level loading and the answer of
the level start are fakes that count their calls, from test_main_level_start.py's
under_test.inc.
*/

#include "harness.h"

/* ---------- the fakes */

#define _error_silent 0
#define error(type, ...) ((void)0)
#define csstrncpy strncpy
#define NUMBEROF(array) (sizeof(array) / sizeof((array)[0]))
#define MIN(a, b) ((a) < (b) ? (a) : (b))
#define fopen(path, mode) ((FILE *)0)
enum { _game_connection_local = 0, _game_connection_film_playback = 3 };
enum { _map_page_download_level_start_now = 0, _map_page_download_level_start_wait, _map_page_download_level_start_back };

struct game_options
{
	char map_name[256];
	short difficulty;
};

static struct
{
	char soloplayer_map_name[256];
	boolean defer_map_change;
	boolean main_menu_scenario_loaded;
	boolean want_to_be_at_main_menu;
	boolean playback_last_recording;
	boolean load_last_solo_level;
	boolean allow_persistent_storage;
	unsigned long map_change_load_timer;
	unsigned long frame_start_milliseconds;
	long connection;
} main_globals;

static char const *scenario_paths[10] = { "levels\\a10\\a10", "levels\\a30\\a30" };
static short global_difficulty_level = 1;
static short player_spawn_count = 1;

static int start_answer, start_calls, goto_menu, menu_loads, begin_fades, precaches, new_maps, music_stops, saves, kept_calls, prefetches;
static char inhibit_log[32];
static boolean music_active = TRUE, in_progress = TRUE, kept_allows_saved_game;
static char precached[256], started_for[256], kept[256], prefetched[256];

short map_page_download_level_start(char const *map_name)
{
	start_calls++;
	snprintf(started_for, sizeof(started_for), "%s", map_name);
	return (short)start_answer;
}

void map_page_download_prefetch_next(char const *level_name)
{
	prefetches++;
	snprintf(prefetched, sizeof(prefetched), "%s", level_name);
}

void map_page_download_keep_startup_level(char const *map_name, boolean allow_persistent_storage)
{
	kept_calls++;
	kept_allows_saved_game = allow_persistent_storage;
	snprintf(kept, sizeof(kept), "%s", map_name);
}

boolean map_page_download_take_startup_level(char *name, long size, boolean *allow_persistent_storage)
{
	if (!kept[0])
		return FALSE;
	snprintf(name, (size_t)size, "%s", kept);
	*allow_persistent_storage = kept_allows_saved_game;
	kept[0] = 0;
	return TRUE;
}

void main_goto_main_menu(void) { goto_menu++; main_globals.want_to_be_at_main_menu = TRUE; }
void main_menu_load(void) { menu_loads++; main_globals.want_to_be_at_main_menu = FALSE; }
boolean ui_main_menu_music_active(void) { return music_active; }
void main_screen_shell_begin_fade(long milliseconds) { (void)milliseconds; begin_fades++; }
void ui_widgets_inhibit_processing(boolean inhibit) { size_t at = strlen(inhibit_log); inhibit_log[at] = inhibit ? 'T' : 'F'; inhibit_log[at + 1] = 0; }
void ui_widgets_set_fade_value(real value) { (void)value; }
void ui_stop_main_menu_music(void) { music_stops++; }
void main_menu_active(boolean active) { (void)active; }
boolean game_in_progress(void) { return in_progress; }
boolean game_in_editor(void) { return FALSE; }
boolean bink_playback_active(void) { return FALSE; }
short main_get_solo_level_from_name(char const *name) { (void)name; return NONE; }
void game_options_new(struct game_options *options) { memset(options, 0, sizeof(*options)); }
void game_dispose_from_old_map(void) {}
void game_precache_new_map(char *map_name, boolean blocking) { (void)blocking; precaches++; snprintf(precached, sizeof(precached), "%s", map_name); }
void game_unload(void) {}
static void main_new_map(struct game_options *options) { (void)options; new_maps++; }
void player_profile_save_last_level_played(short index) { (void)index; saves++; }

#include "under_test.inc"

static void reset(void)
{
	memset(&main_globals, 0, sizeof(main_globals));
	snprintf(main_globals.soloplayer_map_name, sizeof(main_globals.soloplayer_map_name), "levels\\a10\\a10");
	start_answer = _map_page_download_level_start_now;
	start_calls = goto_menu = menu_loads = begin_fades = precaches = new_maps = music_stops = saves = kept_calls = prefetches = 0;
	inhibit_log[0] = 0;
	music_active = TRUE;
	in_progress = TRUE;
	precached[0] = started_for[0] = kept[0] = prefetched[0] = 0;
	main_globals.defer_map_change = TRUE;
	main_globals.frame_start_milliseconds = 5000;
}

int main(int argc, char **argv)
{
	const char *case_name = argc > 1 ? argv[1] : "";

	reset();
	CASE("change_back_from_the_menu")
	{
		main_globals.main_menu_scenario_loaded = TRUE;
		start_answer = _map_page_download_level_start_back;
		main_change_map_name();
		CHECK(start_calls == 1 && !strcmp(started_for, "levels\\a10\\a10") && !main_globals.defer_map_change && goto_menu == 1, "a level whose map is not coming: the change is dropped and the game goes back to the menu (%d %d %d)", start_calls, main_globals.defer_map_change, goto_menu);
		CHECK(begin_fades == 0 && inhibit_log[0] == 0 && music_stops == 0 && main_globals.map_change_load_timer == 0, "the menu is not faded out for it, and its music goes on");
		CHECK(precaches == 0 && new_maps == 0, "and the level is not loaded: its precache ends in the damaged disc error");
	}
	else CASE("change_now_from_the_menu")
	{
		main_globals.main_menu_scenario_loaded = TRUE;
		main_change_map_name();
		CHECK(goto_menu == 0 && main_globals.defer_map_change && begin_fades == 1 && !strcmp(inhibit_log, "T") && main_globals.map_change_load_timer == 6000, "a level whose map is there: the menu fades out for it, as it did (%s)", inhibit_log);
		CHECK(precaches == 0, "and it is loaded when the fade is over, not now");
	}
	else CASE("change_wait_holds_the_menu_once")
	{
		main_globals.main_menu_scenario_loaded = TRUE;
		start_answer = _map_page_download_level_start_wait;
		main_change_map_name();
		main_change_map_name();
		main_change_map_name();
		CHECK(start_calls == 3 && !strcmp(inhibit_log, "T"), "a level whose map is coming: the menu is held, once, and the page is looked at again in each frame (%d %s)", start_calls, inhibit_log);
		CHECK(main_globals.defer_map_change && goto_menu == 0 && begin_fades == 0 && main_globals.map_change_load_timer == 0, "the change waits: no fade, no menu change");
		CHECK(precaches == 0 && new_maps == 0 && music_stops == 0, "and nothing is loaded, and the menu's music goes on");
	}
	else CASE("change_wait_from_a_level_goes_to_the_menu")
	{
		/* (the campaign's next level: ui_set_next_level begins it with main_set_map_name and takes no saved game, and no menu is up) */
		main_globals.main_menu_scenario_loaded = FALSE;
		main_globals.allow_persistent_storage = FALSE;
		start_answer = _map_page_download_level_start_wait;
		main_change_map_name();
		CHECK(goto_menu == 1 && !main_globals.defer_map_change && precaches == 0 && new_maps == 0 && begin_fades == 0, "a level changed to another whose map is coming: the game goes to the menu, where it waits, and the level that was played does not go on (%d %d)", goto_menu, main_globals.defer_map_change);
		CHECK(inhibit_log[0] == 0, "nothing is held yet: the menu is not up");
		CHECK(kept_calls == 1 && !strcmp(kept, "levels\\a10\\a10") && !kept_allows_saved_game, "the level is kept, and that it begins anew, with no saved game (%d %s %d)", kept_calls, kept, kept_allows_saved_game);
	}
	else CASE("change_wait_then_now")
	{
		main_globals.main_menu_scenario_loaded = TRUE;
		start_answer = _map_page_download_level_start_wait;
		main_change_map_name();
		start_answer = _map_page_download_level_start_now;
		main_change_map_name();
		CHECK(!strcmp(inhibit_log, "TFT") && begin_fades == 1 && main_globals.map_change_load_timer == 6000, "the map is whole: the menu is let go, and the fade holds it again, as it did (%s)", inhibit_log);
	}
	else CASE("change_wait_then_back")
	{
		main_globals.main_menu_scenario_loaded = TRUE;
		start_answer = _map_page_download_level_start_wait;
		main_change_map_name();
		start_answer = _map_page_download_level_start_back;
		main_change_map_name();
		CHECK(!strcmp(inhibit_log, "TF") && goto_menu == 1 && !main_globals.defer_map_change && begin_fades == 0, "the map is not coming after all (a failure, a decline or a Cancel): the menu is let go and the game goes back to it (%s)", inhibit_log);
		main_change_map_name();
		CHECK(!strcmp(inhibit_log, "TF"), "and it is let go once");
	}
	else CASE("change_from_the_menu_after_the_fade")
	{
		main_globals.main_menu_scenario_loaded = TRUE;
		main_globals.map_change_load_timer = 5000;
		main_change_map_name();
		CHECK(precaches == 1 && new_maps == 1 && music_stops == 1 && main_globals.map_change_load_timer == 0, "the fade is over: the level is loaded (%d %d)", precaches, new_maps);
		CHECK(prefetches == 1 && !strcmp(prefetched, "levels\\a10\\a10"), "and the map of the level after it is asked for (%d %s)", prefetches, prefetched);
	}
	else CASE("change_checked_before_the_fade_only")
	{
		main_globals.main_menu_scenario_loaded = TRUE;
		main_globals.map_change_load_timer = 5600;
		main_change_map_name();
		CHECK(start_calls == 0, "once the fade is running, the map is not looked for again each frame (%d)", start_calls);
	}
	else CASE("change_now_from_a_level")
	{
		main_globals.main_menu_scenario_loaded = FALSE;
		main_change_map_name();
		CHECK(goto_menu == 0 && precaches == 1 && !strcmp(precached, "levels\\a10\\a10") && new_maps == 1 && saves == 1, "a level changed to another that is there: loaded, as it was (%d %d)", precaches, new_maps);
		CHECK(prefetches == 1 && !strcmp(prefetched, "levels\\a10\\a10"), "and the map of the level after it is asked for, from the level that was loaded (%d %s)", prefetches, prefetched);
	}
	else CASE("change_back_from_a_level")
	{
		main_globals.main_menu_scenario_loaded = FALSE;
		start_answer = _map_page_download_level_start_back;
		main_change_map_name();
		CHECK(goto_menu == 1 && precaches == 0 && new_maps == 0 && !main_globals.defer_map_change, "the next level of a campaign whose map is not coming: back to the menu, not loaded");
		CHECK(prefetches == 0, "and nothing is fetched ahead of a level that did not start");
	}
	else CASE("setup_back")
	{
		main_globals.soloplayer_map_name[0] = 'x';
		start_answer = _map_page_download_level_start_back;
		main_setup_connection();
		CHECK(menu_loads == 1 && precaches == 0 && new_maps == 0 && kept_calls == 0 && prefetches == 0, "a map named at start-up that is not coming: the main menu loads, the level does not, and nothing is kept or fetched (%d %d %d %d)", menu_loads, precaches, new_maps, kept_calls);
	}
	else CASE("setup_wait")
	{
		main_globals.allow_persistent_storage = TRUE;
		start_answer = _map_page_download_level_start_wait;
		main_setup_connection();
		CHECK(menu_loads == 1 && precaches == 0 && new_maps == 0, "a map named at start-up that is coming: the main menu loads, the level does not (%d %d %d)", menu_loads, precaches, new_maps);
		CHECK(kept_calls == 1 && !strcmp(kept, "levels\\a10\\a10") && kept_allows_saved_game, "and the name is kept, because the menu's load of the last level replaces it, with the saved game that the level may take");
	}
	else CASE("setup_now")
	{
		main_setup_connection();
		CHECK(menu_loads == 0 && precaches == 1 && new_maps == 1 && kept_calls == 0 && main_globals.connection == _game_connection_local, "a map named at start-up that is there: loaded, as it was");
		CHECK(prefetches == 1 && !strcmp(prefetched, "levels\\a10\\a10"), "and the map of the level after it is asked for (%d)", prefetches);
	}
	else CASE("setup_at_the_menu_or_film_asks_nothing")
	{
		main_globals.want_to_be_at_main_menu = TRUE;
		main_setup_connection();
		CHECK(start_calls == 0 && menu_loads == 1, "a start that wants the menu does not look for a map");
		reset();
		main_globals.playback_last_recording = TRUE;
		start_answer = _map_page_download_level_start_back;
		main_setup_connection();
		CHECK(start_calls == 0, "nor does a film's playback");
	}
	else CASE("the_menu_begins_the_kept_level_again")
	{
		snprintf(kept, sizeof(kept), "levels\\a50\\a50");
		kept_allows_saved_game = FALSE;
		main_globals.load_last_solo_level = TRUE;
		main_globals.defer_map_change = FALSE;
		main_globals.want_to_be_at_main_menu = FALSE;
		snprintf(main_globals.soloplayer_map_name, sizeof(main_globals.soloplayer_map_name), "levels\\b30\\b30");
		main_load_last_solo_map();
		CHECK(!strcmp(main_globals.soloplayer_map_name, "levels\\a50\\a50") && main_globals.defer_map_change && !main_globals.want_to_be_at_main_menu, "the level that was named at start-up is begun again once the menu is up: its name, and the change that main_change_map_name takes over (%s %d)", main_globals.soloplayer_map_name, main_globals.defer_map_change);
		CHECK(!main_globals.allow_persistent_storage, "and as it was begun: a level that took no saved game takes none now (main_set_map_name allows one)");
		CHECK(!main_globals.load_last_solo_level && kept[0] == 0, "and once");
		main_globals.load_last_solo_level = TRUE;
		main_load_last_solo_map();
		CHECK(!strcmp(main_globals.soloplayer_map_name, "levels\\a10\\a10") && !main_globals.defer_map_change, "the next load of the menu is the menu's own again");
	}
	else CASE("the_menu_begins_a_kept_level_that_may_take_a_saved_game")
	{
		snprintf(kept, sizeof(kept), "levels\\a50\\a50");
		kept_allows_saved_game = TRUE;
		main_globals.load_last_solo_level = TRUE;
		main_globals.allow_persistent_storage = FALSE;
		main_load_last_solo_map();
		CHECK(main_globals.allow_persistent_storage && main_globals.defer_map_change, "a level named at start-up may take a saved game, as it did");
	}
	else CASE("the_menu_without_a_kept_level_is_as_it_was")
	{
		main_globals.load_last_solo_level = TRUE;
		main_globals.defer_map_change = FALSE;
		snprintf(main_globals.soloplayer_map_name, sizeof(main_globals.soloplayer_map_name), "levels\\b30\\b30");
		main_load_last_solo_map();
		CHECK(!strcmp(main_globals.soloplayer_map_name, "levels\\a10\\a10") && !main_globals.defer_map_change && !main_globals.load_last_solo_level, "no last level played: the first of the campaign, and no change begun, as it was");
	}
	else return 2;
	return 0;
}
