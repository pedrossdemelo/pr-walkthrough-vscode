// Integration test: drives every piece and every line link, then checks the
// layout VS Code reports. Results go to <walkthrough dir>/.test-results.json.
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { Api } from '../src/extension';
import type { Hit, Manifest, Ref } from '../src/types';

interface Result {
  name: string;
  ok: boolean;
  detail?: unknown;
}

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set: start this through test/runner.ts`);
  return value;
}

const DIR = env('WALKTHROUGH_DIR');
const REQUEST_FILE = env('PR_WALKTHROUGH_REQUEST_FILE');
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const real = (p: string): string => {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
};

export async function run(): Promise<void> {
  const results: Result[] = [];
  const check = (name: string, ok: unknown, detail?: unknown) => {
    results.push({ name, ok: Boolean(ok), ...(ok ? {} : { detail }) });
  };
  const extension = vscode.extensions.getExtension<Api>('pedrossdemelo.pr-walkthrough');
  if (!extension) throw new Error('the extension is not loaded');
  const api = await extension.activate();
  const lastHit = (): Hit | null => api.state().lastHit;
  const matches = (h: Hit | null, ref: Ref): h is Hit =>
    h !== null && h.file === ref.file && h.lines.some(([a, b]) => a === ref.first && b === ref.last);
  const manifestPath = path.join(DIR, 'walkthrough.json');
  const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Manifest;
  api.load(manifestPath);

  // Diff editor sides report viewColumn undefined: they count as the left column.
  const editorFor = (column: vscode.ViewColumn, file: string) =>
    vscode.window.visibleTextEditors.find(
      (e) =>
        (e.viewColumn === column || (column === vscode.ViewColumn.One && e.viewColumn === undefined)) &&
        real(e.document.uri.fsPath) === real(file),
    );
  const isVisible = (ed: vscode.TextEditor | undefined, line: number) =>
    ed !== undefined && ed.visibleRanges.some((r) => r.start.line + 1 <= line && line <= r.end.line + 1);
  const repo = (p: string) => path.join(m.repoRoot, p);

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

    const pieceTabs: string[] = [];
    const diffTabs: string[] = [];
    for (const g of vscode.window.tabGroups.all) {
      for (const t of g.tabs) {
        if (t.input instanceof vscode.TabInputText && real(t.input.uri.fsPath).startsWith(real(DIR))) pieceTabs.push(t.label);
        if (t.input instanceof vscode.TabInputTextDiff && real(t.input.original.fsPath).startsWith(real(path.join(DIR, 'base')))) diffTabs.push(t.label);
      }
    }
    check(`piece ${p.n}: only this piece's tabs are open`, pieceTabs.length === 1 && diffTabs.length === (p.diff ? 1 : 0), { pieceTabs, diffTabs });

    const lenses = await vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', vscode.Uri.file(path.join(DIR, p.file)));
    const titles = lenses.map((l) => l.command?.title ?? '');
    const i = m.pieces.indexOf(p);
    check(
      `piece ${p.n}: navigation, ask and question links`,
      titles.filter((t) => t.startsWith('💬 Ask Claude')).length === p.sections.length &&
        Boolean(p.question) === titles.some((t) => t.startsWith('💬 Send this question')) &&
        (i === 0) === !titles.some((t) => t.startsWith('◀')) &&
        (i === m.pieces.length - 1) === !titles.some((t) => t.endsWith('▶')),
      titles,
    );
    if (!p.diff || !p.focus) continue;
    const { diff, focus } = p;

    const left = editorFor(vscode.ViewColumn.One, repo(diff));
    check(`piece ${p.n}: real file shown in the left column`, left, vscode.window.visibleTextEditors.map((e) => [e.viewColumn, e.document.uri.fsPath]));
    const hit = lastHit();
    check(`piece ${p.n}: focus lines highlighted and visible`, hit && hit.file === diff && hit.lines[0][0] === focus.first && isVisible(left, focus.first), { hit, visible: left && left.visibleRanges });
    await sleep(1000); // a late cursor event from opening the editors must not steal the focus highlight
    const later = lastHit();
    check(`piece ${p.n}: focus highlight still there a second later`, later && later.file === diff && later.lines[0][0] === focus.first && !later.pseudoLines, later);

    // Right → left: every pseudo line with a ref.
    const rightFailures: unknown[] = [];
    for (const [line, ref] of Object.entries(p.refs)) {
      await api.simulateClick('right', Number(line));
      await sleep(120);
      const h = lastHit();
      const ed = editorFor(vscode.ViewColumn.One, repo(ref.file));
      if (!(matches(h, ref) && isVisible(ed, ref.first))) {
        rightFailures.push({ line, ref, h, visible: ed && ed.visibleRanges });
      }
    }
    check(`piece ${p.n}: clicking each of ${Object.keys(p.refs).length} pseudo lines lights its real lines`, !rightFailures.length, rightFailures);

    // Review comments: their code opens the "before" version, and links back.
    const baseFailures: unknown[] = [];
    for (const [line, ref] of Object.entries(p.baseRefs || {})) {
      const baseFile = path.join(DIR, m.files[ref.file].base);
      await api.simulateClick('right', Number(line));
      await sleep(150);
      const h = lastHit();
      const be = vscode.window.visibleTextEditors.find((e) => e.viewColumn === vscode.ViewColumn.One && real(e.document.uri.fsPath) === real(baseFile));
      const opened = h && h.side === 'base' && h.file === ref.file && h.lines[0][0] === ref.first && isVisible(be, ref.first);
      await api.simulateClick('base', ref.first);
      await sleep(120);
      const back = lastHit();
      const linked = back && back.side === 'base' && (back.pseudoLines || []).includes(Number(line));
      if (!opened || !linked) baseFailures.push({ line, ref, h, back, visible: be && be.visibleRanges });
    }
    if (p.baseRefs) check(`piece ${p.n}: ${Object.keys(p.baseRefs).length} commented lines open the old code and link back`, !baseFailures.length, baseFailures);

    // Left → right: the first real line of every same-file ref.
    const leftFailures: unknown[] = [];
    for (const [line, ref] of Object.entries(p.refs).filter(([, r]) => r.file === diff)) {
      await api.simulateClick('right', Number(line)); // bring this file's diff back
      await sleep(80);
      await api.simulateClick('left', ref.first);
      await sleep(120);
      const h = lastHit();
      const pseudo = h?.pseudoLines ?? [];
      const covered = pseudo.length > 0 && pseudo.every((pl) => p.refs[pl].first <= ref.first && ref.first <= p.refs[pl].last);
      const pe = editorFor(vscode.ViewColumn.Two, path.join(DIR, p.file));
      if (!(covered && pseudo.every((pl) => isVisible(pe, pl + 1)))) leftFailures.push({ line, ref, h });
    }
    check(`piece ${p.n}: clicking real lines lights their pseudo lines`, !leftFailures.length, leftFailures);
  }

  // VSCodeVim moves the cursor through the API (a `Command` selection change),
  // not as a mouse or keyboard event: those moves must be followed too.
  const vimFailures: unknown[] = [];
  for (const p of m.pieces.filter((x) => !only || only.includes(x.n))) {
    if (!p.diff || !p.focus) continue;
    const { diff, focus } = p;
    await api.openPiece(p.n);
    await sleep(700);
    // A start page has one ref per file, the focus itself: nothing else to move to.
    const other = Object.entries(p.refs).find(([, r]) => r.file === diff && r.first !== focus.first);
    if (!other) continue;
    const [line, ref] = other;
    const pe = editorFor(vscode.ViewColumn.Two, path.join(DIR, p.file));
    const le = editorFor(vscode.ViewColumn.One, repo(diff));
    if (!pe || !le) {
      vimFailures.push({ piece: p.n, missing: pe ? 'left' : 'right' });
      continue;
    }
    pe.selection = new vscode.Selection(Number(line), 0, Number(line), 0);
    await sleep(400);
    const h = lastHit();
    if (!matches(h, ref)) vimFailures.push({ piece: p.n, side: 'right', line, ref, h });
    const left = editorFor(vscode.ViewColumn.One, repo(diff)) ?? le;
    left.selection = new vscode.Selection(ref.first - 1, 0, ref.first - 1, 0);
    await sleep(400);
    const h2 = lastHit();
    const linked = h2?.pseudoLines ?? [];
    if (!(linked.length && linked.every((pl) => p.refs[pl].first <= ref.first && ref.first <= p.refs[pl].last))) {
      vimFailures.push({ piece: p.n, side: 'left', line, ref, h2 });
    }
  }
  check('vim-style (API) cursor moves are followed on both sides', !vimFailures.length, vimFailures);

  // "Ask Claude" selects the block (Claude Code is disabled here, so it falls back to a message).
  const p1 = m.pieces.find((p) => p.sections.length);
  if (!p1) throw new Error('no piece has a block to ask about');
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
  const lastN = m.pieces.at(-1)?.n;
  fs.writeFileSync(REQUEST_FILE, JSON.stringify({ manifest: manifestPath, piece: lastN, id: `test-${Date.now()}` }));
  await sleep(3500);
  check('request file: opens the requested piece', api.state().current === lastN, api.state());

  // The built-in example: opens on its start page, and its links work with a relative repoRoot.
  await vscode.commands.executeCommand('prWalkthrough.example');
  await sleep(700);
  const shown = vscode.window.visibleTextEditors.map((e) => e.document.uri.fsPath);
  check('example: opens on its start page', api.state().current === 0 && shown.some((f) => f.endsWith('pr-walkthrough-example/00-start-here.pwpy')), shown);
  await api.openPiece(2);
  await sleep(500);
  await api.simulateClick('right', 9);
  await sleep(300);
  const exampleHit = lastHit();
  check('example: a pseudo line lights its real lines', exampleHit?.file === 'shop/price.py' && exampleHit.lines[0][0] === 11, exampleHit);

  fs.writeFileSync(path.join(DIR, '.test-results.json'), JSON.stringify(results, null, 1));
  const failed = results.filter((r) => !r.ok);
  console.log(`${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) throw new Error(`${failed.length} checks failed:\n${JSON.stringify(failed, null, 1).slice(0, 4000)}`);
}
