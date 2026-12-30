<img src="https://raw.githubusercontent.com/pedrossdemelo/pr-walkthrough-vscode/main/media/icon.png" width="96" alt="">

# PR Walkthrough

Read a pull request one piece at a time inside VS Code. The real diff is on the left, plain
pseudo-code is on the right, and the two are linked line by line.

[![The demo page: a diff on the left, its explanation on the right, with one matching pair of lines highlighted](https://raw.githubusercontent.com/pedrossdemelo/pr-walkthrough-vscode/main/media/preview.png)](https://pedrossdemelo.github.io/pr-walkthrough-vscode/)

**[Try the interactive demo](https://pedrossdemelo.github.io/pr-walkthrough-vscode/)** (the picture shows the demo page, not VS Code)

- Click a pseudo line and its real lines light up, or the other way round.
- Move between pieces from the links at the top, the Explorer panel or the status bar.
- Send a block to Claude Code with "Ask Claude about this block".

The extension only shows a walkthrough. The walkthrough itself is a `walkthrough.json`
plus one `.pwpy` file per piece, made by a separate Claude Code skill that is not in this
repo. The format is in [`src/types.ts`](src/types.ts). The folder name must start with
`pr-walkthrough`.

## Install

Download the `.vsix` from the latest release, then run **Extensions: Install from VSIX...**
in VS Code.

## Develop

```bash
npm install
npm run typecheck
npm run package                  # builds pr-walkthrough.vsix
npm run build:demo               # builds the demo page in dist/site
npm test -- <walkthrough dir>    # macOS: runs in a separate VS Code window
```

## Privacy

It makes no network requests. It reads the walkthrough folder, the repo it points to and
`~/.pr-walkthrough/request.json`, and writes only `.state.json` in the walkthrough folder.
