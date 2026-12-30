/* The web build's shader list: programs linked before a draw needs them, as the
 * menu and each map load and then a few a second (shader_list.c). */
#ifndef SHADER_LIST_H
#define SHADER_LIST_H

#include "xgpu.h"

enum
{
	SHADER_LIST_MAXIMUM_PROGRAMS = 1024,
	/* (the programs share few vertex shaders: about 50 for 500) */
	SHADER_LIST_MAXIMUM_VERTEX_SHADERS = 128,
	SHADER_LIST_LINE_SIZE = 2048,
	SHADER_LIST_MAP_NAME_SIZE = 32,
};

/* a recipe's vertex shader variant (nv2a_vertex_shader_to_glsl's) */
enum
{
	SHADER_LIST_LIT = 1,
	SHADER_LIST_PLASMA = 2,
};

/* what a program's GLSL is made from */
struct shader_list_recipe
{
	/* a hash of the vertex shader's instructions */
	unsigned long long vertex_code;
	unsigned long variant, packed_mask;
	struct nv2a_pixel_shader_key key;
};

/* makes one of a recipe's two GLSL sources (to be freed) and its hash; NULL if
it cannot (the game has no such vertex shader) */
typedef char *(*shader_list_source_fn)(const struct shader_list_recipe *recipe, unsigned long long *hash);

/* the recipe as a line of the list, without the maps that end it; 0 if there is
no room */
int shader_list_format(const struct shader_list_recipe *recipe, char *line, size_t size);
/* 0 if the line is not a recipe of this build's and the maps that draw it (by
name, with commas), which *maps then points to */
int shader_list_parse(const char *line, struct shader_list_recipe *recipe, const char **maps);
/* the map loading, by the game's path for it: the path's last part names it in
the list */
void shader_list_map(const char *map_path);
/* starts on the programs the list at path has for that map, and for the menu
(ui: every map takes them), that are not linked: starts their links for up to
budget_ms, without waiting for them, and leaves the rest to
shader_list_continue. A vertex shader that several have is made once, and
kept */
void shader_list_submit(const char *path, shader_list_source_fn vertex_source, shader_list_source_fn fragment_source,
	double budget_ms);
/* whether a level's first programs (marked "*" in the list) are still being
linked: called once a frame before the level's first one is drawn, it starts
a tenth of a second of links a call and then waits for them, without blocking where parallel says
the driver can be asked whether they are done */
int shader_list_starting(int parallel);
/* starts the next link of what shader_list_submit left, if any: called once a
frame, it does so every few */
void shader_list_continue(void);
/* the list's program of these two GLSL sources, the caller's from now on; 0 if
it has none */
GLuint shader_list_take(unsigned long long vertex_hash, unsigned long long fragment_hash);
/* the GLSL the list has made of a vertex shader (its code's hash, variant and
packed attribute mask), for a draw that would make the same; NULL if none */
const char *shader_list_vertex_glsl(unsigned long long vertex_code, unsigned long variant, unsigned long packed_mask);
/* logs the recipe as a line of the list (debug.shader_list_record) */
void shader_list_record(const struct shader_list_recipe *recipe);

#endif
