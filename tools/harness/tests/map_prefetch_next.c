/*
MAP_PREFETCH_NEXT.C (test)

The web build's fetch of the next campaign level's map while a level is played
(port/linux/game/map_page_download.c's map_page_download_prefetch_next). The
campaign's order (main.c's scenario_paths, which test_map_prefetch_next.py
reads from the source), the setting, the cache files' look at a map and the
web layer's request are fakes that count their calls, from
test_map_prefetch_next.py's web.inc (HALO_WEB when the build is the web's),
paths.inc and under_test.inc.
*/

#include "harness.h"
#include "web.inc"
#include "paths.inc"

/* ---------- the fakes */

#define NUMBEROF(array) (sizeof(array) / sizeof((array)[0]))

static int setting_on = 1, asks;
static char asked[256];
static char const *present, *loaded;

int config_boolean(char const *name)
{
	return !strcmp(name, "network.map_prefetch") ? setting_on : 0;
}

short main_get_solo_level_from_name(char const *name)
{
	short level;

	/* (the real function is not made for no name: the wrong answer here is what the case that gives none catches) */
	if (!name)
		return 0;
	for (level = 0; level < (short)NUMBEROF(scenario_paths); level++)
		if (!strcmp(scenario_paths[level], name))
			return level;
	return NONE;
}

char const *main_get_solo_level_name(short level)
{
	return level >= 0 && level < (short)NUMBEROF(scenario_paths) ? scenario_paths[level] : NULL;
}

boolean cache_files_precache_map_loaded(char const *map_name)
{
	return loaded && !strcmp(loaded, map_name);
}

boolean cache_files_map_file_present(char const *map_name)
{
	return present && !strcmp(present, map_name);
}

int web_map_download_ask_ahead(char const *name)
{
	asks++;
	snprintf(asked, sizeof(asked), "%s", name);
	return 1;
}

#include "under_test.inc"

static void reset(void)
{
	setting_on = 1;
	asks = 0;
	asked[0] = 0;
	present = loaded = NULL;
}

int main(int argc, char **argv)
{
	const char *case_name = argc > 1 ? argv[1] : "";
	short level;

	reset();
	CASE("each_level_asks_for_the_next")
	{
		for (level = 0; level < 9; level++)
		{
			reset();
			map_page_download_prefetch_next(scenario_paths[level]);
			CHECK(asks == 1 && !strcmp(asked, scenario_paths[level + 1]), "%s asks for %s (%d %s)", scenario_paths[level], scenario_paths[level + 1], asks, asked);
		}
	}
	else CASE("the_last_level_has_no_next")
	{
		map_page_download_prefetch_next(scenario_paths[9]);
		CHECK(asks == 0, "the last level of the campaign asks for nothing (%d)", asks);
	}
	else CASE("a_map_that_is_there_is_not_asked")
	{
		present = scenario_paths[1];
		map_page_download_prefetch_next(scenario_paths[0]);
		CHECK(asks == 0, "a next map whose file is there is not asked for");
		present = NULL;
		loaded = scenario_paths[1];
		map_page_download_prefetch_next(scenario_paths[0]);
		CHECK(asks == 0, "nor one that is loaded in a cache slot");
		loaded = NULL;
		present = scenario_paths[2];
		map_page_download_prefetch_next(scenario_paths[0]);
		CHECK(asks == 1 && !strcmp(asked, scenario_paths[1]), "a map that is there is the next level's only: the one after it is no reason not to ask (%d %s)", asks, asked);
	}
	else CASE("the_setting_off_asks_nothing")
	{
		setting_on = 0;
		map_page_download_prefetch_next(scenario_paths[0]);
		CHECK(asks == 0, "with the setting off the next map is not fetched");
	}
	else CASE("not_a_campaign_level")
	{
		map_page_download_prefetch_next("levels\\test\\bloodgulch\\bloodgulch");
		map_page_download_prefetch_next("custom_maps\\a10");
		map_page_download_prefetch_next("");
		map_page_download_prefetch_next(NULL);
		CHECK(asks == 0, "a multiplayer map, a Custom Edition map and no name have no next level (%d)", asks);
	}
	else CASE("not_web")
	{
#ifdef HALO_WEB
		CHECK(0, "this case is for the build that is not the web's");
#else
		map_page_download_prefetch_next(scenario_paths[0]);
		CHECK(asks == 0, "no page, no fetch");
#endif
	}
	else return 2;
	return 0;
}
