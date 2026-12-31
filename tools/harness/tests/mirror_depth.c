/*
MIRROR_DEPTH.C (test)

The web build's targets that are smaller than the depth buffer drawn with them (d3d8_gl.c's bind_targets): the
mirror's view goes to the secondary target with the screen's depth buffer, and WebGL 2 draws into no framebuffer
whose attachments differ in size. OpenGL is a fake that keeps each texture's and renderbuffer's size; the game's
structures and functions come from test_mirror_depth.py's generated files.
*/

#include "harness.h"

#include <stdlib.h>
#include <string.h>

/* ---------- the fakes' types */

#define HALO_WEB 1
#define HALO_GLES 1
#define TRUE 1
#define FALSE 0

typedef int BOOL;
typedef int GLint;
typedef int GLsizei;
typedef unsigned int GLuint;
typedef unsigned int GLenum;

#define GL_TEXTURE_2D 0x0DE1
#define GL_TEXTURE_BINDING_2D 0x8069
#define GL_TEXTURE_MAX_LEVEL 0x813D
#define GL_RGBA8 0x8058
#define GL_DEPTH24_STENCIL8 0x88F0

#include "types.inc"

typedef struct { unsigned long Data; } D3DSurface;

static struct
{
	D3DSurface *render_target, *depth_stencil;
	unsigned long frame;
} device;

/* ---------- the fake OpenGL: what each name's storage measures */

#define NAMES 64

static struct { unsigned long width, height; int samples; GLenum format; int deleted; } textures[NAMES], renderbuffers[NAMES];
static GLuint next_texture = 1, next_renderbuffer = 1, bound_texture;
static int textures_made;

static void glGetIntegerv(GLenum name, GLint *value) { (void)name; *value = (GLint)bound_texture; }
static void glGenTextures(GLsizei count, GLuint *names) { (void)count; *names = next_texture++; textures_made++; }
static void glBindTexture(GLenum target, GLuint name) { (void)target; bound_texture = name; }
static void glTexParameteri(GLenum target, GLenum name, GLint value) { (void)target; (void)name; (void)value; }
static void glDeleteTextures(GLsizei count, const GLuint *names) { (void)count; textures[*names].deleted = 1; }
static void glDeleteRenderbuffers(GLsizei count, const GLuint *names) { (void)count; renderbuffers[*names].deleted = 1; }

static void render_target_storage(const struct xgpu_render_target *target)
{
	textures[bound_texture].width = target->gl_width;
	textures[bound_texture].height = target->gl_height;
	textures[bound_texture].format = target->format;
}

static void xgpu_gl_state_invalidate(void) { }
static void xgpu_gl_texture_deleted(unsigned int texture) { (void)texture; }

/* ---------- the fake renderer around bind_targets */

enum { _anti_aliasing_off, _anti_aliasing_msaa };
static int anti_aliasing_mode, anti_aliasing_samples;
static int anti_aliasing(void) { return anti_aliasing_mode; }

static float target_scale[2];
int target_samples = 1; /* (not static: bind_targets only writes it) */
static unsigned long render_target_write_serial;

/* the last framebuffer asked for: its attachments, and whether they were renderbuffers */
static struct { GLuint color, depth; int multisampled; } framebuffer;

static GLuint framebuffer_get(GLuint color, GLuint depth)
{
	framebuffer.color = color;
	framebuffer.depth = depth;
	framebuffer.multisampled = 0;
	return 1;
}

static GLuint multisample_framebuffer(GLuint color, struct xgpu_render_target *depth)
{
	framebuffer.color = color;
	framebuffer.depth = depth ? depth->multisample : 0;
	framebuffer.multisampled = 1;
	return 2;
}

static void state_framebuffer(GLuint name) { (void)name; }

static void render_target_multisample(struct xgpu_render_target *target, int samples)
{
	if (target->samples == samples)
		return;
	if (!target->multisample)
		target->multisample = next_renderbuffer++;
	renderbuffers[target->multisample].width = target->gl_width;
	renderbuffers[target->multisample].height = target->gl_height;
	renderbuffers[target->multisample].samples = samples;
	target->samples = samples;
}

static struct render_target_entry *entries[8];

static struct render_target_entry *render_target_get(const D3DSurface *surface)
{
	return surface ? entries[surface->Data] : NULL;
}

/* (what render_target_delete needs beside the entry) */
static int forgotten_textures[NAMES], forgotten_renderbuffers[NAMES];

static void framebuffers_forget(GLuint attachment, BOOL renderbuffer)
{
	if (renderbuffer)
		forgotten_renderbuffers[attachment] = 1;
	else
		forgotten_textures[attachment] = 1;
}

static struct render_target_entry *bucket;
static struct render_target_entry **render_target_bucket(unsigned long data) { (void)data; return &bucket; }
static struct render_target_entry **shadow_slot_table_link(float scale, long slot) { (void)scale; (void)slot; return NULL; }
static struct mip_composite *mip_composites;

#include "under_test.inc"

/* ---------- the world */

static D3DSurface surfaces[8];

