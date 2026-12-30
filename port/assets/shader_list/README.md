# Shader list

A browser compiles and links a GPU program the first time the game draws with
it, and the game waits. The web build links the programs of `web.txt` when
the menu and each map load instead (`port/linux/src/shader_list.c`,
`display.shader_list`).

Each line says what one program's GLSL is made from: the vertex shader (a hash
of its instructions in the game's table), its variant and packed attribute
mask, and the pixel shader's render settings (`struct nv2a_pixel_shader_key`,
as hex). The line ends with the maps that draw the program: `ui` is the menu,
and a program that half the maps draw is listed there, to be linked for them
all. The list holds no shader text. The loading screen's programs are not
listed: it has linked them before the list is.

A draw takes a listed program only if its two GLSL sources are the same, so a
line that no longer matches costs one link and changes nothing drawn. A line
whose key is another length is skipped.

## What it costs

Waits during a match go from seconds to a fraction of one on a first visit, but
each listed program takes a few tens of milliseconds to start (its GLSL made
and handed to the browser), so the menu and each map take about a second longer
to load (a second or two for a campaign level). That is so on a return visit
too, when the browser has the programs already and the list saves little.

## Recording it again

Do this after a change to the shader translators (`nv2a_psh.c`, `nv2a_vsh.c`)
or to `struct nv2a_pixel_shader_key`.

1. Build the web game and serve it.
2. Open it with
   `?set=HALO_SHADER_LIST_RECORD=1&set=HALO_SHADER_LIST=0`.
3. Play the maps and levels to cover (the list holds the stock multiplayer
   maps and the campaign). Each new program logs a line beginning
   `shader recipe:` in the browser's console.
4. Save the console's output, and write the list from all the saved files
   (every map it is to hold: it is written whole):

       python tools/shader_list.py console.log...
