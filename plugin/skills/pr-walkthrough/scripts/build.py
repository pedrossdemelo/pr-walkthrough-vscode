"""Build a PR walkthrough for the `pr-walkthrough` extension of VS Code or Zed.

Usage: python3 build.py <walkthrough dir> [--show-refs] [--open N] [--editor vscode|zed]

Inputs in <walkthrough dir>:
- config.json: {repo, base, branch, title, big_picture?, files: {key: {path, label}},
  pieces: [{n, slug, title, main, focus: [first, last], why, question}]}
- src/NN-slug.py: pseudo-Python. A line may start with the real (branch-version)
  lines it stands for: `[240]`, `[240-244]` (the piece's `main` file) or
  `[key:93-99]` (another file). A line starting `# ──` opens a block.
  `[@69]` or `[key@69-72]` points into the "before" version instead.
- comments.json (optional, see fetch_comments.py): review comments. A src line
  `@@<comment id>` becomes the comment, the code it is about and the reply. Every
  comment must be used exactly once.
- Optional in config.json: per file `base` (its own "before" commit) and `base_path`
  (its path there, null for a new file); a deleted file has `path` null and only takes
  "before" refs.
- `start` in config.json: the clickable start page, with the folder tree of the changed
  files (format in start_page.py). Without it, the start page is 00-start-here.md, with
  how to use the tour; `big_picture`, `intro` and `commits_md` only show there.

Outputs in <walkthrough dir>: NN-slug.pwpy per piece (refs stripped, guide header
and question added), 00-start-here.pwpy or .md, base/<key>.pwpy (each file at `base`, the
left side of the diffs) and walkthrough.json (read by the extension).
The .pwpy extension maps to the extension's own language (Python highlighting,
no Python tooling), so Pyrefly and Ruff don't flag pseudo code or base copies.

Every ref is checked against the real file, and a `def`/`class` pseudo line must
name something inside its range; any error stops the build. --show-refs prints
each pseudo line next to the real lines it points to, for a read-through.
--open N opens piece N: in VS Code by asking the running extension (no vscode:// dialog), in
Zed with its `zed` command. Without --editor, a Zed terminal means Zed, anything else VS Code.
"""

from __future__ import annotations

import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import textwrap
import time

import start_page

GUESS = '(Take your best guess: wrong predictions are useful data. Or say "skip".)'
REF = re.compile(r"^\[(?:(\w+):|(\w*)@)?(\d+)(?:-(\d+))?\]")
CODE_LINES = 8  # a comment shows at most this much of the code it is about
NAMED = re.compile(r"^\s*(?:def|class)\s+(\w+)")
BAR = "═" * 76
REQUEST_FILE = pathlib.Path.home() / ".pr-walkthrough" / "request.json"
ZED_ON_MAC = "/Applications/Zed.app/Contents/MacOS/cli"
# https://github.com/pedrossdemelo/zed is Zed with walkthroughs built in. This file tells it from the official one.
ZED_APPS = [f"{apps}/Zed.app/Contents" for apps in ("/Applications", os.path.expanduser("~/Applications"))]
BUILT_IN = "Resources/pr-walkthrough.txt"


def git(repo: pathlib.Path, *args: str) -> str:
    return subprocess.run(
        ["git", *args], cwd=repo, capture_output=True, text=True, check=True
    ).stdout


def wrap(label: str, text: str) -> list[str]:
    lines = textwrap.wrap(text, 68)
    return [f"#  {label:<6}{lines[0]}"] + [f"#  {'':<6}{line}" for line in lines[1:]]


def file_id(f: dict) -> str:
    return f["path"] or f["base_path"]