static struct render_target_entry *target_new(int index, unsigned long width, unsigned long height, float scale_x,
	float scale_y, BOOL depth, BOOL screen_buffer)
{
	struct render_target_entry *entry = calloc(1, sizeof(*entry));

	surfaces[index].Data = (unsigned long)index;
	entry->target.width = width;
	entry->target.height = height;
	entry->target.depth = depth;
	entry->target.format = depth ? GL_DEPTH24_STENCIL8 : GL_RGBA8;
	entry->target.scale[0] = scale_x;
	entry->target.scale[1] = scale_y;
	entry->target.gl_width = (unsigned long)(width * scale_x + 0.5f);
	entry->target.gl_height = (unsigned long)(height * scale_y + 0.5f);
	entry->target.texture = next_texture++;
	textures[entry->target.texture].width = entry->target.gl_width;
	textures[entry->target.texture].height = entry->target.gl_height;
	entry->screen_buffer = screen_buffer;
	entries[index] = entry;
	return entry;
}

/* the screen's depth buffer of a widescreen 860x480 drawn at 1264x705 (1), with it the mirror's secondary target (2),
the back buffer (3), and a 640x480 buffer left from before the screen widened (4) */
static void world(void)
{
	float x = 1264.0f / 860.0f, y = 705.0f / 480.0f;

	target_new(1, 860, 480, x, y, TRUE, TRUE);
	target_new(2, 320, 240, x, y, FALSE, FALSE);
	target_new(3, 860, 480, x, y, FALSE, TRUE);
	target_new(4, 640, 480, 1264.0f / 860.0f, y, FALSE, FALSE);
	textures_made = 0;
}

static void draw_into(int color)
{
	BOOL has_depth = FALSE;

	device.render_target = &surfaces[color];
	device.depth_stencil = &surfaces[1];
	CHECK(bind_targets(&has_depth) && has_depth, "target %d is drawn into, with depth", color);
}

static void check_depth_fits(int color)
{
	struct render_target_entry *entry = entries[color];

	CHECK(textures[framebuffer.depth].width == entry->target.gl_width &&
		textures[framebuffer.depth].height == entry->target.gl_height,
		"target %d of %lux%lu has a depth buffer of its size (%lux%lu)", color,
		entry->target.gl_width, entry->target.gl_height,
		textures[framebuffer.depth].width, textures[framebuffer.depth].height);
	CHECK(textures[framebuffer.depth].format == GL_DEPTH24_STENCIL8, "with the screen depth buffer's format");
}

int main(int argc, char **argv)
{
	const char *case_name = argc > 1 ? argv[1] : "";

	world();
	CASE("a_smaller_target_draws_with_a_depth_buffer_of_its_size")
	{
		draw_into(2);
		CHECK(framebuffer.color == entries[2]->target.texture, "into its own picture");
		check_depth_fits(2);
		draw_into(4);
		check_depth_fits(4);
	}
	else CASE("that_depth_buffer_is_made_once")
	{
		GLuint first;

		draw_into(2);
		first = framebuffer.depth;
		draw_into(3);
		draw_into(2);
		CHECK(textures_made == 1 && framebuffer.depth == first, "one depth buffer for the target (%d made)", textures_made);
	}
	else CASE("targets_of_one_size_share_the_screen_depth")
	{
		draw_into(3);
		CHECK(framebuffer.depth == entries[1]->target.texture, "the back buffer draws with the screen's depth buffer");
		CHECK(textures_made == 0, "none is made (%d)", textures_made);
	}
	else CASE("the_bound_texture_stays_bound")
	{
		bound_texture = 7;
		draw_into(2);
		CHECK(bound_texture == 7, "the draw's texture is bound again (%u)", bound_texture);
	}
	else CASE("with_multisampling_the_depth_is_multisampled_at_its_size")
	{
		anti_aliasing_mode = _anti_aliasing_msaa;
		anti_aliasing_samples = 4;
		draw_into(2);
		CHECK(framebuffer.multisampled, "a multisampled framebuffer");
		CHECK(renderbuffers[framebuffer.depth].width == entries[2]->target.gl_width &&
			renderbuffers[framebuffer.depth].height == entries[2]->target.gl_height &&
			renderbuffers[framebuffer.depth].samples == 4,
			"the depth renderbuffer is %lux%lu with %d samples", renderbuffers[framebuffer.depth].width,
			renderbuffers[framebuffer.depth].height, renderbuffers[framebuffer.depth].samples);
	}
	else CASE("a_freed_target_takes_its_depth_buffer_with_it")
	{
		struct render_target_entry *entry = entries[2];
		GLuint depth_texture, depth_renderbuffer;

		anti_aliasing_mode = _anti_aliasing_msaa;
		anti_aliasing_samples = 4;
		draw_into(2);
		depth_renderbuffer = framebuffer.depth;
		anti_aliasing_mode = _anti_aliasing_off;
		draw_into(2);
		depth_texture = framebuffer.depth;
		bucket = entry;
		render_target_delete(entry);
		CHECK(textures[depth_texture].deleted && forgotten_textures[depth_texture], "its depth texture and framebuffers go");
		CHECK(renderbuffers[depth_renderbuffer].deleted && forgotten_renderbuffers[depth_renderbuffer],
			"and its depth renderbuffer and framebuffers");
	}
	else return 2;
	return 0;
}
