---
name: pr-walkthrough
description: Guided walkthrough of a PR or branch inside VS Code or Zed - the real diff next to one short pseudo-Python file per piece, lines linked to the real code, one learning question per piece. Use when the user wants to understand, learn or be walked through a PR, branch or diff step by step ("guided read", "walk me through", "pieces", "the walkthrough").
---

# PR walkthrough

Works in VS Code and in Zed. Ask nothing about it: use the editor whose terminal or panel you
run in, else the one the user names, else VS Code. For Zed, read the two parts about it below: the steps are
the same, what the user sees and presses is not.

What the user gets in VS Code:
- Left column: the real diff (PR base ⟷ working file). Right column: `NN-slug.pwpy`,
  pseudo-Python for one piece, headed by WHY and ending with one ❓.
- Clicking a pseudo line highlights its real lines on the left (switching file if the
  ref points elsewhere); clicking real code highlights its pseudo line.
- Grey `L240` before each pseudo line = real line number (a decoration, not text).
- First comes the start page (piece 0), before any code: the product, what was wrong, what
  the PR does, a folder tree of the changed files, and the same files as steps. Clicking a
  file opens its diff.
- Navigation: links at the top of each piece, the "PR Walkthrough" Explorer panel,
  the status bar. "💬 Ask Claude" links above each block send it with ⌥K
  (`claude-vscode.insertAtMention`; `claude-code.insertAtMentioned` / ⌘⌥K only in terminal mode); any selection also reaches Claude as IDE context.

Pieces:
- `scripts/build.py <dir> [--show-refs] [--open N] [--editor vscode|zed]`: builds the piece files, `base/`, the start page and `walkthrough.json` from `config.json` and `src/`. See its docstring for the formats.
- `scripts/start_page.py`: writes the start page from `start` in `config.json`. Its docstring has the format. It works out the tree, the sizes, NEW/DELETED and which pieces cover a file.
- `scripts/fetch_comments.py <dir> <owner/repo> <PR>...`: optional, for a PR that already has review comments (see "Review comments mode"). Writes `comments.json`.
- `scripts/install_extension.sh`: installs the VS Code extension `pedrossdemelo.pr-walkthrough`, or updates it when it is older than this skill needs.
- `scripts/install_zed_extension.sh`: the same for Zed.
- The extension's source is at https://github.com/pedrossdemelo/pr-walkthrough-vscode, for Zed at https://github.com/pedrossdemelo/pr-walkthrough-zed.

## Steps

1. **Scope.** Run `git branch --show-current` and `git log --oneline main..HEAD`. The base is the parent of the first PR commit (not `main`, which may have moved), then `git diff --stat <base>..HEAD`. Read every changed non-test file in full.
2. **Route.** Plan 6-10 pieces in build-up order: the core rule first, then its twins, data types, plumbing, callers, and edge cases. Each piece gets a main file, a focus range, a `why` (at most 3 plain sentences) and one question (see below). Show the user the route as a numbered list.
3. **Folder.** Use `pr-walkthrough-<slug>/` in the repo's own git-ignored scratch folder if it has one, otherwise in the session scratchpad.
4. **Start page.** Fill `start` in `config.json` (see "The start page").
5. **Write** the rest of `config.json` and `src/NN-slug.py`. Follow "Who it's for", and these pseudo-Python rules:
   - same names and order as the real code; one pseudo line stands for 1-5 real lines;
   - trailing comments say the intent in plain words; 🟢 marks added, 🟡 marks changed;
   - keep each line under 90 characters (half-width column);
   - each block opens with `# ── name: role ───── 🟢|🟡`; the focus block comes first and callers after;
   - every code line carries a ref; a `def`/`class` line must ref a range that contains that name.
