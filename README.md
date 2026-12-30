<p align="center"><img src="https://raw.githubusercontent.com/pedrossdemelo/pr-walkthrough-vscode/main/media/icon.png" width="128" alt=""></p>

<h1 align="center">PR Walkthrough</h1>

<p align="center">Understand a pull request one piece at a time.<br>
The real diff is on the left, plain pseudo-code is on the right, and the two are linked line by line.</p>

<p align="center"><b><a href="https://pedrossdemelo.github.io/pr-walkthrough-vscode/">Try it in your browser</a></b> · <a href="https://marketplace.visualstudio.com/items?itemName=pedrossdemelo.pr-walkthrough">Install for VS Code</a> · <a href="https://github.com/pedrossdemelo/pr-walkthrough-zed">Zed version</a></p>

![Clicking lines of pseudo-code on the right highlights the matching real lines in the diff on the left](https://raw.githubusercontent.com/pedrossdemelo/pr-walkthrough-vscode/main/media/demo.gif)

## What you get

- **Linked both ways.** Click the explanation to find the code, or the code to find the explanation.
- **A start page first.** What the PR is for, and a tree of the files it touches, before any code.
- **Short pieces.** One idea at a time, in the order that makes sense, not the order of the file list.
- **One question per piece.** Guess first, then check your answer with Claude Code.
- **Review comments in place.** Each comment sits next to the code it was about.

## Getting started

1. **Install it** from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=pedrossdemelo.pr-walkthrough). Or download the `.vsix` from the [latest release](https://github.com/pedrossdemelo/pr-walkthrough-vscode/releases/latest), then run **Extensions: Install from VSIX...** in VS Code.
2. **Try it.** Run **PR Walkthrough: Open the example** from the Command Palette. It's a small made-up PR.
3. **Make your own.** The extension shows walkthroughs, and a Claude Code skill writes them. In Claude Code:

   ```text
   /plugin marketplace add pedrossdemelo/pr-walkthrough-vscode
   /plugin install pr-walkthrough@pr-walkthrough
   ```

   Then open a repo on a PR branch and ask: *walk me through this PR*. The skill needs git and Python 3.9 or later. It works with VS Code, with [Walkabout](https://github.com/pedrossdemelo/walkabout) (Zed with walkthroughs built in), and with [plain Zed](https://github.com/pedrossdemelo/pr-walkthrough-zed), which can show less.

Not using Claude Code? Anything that writes the [format](#the-format) works. Open it with
**PR Walkthrough: Load walkthrough.json…**.

## Commands

| Command | What it does |
|---|---|
| `PR Walkthrough: Open the example` | Opens a small made-up PR to try |
| `PR Walkthrough: Start / resume` | Opens the walkthrough where you left it |
| `PR Walkthrough: Next piece` / `Previous piece` | Moves one piece |
| `PR Walkthrough: Go to piece…` | Lists every piece, with the ones you've read |
| `PR Walkthrough: Load walkthrough.json…` | Picks another walkthrough |

You can also move from the links at the top of each piece, the **PR Walkthrough** panel in the
Explorer and the status bar.

## The format

`walkthrough.json` lists the files and the pieces. Each piece says which real lines every
pseudo line stands for:

```json
{
  "n": 1,
  "title": "The discount rule",
  "file": "01-discount-rule.pwpy",
  "diff": "shop/price.py",
  "refs": { "9": { "file": "shop/price.py", "first": 5, "last": 6 } }
}
```

The full types are in [`src/types.ts`](https://github.com/pedrossdemelo/pr-walkthrough-vscode/blob/main/src/types.ts). The folder name must start with `pr-walkthrough`.

## Privacy

The extension makes no network requests. It reads the walkthrough folder, the repo it points to
and `~/.pr-walkthrough/request.json`. "Ask Claude" selects a block and hands it to the Claude Code
extension, only when you click it.

## Development

```bash
npm install
npm run typecheck
npm run package                  # builds pr-walkthrough.vsix
npm run build:demo               # builds the demo page in dist/site
npm test -- <walkthrough dir>    # macOS: runs in a separate VS Code window
```

## License

[MIT](https://github.com/pedrossdemelo/pr-walkthrough-vscode/blob/main/LICENSE)
