"""Fetch a PR's review comments for a walkthrough (optional input of build.py).

Usage: python3 fetch_comments.py <walkthrough dir> <owner/repo> <PR number>... [--by LOGIN]

Writes <walkthrough dir>/comments.json: every review comment written by a person other
than the PR author, with the code it was written on and the author's reply, pending
replies included. --by keeps one reviewer. The labels ("PR 1, comment 3") of comments
already in comments.json are kept, so run it again to refresh the replies.
Needs `gh`, and the reviewed commits in the repo of config.json (else the diff hunk is used).
"""

from __future__ import annotations

import json
import pathlib
import subprocess
import sys

QUERY = """query($owner:String!,$name:String!,$pr:Int!){repository(owner:$owner,name:$name){
pullRequest(number:$pr){author{login} reviewThreads(first:100){pageInfo{hasNextPage} nodes{
path isResolved originalLine originalStartLine comments(first:50){nodes{databaseId state body
diffHunk originalCommit{oid} author{__typename login ... on User{name}}}}}}}}}"""


def commented_code(repo: str, thread: dict, first: int, last: int) -> tuple[str, list[str]]:
    """Path and lines as the reviewer saw them. GitHub gives the file's current path, so
    a file moved since then is looked up by name and content in the reviewed commit."""
    root = thread["comments"]["nodes"][0]
    commit, path = root["originalCommit"]["oid"], thread["path"]
    hunk = [h[1:] for h in root["diffHunk"].splitlines()[-(last - first + 1) :]]

    def git(*args: str) -> str | None:
        done = subprocess.run(["git", *args], cwd=repo, capture_output=True, text=True)
        return done.stdout if done.returncode == 0 else None

    names = (git("ls-tree", "-r", "--name-only", commit) or "").splitlines()
    same_name = [n for n in names if n.rsplit("/", 1)[-1] == path.rsplit("/", 1)[-1]]
    for candidate in sorted(same_name, key=lambda n: n != path):
        lines = (git("show", f"{commit}:{candidate}") or "").splitlines()[first - 1 : last]
        if candidate == path or (lines == hunk and shares_hunk(git, commit, candidate, root, last)):
            return candidate, lines
    return path, hunk


def shares_hunk(git, commit: str, path: str, root: dict, last: int) -> bool:
    """The lines above the comment match too: one line alone can exist in many files."""
    above = [h[1:] for h in root["diffHunk"].splitlines()[1:] if not h.startswith("-")][-10:]
    lines = (git("show", f"{commit}:{path}") or "").splitlines()
    return lines[max(0, last - len(above)) : last] == above


def main() -> None:
    args = sys.argv[1:]
    by = args.pop(args.index("--by") + 1) if "--by" in args else None
    args = [a for a in args if a != "--by"]
    if len(args) < 3:
        sys.exit(__doc__)
    wdir, slug, prs = pathlib.Path(args[0]).absolute(), args[1], args[2:]
    repo = json.loads((wdir / "config.json").read_text())["repo"]
    target = wdir / "comments.json"
    known = {}
    if target.exists():
        known = {c["id"]: c["where"] for c in json.loads(target.read_text())}
    owner, name = slug.split("/")
    result = []
    for n, pr in enumerate(prs, 1):
        raw = subprocess.run(
            [
                *["gh", "api", "graphql", "-f", f"query={QUERY}"],
                *["-f", f"owner={owner}", "-f", f"name={name}", "-F", f"pr={pr}"],
            ],
            capture_output=True,
            text=True,
            check=True,
        ).stdout
        data = json.loads(raw)["data"]["repository"]["pullRequest"]
        if data["reviewThreads"]["pageInfo"]["hasNextPage"]:
            print(f"warning: #{pr} has over 100 threads, only the first 100 are used")
        me, k = data["author"]["login"], 0
        for thread in data["reviewThreads"]["nodes"]:
            comments = thread["comments"]["nodes"]
            last = thread["originalLine"] or 1
            first = thread["originalStartLine"] or last
            for i, c in enumerate(comments):
                who = c["author"] or {"__typename": "User", "login": "ghost"}
                if who["login"] == me or who["__typename"] != "User":
                    continue
                if by not in (None, who["login"]):
                    continue
                k += 1
                reply = next(
                    (r for r in comments[i + 1 :] if (r["author"] or {}).get("login") == me),
                    None,
                )
                where = f"PR {n}, comment {k}" if len(prs) > 1 else f"comment {k}"
                path, code = commented_code(repo, thread, first, last)
                result.append(
                    {
                        "id": c["databaseId"],
                        "where": known.get(c["databaseId"], where),
                        "author": (who.get("name") or who["login"]).split()[0],
                        "resolved": thread["isResolved"],
                        "path": path,
                        "first": first,
                        "last": last,
                        "code": code,
                        "body": c["body"],
                        "reply": reply and reply["body"],
                        "reply_state": reply and reply["state"],
                    }
                )
    target.write_text(json.dumps(result, ensure_ascii=False, indent=1))
    unanswered = sum(1 for c in result if not c["reply"])
    print(f"{len(result)} comments, {unanswered} without a reply -> {target}")
    for c in result:
        lines = f"L{c['first']}" + (f"-{c['last']}" if c["last"] != c["first"] else "")
        file, body = c["path"].rsplit("/", 1)[-1], " ".join(c["body"].split())[:70]
        print(f"@@{c['id']}  {c['where']:18} {file} {lines}: {body}")


if __name__ == "__main__":
    main()
