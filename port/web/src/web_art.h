/*
WEB_ART.H

The game's pictures, fonts and menus in the web build, kept beside its program
rather than inside it (tools/embed_assets.py --web-pack): they change seldom,
so a new build leaves them as they were, and the service worker keeps the copy
it has. The data file that the page loads with the program (halo.data) has them
as one pack, and the tables that name them (hud_hires_embedded,
text_hires_embedded, menu_files_embedded) point into web_art, which
web_art_load fills from it before the game starts.
*/

#ifndef WEB_ART_H
#define WEB_ART_H

/* the pack's place in the data file */
#define WEB_ART_PATH "/web_art.bin"

/* generated with the tables: the pack's memory, its size in words, and the id
that this program's pack starts with */
extern unsigned int web_art[];
extern const unsigned long web_art_words;
extern const unsigned int web_art_id[4];

/* reads the pack at path into web_art, and removes the file (the file system
holds it in memory); 0 when it is not there, or is not this program's */
int web_art_load(const char *path);

#endif
