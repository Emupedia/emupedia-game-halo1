# Shader list

A browser compiles and links a GPU program the first time the game draws with
it, and the game waits. The web build links the programs of `web.txt` when
the menu and each map load instead (`port/linux/src/shader_list.c`,
`display.shader_list`), then a few programs a second. A level's first programs
are linked before its first frame.

Each line says what one program's GLSL is made from: the vertex shader (a hash
of its instructions in the game's table), its variant and packed attribute
mask, and the pixel shader's render settings (`struct nv2a_pixel_shader_key`,
as hex). The line ends with the maps that draw the program: `ui` is the menu,
and a program that half the maps draw is listed there, to be linked for them
all. `map*` marks one of the first programs that map draws (`ui,a10*`: a
shared one that a10 starts with). The list holds no shader text. The loading screen's programs are not
listed: it has linked them before the list is.

A draw takes a listed program only if its two GLSL sources are the same, so a
line that no longer matches costs one link and changes nothing drawn. A line
whose key is another length is skipped.

## What it costs

Stalls during play on a first visit nearly go away, but each listed program
takes about 50 ms to start (its GLSL made and handed to the browser). A level
waits a few seconds before its first frame while its first programs link. The
list starts links for up to a second while the menu loads and one every third
frame after that, so the menu and a level's first seconds can run unevenly. On
a return visit the browser has the programs already, and the list mostly costs
time.

## Recording it again

Do this after a change to the shader translators (`nv2a_psh.c`, `nv2a_vsh.c`)
or to `struct nv2a_pixel_shader_key`.

1. Build the web game and serve it.
2. Open it with
   `?set=HALO_SHADER_LIST_RECORD=1&set=HALO_SHADER_LIST=0`.
3. Play the maps and levels to cover (the list holds the stock multiplayer
   maps and the campaign). Use every weapon and vehicle, and watch the
   cutscenes: what is not drawn is not recorded. Each new program logs a line beginning
   `shader recipe:` in the browser's console.
4. Save the console's output, and write the list from all the saved files
   (every map it is to hold: it is written whole):

       python tools/shader_list.py console.log...