def comment_block(
    c: dict, files: dict, base_sources: dict[str, list[str]]
) -> list[str]:
    """One review comment: the code it is about, the comment word for word, the reply."""

    def header(title: str) -> str:
        return f"# ── {title} " + "─" * max(3, 77 - len(title))

    def prose(text: str) -> list[str]:
        text = re.sub(r"```suggestion.*?```", "(suggests a code change)", text, flags=re.S)
        text = re.sub(r"\[([^\]]+)\]\((https?://[^)]+)\)", r"[\1]", " ".join(text.split()))
        return [f"#  {line}" for line in textwrap.wrap(text, 82, break_long_words=False)]

    code = textwrap.dedent("\n".join(c["code"])).splitlines()
    size = len(c["code"])
    key = next(
        (k for k, f in files.items() if f.get("base_path", f["path"]) == c["path"]), None
    )
    base = base_sources.get(key, [])
    found = [
        i + 1 for i in range(len(base) - size + 1) if size and base[i : i + size] == c["code"]
    ]
    first = min(found, key=lambda line: abs(line - c["first"])) if found else None
    at = first or c["first"]
    where = f"L{at}" if size < 2 else f"L{at}-{at + size - 1}"
    name = c["path"].rsplit("/", 1)[-1]
    version = "before" if first else "older version"
    out = [header(f"💬 {c['author']} wrote ({c['where']}) · {name} {where}, {version}")]
    if not any(line.strip() for line in code):
        code = ["#  (about the whole file)"]
    for i, line in enumerate(code[:CODE_LINES]):
        ref = f"[{key}@{first + i}]" if first and line.strip() else ""
        out.append(ref + line[:88])
    if len(code) > CODE_LINES:
        out.append(f"#  … {len(code) - CODE_LINES} more lines")
    out += [*prose(c["body"]), ""]
    if c.get("reply"):
        label = "your draft reply" if c.get("reply_state") == "PENDING" else "your reply"
        out += [header(f"✍️  {label}"), *prose(c["reply"]), ""]
    return out


def build_piece(
    wdir: pathlib.Path,
    config: dict,
    piece: dict,
    sources: dict[str, list[str]],
    base_sources: dict[str, list[str]],
    comments: dict[int, dict] | None,
    used: list[int],
    errors: list[str],
) -> dict:
    files = config["files"]
    total = len(config["pieces"])
    out = [
        f"# {BAR}",
        f"#  PIECE {piece['n']} of {total} · {piece['title']}".ljust(56)
        + "pseudo-Python, not real code",
        f"# {BAR}",
        *wrap("WHY", piece["why"]),
        f"# {'─' * 76}",
        "",
    ]
    refs, base_refs, sections = {}, {}, []
    src = wdir / "src" / f"{piece['n']:02}-{piece['slug']}.py"
    raws: list[str] = []
    for raw in src.read_text().rstrip("\n").splitlines():
        if comments is None or not raw.startswith("@@"):
            raws.append(raw)
        elif (cid := int(raw[2:])) in comments:
            used.append(cid)
            raws += comment_block(comments[cid], files, base_sources)
        else:
            errors.append(f"{src.name}: comment {cid} is not in comments.json")
    while raws and not raws[-1]:
        raws.pop()
    for raw in raws:
        m = REF.match(raw)
        text = raw[m.end():] if m else raw
        line_no = len(out)
        if text.startswith("# ──"):
            sections.append({"start": line_no, "name": text.strip("# ─🟢🟡").strip()})
        if m:
            before = m.group(2) is not None
            key = m.group(1) or m.group(2) or piece["main"]
            if key not in files:
                errors.append(f"{src.name}: unknown file key {key!r}")
                continue
            first, last = int(m.group(3)), int(m.group(4) or m.group(3))
            source = (base_sources if before else sources)[key]
            if not 1 <= first <= last <= len(source):
                errors.append(f"{src.name}: [{key}:{first}-{last}] outside 1..{len(source)}")
            named = NAMED.match(text)
            if named and not any(named.group(1) in s for s in source[first - 1 : last]):
                errors.append(f"{src.name}: {named.group(1)!r} not in {key} L{first}-{last}")
            target = base_refs if before else refs
            target[str(line_no)] = {"file": file_id(files[key]), "first": first, "last": last}
        out.append(text)
    question_start = len(out) + 2
    out += [
        "",
        "",
        f"# ═══ ❓ YOUR TURN {'═' * 59}",
        *[f"#  {line}" for line in textwrap.wrap(piece["question"], 72)],
        "#",
        f"#  {GUESS}",
        "#  Answer in Claude Code, in your own words.",
        f"# {BAR}",
    ]
    for i, section in enumerate(sections):  # a block ends where the next starts
        nxt = sections[i + 1]["start"] if i + 1 < len(sections) else question_start - 2
        while nxt - 1 > section["start"] and out[nxt - 1] == "":
            nxt -= 1
        section["end"] = nxt - 1
    name = f"{piece['n']:02}-{piece['slug']}.pwpy"
    (wdir / name).write_text("\n".join(out) + "\n")
    main_path = files[piece["main"]]["path"]
    first, last = piece["focus"]
    return {
        "n": piece["n"],
        "title": piece["title"],
        "file": name,
        "diff": main_path,
        "focus": {"file": main_path, "first": first, "last": last},
        "why": piece["why"],
        "refs": refs,
        **({"baseRefs": base_refs} if base_refs else {}),
        "sections": sections,
        "question": {"start": question_start, "end": len(out) - 1},
    }


