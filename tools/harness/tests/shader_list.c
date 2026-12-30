/*
SHADER_LIST.C

The web build's shader list (port/linux/src/shader_list.c), whole, over a fake
GL: its lines, the programs it submits (never waited for) and what a draw takes
of them.
*/

#include "harness.h"
#include <stdarg.h>
#include "xgpu.h"

static GLuint next_name;
static int compiles, links, status_queries, deleted_programs, vertex_calls, fragment_calls, refuse_links;

GLuint glCreateProgram(void) { return ++next_name; }
GLuint glCreateShader(GLenum type) { return ++next_name; }
void glShaderSource(GLuint shader, int count, const char *const *strings, const int *lengths) {}
void glCompileShader(GLuint shader) { compiles++; }
void glAttachShader(GLuint program, GLuint shader) {}
void glDeleteShader(GLuint shader) {}
/* (a clock that each link moves on) */
static double now, link_takes = 100.0;
double emscripten_get_now(void) { return now; }
void glLinkProgram(GLuint program) { links++; now += link_takes; }
#define ALL 1e9
static int completion_queries, completed = 1;
void glGetProgramiv(GLuint program, GLenum what, GLint *value)
{
	/* (GL_COMPLETION_STATUS_KHR: asked without waiting) */
	if (what == 0x91B1)
	{
		completion_queries++;
		*value = completed;
		return;
	}
	status_queries++;
	*value = !refuse_links;
}
void glDeleteProgram(GLuint program) { deleted_programs++; }
static char logged[4096];

void platform_log(const char *format, ...)
{
	va_list arguments;

	va_start(arguments, format);
	vsnprintf(logged, sizeof(logged), format, arguments);
	va_end(arguments);
}

#include "under_test.inc"

/* a recipe of an unknown vertex shader, which makes no sources */
#define UNKNOWN_VERTEX 99

static char *vertex_source(const struct shader_list_recipe *recipe, unsigned long long *hash)
{
	vertex_calls++;
	if (recipe->vertex_code == UNKNOWN_VERTEX)
		return NULL;
	*hash = recipe->vertex_code + (recipe->packed_mask == 0x1f8 ? 0 : 1000);
	return strdup("vertex");
}

static char *fragment_source(const struct shader_list_recipe *recipe, unsigned long long *hash)
{
	fragment_calls++;
	*hash = recipe->key.texture_modes;
	return strdup("fragment");
}

static void recipe_make(struct shader_list_recipe *recipe, unsigned long long code, unsigned long modes)
{
	unsigned char *bytes = (unsigned char *)&recipe->key;
	unsigned long index;

	memset(recipe, 0, sizeof(*recipe));
	recipe->vertex_code = code;
	recipe->variant = SHADER_LIST_LIT | SHADER_LIST_PLASMA;
	recipe->packed_mask = 0x1f8;
	for (index = 0; index < sizeof(recipe->key); index++)
		bytes[index] = (unsigned char)(index * 37 + 11);
	recipe->key.texture_modes = modes;
}

static void line_write(FILE *file, unsigned long long code, unsigned long modes, const char *maps)
{
	struct shader_list_recipe recipe;
	char line[SHADER_LIST_LINE_SIZE];

	recipe_make(&recipe, code, modes);
	CHECK(shader_list_format(&recipe, line, sizeof(line)), "no room for a line");
	fprintf(file, "%s %s\n", line, maps);
}

/* as line_write, for the same vertex shader with another packed attribute mask */
static void line_write_masked(FILE *file, unsigned long long code, unsigned long modes, unsigned long mask)
{
	struct shader_list_recipe recipe;
	char line[SHADER_LIST_LINE_SIZE];

	recipe_make(&recipe, code, modes);
	recipe.packed_mask = mask;
	CHECK(shader_list_format(&recipe, line, sizeof(line)), "no room for a line");
	fprintf(file, "%s ui\n", line);
}

