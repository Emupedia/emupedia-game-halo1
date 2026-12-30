/* The web build's shader list. A browser compiles and links a program at its
 * first draw while the game waits, which froze a first visit's match again and
 * again until the browser's own cache had the programs. The list
 * (port/assets/shader_list) says what each program was made from: the pixel
 * shader's key (render settings, no shader text) and which of the game's
 * vertex shaders, in which variant, and on which maps it is drawn. As a map
 * loads (the menu is one, ui) the GLSL of each of its programs is made as a
 * draw would make it, compiled and linked, and not waited for. A draw whose two
 * sources are the same takes that program; any other links as before, so an
 * out-of-date list costs its links and changes nothing drawn. */
#include "shader_list.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef HALO_WEB

typedef char shader_list_line_size_assert[
	SHADER_LIST_LINE_SIZE > 2 * sizeof(struct nv2a_pixel_shader_key) + 48 ? 1 : -1];

static struct
{
	unsigned long long vertex_hash, fragment_hash;
	/* 0: taken */
	GLuint program;
} shader_list_programs[SHADER_LIST_MAXIMUM_PROGRAMS];
static int shader_list_program_count;
static char shader_list_map_name[SHADER_LIST_MAP_NAME_SIZE];

/* the vertex shaders made so far: making one is slow (in a browser, about
20 ms: nv2a_vertex_shader_to_glsl) and compiling it too, and many programs have
the same one */
static struct shader_list_vertex
{
	unsigned long long vertex_code, hash;
	unsigned long variant, packed_mask;
	/* NULL: the game has no such vertex shader */
	char *source;
	/* 0: no program has needed it yet */
	GLuint shader;
} shader_list_vertices[SHADER_LIST_MAXIMUM_VERTEX_SHADERS];
static int shader_list_vertex_count;

static int shader_list_hex_value(char digit)
{
	if (digit >= '0' && digit <= '9')
		return digit - '0';
	if (digit >= 'a' && digit <= 'f')
		return digit - 'a' + 10;
	return -1;
}

int shader_list_format(const struct shader_list_recipe *recipe, char *line, size_t size)
{
	const unsigned char *bytes = (const unsigned char *)&recipe->key;
	size_t index;
	int length = snprintf(line, size, "%016llx %lx %lx ", recipe->vertex_code, recipe->variant, recipe->packed_mask);

	if (length < 0 || (size_t)length + 2 * sizeof(recipe->key) >= size)
		return 0;
	for (index = 0; index < sizeof(recipe->key); index++)
		snprintf(line + length + 2 * index, 3, "%02x", bytes[index]);
	return 1;
}

int shader_list_parse(const char *line, struct shader_list_recipe *recipe, const char **maps)
{
	unsigned char *bytes = (unsigned char *)&recipe->key;
	size_t index;
	int length = 0;

	if (sscanf(line, "%16llx %lx %lx %n", &recipe->vertex_code, &recipe->variant, &recipe->packed_mask, &length) != 3 ||
		!length)
		return 0;
	line += length;
	/* (a key of another length is another build's) */
	for (index = 0; index < sizeof(recipe->key); index++)
	{
		int high = shader_list_hex_value(line[2 * index]);
		int low = high < 0 ? -1 : shader_list_hex_value(line[2 * index + 1]);

		if (low < 0)
			return 0;
		bytes[index] = (unsigned char)(high * 16 + low);
	}
	line += 2 * sizeof(recipe->key);
	if (*line != ' ')
		return 0;
	*maps = line + 1;
	return 1;
}

/* whether name is one of the maps of a line */
static int shader_list_names(const char *maps, const char *name)
{
	size_t length = strlen(name);

	while (length && *maps)
	{
		size_t part = strcspn(maps, ",\r\n");

		if (part == length && !memcmp(maps, name, length))
			return 1;
		maps += part;
		maps += *maps != '\0';
	}
	return 0;
}

void shader_list_map(const char *map_path)
{
	const char *name = map_path;

	while (*map_path)
	{
		if (*map_path == '\\' || *map_path == '/')
			name = map_path + 1;
		map_path++;
	}
	snprintf(shader_list_map_name, sizeof(shader_list_map_name), "%s", name);
}

static int shader_list_find(unsigned long long vertex_hash, unsigned long long fragment_hash)
{
	int index;

	for (index = 0; index < shader_list_program_count; index++)
	{
		if (shader_list_programs[index].vertex_hash == vertex_hash &&
			shader_list_programs[index].fragment_hash == fragment_hash)
			return index;
	}
	return -1;
}