def start_here(config: dict, repo: pathlib.Path, has_comments: bool) -> str:
    files = config["files"]
    rows = "\n".join(
        f"| {p['n']} | {p['title']} | `{files[p['main']]['label']}` |"
        for p in config["pieces"]
    )
    commits = git(repo, "log", "--format=- %s", f"{config['base']}..{config['branch']}").strip()
    intro = config.get("intro") or (
        f"`{config['branch']}` · {len(commits.splitlines())} commits on top of `{config['base']}`"
    )
    commits = config.get("commits_md") or commits
    comments_help = (
        "- A red `old L69` is the code a review comment is about, as the reviewer saw it.\n"
        "  Click that line to open it on the left.\n"
        if has_comments
        else ""
    )
    big_picture = config.get("big_picture")
    picture = f"## The big picture\n\n```text\n{big_picture.rstrip()}\n```\n\n" if big_picture else ""
    return f"""# PR walkthrough: {config['title']}

{intro}

## How to use it

- **Left** is the real diff (before ⟷ after the PR). **Right** is simplified
  pseudo-Python: one short file per piece, read top to bottom.
- **Click any line on the right**: the real code lights up on the left.
  Click real code on the left: its pseudo line lights up on the right.
- The grey `L240` in front of a pseudo line is its real line number.
  A blue `name:L183` points into another file; clicking the line opens that diff.
{comments_help}- 🟢 = added by the PR, 🟡 = changed by the PR.
- **Move around** with the links at the top of each piece, the
  **PR Walkthrough** panel in the Explorer, or the status bar (bottom left).
- **Ask me anything**: select any text, left or right, and press **⌥K** (⌘⌥K if you run Claude Code in the terminal).
  That drops `@file#L..` into Claude Code; type your question after it.
  Or click **💬 Ask Claude about this block** above any block.
- Every piece ends with one **❓**. Answer it in Claude Code, in your own
  words. I'll tell you what's right and what's off.

{picture}## The {len(config['pieces'])} pieces

| # | Piece | File |
|---|---|---|
{rows}

## The commits

{commits}
"""


def show_refs(wdir: pathlib.Path, manifest: dict, sources_by_path: dict[str, list[str]]) -> None:
    short = {path: info["short"] for path, info in manifest["files"].items()}
    for p in manifest["pieces"][0 if manifest["pieces"][0]["refs"] else 1 :]:
        lines = (wdir / p["file"]).read_text().splitlines()
        print(f"==== {p['n']} {p['title']}")
        for i, r in sorted(p["refs"].items(), key=lambda x: int(x[0])):
            real = sources_by_path[r["file"]][r["first"] - 1 : r["last"]]
            body = " / ".join(s.strip() for s in real if s.strip())[:70]
            tag = "" if r["file"] == p["diff"] else f"{short[r['file']]}:"
            print(f"{lines[int(i)].strip()[:58]:58} │ {tag}{r['first']}-{r['last']}: {body}")


def chosen_editor() -> str:
    if "--editor" in sys.argv:
        editor = sys.argv[sys.argv.index("--editor") + 1]
        if editor not in ("vscode", "zed"):
            sys.exit(f"--editor is vscode or zed, not {editor!r}")
        return editor
    return "zed" if os.environ.get("TERM_PROGRAM") == "zed" or os.environ.get("ZED_TERM") else "vscode"


def open_in_zed(wdir: pathlib.Path, piece: dict) -> None:
    # Zed gives this environment to the agents it starts, and a Claude there must not take itself for
    # a part of the session that runs this script.
    env = {name: value for name, value in os.environ.items() if not name.startswith(("CLAUDE", "ANTHROPIC_"))}
    built_in = next((app for app in ZED_APPS if os.path.exists(f"{app}/{BUILT_IN}")), None)
    if built_in:
        repo = wdir / json.loads((wdir / "walkthrough.json").read_text())["repoRoot"]
        cli = f"{built_in}/MacOS/cli"
        if subprocess.run(["pgrep", "-f", f"{built_in}/MacOS/zed"], stdout=subprocess.DEVNULL).returncode != 0:
            # A file that arrives while Zed restores its last window gets lost, so first only the repo.
            subprocess.run([cli, repo], check=True, env=env)
            time.sleep(3)
        subprocess.run([cli, repo, wdir / piece["file"]], check=True, env=env)
        return
    zed = shutil.which("zed") or shutil.which("zeditor") or (ZED_ON_MAC if os.path.exists(ZED_ON_MAC) else None)
    if not zed:
        sys.exit("Zed's `zed` command was not found. In Zed, run `cli: install cli binary`.")
    subprocess.run([zed, "--existing", wdir / piece["file"]], check=True, env=env)


