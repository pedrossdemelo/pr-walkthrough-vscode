// Integration test: drives every piece and every line link, then checks the
// layout VS Code reports. Results go to ../.test-results.json.
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');

const DIR = process.env.WALKTHROUGH_DIR;
const REQUEST_FILE = process.env.PR_WALKTHROUGH_REQUEST_FILE;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const real = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
};

async function run() {
  const results = [];
  const check = (name, ok, detail) => results.push({ name, ok: Boolean(ok), ...(ok ? {} : { detail }) });
  const api = await vscode.extensions.getExtension('pedro-local.pr-walkthrough').activate();
  const manifestPath = path.join(DIR, 'walkthrough.json');
  const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  api.load(manifestPath);

  // Diff editor sides report viewColumn undefined: they count as the left column.
  const editorFor = (column, file) =>
    vscode.window.visibleTextEditors.find(
      (e) =>
        (e.viewColumn === column || (column === vscode.ViewColumn.One && e.viewColumn === undefined)) &&
        real(e.document.uri.fsPath) === real(file),
    );
  const isVisible = (ed, line) => ed && ed.visibleRanges.some((r) => r.start.line + 1 <= line && line <= r.end.line + 1);
  const repo = (p) => path.join(m.repoRoot, p);

  const only = process.env.TEST_PIECES ? process.env.TEST_PIECES.split(',').map(Number) : null;
  for (const p of m.pieces.filter((x) => !only || only.includes(x.n))) {
    await api.openPiece(p.n);
    await sleep(400);
    // Without a diff (piece 0) VS Code closes the empty left group: any column is fine.
    const pseudo = p.diff
      ? editorFor(vscode.ViewColumn.Two, path.join(DIR, p.file))
      : vscode.window.visibleTextEditors.find((e) => real(e.document.uri.fsPath) === real(path.join(DIR, p.file)));
    check(`piece ${p.n}: pseudo file shown${p.diff ? ' in the right column' : ''}`, pseudo, vscode.window.visibleTextEditors.map((e) => [e.viewColumn, e.document.uri.fsPath]));
    check(`piece ${p.n}: pseudo file scrolled to the top`, isVisible(pseudo, 1), pseudo && pseudo.visibleRanges);

    const pieceTabs = [];
    const diffTabs = [];
    for (const g of vscode.window.tabGroups.all) {
      for (const t of g.tabs) {
        if (t.input instanceof vscode.TabInputText && real(t.input.uri.fsPath).startsWith(real(DIR))) pieceTabs.push(t.label);
        if (t.input instanceof vscode.TabInputTextDiff && real(t.input.original.fsPath).startsWith(real(path.join(DIR, 'base')))) diffTabs.push(t.label);
      }
    }
    check(`piece ${p.n}: only this piece's tabs are open`, pieceTabs.length === 1 && diffTabs.length === (p.diff ? 1 : 0), { pieceTabs, diffTabs });

    const lenses = await vscode.commands.executeCommand('vscode.executeCodeLensProvider', vscode.Uri.file(path.join(DIR, p.file)));
    const titles = lenses.map((l) => l.command && l.command.title);
    const i = m.pieces.indexOf(p);
    check(
      `piece ${p.n}: navigation, ask and question links`,
      titles.filter((t) => t.startsWith('💬 Ask Claude')).length === p.sections.length &&
        Boolean(p.question) === titles.some((t) => t.startsWith('💬 Send this question')) &&
        (i === 0) === !titles.some((t) => t.startsWith('◀')) &&
        (i === m.pieces.length - 1) === !titles.some((t) => t.endsWith('▶')),
      titles,
    );
    if (!p.diff) continue;

    const left = editorFor(vscode.ViewColumn.One, repo(p.diff));
    check(`piece ${p.n}: real file shown in the left column`, left, vscode.window.visibleTextEditors.map((e) => [e.viewColumn, e.document.uri.fsPath]));
    const hit = api.state().lastHit;
    check(`piece ${p.n}: focus lines highlighted and visible`, hit && hit.file === p.diff && hit.lines[0][0] === p.focus.first && isVisible(left, p.focus.first), { hit, visible: left && left.visibleRanges });
    await sleep(1000); // a late cursor event from opening the editors must not steal the focus highlight
    const later = api.state().lastHit;
    check(`piece ${p.n}: focus highlight still there a second later`, later && later.file === p.diff && later.lines[0][0] === p.focus.first && !later.pseudoLines, later);

    // Right → left: every pseudo line with a ref.
    const rightFailures = [];
    for (const [line, ref] of Object.entries(p.refs)) {
      await api.simulateClick('right', Number(line));
      await sleep(120);
      const h = api.state().lastHit;
      const ed = editorFor(vscode.ViewColumn.One, repo(ref.file));
      if (!(h && h.file === ref.file && h.lines.some(([a, b]) => a === ref.first && b === ref.last) && isVisible(ed, ref.first))) {
        rightFailures.push({ line, ref, h, visible: ed && ed.visibleRanges });
      }
    }
    check(`piece ${p.n}: clicking each of ${Object.keys(p.refs).length} pseudo lines lights its real lines`, !rightFailures.length, rightFailures);

    // Review comments: their code opens the "before" version, and links back.
    const baseFailures = [];
    for (const [line, ref] of Object.entries(p.baseRefs || {})) {
      const baseFile = path.join(DIR, m.files[ref.file].base);
      await api.simulateClick('right', Number(line));
      await sleep(150);
      const h = api.state().lastHit;
      const be = vscode.window.visibleTextEditors.find((e) => e.viewColumn === vscode.ViewColumn.One && real(e.document.uri.fsPath) === real(baseFile));
      const opened = h && h.side === 'base' && h.file === ref.file && h.lines[0][0] === ref.first && isVisible(be, ref.first);
      await api.simulateClick('base', ref.first);
      await sleep(120);
      const back = api.state().lastHit;
      const linked = back && back.side === 'base' && (back.pseudoLines || []).includes(Number(line));
      if (!opened || !linked) baseFailures.push({ line, ref, h, back, visible: be && be.visibleRanges });
    }
    if (p.baseRefs) check(`piece ${p.n}: ${Object.keys(p.baseRefs).length} commented lines open the old code and link back`, !baseFailures.length, baseFailures);

    // Left → right: the first real line of every same-file ref.
    const leftFailures = [];
    for (const [line, ref] of Object.entries(p.refs).filter(([, r]) => r.file === p.diff)) {
      await api.simulateClick('right', Number(line)); // bring this file's diff back
      await sleep(80);
      await api.simulateClick('left', ref.first);
      await sleep(120);
      const h = api.state().lastHit;
      const covered = h && h.pseudoLines && h.pseudoLines.length && h.pseudoLines.every((pl) => p.refs[pl].first <= ref.first && ref.first <= p.refs[pl].last);
      const pe = editorFor(vscode.ViewColumn.Two, path.join(DIR, p.file));
      if (!(covered && h.pseudoLines.every((pl) => isVisible(pe, pl + 1)))) leftFailures.push({ line, ref, h });
    }
    check(`piece ${p.n}: clicking real lines lights their pseudo lines`, !leftFailures.length, leftFailures);
  }

  // VSCodeVim moves the cursor through the API (a `Command` selection change),
  // not as a mouse or keyboard event: those moves must be followed too.
  const vimFailures = [];
  for (const p of m.pieces.filter((x) => x.diff && (!only || only.includes(x.n)))) {
    await api.openPiece(p.n);
    await sleep(700);
    // A start page has one ref per file, the focus itself: nothing else to move to.
    const other = Object.entries(p.refs).find(([, r]) => r.file === p.diff && r.first !== p.focus.first);
    if (!other) continue;
    const [line, ref] = other;
    const pe = editorFor(vscode.ViewColumn.Two, path.join(DIR, p.file));
    pe.selection = new vscode.Selection(Number(line), 0, Number(line), 0);
    await sleep(400);
    const h = api.state().lastHit;
    if (!(h && h.file === ref.file && h.lines.some(([a, b]) => a === ref.first && b === ref.last))) vimFailures.push({ piece: p.n, side: 'right', line, ref, h });
    const le = editorFor(vscode.ViewColumn.One, repo(p.diff));
    le.selection = new vscode.Selection(ref.first - 1, 0, ref.first - 1, 0);
    await sleep(400);
    const h2 = api.state().lastHit;
    if (!(h2 && h2.pseudoLines && h2.pseudoLines.length && h2.pseudoLines.every((pl) => p.refs[pl].first <= ref.first && ref.first <= p.refs[pl].last))) {
      vimFailures.push({ piece: p.n, side: 'left', line, ref, h2 });
    }
  }
  check('vim-style (API) cursor moves are followed on both sides', !vimFailures.length, vimFailures);

  // "Ask Claude" selects the block (Claude Code is disabled here, so it falls back to a message).
  const p1 = m.pieces.find((p) => p.sections.length);
  await api.openPiece(p1.n);
  await sleep(300);
  const block = p1.sections[0];
  const pseudoUri = vscode.Uri.file(path.join(DIR, p1.file));
  await api.ask(pseudoUri.toString(), block.start, block.end);
  await sleep(300);
  const pe = editorFor(vscode.ViewColumn.Two, pseudoUri.fsPath);
  check('ask: selects the whole block', pe && pe.selection.start.line === block.start && pe.selection.end.line === block.end, pe && pe.selection);

  // Request file (what build.py --open writes) opens a piece without any dialog.
  fs.mkdirSync(path.dirname(REQUEST_FILE), { recursive: true });
  const lastN = m.pieces[m.pieces.length - 1].n;
  fs.writeFileSync(REQUEST_FILE, JSON.stringify({ manifest: manifestPath, piece: lastN, id: `test-${Date.now()}` }));
  await sleep(3500);
  check('request file: opens the requested piece', api.state().current === lastN, api.state());

  fs.writeFileSync(path.join(DIR, '.test-results.json'), JSON.stringify(results, null, 1));
  const failed = results.filter((r) => !r.ok);
  console.log(`${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) throw new Error(`${failed.length} checks failed:\n${JSON.stringify(failed, null, 1).slice(0, 4000)}`);
}

module.exports = { run };