int main(int argc, char **argv)
{
	const char *case_name = argc > 1 ? argv[1] : "";
	struct shader_list_recipe recipe, read_back;
	char line[SHADER_LIST_LINE_SIZE], bad[SHADER_LIST_LINE_SIZE + 16], recorded[SHADER_LIST_LINE_SIZE + 32];
	const char *maps;
	FILE *file;
	int index;

	CASE("round_trip")
	{
		recipe_make(&recipe, 0x0123456789abcdefULL, 0x8421);
		CHECK(shader_list_format(&recipe, line, sizeof(line)), "no room for a line");
		snprintf(bad, sizeof(bad), "%s bloodgulch,ui\r\n", line);
		CHECK(shader_list_parse(bad, &read_back, &maps), "%s", bad);
		CHECK(read_back.vertex_code == recipe.vertex_code, "vertex");
		CHECK(read_back.variant == recipe.variant && read_back.packed_mask == recipe.packed_mask, "variant and mask");
		CHECK(!memcmp(&read_back.key, &recipe.key, sizeof(recipe.key)), "key");
		CHECK(!strncmp(maps, "bloodgulch,ui", 13), "maps: %s", maps);
		CHECK(!shader_list_format(&recipe, line, 40), "a line past its room");
		return 0;
	}
	CASE("bad_lines")
	{
		recipe_make(&recipe, 5, 6);
		CHECK(shader_list_format(&recipe, line, sizeof(line)), "no room for a line");
		CHECK(!shader_list_parse("", &read_back, &maps), "empty");
		CHECK(!shader_list_parse("# a comment", &read_back, &maps), "comment");
		CHECK(!shader_list_parse("0000000000000005 1 1f8", &read_back, &maps), "no key");
		CHECK(!shader_list_parse(line, &read_back, &maps), "no map");
		snprintf(bad, sizeof(bad), "%.*s ui", (int)strlen(line) - 2, line);
		CHECK(!shader_list_parse(bad, &read_back, &maps), "a key a byte short (another build's)");
		snprintf(bad, sizeof(bad), "%s00 ui", line);
		CHECK(!shader_list_parse(bad, &read_back, &maps), "a key a byte long (another build's)");
		snprintf(bad, sizeof(bad), "%.*sg ui", (int)strlen(line) - 1, line);
		CHECK(!shader_list_parse(bad, &read_back, &maps), "not a hex digit");
		return 0;
	}
	CASE("submit")
	{
		file = fopen("list.txt", "w");
		fprintf(file, "# the list\n");
		line_write(file, 1, 10, "ui");
		fprintf(file, "not a line\n");
		line_write(file, UNKNOWN_VERTEX, 10, "ui");
		line_write(file, 2, 20, "ui");
		line_write(file, 2, 20, "ui");
		line_write(file, 3, 30, "bloodgulch,sidewinder");
		line_write(file, 4, 40, "bloodgulch2");
		line_write(file, 1, 11, "ui");
		line_write_masked(file, 1, 10, 0);
		line_write(file, UNKNOWN_VERTEX, 11, "ui");
		fclose(file);
		shader_list_map("levels\\ui\\ui");
		shader_list_submit("list.txt", vertex_source, fragment_source, ALL);
		CHECK(vertex_calls == 4, "%d vertex shaders made: each once, of one with two masks twice", vertex_calls);
		CHECK(fragment_calls == 5, "%d pixel shaders made: the menu's lines with a vertex shader", fragment_calls);
		CHECK(links == 4, "%d links: the menu's, one a pair of sources", links);
		CHECK(compiles == 3 + 4, "%d compiles: each vertex shader once, a pixel shader a program", compiles);
		CHECK(status_queries == 0, "%d waits", status_queries);
		shader_list_map("levels\\test\\bloodgulch\\bloodgulch");
		shader_list_submit("list.txt", vertex_source, fragment_source, ALL);
		CHECK(links == 5, "%d links: the map's own, not another map's", links);
		shader_list_submit("list.txt", vertex_source, fragment_source, ALL);
		shader_list_map("levels/test/sidewinder/sidewinder");
		shader_list_submit("list.txt", vertex_source, fragment_source, ALL);
		CHECK(links == 5 && vertex_calls == 5, "again: %d links, %d vertex shaders made", links, vertex_calls);
		return 0;
	}
	CASE("made")
	{
		file = fopen("list.txt", "w");
		line_write(file, 1, 10, "ui");
		line_write(file, UNKNOWN_VERTEX, 10, "ui");
		fclose(file);
		recipe_make(&recipe, 1, 10);
		CHECK(!shader_list_vertex_glsl(1, recipe.variant, recipe.packed_mask), "before the list is submitted");
		shader_list_map("ui");
		shader_list_submit("list.txt", vertex_source, fragment_source, ALL);
		maps = shader_list_vertex_glsl(1, recipe.variant, recipe.packed_mask);
		CHECK(maps && !strcmp(maps, "vertex"), "the one made: %s", maps ? maps : "none");
		CHECK(!shader_list_vertex_glsl(1, 0, recipe.packed_mask), "another variant");
		CHECK(!shader_list_vertex_glsl(1, recipe.variant, 0), "another mask");
		CHECK(!shader_list_vertex_glsl(2, recipe.variant, recipe.packed_mask), "another shader");
		CHECK(!shader_list_vertex_glsl(UNKNOWN_VERTEX, recipe.variant, recipe.packed_mask), "one it cannot make");
		return 0;
	}
	CASE("take")
	{
		GLuint program;

		file = fopen("list.txt", "w");
		line_write(file, 1, 10, "ui");
		line_write(file, 2, 20, "ui");
		fclose(file);
		CHECK(!shader_list_take(7, 70), "before the list is submitted");
		shader_list_map("ui");
		shader_list_submit("list.txt", vertex_source, fragment_source, ALL);
		CHECK(!shader_list_take(1, 20), "another pixel shader's");
		program = shader_list_take(1, 10);
		CHECK(program, "the first line's");
		CHECK(!shader_list_take(1, 10), "taken twice");
		/* a program the driver would not link is dropped, for the draw to link as it would have */
		refuse_links = 1;
		CHECK(!shader_list_take(2, 20), "a failed link");
		CHECK(deleted_programs == 1, "%d deleted", deleted_programs);
		return 0;
	}
	CASE("full")
	{
		file = fopen("list.txt", "w");
		for (index = 0; index < SHADER_LIST_MAXIMUM_PROGRAMS + 3; index++)
			line_write(file, 1, 1000 + index, "ui");
		fclose(file);
		shader_list_map("ui");
		shader_list_submit("list.txt", vertex_source, fragment_source, ALL);
		CHECK(links == SHADER_LIST_MAXIMUM_PROGRAMS, "%d links", links);
		return 0;
	}
	CASE("shipped")
	{
		/* (web.txt, the list the web build ships: all of it read as this build's, within both limits) */
		static unsigned long long vertex_code[SHADER_LIST_MAXIMUM_VERTEX_SHADERS];
		static unsigned long vertex_variant[SHADER_LIST_MAXIMUM_VERTEX_SHADERS], vertex_mask[SHADER_LIST_MAXIMUM_VERTEX_SHADERS];
		char shipped[SHADER_LIST_LINE_SIZE];
		int programs = 0, vertices = 0;

		file = fopen("web.txt", "r");
		CHECK(file, "no list");
		while (fgets(shipped, sizeof(shipped), file))
		{
			if (shipped[0] == '#')
				continue;
			CHECK(shader_list_parse(shipped, &recipe, &maps), "line %d is not this build's: record the list again", programs + 2);
			programs++;
			for (index = 0; index < vertices; index++)
			{
				if (vertex_code[index] == recipe.vertex_code && vertex_variant[index] == recipe.variant &&
					vertex_mask[index] == recipe.packed_mask)
					break;
			}
			if (index == vertices)
			{
				CHECK(vertices < SHADER_LIST_MAXIMUM_VERTEX_SHADERS, "too many vertex shaders");
				vertex_code[vertices] = recipe.vertex_code;
				vertex_variant[vertices] = recipe.variant;
				vertex_mask[vertices++] = recipe.packed_mask;
			}
		}
		fclose(file);
		CHECK(programs && programs <= SHADER_LIST_MAXIMUM_PROGRAMS, "%d programs", programs);
		return 0;
	}
	CASE("direct")
	{
		/* (a level a link starts, with no menu before it: the menu's lines are every map's) */
		file = fopen("list.txt", "w");
		line_write(file, 1, 10, "ui");
		line_write(file, 2, 20, "a10");
		line_write(file, 3, 30, "b30");
		fclose(file);
		shader_list_map("levels\\a10\\a10");
		shader_list_submit("list.txt", vertex_source, fragment_source, ALL);
		CHECK(links == 2, "%d links: the level's and the menu's", links);
		return 0;
	}
	CASE("budget")
	{
		file = fopen("list.txt", "w");
		for (index = 0; index < 5; index++)
			line_write(file, 1, 10 + index, "ui");
		fclose(file);
		shader_list_continue();
		CHECK(links == 0, "%d links before any map", links);
		shader_list_map("ui");
		shader_list_submit("list.txt", vertex_source, fragment_source, 250.0);
		CHECK(links == 3, "%d links while the map loads: until its time is up", links);
		shader_list_continue();
		shader_list_continue();
		CHECK(links == 3, "%d links: not every frame", links);
		shader_list_continue();
		CHECK(links == 4, "%d links: one every third frame", links);
		for (index = 0; index < 12; index++)
			shader_list_continue();
		CHECK(links == 5, "%d links: and no more than there are", links);
		return 0;
	}
	CASE("drawn")
	{
		/* (a program a draw wanted first is the draw's to link: not linked again) */
		file = fopen("list.txt", "w");
		line_write(file, 1, 10, "ui");
		line_write(file, 2, 20, "ui");
		fclose(file);
		shader_list_map("ui");
		shader_list_submit("list.txt", vertex_source, fragment_source, 0.0);
		CHECK(links == 0, "%d links in no time", links);
		CHECK(!shader_list_take(1, 10), "not linked yet");
		for (index = 0; index < 6; index++)
			shader_list_continue();
		CHECK(links == 1, "%d links: the one no draw has linked", links);
		CHECK(shader_list_take(2, 20), "the other");
		return 0;
	}
	CASE("level")
	{
		/* a level's opening programs ("*") before its first frame, one a call, then the rest */
		file = fopen("list.txt", "w");
		line_write(file, 1, 10, "a10");
		line_write(file, 1, 11, "a10*");
		line_write(file, 1, 12, "ui*");
		line_write(file, 1, 13, "b30*");
		line_write(file, 1, 14, "ui");
		fclose(file);
		CHECK(!shader_list_starting(1), "before any map");
		shader_list_map("levels\\a10\\a10");
		shader_list_submit("list.txt", vertex_source, fragment_source, ALL);
		CHECK(links == 0, "%d links while the level loads", links);
		completed = 0;
		CHECK(shader_list_starting(1) && links == 1, "%d links: one a call", links);
		shader_list_continue();
		CHECK(links == 1, "%d links: the rest waits for the start", links);
		CHECK(shader_list_starting(1) && links == 2, "%d links: the level's and the menu's opening ones", links);
		CHECK(shader_list_starting(1) && shader_list_starting(1), "until they are linked");
		CHECK(status_queries == 0 && completion_queries > 0, "%d waits", status_queries);
		completed = 1;
		for (index = 0; index < 4 && shader_list_starting(1); index++)
			;
		CHECK(index < 4, "once linked");
		CHECK(links == 2, "%d links", links);
		for (index = 0; index < 8; index++)
			shader_list_continue();
		CHECK(links == 4, "%d links: then the rest, not another level's", links);
		return 0;
	}
	CASE("level_of_quick_links")
	{
		file = fopen("list.txt", "w");
		for (index = 0; index < 30; index++)
			line_write(file, 1, 10 + index, "a10*");
		fclose(file);
		shader_list_map("a10");
		shader_list_submit("list.txt", vertex_source, fragment_source, ALL);
		link_takes = 10.0;
		completed = 0;
		CHECK(shader_list_starting(1) && links == 10, "%d links in one call of a tenth of a second", links);
		return 0;
	}
	CASE("level_without_parallel_linking")
	{
		file = fopen("list.txt", "w");
		line_write(file, 1, 11, "a10*");
		line_write(file, 1, 12, "a10*");
		fclose(file);
		shader_list_map("a10");
		shader_list_submit("list.txt", vertex_source, fragment_source, ALL);
		for (index = 0; index < 20 && shader_list_starting(0); index++)
			CHECK(status_queries <= index + 1, "%d waits in %d calls: one a call", status_queries, index + 1);
		CHECK(index < 20 && links == 2 && status_queries == 2, "%d links, %d waits", links, status_queries);
		CHECK(completion_queries == 0, "a query the driver does not have");
		return 0;
	}
	CASE("level_that_never_links")
	{
		file = fopen("list.txt", "w");
		line_write(file, 1, 11, "a10*");
		fclose(file);
		shader_list_map("a10");
		shader_list_submit("list.txt", vertex_source, fragment_source, ALL);
		completed = 0;
		for (index = 0; index < 100000 && shader_list_starting(1); index++)
			now += 100.0;
		CHECK(index < 400, "still waiting after %d calls", index);
		return 0;
	}
	CASE("record")
	{
		recipe_make(&recipe, 7, 8);
		CHECK(shader_list_format(&recipe, line, sizeof(line)), "no room for a line");
		shader_list_map("levels\\test\\chillout\\chillout");
		shader_list_record(&recipe);
		snprintf(recorded, sizeof(recorded), "shader recipe: %s chillout", line);
		CHECK(!strcmp(logged, recorded), "%s", logged);
		return 0;
	}
	fprintf(stderr, "no case %s\n", case_name);
	return 2;
}
