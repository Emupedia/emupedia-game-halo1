/*
DIRECTOR_NO_VIEW.C (test)

The camera's perspective as a mirror asks for it (director.c's director_get_perspective). A mirror's view has
no local player, so no director: the answer is the third person, on every map, and no director is read or
written. The functions come from test_director_no_view.py's under_test.inc.
*/

#include "harness.h"

/* ---------- the fakes */

#define MAXIMUM_NUMBER_OF_LOCAL_PLAYERS 1

#undef match_assert
#define match_assert(file, line, condition) CHECK(condition, "a director outside the table was asked for")

typedef short director_perspective;
typedef void (*director_camera_update_proc)(void);

struct director
{
	real camera_change_pause;
	director_camera_update_proc camera_proc;
	director_perspective perspective;
};

static struct
{
	struct director local_players[MAXIMUM_NUMBER_OF_LOCAL_PLAYERS];
} director_globals;

static void first_person_camera_update(void)
{
}

static void following_camera_update(void)
{
}

static void scripted_camera_update(void)
{
}

static boolean custom_edition_maps;

static boolean custom_edition_cache_tags_loaded(void)
{
	return custom_edition_maps;
}

#include "under_test.inc"

int main(int argc, char **argv)
{
	const char *case_name = argc > 1 ? argv[1] : "";

	CASE("a_mirror_on_an_xbox_map")
	{
		CHECK(director_get_perspective(NONE) == _director_perspective_third_person, "the mirror sees the third person");
	}
	else CASE("a_mirror_on_a_custom_edition_map")
	{
		custom_edition_maps = TRUE;
		CHECK(director_get_perspective(NONE) == _director_perspective_third_person, "the mirror sees the third person");
	}
	else CASE("a_players_own_view")
	{
		director_globals.local_players[0].camera_proc = first_person_camera_update;
		director_globals.local_players[0].perspective = _director_perspective_scripted;
		CHECK(director_get_perspective(0) == _director_perspective_first_person, "the player's camera is read");
		CHECK(director_globals.local_players[0].perspective == _director_perspective_first_person, "and kept");
	}
	else return 2;
	return 0;
}
