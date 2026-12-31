"""The web build's mirror (d3d8_gl.c): its 320x240 target is drawn with the screen's larger depth buffer, which D3D allows and WebGL 2 refuses, so it takes a depth buffer of its own size."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from harness import CHECK_FAILED, build, enum_with, function, mutated, read, run, structure

RENDERER = 'port/linux/src/d3d8_gl.c'

CASES = [
    'a_smaller_target_draws_with_a_depth_buffer_of_its_size',
    'that_depth_buffer_is_made_once',
    'targets_of_one_size_share_the_screen_depth',
    'the_bound_texture_stays_bound',
    'with_multisampling_the_depth_is_multisampled_at_its_size',
    'a_freed_target_takes_its_depth_buffer_with_it',
]


def generated(fault=None):
    source = read(RENDERER)
    types = '\n'.join((
        structure(read('port/linux/src/xgpu.h'), 'xgpu_render_target'),
        enum_with(source, '_render_target_plain'),
        structure(source, 'render_target_entry'),
        'struct mip_composite { unsigned long rendered_levels; unsigned int level_sources[1]; struct mip_composite *next; };',
    ))
    code = '\n'.join(function(source, name) for name in ('depth_of_size', 'bind_targets', 'render_target_delete'))
    if fault:
        code = mutated(code, *fault)
    return (('types.inc', types), ('under_test.inc', code))


@pytest.mark.parametrize('case', CASES)
def test_mirror_depth(case):
    status, output = run(build('mirror_depth', generated()), case)
    assert status == 0, output


@pytest.mark.parametrize('case, fault', [
    # the mirror is drawn with the screen's depth buffer, and WebGL 2 draws nothing
    ('a_smaller_target_draws_with_a_depth_buffer_of_its_size',
     ('depth_target = depth_of_size(color, depth_target);', ';')),
    # a target of the screen's height and another width passes as the same size
    ('a_smaller_target_draws_with_a_depth_buffer_of_its_size',
     ('color->target.gl_width == depth->gl_width && ', '')),
    # a new depth texture at every draw
    ('that_depth_buffer_is_made_once', ('if (!own->texture)', 'if (1)')),
    # the draw's texture unit is left with the depth buffer bound
    ('the_bound_texture_stays_bound', ('glBindTexture(GL_TEXTURE_2D, (GLuint)previous_texture);', ';')),
    # every change of the screen's size leaves a depth buffer behind
    ('a_freed_target_takes_its_depth_buffer_with_it', ('glDeleteTextures(1, &entry->own_depth.texture);', ';')),
    ('a_freed_target_takes_its_depth_buffer_with_it', ('glDeleteRenderbuffers(1, &entry->own_depth.multisample);', ';')),
])
def test_negative_control(case, fault):
    status, output = run(build('mirror_depth', generated(fault=fault)), case)
    assert status == CHECK_FAILED, output
