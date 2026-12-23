/*
WEB_ART.C

The loader of the game's pictures, fonts and menus (web_art.h). A page can get
the program of one build and the data file of another (a cache that kept one of
them), which the id and the size tell apart.
*/

#include <stdio.h>
#include <string.h>
#include <unistd.h>

#include "web_art.h"

int web_art_load(const char *path)
{
	FILE *file = fopen(path, "rb");
	size_t size = (size_t)web_art_words * sizeof(web_art[0]);
	int loaded;

	if (!file)
		return 0;
	loaded = fread(web_art, 1, size, file) == size && fgetc(file) == EOF &&
		!memcmp(web_art, web_art_id, sizeof(web_art_id));
	fclose(file);
	unlink(path);
	return loaded;
}
