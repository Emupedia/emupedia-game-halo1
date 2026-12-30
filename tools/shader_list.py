"""Writes the web build's shader list from the console output of recording runs
(port/assets/shader_list/README.md):

    python tools/shader_list.py console.log...
"""
import re
import sys
from pathlib import Path

LIST = Path(__file__).resolve().parent.parent / "port" / "assets" / "shader_list" / "web.txt"
HEADER = "# The GPU programs the web build links, by map (README.md). Recorded, not written by hand.\n"
RECORD = re.compile(r"shader recipe: ([0-9a-f]{16} [0-9a-f]+ [0-9a-f]+ [0-9a-f]+) (\S+)")
MENU = "ui"
# the programs a map draws first, linked before its first frame: this many of the first recording of it
START_SIZE = 40


def merge(logs, start_size=START_SIZE):
    """The list's lines, in the order the programs were first drawn: a program the menu or half the maps draw is
    linked at the menu (ui), any other when a map that draws it loads. "map*" marks one of that map's first
    programs, which it has ready before its first frame."""
    drawn, starts, started = {}, set(), {MENU}
    for log in logs:
        first = {}
        for recipe, name in RECORD.findall(log):
            drawn.setdefault(recipe, set()).add(name)
            # (a later recording of a map goes elsewhere first: only the first says how the map starts)
            if name not in started:
                seen = first.setdefault(name, set())
                if len(seen) < start_size:
                    seen.add(recipe)
                    starts.add((recipe, name))
        started.update(first)
    maps = set().union(*drawn.values()) - {MENU} if drawn else set()
    lines = []
    for recipe, names in drawn.items():
        marked = sorted(name for name in names if (recipe, name) in starts)
        if MENU in names or 2 * len(names) >= len(maps):
            where = [MENU] + [name + "*" for name in marked]
        else:
            where = [name + ("*" if name in marked else "") for name in sorted(names)]
        lines.append(f"{recipe} {','.join(where)}")
    return lines


def main(paths):
    lines = merge(Path(path).read_text(encoding="utf-8", errors="replace") for path in paths)
    if not lines:
        sys.exit("no 'shader recipe:' lines in the files given")
    LIST.write_text(HEADER + "".join(line + "\n" for line in lines), encoding="utf-8", newline="\n")
    menu = sum(line.split(" ")[4].split(",")[0] == MENU for line in lines)
    print(f"{LIST}: {len(lines)} programs, {menu} linked at the menu, {sum('*' in line for line in lines)} at some level's start")


if __name__ == "__main__":
    main(sys.argv[1:])