6. **Check refs.** Run `python3 scripts/build.py <dir> --show-refs` and read every row, pseudo line against real code. The validator only catches ranges and names, not meaning.
7. **Install.** Run `scripts/install_extension.sh`. If it installed something, the user must run **Developer: Reload Window** ("Restart Extension Host" keeps the old version), then `/ide` in Claude Code to reconnect. Give them `claude --resume <session id>` in case the reload kills the terminal.
8. **Test** (optional, only after changing the extension). In a clone of its repo, run `npm test -- <absolute dir>`, then check `<dir>/.test-results.json`. Warn the user first: it opens a separate blank VS Code window for about a minute.
9. **Open** the start page with `python3 scripts/build.py <dir> --open 0`. It writes `~/.pr-walkthrough/request.json`, which the extension watches. Don't use `vscode://` links: VS Code asks "Allow extension to open this URI?". Verify with `<dir>/.state.json` (current piece, visible editors, lastHit) and `~/Library/Application Support/Code/logs/<session>/window1/exthost/output_logging_*/*PR Walkthrough.log`.
10. **Teach.** First show the folder tree in chat too, and let the user ask about it. On "next", run `--open 1`, post that piece's ❓ in chat and stop there. Then move on with `--open N+1` and that piece's ❓: by yourself, in the same turn as the feedback, when every part of the answer was right (✅); otherwise on "next" (see "Moving on"). To map a selected pseudo line to real code, use the `refs` in `walkthrough.json` (keyed by 0-based line).

## In Zed with walkthroughs built in

