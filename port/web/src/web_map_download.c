/*
WEB_MAP_DOWNLOAD.C

The game's side of the request for a map (web_map_download.h): which map was
asked of the page, in what state it is, and when it was last refused. The page
answers in the words that the request is given (web_map_download_library.js);
the game thread reads them with atomic loads whenever it asks, and never waits.
*/

#include <emscripten.h>
#include <stdint.h>
#include <string.h>

#include "web_map_download.h"

/* the request's words, as web_map_download_library.js writes them */
struct request_words
{
	int32_t generation;
	int32_t state;
	char message[WEB_MAP_DOWNLOAD_MESSAGE_BYTES];
};

/* the library (web_map_download_library.js) */
void web_js_map_download(char const *name, int32_t *words, int generation, int ahead);

static struct request_words words;
/* the map that the words are for ("" before any) */
static char current_name[WEB_MAP_DOWNLOAD_NAME_BYTES];
/* The page's call may be carried out after the game has asked for another map,
and reads the name when it is: the names of the last few requests are kept apart. */
static char asked_names[4][WEB_MAP_DOWNLOAD_NAME_BYTES];
static int32_t generation;
/* the map whose request failed last, and when it may be asked for again */
static char refused_name[WEB_MAP_DOWNLOAD_NAME_BYTES];
static double refused_until;

static int32_t state_now(void)
{
	return __atomic_load_n(&words.state, __ATOMIC_ACQUIRE);
}

static int is_current(char const *name)
{
	return name && current_name[0] && !strcmp(name, current_name);
}

static int ask_named(char const *name, int ahead)
{
	int32_t state;

	if (!name || !name[0] || strlen(name) >= WEB_MAP_DOWNLOAD_NAME_BYTES)
		return 0;
	if (is_current(name))
	{
		state = state_now();
		if (state == _web_map_download_asked || state == _web_map_download_fetching)
			return 1;
		/* (a failure is the game's to take first) */
		if (state == _web_map_download_declined || state == _web_map_download_failed)
			return 0;
	}
	if (refused_name[0] && !strcmp(name, refused_name) && emscripten_get_now() < refused_until)
		return 0;

	generation = (generation + 1) & 0x7FFFFFFF;
	if (!generation)
		generation = 1;
	strcpy(current_name, name);
	strcpy(asked_names[generation & 3], name);
	words.message[0] = '\0';
	/* (the generation first: the page's call and its answers are for the request that the word names) */
	__atomic_store_n(&words.generation, generation, __ATOMIC_RELEASE);
	__atomic_store_n(&words.state, _web_map_download_asked, __ATOMIC_RELEASE);
	web_js_map_download(asked_names[generation & 3], &words.generation, generation, ahead);
	return 1;
}

int web_map_download_ask(char const *name)
{
	return ask_named(name, 0);
}

int web_map_download_ask_ahead(char const *name)
{
	return ask_named(name, 1);
}

int web_map_download_state(char const *name, char *message, unsigned long size)
{
	int32_t state;

	if (message && size)
		message[0] = '\0';
	if (!is_current(name))
		return _web_map_download_none;
	state = state_now();
	if (state == _web_map_download_failed && message && size)
	{
		/* (the page wrote the text before the state, and may not have ended it) */
		words.message[WEB_MAP_DOWNLOAD_MESSAGE_BYTES - 1] = '\0';
		strncpy(message, words.message, size - 1);
		message[size - 1] = '\0';
	}
	return state;
}

void web_map_download_take(char const *name)
{
	int32_t state;

	if (!is_current(name))
		return;
	state = state_now();
	if (state == _web_map_download_failed)
	{
		strcpy(refused_name, name);
		refused_until = emscripten_get_now() + WEB_MAP_DOWNLOAD_QUIET_MS;
	}
	if (state == _web_map_download_done || state == _web_map_download_failed || state == _web_map_download_cancelled)
		__atomic_store_n(&words.state, _web_map_download_none, __ATOMIC_RELEASE);
}
