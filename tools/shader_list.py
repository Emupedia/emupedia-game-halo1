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


def merge(logs):
    """The list's lines, in the order the programs were first drawn: a program the menu or half the maps draw is
    linked at the menu, any other when a map that draws it loads."""
    drawn = {}
    for log in logs:
        for recipe, name in RECORD.findall(log):
            drawn.setdefault(recipe, set()).add(name)
    maps = set().union(*drawn.values()) - {MENU} if drawn else set()
    return [f"{recipe} {MENU if MENU in names or 2 * len(names) >= len(maps) else ','.join(sorted(names))}"
            for recipe, names in drawn.items()]


def main(paths):
    lines = merge(Path(path).read_text(encoding="utf-8", errors="replace") for path in paths)
    if not lines:
        sys.exit("no 'shader recipe:' lines in the files given")
    LIST.write_text(HEADER + "".join(line + "\n" for line in lines), encoding="utf-8", newline="\n")
    print(f"{LIST}: {len(lines)} programs, {sum(line.endswith(' ' + MENU) for line in lines)} linked at the menu")


if __name__ == "__main__":
    main(sys.argv[1:])
