"""The clickable start page (piece 0): what the PR is about, a folder tree of the
changed files, then the same files as steps. Used by build.py when config.json has `start`:

  "start": {
    "url": "https://github.com/.../pull/1",             (optional, or a list)
    "intro": [{"title": "The product", "text": ["line", "line"]}, ...],
    "folders": {"legacy": "THE OLD SYSTEM", ...},  paths relative to the tree's
                                                          root, or from the repo root
    "steps": [{"title": "The click arrives", "where": "old system", "files": [
        {"key": "ctrl", "at": [542, 546], "note": "answers the click",
         "what": "Plain sentences.", "name": "controllers/x.py"  (optional)}]}],
    "left_out": "Not shown: 12 generated files.",         (optional)
    "order": "the order I'd read them",                    (optional, when nothing runs)
    "long_name": 35                                        (optional: shorten file names over
                                                           this in a deep tree. Default 40)
  }

`key` is a key of config `files`. `at` is where a click lands (lines of the branch
version, or of the "before" version for a deleted file). `note` is the few words in the
tree, `what` the explanation under it. Sizes, NEW/DELETED, the tree itself and "piece N"
are worked out here. A changed file that is in no step is an error, unless `left_out`
says what is missing.
"""

from __future__ import annotations

import os
import pathlib
import re
import subprocess
import textwrap

FILE = "00-start-here.pwpy"
WIDTH = 78
LONG_NAME = 40  # a longer file name is shortened in the tree
IS_TEST = re.compile(r"(^|/)(tests?|__tests__)/|(^|/)test_[^/]*$|[._](test|spec|stories)\.[^/]*$|_test\.[^/]*$")


def real_path(f: dict) -> str:
    return f["path"] or f["base_path"]


def size_of(wdir: pathlib.Path, repo: pathlib.Path, key: str, f: dict) -> tuple[int, int]:
    """Added and removed lines, against the same "before" copy as the diff on the left."""
    after = repo / f["path"] if f["path"] else "/dev/null"
    out = subprocess.run(
        ["git", "diff", "--no-index", "--numstat", "--", wdir / "base" / f"{key}.pwpy", after],
        capture_output=True, text=True,
    ).stdout.split("\t")
    return (int(out[0]), int(out[1])) if len(out) > 1 and out[0] != "-" else (0, 0)


def pieces_label(key: str, f: dict, pieces: list[dict]) -> str:
    """Where the walkthrough covers a file, from the refs of the pieces."""
    kind = "refs" if f["path"] else "baseRefs"
    ns = [p["n"] for p in pieces if any(r["file"] == real_path(f) for r in p.get(kind, {}).values())]
    if not ns:
        return ""
    if len(ns) == 1:
        return f"piece {ns[0]}"
    if len(ns) > 2 and ns == list(range(ns[0], ns[-1] + 1)):
        return f"pieces {ns[0]} to {ns[-1]}"
    return "pieces " + ", ".join(map(str, ns))


def draw_tree(entries: dict[str, dict], folders: dict[str, str], errors: list[str], long_name: int = LONG_NAME) -> list[tuple[str, str | None]]:
    """(line, file key or None). Folders with a single folder inside share a line."""
    parents = {key: os.path.dirname(e["path"]) for key, e in entries.items()}
    root = os.path.commonpath(parents.values()) if all(parents.values()) else ""
    tree: dict = {}
    first_step: dict[str, int] = {}
    for key, e in entries.items():
        *dirs, name = os.path.relpath(e["path"], root or ".").split("/")
        node = tree
        for d in dirs:
            node = node.setdefault(d + "/", {})
        node[name] = key
        top = (dirs[0] + "/") if dirs else name
        first_step[top] = min(first_step.get(top, e["step"]), e["step"])

    unused = set(folders)

    def folder_note(full: str) -> str:
        for spelled in (full, f"{root}/{full}"):
            if spelled in folders:
                unused.discard(spelled)
                return folders[spelled]
        return ""

    rows: list[tuple[str, str, str | None]] = [((root or ".") + "/", "", None)]

    def walk(node: dict, prefix: str, where: str) -> None:
        # The top level follows the steps; below it, folders first, like the Explorer.
        def order(item: tuple[str, object]) -> tuple:
            name, child = item
            return (first_step[name],) if not where else (isinstance(child, str), name)

        items = sorted(node.items(), key=order)
        for i, (name, child) in enumerate(items):
            last = i == len(items) - 1
            branch, below = ("└── ", "    ") if last else ("├── ", "│   ")
            if isinstance(child, str):
                if len(name) > long_name:  # a migration, for example
                    name = f"{name[:4]}…{name[5 - long_name:]}"
                rows.append((prefix + branch + name, entries[child]["size"], child))
            else:
                full = where + name
                notes = [folder_note(full.rstrip("/"))]
                while len(child) == 1 and isinstance(next(iter(child.values())), dict):
                    ((sub, child),) = child.items()
                    name, full = name + sub, full + sub
                    notes.append(folder_note(full.rstrip("/")))
                rows.append((prefix + branch + name, ". ".join(filter(None, notes)), None))
                walk(child, prefix + below, full)
            if not where and not last:
                rows.append((prefix + below.rstrip(), "", None))

    walk(tree, "", "")
    errors += [f"start: folder note {name!r} matches no folder in the tree" for name in sorted(unused)]
    wide = max(len(left) for left, _, key in rows if key) + 1
    size_width = max(9, *(len(e["size"]) for e in entries.values()))
    lines: list[tuple[str, str | None]] = []
    for left, note, key in rows:
        if key:
            e = entries[key]
            left = f"{left:<{wide}}{note:<{size_width}} # {e['step']}. {e['note']}"
        elif note:
            left = f"{left}  # {note}"
        lines.append((left, key))
    return lines