def main() -> None:
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    wdir = pathlib.Path(sys.argv[1]).absolute()
    config = json.loads((wdir / "config.json").read_text())
    repo = pathlib.Path(config["repo"])
    files = config["files"]
    sources = {
        key: (repo / f["path"]).read_text().splitlines() if f["path"] else []
        for key, f in files.items()
    }
    errors: list[str] = []
    base_sources: dict[str, list[str]] = {}
    (wdir / "base").mkdir(exist_ok=True)
    for key, f in files.items():
        # A file the PR adds has no base version: the diff shows it against nothing.
        base_path = f.get("base_path", f["path"])
        spec = f"{f.get('base', config['base'])}:{base_path}"
        exists = base_path is not None and subprocess.run(
            ["git", "cat-file", "-e", spec],
            cwd=repo,
            stderr=subprocess.DEVNULL,
        ).returncode == 0
        base_text = git(repo, "show", spec) if exists else ""
        base_sources[key] = base_text.splitlines()
        (wdir / "base" / f"{key}.pwpy").write_text(base_text)
    comments_file = wdir / "comments.json"
    comments = None
    if comments_file.exists():
        comments = {c["id"]: c for c in json.loads(comments_file.read_text())}
    used: list[int] = []
    pieces = [
        build_piece(wdir, config, p, sources, base_sources, comments, used, errors)
        for p in config["pieces"]
    ]
    for cid in comments or {}:
        if used.count(cid) != 1:
            errors.append(f"comment {cid} is used {used.count(cid)} times, expected once")
    start = {
        "n": 0, "title": "Start here", "file": "00-start-here.md",
        "diff": None, "focus": None, "refs": {}, "sections": [],
        "question": None,
        "why": "How to use the walkthrough, and the big picture.",
    }
    if "start" in config:
        changed = git(
            repo, "diff", "--name-only", "--no-renames", f"{config['base']}..{config['branch']}"
        ).splitlines()
        start = start_page.build(
            wdir, config, repo, pieces, sources, base_sources, set(changed), errors
        )
    if errors:
        sys.exit("ref errors:\n" + "\n".join(errors))
    if "start" not in config:
        (wdir / "00-start-here.md").write_text(start_here(config, repo, bool(comments)))
    manifest = {
        "title": f"PR walkthrough · {config['branch']}",
        "repoRoot": str(repo),
        "files": {
            file_id(f): {"base": f"base/{key}.pwpy", "label": f["label"], "short": key}
            for key, f in files.items()
        },
        "pieces": [
            start,
            *pieces,
        ],
    }
    tmp = wdir / "walkthrough.json.tmp"
    tmp.write_text(json.dumps(manifest, indent=1, ensure_ascii=False))
    tmp.replace(wdir / "walkthrough.json")
    print(f"ok: {len(pieces)} pieces, {sum(len(p['refs']) for p in pieces)} refs")
    if comments:
        known = {f.get("base_path", f["path"]) for f in files.values()}
        missing = sorted({c["path"] for c in comments.values()} - known)
        print(f"{len(comments)} review comments, each used once")
        for path in missing:
            print(f"note: no file in config.json has this commented path: {path}")
    if "--show-refs" in sys.argv:
        show_refs(wdir, manifest, {f["path"]: sources[key] for key, f in files.items()})
    if "--open" in sys.argv:
        piece = int(sys.argv[sys.argv.index("--open") + 1])
        if chosen_editor() == "zed":
            open_in_zed(wdir, next(p for p in manifest["pieces"] if p["n"] == piece))
            print(f"opened piece {piece} in Zed")
            return
        REQUEST_FILE.parent.mkdir(exist_ok=True)
        REQUEST_FILE.write_text(json.dumps({
            "manifest": str(wdir / "walkthrough.json"), "piece": piece, "id": str(time.time()),
        }))
        print(f"requested piece {piece}")


if __name__ == "__main__":
    main()
