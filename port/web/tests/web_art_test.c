/*
WEB_ART_TEST.C

web_art.c's loader and the tables that tools/embed_assets.py --web-pack writes:
the files as the game finds them, a line each with a checksum, for
web_art.test.js to compare with the files of port/assets. Compiled with emcc
with the pack preloaded, as the web build has it, and two packs that are not
this program's (/other.bin, another build's, and /short.bin, cut short).
*/

#include <stdio.h>
#include <unistd.h>

#include "web_art.h"
#include "hud_hires.h"
#include "text_hires.h"
#include "menu_files.h"

/* FNV-1a */
static unsigned int checksum(const void *data, unsigned int size)
{
	const unsigned char *bytes = data;
	unsigned int hash = 2166136261u;
	unsigned int index;

	for (index = 0; index < size; index++)
		hash = (hash ^ bytes[index]) * 16777619u;
	return hash;
}

int main(void)
{
	unsigned int index;
	int loaded;

	printf("other %d\n", web_art_load("/other.bin"));
	printf("short %d\n", web_art_load("/short.bin"));
	printf("missing %d\n", web_art_load("/none.bin"));
	loaded = web_art_load("/web_art.bin");
	printf("loaded %d\n", loaded);
	printf("removed %d\n", access("/web_art.bin", F_OK) != 0);
	if (!loaded)
		return 0;
	for (index = 0; index < menu_files_embedded_count; index++)
	{
		const struct menu_file_embedded *file = &menu_files_embedded[index];

		printf("menu %s %u %08x\n", file->path, file->size, checksum(file->data, file->size));
	}
	for (index = 0; index < hud_hires_embedded_count; index++)
	{
		const struct hud_hires_embedded *texture = &hud_hires_embedded[index];

		printf("texture %u %u %08x\n", index, texture->png_size, checksum(texture->png, texture->png_size));
	}
	for (index = 0; index < text_hires_embedded_count; index++)
	{
		const struct text_hires_embedded *font = &text_hires_embedded[index];

		printf("font %s %u %08x\n", font->file, font->size, checksum(font->data, font->size));
	}
	return 0;
}