def build(
    wdir: pathlib.Path,
    config: dict,
    repo: pathlib.Path,
    pieces: list[dict],
    sources: dict[str, list[str]],
    base_sources: dict[str, list[str]],
    changed: set[str],
    errors: list[str],
) -> dict | None:
    """Write the page and return its entry for walkthrough.json."""
    start, files = config["start"], config["files"]
    entries: dict[str, dict] = {}
    for step, s in enumerate(start["steps"], 1):
        for e in s["files"]:
            key = e["key"]
            if key not in files or key in entries:
                errors.append(f"start: {key!r} is not in files, or is in two steps")
                continue
            f = files[key]
            lines = sources[key] if f["path"] else base_sources[key]
            first, last = e["at"]
            if not 1 <= first <= last <= len(lines):
                errors.append(f"start: {key} at {first}-{last} is outside 1..{len(lines)}")
            added, removed = size_of(wdir, repo, key, f)
            if not added and not removed and f.get("base_path", f["path"]) == f["path"]:
                errors.append(f"start: {key} is in a step but didn't change")
            mark = "DELETED " if not f["path"] else "" if base_sources[key] else "NEW "
            plus = " ".join(filter(None, [f"+{added}" if added or not removed else "", f"−{removed}" if removed else ""]))
            entries[key] = {**e, "step": step, "path": real_path(f), "added": added, "removed": removed,
                            "mark": mark, "plus": plus, "size": mark + plus}
    listed = {p for key in entries for p in (files[key]["path"], files[key].get("base_path")) if p}
    if not start.get("left_out"):
        errors += [f"start: {p} changed but is in no step" for p in sorted(changed - listed)]
    if errors:
        return None

    bar = "═" * 76
    out: list[str] = []
    sections: list[dict] = []
    refs: dict[str, dict] = {}
    base_refs: dict[str, dict] = {}

    def heading(text: str) -> int:
        out.append(f"# ── {text} " + "─" * max(3, 74 - len(text)))
        return len(out) - 1

    def close(first: int, name: str) -> None:
        sections.append({"start": first, "end": len(out) - 1, "name": name})
        out.append("")

    def link(key: str) -> None:  # the next line opens this file
        first, last = entries[key]["at"]
        target = refs if files[key]["path"] else base_refs
        target[str(len(out))] = {"file": entries[key]["path"], "first": first, "last": last}

    count = f"{len(entries)} file" + ("s" if len(entries) != 1 else "")
    urls = start.get("url") or []
    out += [f"# {bar}", f"#  START HERE · what this PR does, and the {count} it changes"]
    out += [f"#  {url}" for url in ([urls] if isinstance(urls, str) else urls)]
    out += [f"# {bar}", ""]
    for block in start["intro"]:
        first = heading(block["title"])
        out += [f"#  {line}".rstrip() for line in block["text"]]
        close(first, block["title"])

    added, removed = (sum(e[k] for e in entries.values()) for k in ("added", "removed"))
    tests = sum(e["added"] for e in entries.values() if IS_TEST.search(e["path"]))
    first = heading(f"The {count}, where they live")
    out.append("#  Click a file: its changes open on the left. The numbers are the steps below.")
    out.append(f"#  +{added} −{removed} lines" + (f", and {tests} of them are tests." if tests else "."))
    if start.get("left_out"):
        out += [f"#  {line}" for line in textwrap.wrap(start["left_out"], WIDTH)]
    out.append("")
    for line, key in draw_tree(entries, start.get("folders", {}), errors, start.get("long_name", LONG_NAME)):
        if key:
            link(key)
        out.append(line)
    close(first, "The files")

    out += [f"#  Now the same files, in {start.get('order', 'the order the code runs')}:", ""]
    names = [os.path.basename(e["path"]) for e in entries.values()]
    for step, s in enumerate(start["steps"], 1):
        first = heading(f"Step {step}. {s['title']}" + (f" · {s['where']}" if s.get("where") else ""))
        for e in (entries[f["key"]] for f in s["files"]):
            base = os.path.basename(e["path"])
            parent = os.path.basename(os.path.dirname(e["path"]))
            name = e.get("name") or (f"{parent}/{base}" if names.count(base) > 1 else base)
            where = pieces_label(e["key"], files[e["key"]], pieces)
            link(e["key"])
            line = f"{name:<37} {e['mark'] or '    '}{e['plus']:<9}"
            out.append(f"{line}  # {where}" if where else line.rstrip())
            out += [f"#    {text}" for text in textwrap.wrap(e["what"], WIDTH)]
        close(first, s["title"])
    if errors:
        return None

    (wdir / FILE).write_text("\n".join(out))
    main = config["pieces"][0]["main"]  # shown on the left when the page opens
    if main not in entries or not files[main]["path"]:
        main = next((k for k in entries if files[k]["path"]), None)
    focus = main and {"file": entries[main]["path"], "first": entries[main]["at"][0], "last": entries[main]["at"][1]}
    return {
        "n": 0, "title": "Start here", "file": FILE,
        "diff": focus["file"] if focus else None, "focus": focus,
        "refs": refs, **({"baseRefs": base_refs} if base_refs else {}),
        "sections": sections, "question": None,
        "why": "What the PR does, and the files it changes.",
    }