[This build of Zed](https://github.com/pedrossdemelo/zed) has walkthroughs patched in, follows Zed's
releases and updates itself. It is there when `Zed.app/Contents/Resources/pr-walkthrough.txt` exists. Then
`--editor zed` works like VS Code: the real diff on the left, the piece on the right, lit lines both ways,
links above the text (previous, next, all pieces), `.state.json`. So follow the VS Code steps, skip step 7,
and skip "In the official Zed" below. "Ask about this block" sends the block to Zed's agent panel.

## In the official Zed

Zed has no side panels or custom highlighting for extensions, so the same links work through
keys. Tell the user the ones they need, once, when you open the start page:

- **Hover** a pseudo line (`g h` in Vim mode): the real lines, as a diff.
- **Go to definition** (`g d`): jump to the real code, `ctrl-o` comes back. `ctrl-w g d` opens it
  beside. With the real file open beside, moving through the pseudo lines underlines the real ones.
- **Code actions** (`cmd-.`): next piece, previous piece, any piece. `cmd-t` searches pieces.
- To ask about a block: select it, then `cmd->` adds it to the agent panel.

What changes in the steps:

- Step 3: the folder must be inside the repo the user has open in Zed. Elsewhere Zed asks to trust
  it first, and until then nothing links. If the repo has no ignored scratch folder, use
  `<repo>/pr-walkthrough-<slug>/` and add `pr-walkthrough-*/` to `.git/info/exclude`.
- Step 7: run `scripts/install_zed_extension.sh`. No reload is needed.
- Step 9: `--open N --editor zed`. There is no `.state.json`: check with the user what they see.
- The start page's "click a file" means go to definition on its line.

## Who it's for

Write the start page, the pieces and the chat for someone who knows very little about the
codebase and the product, even when it's their own PR.
- Explain a word where it first appears, in the piece itself: product words (base, option),
  code names (module, handler) and system names. Say what a field means with an example
  value: "0.9 means 90 € for every 100 €".
- Start a piece with `# ── the situation` when the code makes no sense without it: who does
  what, and what goes wrong. Skip it when the code speaks for itself.
- In the pseudo-code, say what a line does ("our coverage in the same place"), not only its
  name. Keep the real `def`/`class` names, so the user can find them.
- Look up what a term means in the code before explaining it. Don't guess.

## The start page

- `intro`: short blocks in this order: the product (what it is, who uses it), the button or
  feature the PR touches, what was wrong, what this PR does. Skip one only if it's empty.
- `folders`: a few words for the folders that matter, for example "THE OLD SYSTEM". Not all.
- `steps`: every changed file, in the order the code runs, tests last. Each file has a `note`
  of 2 to 6 words for the tree, and a `what` of 1 to 4 plain sentences. Don't write numbers
  or piece names by hand, they are worked out.
- Keep tree lines under 92 characters: shorten the `note` when they are longer.
- The pieces keep their own order (core rule first). Say so in chat: it isn't the file order.
- On a big PR, group or skip generated files and say it in `left_out`.
- In review comments mode the page is optional. Without `start`, the build writes the older
  `00-start-here.md`.

## Review comments mode (optional)

Steps 1-10 stay the default. Use this mode when the walkthrough is about a review: the
user mentions comments, a reviewer or replies, or the branch answers a review. If a PR
has comments but the user asks for a normal walkthrough, do the normal one and say in
one line that this mode exists.

What changes compared with the steps above:

1. **Before = the code just before the review changes**, not the PR base, so older parts
   of the PR don't show up. Set `base` to that commit. With stacked PRs, give a file its
   own `base`. For a file that moved, set `base_path` to its old path. For a deleted file,
   set `path` to null and `base_path` to the old path.
2. **Fetch** with `fetch_comments.py`. It prints one `@@<id>` line per comment.
3. **Place** each `@@<id>` line in the `src` file of the piece that answers it, just before
   the pseudo-code. One piece per change, not per comment: several comments can share a
   piece. Comments that only get a reply share one piece near the end. The build fails if
   a comment is missing or used twice.
4. **Order inside a piece**: `# ── context: before and now` (BEFORE / NOW in plain words)
   → the comment → the code as it is now → its test.
5. `build.py` turns `@@<id>` into: the code the comment is about (real lines, clickable,
   opens the old version), the comment word for word, then the user's reply. Never
   paraphrase a comment. Never edit a reply here: change it on GitHub, then fetch again.
6. **Check every reply against the code.** If one is out of date, tell the user.
7. Say what the left side starts from, and list the commits when there are several PRs: in `intro` and `commits_md`, or in a `start` block.
8. Before handing it over, fetch and rebuild once more, so the replies are current.

A hand-written ref can also point at the old code: `[@69]` or `[key@69-72]`.

## Adapting it

These are defaults, not limits. What the user asks for wins: only open comments, one
reviewer (`--by LOGIN`), no replies, one piece per comment, no questions, another order,
extra context blocks. Edit `comments.json` or `src/` by hand when a script doesn't cover
it. Change `build.py` only when the files can't express it, keep the
output without `comments.json` identical, and run the test in step 8 on a walkthrough
without comments and on one with them. The folder name must start with `pr-walkthrough`,
or the links at the top of each piece don't appear.

## Questions (learning-opportunities rules)

- One question per piece, in the file and in chat. Answers never go in the file.
- Plain words and code values only: no math notation (∈, ⊆, ∩), write "is one of", "only accepts".
- Vary the type: predict with concrete values, trace across pieces, debug-this ("remove this guard: what breaks?"), generate an example, and teach-back on the last piece.
- Fade the scaffolding: early pieces name exact lines, middle ones ask "which line decides?", the last is open-ended.
- After the question, only "(Take your best guess…)" or "(Or say skip.)" may follow: no hints. In feedback, say plainly what was wrong, and don't credit insight the user didn't express.
- Open every piece of feedback with a verdict line: ✅ right / 🟡 partly / ❌ not quite. Then list what was right, what was wrong and what was missing. Don't make the user infer the verdict.

### Moving on

- ✅ every part right: give the short feedback, open the next piece and post its ❓, without waiting for "next".
- 🟡 or ❌, or the answer also asks something: stay on the piece, explain, and wait for "next".
- "skip" or "next": open the next piece.
- Last piece: nothing to open. Say that the walkthrough is done.

## Gotchas

- Both sides of a diff editor report `viewColumn === undefined`; the extension treats them as the left column.
- VSCodeVim moves the cursor through the API, so its moves arrive as `Command` selection changes. The extension follows those, except during its own editor opening (`quiet()`).
- Generated pieces and `base/` copies are `.pwpy`, the extension's own language (Python
  highlighting only), so Pyrefly/Ruff don't flag them. `src/` stays `.py`.
- The scratch folder may be a symlink, so the extension compares realpaths.
- Editing `src/` or `config.json`: rebuild. The extension reloads `walkthrough.json` live; "⟳ Reset layout" re-opens the piece.
- Uninstall: `code --uninstall-extension pedrossdemelo.pr-walkthrough`.
