/*
SCRIPTED_PLAYER.C

The automated tests' scripted player (port/linux/src/xinput_sdl.c,
debug.test_input): what it presses while a game runs, and in the menus.
*/

#include <math.h>
#include "harness.h"

typedef short SHORT;
typedef unsigned short WORD;
typedef unsigned long long Uint64;

typedef struct
{
	WORD wButtons;
	unsigned char bAnalogButtons[8];
	SHORT sThumbLX, sThumbLY, sThumbRX, sThumbRY;
} XINPUT_GAMEPAD;

#include "constants.inc"

#define TICKS_PER_SECOND 30

/* the game: playing a map, or the main menu's scene behind the menus (which
also counts as a game in progress), or neither */
boolean in_progress = TRUE, menu_scene = FALSE; /* (not static: a negative control leaves one unread) */
static long ticks;
static Uint64 milliseconds;
static const char *test_setting = "";

#define game_time_initialized() (TRUE)
#define game_in_progress() (in_progress)
#define game_time_menu_scene() (menu_scene)
#define game_time_get() (ticks)
#define SDL_GetTicks() (milliseconds)
#define config_string(name) (test_setting)
#define network_chat_keyboard_open() (FALSE)
#define network_chat_controller() (0)

/* the scripted player's state (xinput_sdl.c's) */
static int test_input_holding_action;
static double test_input_holding_action_since;
static unsigned long test_input_pressed;
static char test_input_menu[512];
static Uint64 test_input_menu_since;

#include "under_test.inc"

/* what the scripted player did over a minute of frames */
struct did
{
	int a, fire, grenade, walked, turned, anything;
};

static struct did a_minute(void)
{
	struct did did = { 0 };
	long frame;

	for (frame = 0; frame < 60 * TICKS_PER_SECOND; frame++)
	{
		XINPUT_GAMEPAD pad;
		XINPUT_GAMEPAD none;

		memset(&pad, 0, sizeof(pad));
		memset(&none, 0, sizeof(none));
		ticks = frame;
		milliseconds = (Uint64)frame * 1000 / TICKS_PER_SECOND;
		test_input_gamepad(&pad);
		did.a += pad.bAnalogButtons[XINPUT_GAMEPAD_A] != 0;
		did.fire += pad.bAnalogButtons[XINPUT_GAMEPAD_RIGHT_TRIGGER] != 0;
		did.grenade += pad.bAnalogButtons[XINPUT_GAMEPAD_LEFT_TRIGGER] != 0;
		did.walked += pad.sThumbLX != 0 || pad.sThumbLY != 0;
		did.turned += pad.sThumbRX != 0 || pad.sThumbRY != 0;
		did.anything += memcmp(&pad, &none, sizeof(pad)) != 0;
	}
	return did;
}

int main(int argc, char **argv)
{
	const char *case_name = argc > 1 ? argv[1] : "";

	CASE("plays_in_a_game")
	{
		struct did did;

		test_setting = "bot:1";
		did = a_minute();
		CHECK(did.a && did.fire && did.grenade && did.walked && did.turned,
			"the bot jumps, fires, throws, walks and turns (%d %d %d %d %d)", did.a, did.fire, did.grenade, did.walked, did.turned);
	}
	else CASE("keeps_its_hands_off_the_menus")
	{
		struct did did;

		test_setting = "bot:1";
		menu_scene = TRUE;
		did = a_minute();
		CHECK(!did.anything, "nothing is pressed or pushed in a lobby or a menu (A on %d frames, the left stick on %d)", did.a, did.walked);
	}
	else CASE("keeps_its_hands_off_with_no_game")
	{
		struct did did;

		test_setting = "bot:1";
		in_progress = FALSE;
		did = a_minute();
		CHECK(!did.anything, "nothing is pressed or pushed with no game (A on %d frames)", did.a);
	}
	else CASE("looks_only_in_a_game")
	{
		struct did did;

		test_setting = "look:1";
		did = a_minute();
		CHECK(did.turned && !did.a && !did.walked, "a looking player turns and presses nothing (%d %d %d)", did.turned, did.a, did.walked);
		menu_scene = TRUE;
		did = a_minute();
		CHECK(!did.anything, "and does not push the menus' stick (%d frames)", did.anything);
	}
	else CASE("menu_presses_still_reach_the_menus")
	{
		XINPUT_GAMEPAD pad;

		/* (debug.test_input "menu:..." is for testing the menus) */
		test_setting = "menu:a";
		menu_scene = TRUE;
		memset(&pad, 0, sizeof(pad));
		test_input_gamepad(&pad);
		CHECK(pad.bAnalogButtons[XINPUT_GAMEPAD_A] == 255, "the menu script's button is pressed (%d)", pad.bAnalogButtons[XINPUT_GAMEPAD_A]);
	}
	else CASE("forced_presses_still_reach_the_menus")
	{
		XINPUT_GAMEPAD pad;

		/* (the network test types on the on-screen keyboard) */
		test_setting = "bot:1";
		menu_scene = TRUE;
		memset(&pad, 0, sizeof(pad));
		test_input_press(1UL << HALO_CHAT_PAD_START);
		test_input_gamepad(&pad);
		CHECK(pad.wButtons == XINPUT_GAMEPAD_START, "a press the test asks for goes through (%#x)", pad.wButtons);
	}
	else return 2;
	return 0;
}