static struct shader_list_vertex *shader_list_vertex_find(unsigned long long vertex_code, unsigned long variant,
	unsigned long packed_mask)
{
	int index;

	for (index = 0; index < shader_list_vertex_count; index++)
	{
		struct shader_list_vertex *made = &shader_list_vertices[index];

		if (made->vertex_code == vertex_code && made->variant == variant && made->packed_mask == packed_mask)
			return made;
	}
	return NULL;
}

/* the recipe's vertex shader, made the first time; NULL if there is no room */
static struct shader_list_vertex *shader_list_vertex_get(const struct shader_list_recipe *recipe,
	shader_list_source_fn vertex_source)
{
	struct shader_list_vertex *made = shader_list_vertex_find(recipe->vertex_code, recipe->variant, recipe->packed_mask);

	if (made || shader_list_vertex_count == SHADER_LIST_MAXIMUM_VERTEX_SHADERS)
		return made;
	made = &shader_list_vertices[shader_list_vertex_count++];
	made->vertex_code = recipe->vertex_code;
	made->variant = recipe->variant;
	made->packed_mask = recipe->packed_mask;
	made->source = vertex_source(recipe, &made->hash);
	return made;
}

const char *shader_list_vertex_glsl(unsigned long long vertex_code, unsigned long variant, unsigned long packed_mask)
{
	const struct shader_list_vertex *made = shader_list_vertex_find(vertex_code, variant, packed_mask);

	return made ? made->source : NULL;
}

static GLuint shader_list_compile(GLenum type, const char *source)
{
	GLuint shader = glCreateShader(type);

	glShaderSource(shader, 1, &source, NULL);
	glCompileShader(shader);
	return shader;
}

/* no status is asked for: asking waits */
static GLuint shader_list_link(struct shader_list_vertex *vertex, const char *fragment_source)
{
	GLuint program = glCreateProgram();
	GLuint fragment;

	/* (the vertex shader is kept, for the programs after) */
	if (!vertex->shader)
		vertex->shader = shader_list_compile(GL_VERTEX_SHADER, vertex->source);
	glAttachShader(program, vertex->shader);
	fragment = shader_list_compile(GL_FRAGMENT_SHADER, fragment_source);
	glAttachShader(program, fragment);
	glDeleteShader(fragment);
	glLinkProgram(program);
	return program;
}

void shader_list_submit(const char *path, shader_list_source_fn vertex_source, shader_list_source_fn fragment_source)
{
	char line[SHADER_LIST_LINE_SIZE];
	FILE *file;
	int count = shader_list_program_count;

	if (!(file = fopen(path, "r")))
	{
		platform_log("shader list: cannot read %s", path);
		return;
	}
	while (shader_list_program_count < SHADER_LIST_MAXIMUM_PROGRAMS && fgets(line, sizeof(line), file))
	{
		struct shader_list_recipe recipe;
		struct shader_list_vertex *vertex;
		const char *maps;
		char *fragment;
		unsigned long long fragment_hash;

		if (!shader_list_parse(line, &recipe, &maps) || !shader_list_names(maps, shader_list_map_name))
			continue;
		vertex = shader_list_vertex_get(&recipe, vertex_source);
		if (!vertex || !vertex->source || !(fragment = fragment_source(&recipe, &fragment_hash)))
			continue;
		if (shader_list_find(vertex->hash, fragment_hash) < 0)
		{
			shader_list_programs[shader_list_program_count].vertex_hash = vertex->hash;
			shader_list_programs[shader_list_program_count].fragment_hash = fragment_hash;
			shader_list_programs[shader_list_program_count].program = shader_list_link(vertex, fragment);
			shader_list_program_count++;
		}
		free(fragment);
	}
	fclose(file);
	platform_log("shader list: %d programs linking for %s", shader_list_program_count - count, shader_list_map_name);
}

GLuint shader_list_take(unsigned long long vertex_hash, unsigned long long fragment_hash)
{
	int index = shader_list_find(vertex_hash, fragment_hash);
	GLuint program;
	GLint status = 0;

	if (index < 0 || !(program = shader_list_programs[index].program))
		return 0;
	shader_list_programs[index].program = 0;
	/* (waits here only if the link is not done yet) */
	glGetProgramiv(program, GL_LINK_STATUS, &status);
	if (!status)
	{
		glDeleteProgram(program);
		return 0;
	}
	return program;
}

void shader_list_record(const struct shader_list_recipe *recipe)
{
	char line[SHADER_LIST_LINE_SIZE];

	if (shader_list_format(recipe, line, sizeof(line)))
		platform_log("shader recipe: %s %s", line, shader_list_map_name);
}

#endif
