// PR Walkthrough (local): a guided PR tour driven by a walkthrough.json.
// Left column: the real diff (PR base ⟷ working file). Right column: one
// pseudo-Python file per piece. Clicking a line on either side highlights the
// matching line(s) on the other. See src/types.ts for the manifest format.
// Lines of a review comment's code (piece.baseRefs, optional) open the "before"
// version of the file instead, in its own tab in the left column.

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { Hit, Manifest, Piece, Ref, Refs, Side } from './types';

interface Walkthrough {
  path: string;
  dir: string;
  data: Manifest;
  pieceByReal: Map<string, Piece>;
  fileByReal: Map<string, string>;
  baseByReal: Map<string, string>;
  baseReal: string;
}

interface Request {
  manifest: string;
  piece?: number;
  id: string;
}

type Decoration = 'ref' | 'foreignRef' | 'baseRef' | 'hit';

const KEY_MANIFEST = 'prWalkthrough.manifestPath';
const KEY_CURRENT = 'prWalkthrough.current';
const KEY_VISITED = 'prWalkthrough.visited';
const KEY_REQUEST = 'prWalkthrough.lastRequestId';
// Written by the script that builds the walkthrough: {manifest, piece, id}. Lets a script drive the
// tour without the confirmation dialog VS Code shows for vscode:// links.
const REQUEST_FILE =
  process.env.PR_WALKTHROUGH_REQUEST_FILE || path.join(os.homedir(), '.pr-walkthrough', 'request.json');
// The chat panel (default) and the terminal CLI use different commands.
// claude-code.insertAtMentioned only reaches a CLI connected to the IDE, so in
// the panel it silently does nothing.
const PANEL_ASK_COMMAND = 'claude-vscode.insertAtMention'; // ⌥K
const TERMINAL_ASK_COMMAND = 'claude-code.insertAtMentioned'; // ⌘⌥K
const { Mouse, Keyboard, Command } = vscode.TextEditorSelectionChangeKind;
// VS Code collapses normal spaces in decoration text, which would break the column.
const NBSP = '\u00a0';

let context: vscode.ExtensionContext;
let output: vscode.OutputChannel;
let wt: Walkthrough | null = null;
let current: Piece | null = null;
let lastHit: Hit | null = null;
let followTimer: NodeJS.Timeout | undefined;
// Cursor moves made through the API (VSCodeVim's j/k, our own editor opening)
// arrive as `Command`. Ours are ignored by muting follow until this time.
let quietUntil = 0;

function quiet(ms: number): void {
  quietUntil = Math.max(quietUntil, Date.now() + ms);
}
let statusItem: vscode.StatusBarItem;
let tree: PiecesTree;
let lenses: PieceLenses;
const decos = {} as Record<Decoration, vscode.TextEditorDecorationType>;
const realCache = new Map<string, string>();

function tour(): Walkthrough {
  if (!wt) throw new Error('no walkthrough loaded');
  return wt;
}

function reason(err: unknown): string {
  return err instanceof Error ? (err.stack ?? err.message) : String(err);
}

function realpath(p: string): string {
  const cached = realCache.get(p);
  if (cached !== undefined) return cached;
  let r: string;
  try {
    r = fs.realpathSync(p);
  } catch {
    r = path.resolve(p);
  }
  realCache.set(p, r);
  return r;
}

function log(message: string): void {
  output.appendLine(`[${new Date().toISOString()}] ${message}`);
}

// ── loading ───────────────────────────────────────────────────────────────

function load(manifestPath: string): void {
  const data = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Manifest;
  const dir = path.dirname(manifestPath);
  data.repoRoot = path.resolve(dir, data.repoRoot); // the example uses a relative one
  realCache.clear();
  const pieceByReal = new Map<string, Piece>();
  for (const p of data.pieces) pieceByReal.set(realpath(path.join(dir, p.file)), p);
  const fileByReal = new Map<string, string>();
  for (const repoPath of Object.keys(data.files)) {
    fileByReal.set(realpath(path.join(data.repoRoot, repoPath)), repoPath);
  }
  const baseByReal = new Map<string, string>();
  for (const [repoPath, info] of Object.entries(data.files)) baseByReal.set(realpath(path.join(dir, info.base)), repoPath);
  const previousPath = wt && wt.path;
  wt = { path: manifestPath, dir, data, pieceByReal, fileByReal, baseByReal, baseReal: realpath(path.join(dir, 'base')) };
  // Another walkthrough starts from the beginning, with nothing read yet.
  const isAnother = context.globalState.get<string>(KEY_MANIFEST) !== manifestPath;
  if (isAnother) context.globalState.update(KEY_VISITED, []);
  const currentN = isAnother ? undefined : (current?.n ?? context.globalState.get<number>(KEY_CURRENT));
  current = data.pieces.find((p) => p.n === currentN) || null;
  context.globalState.update(KEY_MANIFEST, manifestPath);
  vscode.commands.executeCommand('setContext', 'prWalkthrough.loaded', true);
  if (previousPath !== manifestPath) {
    if (previousPath) fs.unwatchFile(previousPath);
    fs.watchFile(manifestPath, { interval: 1000 }, (now, before) => {
      if (now.mtimeMs === before.mtimeMs) return;
      try {
        load(manifestPath);
        log('manifest reloaded');
      } catch (err) {
        log(`manifest reload failed: ${reason(err)}`);
      }
    });
  }
  refreshUi();
  for (const ed of vscode.window.visibleTextEditors) decorateRefs(ed);
  log(`loaded ${manifestPath}`);
}

function pieceOfDoc(doc: vscode.TextDocument): Piece | null {
  if (!wt || doc.uri.scheme !== 'file') return null;
  return wt.pieceByReal.get(realpath(doc.uri.fsPath)) || null;
}

function repoFileOfDoc(doc: vscode.TextDocument): string | null {
  if (!wt || doc.uri.scheme !== 'file') return null;
  return wt.fileByReal.get(realpath(doc.uri.fsPath)) || null;
}

function baseFileOfDoc(doc: vscode.TextDocument): string | null {
  if (!wt || doc.uri.scheme !== 'file') return null;
  return wt.baseByReal.get(realpath(doc.uri.fsPath)) || null;
}

function isBaseUri(uri: vscode.Uri): boolean {
  return uri.scheme === 'file' && realpath(uri.fsPath).startsWith(tour().baseReal + path.sep);
}

function pieceTitle(p: Piece): string {
  return p.n === 0 ? p.title : `Piece ${p.n}: ${p.title}`;
}

function lastPieceN(): number {
  return tour().data.pieces.at(-1)?.n ?? 0;
}

// ── decorations ───────────────────────────────────────────────────────────

function lineLabel(ref: Ref): string {
  return ref.first === ref.last ? `L${ref.first}` : `L${ref.first}-${ref.last}`;
}

function refLabel(piece: Piece, ref: Ref): string {
  const range = lineLabel(ref);
  return ref.file === piece.diff ? range : `${tour().data.files[ref.file].short}:${range}`;
}

// Real line numbers in front of every pseudo line, as a fixed-width column.
function decorateRefs(ed: vscode.TextEditor): void {
  const piece = pieceOfDoc(ed.document);
  if (!piece) return;
  const baseRefs: Refs = piece.baseRefs || {};
  const labels = new Map(Object.entries(piece.refs).map(([i, r]) => [Number(i), refLabel(piece, r)]));
  for (const [i, r] of Object.entries(baseRefs)) labels.set(Number(i), `old ${lineLabel(r)}`);
  if (!labels.size) return;
  const width = Math.max(...[...labels.values()].map((l) => l.length)) + 2;
  const local: vscode.DecorationOptions[] = [];
  const foreign: vscode.DecorationOptions[] = [];
  const before: vscode.DecorationOptions[] = [];
  for (let i = 0; i < ed.document.lineCount; i++) {
    const label = labels.get(i) || '';
    const option = {
      range: new vscode.Range(i, 0, i, 0),
      renderOptions: { before: { contentText: label.padEnd(width, NBSP) } },
    };
    const ref = piece.refs[String(i)];
    (baseRefs[String(i)] ? before : ref && ref.file !== piece.diff ? foreign : local).push(option);
  }
  ed.setDecorations(decos.ref, local);
  ed.setDecorations(decos.foreignRef, foreign);
  ed.setDecorations(decos.baseRef, before);
}

function lineRange(first: number, last: number): vscode.Range {
  return new vscode.Range(first - 1, 0, last - 1, 0);
}

// ── diff editor (left column) ─────────────────────────────────────────────

// The two sides of a diff editor report no viewColumn; a plain editor in the
// left column also counts.
function isLeftEditor(e: vscode.TextEditor): boolean {
  return e.viewColumn === undefined || e.viewColumn === vscode.ViewColumn.One;
}

function diffEditor(repoPath: string): vscode.TextEditor | undefined {
  const target = realpath(path.join(tour().data.repoRoot, repoPath));
  const candidates = vscode.window.visibleTextEditors.filter(
    (e) => isLeftEditor(e) && e.document.uri.scheme === 'file' && realpath(e.document.uri.fsPath) === target,
  );
  return candidates.find((e) => e.viewColumn === undefined) || candidates[0];
}

async function waitFor<T>(fn: () => T, ms = 3000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = fn();
    if (value || Date.now() - start > ms) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function showDiff(repoPath: string): Promise<vscode.TextEditor | undefined> {
  const { data, dir } = tour();
  const info = data.files[repoPath];
  const left = vscode.Uri.file(path.join(dir, info.base));
  const right = vscode.Uri.file(path.join(data.repoRoot, repoPath));
  await vscode.commands.executeCommand('vscode.diff', left, right, `${info.label} · before ⟷ after PR`, {
    viewColumn: vscode.ViewColumn.One,
    preview: false,
    preserveFocus: true,
  });
  const ed = await waitFor(() => diffEditor(repoPath));
  quiet(500); // the new diff editor reports its initial cursor as a Command move
  if (!ed) {
    const seen = vscode.window.visibleTextEditors.map((e) => `${e.viewColumn}:${e.document.uri.toString()}`);
    log(`diff editor for ${repoPath} did not become visible; visible: ${seen.join(' | ')}`);
  }
  return ed;
}

// The "before" version in its own tab. The diff's own left side can't be used: VS Code
// shows an inline diff when the column is narrow, and then that side isn't on screen.
function baseEditor(repoPath: string): vscode.TextEditor | undefined {
  const { data, dir } = tour();
  const target = realpath(path.join(dir, data.files[repoPath].base));
  return vscode.window.visibleTextEditors.find(
    (e) => e.viewColumn === vscode.ViewColumn.One && e.document.uri.scheme === 'file' && realpath(e.document.uri.fsPath) === target,
  );
}

async function showBase(repoPath: string): Promise<vscode.TextEditor | undefined> {
  const { data, dir } = tour();
  const info = data.files[repoPath];
  await vscode.commands.executeCommand(
    'vscode.open',
    vscode.Uri.file(path.join(dir, info.base)),
    { viewColumn: vscode.ViewColumn.One, preview: true, preserveFocus: true },
    `${info.label} · before`,
  );
  const ed = await waitFor(() => baseEditor(repoPath));
  quiet(500);
  if (!ed) log(`"before" version of ${repoPath} did not become visible`);
  return ed;
}

// Highlight real lines on the left; opens that file's diff (or, for side 'base', its
// "before" version) if needed.
async function highlight(refs: Ref[], side?: Side): Promise<void> {
  if (!refs.length) return;
  const file = refs[0].file;
  const same = refs.filter((r) => r.file === file);
  const ed = side === 'base' ? baseEditor(file) || (await showBase(file)) : diffEditor(file) || (await showDiff(file));
  if (!ed) return;
  for (const other of vscode.window.visibleTextEditors) {
    if (other !== ed && !pieceOfDoc(other.document)) other.setDecorations(decos.hit, []);
  }
  ed.setDecorations(decos.hit, same.map((r) => lineRange(r.first, r.last)));
  const first = Math.min(...same.map((r) => r.first));
  const last = Math.max(...same.map((r) => r.last));
  ed.revealRange(lineRange(first, last), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  lastHit = { file, lines: same.map((r) => [r.first, r.last]), ...(side ? { side } : {}) };
  writeStateSoon('highlight');
}

// ── following clicks ──────────────────────────────────────────────────────

function selectedLines(ed: vscode.TextEditor): number[] {
  const lines = new Set<number>();
  for (const s of ed.selections) {
    const end = s.end.line > s.start.line && s.end.character === 0 ? s.end.line - 1 : s.end.line;
    for (let l = s.start.line; l <= end; l++) lines.add(l);
  }
  return [...lines].sort((a, b) => a - b);
}

// Right → left: the pseudo lines under the cursor light up their real lines.
async function followPseudo(ed: vscode.TextEditor, piece: Piece): Promise<void> {
  const lines = selectedLines(ed).map(String);
  const refs = lines.map((l) => piece.refs[l]).filter(Boolean);
  const baseRefs = lines.map((l) => (piece.baseRefs || {})[l]).filter(Boolean);
  if (!refs.length && !baseRefs.length) return;
  ed.setDecorations(decos.hit, []);
  if (refs.length) await highlight(refs);
  else await highlight(baseRefs, 'base');
}

// Left → right: the real line under the cursor lights up its pseudo line(s).
function followReal(ed: vscode.TextEditor, repoPath: string, side?: Side): void {
  if (!current) return;
  const pseudo = vscode.window.visibleTextEditors.find((e) => pieceOfDoc(e.document) === current);
  if (!pseudo) return;
  const line = ed.selection.active.line + 1;
  const hits = Object.entries((side === 'base' ? current.baseRefs : current.refs) || {})
    .filter(([, r]) => r.file === repoPath && r.first <= line && line <= r.last)
    .map(([i, r]) => ({ i: Number(i), r, span: r.last - r.first }));
  if (!hits.length) {
    pseudo.setDecorations(decos.hit, []);
    return;
  }
  const tightest = Math.min(...hits.map((h) => h.span));
  const best = hits.filter((h) => h.span === tightest);
  pseudo.setDecorations(decos.hit, best.map((h) => new vscode.Range(h.i, 0, h.i, 0)));
  pseudo.revealRange(new vscode.Range(best[0].i, 0, best[0].i, 0), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  ed.setDecorations(decos.hit, best.map((h) => lineRange(h.r.first, h.r.last)));
  lastHit = { file: repoPath, lines: best.map((h) => [h.r.first, h.r.last]), pseudoLines: best.map((h) => h.i), ...(side ? { side } : {}) };
  writeStateSoon('followReal');
}

function onSelection(event: vscode.TextEditorSelectionChangeEvent): void {
  if (!wt) return;
  const byUser = event.kind === Mouse || event.kind === Keyboard;
  const byApi = event.kind === Command && Date.now() >= quietUntil;
  if (!byUser && !byApi) return;
  const ed = event.textEditor;
  clearTimeout(followTimer);
  const piece = pieceOfDoc(ed.document);
  if (piece) {
    followTimer = setTimeout(() => followPseudo(ed, piece).catch((err) => log(reason(err))), 80);
    return;
  }
  const repoPath = repoFileOfDoc(ed.document);
  const basePath = repoPath ? null : baseFileOfDoc(ed.document);
  if (repoPath) followTimer = setTimeout(() => followReal(ed, repoPath), 80);
  else if (basePath) followTimer = setTimeout(() => followReal(ed, basePath, 'base'), 80);
}

// ── pieces ────────────────────────────────────────────────────────────────

async function openPiece(n: number): Promise<void> {
  if (!wt) {
    vscode.window.showWarningMessage('PR Walkthrough: no walkthrough loaded.');
    return;
  }
  const piece = wt.data.pieces.find((p) => p.n === n);
  if (!piece) return;
  quietUntil = Infinity; // opening editors moves cursors: don't follow them
  try {
    await showPiece(piece);
  } finally {
    quietUntil = Date.now() + 400;
  }
}

async function showPiece(piece: Piece): Promise<void> {
  const { dir } = tour();
  const n = piece.n;
  current = piece;
  context.globalState.update(KEY_CURRENT, n);
  const visited = new Set(context.globalState.get<number[]>(KEY_VISITED, []));
  visited.add(n);
  await context.globalState.update(KEY_VISITED, [...visited]);
  refreshUi();

  if (piece.diff) await showDiff(piece.diff);
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(dir, piece.file)));
  const ed = await vscode.window.showTextDocument(doc, {
    viewColumn: vscode.ViewColumn.Two,
    preview: false,
    preserveFocus: false,
  });
  ed.selection = new vscode.Selection(0, 0, 0, 0);
  ed.revealRange(new vscode.Range(0, 0, 0, 0), vscode.TextEditorRevealType.AtTop);
  decorateRefs(ed);
  if (piece.focus) await highlight([piece.focus]);
  await closeStaleTabs(piece);
  writeStateSoon('openPiece');
}

// Keep the layout to two tabs: close the other pieces and diffs we opened.
async function closeStaleTabs(piece: Piece): Promise<void> {
  const { data, dir, pieceByReal, baseByReal } = tour();
  const keepPiece = realpath(path.join(dir, piece.file));
  const keepDiff = piece.diff ? realpath(path.join(data.repoRoot, piece.diff)) : null;
  const stale: vscode.Tab[] = [];
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      if (tab.isDirty) continue;
      const input = tab.input;
      if (input instanceof vscode.TabInputText && input.uri.scheme === 'file') {
        const r = realpath(input.uri.fsPath);
        if ((pieceByReal.has(r) && r !== keepPiece) || baseByReal.has(r)) stale.push(tab);
      } else if (input instanceof vscode.TabInputTextDiff && isBaseUri(input.original)) {
        if (input.modified.scheme !== 'file' || realpath(input.modified.fsPath) !== keepDiff) stale.push(tab);
      }
    }
  }
  if (stale.length) await vscode.window.tabGroups.close(stale, true);
}

async function step(delta: number): Promise<void> {
  if (!wt) return;
  const n = current ? current.n + delta : 0;
  await openPiece(Math.max(0, Math.min(lastPieceN(), n)));
}

async function pick(): Promise<void> {
  if (!wt) return;
  const { data } = wt;
  const visited = new Set(context.globalState.get<number[]>(KEY_VISITED, []));
  const items = data.pieces.map((p) => ({
    label: `${current && current.n === p.n ? '$(arrow-right)' : visited.has(p.n) ? '$(pass-filled)' : '$(circle-large-outline)'} ${pieceTitle(p)}`,
    description: p.diff ? data.files[p.diff].label : '',
    detail: p.why,
    n: p.n,
  }));
  const choice = await vscode.window.showQuickPick(items, { placeHolder: data.title, matchOnDetail: true });
  if (choice) await openPiece(choice.n);
}

// Select a block and hand it to Claude Code as an @-mention.
async function ask(uriString: string, start: number, end: number): Promise<void> {
  const uri = vscode.Uri.parse(uriString);
  const visible = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === uriString);
  const doc = visible?.document ?? (await vscode.workspace.openTextDocument(uri));
  const ed = await vscode.window.showTextDocument(doc, {
    viewColumn: visible ? visible.viewColumn : vscode.ViewColumn.Two,
    preserveFocus: false,
  });
  const last = Math.min(end, ed.document.lineCount - 1);
  quiet(400); // followed explicitly below
  ed.selection = new vscode.Selection(start, 0, last, ed.document.lineAt(last).text.length);
  const piece = pieceOfDoc(ed.document);
  if (piece) await followPseudo(ed, piece);
  const commands = await vscode.commands.getCommands(true);
  const useTerminal = vscode.workspace.getConfiguration('claudeCode').get('useTerminal', false);
  const askCommand = useTerminal ? TERMINAL_ASK_COMMAND : PANEL_ASK_COMMAND;
  if (commands.includes(askCommand)) {
    await vscode.commands.executeCommand(askCommand, ...(useTerminal ? [] : ['mentionKey']));
  } else {
    vscode.window.showInformationMessage('Block selected: ask your question in Claude Code, it sees the selection.');
  }
}

// ── UI: status bar, Explorer panel, links inside the piece files ──────────

class PiecesTree implements vscode.TreeDataProvider<Piece> {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.emitter.event;

  refresh(): void {
    this.emitter.fire();
  }

  getChildren(element?: Piece): Piece[] {
    return element || !wt ? [] : wt.data.pieces;
  }

  getTreeItem(p: Piece): vscode.TreeItem {
    const visited = new Set(context.globalState.get<number[]>(KEY_VISITED, []));
    const item = new vscode.TreeItem(p.n === 0 ? p.title : `${p.n}. ${p.title}`);
    item.description = p.diff ? tour().data.files[p.diff].label : '';
    item.tooltip = p.why;
    const icon = current && current.n === p.n ? 'arrow-right' : visited.has(p.n) ? 'pass-filled' : 'circle-large-outline';
    item.iconPath = new vscode.ThemeIcon(icon);
    item.command = { command: 'prWalkthrough.goto', title: 'Open', arguments: [p.n] };
    return item;
  }
}

class PieceLenses implements vscode.CodeLensProvider {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.emitter.event;

  refresh(): void {
    this.emitter.fire();
  }

  provideCodeLenses(doc: vscode.TextDocument): vscode.CodeLens[] {
    const piece = pieceOfDoc(doc);
    if (!piece) return [];
    const pieces = tour().data.pieces;
    const i = pieces.indexOf(piece);
    const top = new vscode.Range(0, 0, 0, 0);
    const lens = (range: vscode.Range, title: string, command: string, args: unknown[] = []) =>
      new vscode.CodeLens(range, { title, command, arguments: args });
    const result: vscode.CodeLens[] = [];
    if (i > 0) result.push(lens(top, `◀ ${pieceTitle(pieces[i - 1])}`, 'prWalkthrough.goto', [pieces[i - 1].n]));
    result.push(lens(top, '☰ All pieces', 'prWalkthrough.pick'));
    if (piece.diff) result.push(lens(top, '⟳ Reset layout', 'prWalkthrough.goto', [piece.n]));
    if (i < pieces.length - 1) result.push(lens(top, `${pieceTitle(pieces[i + 1])} ▶`, 'prWalkthrough.goto', [pieces[i + 1].n]));
    for (const s of piece.sections) {
      const at = new vscode.Range(s.start, 0, s.start, 0);
      result.push(lens(at, '💬 Ask Claude about this block', 'prWalkthrough.ask', [doc.uri.toString(), s.start, s.end]));
    }
    if (piece.question) {
      const at = new vscode.Range(piece.question.start, 0, piece.question.start, 0);
      result.push(
        lens(at, '💬 Send this question to Claude, then type your answer', 'prWalkthrough.ask', [
          doc.uri.toString(),
          piece.question.start,
          piece.question.end,
        ]),
      );
    }
    return result;
  }
}

function refreshUi(): void {
  if (!wt) {
    statusItem.hide();
    return;
  }
  const total = lastPieceN();
  statusItem.text = current
    ? `$(mortar-board) ${current.n === 0 ? 'Start here' : `Piece ${current.n}/${total} · ${current.title}`}`
    : '$(mortar-board) PR walkthrough';
  statusItem.tooltip = 'PR Walkthrough: go to a piece';
  statusItem.show();
  tree.refresh();
  lenses.refresh();
}

// ── state file, for checking the layout from outside VS Code ──────────────

let stateTimer: NodeJS.Timeout | undefined;
function writeStateSoon(trigger: string): void {
  clearTimeout(stateTimer);
  stateTimer = setTimeout(() => {
    if (!wt) return;
    const state = {
      reason: trigger,
      at: new Date().toISOString(),
      current: current && current.n,
      lastHit,
      editors: vscode.window.visibleTextEditors.map((e) => ({
        path: e.document.uri.fsPath,
        column: e.viewColumn,
        visible: e.visibleRanges.map((r) => [r.start.line + 1, r.end.line + 1]),
        selection: e.selection.active.line + 1,
      })),
      tabs: vscode.window.tabGroups.all.map((g) => ({
        column: g.viewColumn,
        active: g.isActive,
        tabs: g.tabs.map((t) => (t.isActive ? `* ${t.label}` : t.label)),
      })),
    };
    fs.writeFileSync(path.join(wt.dir, '.state.json'), JSON.stringify(state, null, 1));
  }, 400);
}

// Test hooks for the URI handler: move the cursor as a click would.
async function simulateClick(side: string | null, line: number): Promise<void> {
  quiet(300); // followed explicitly below, not via the selection event
  if (side === 'right') {
    const ed = vscode.window.visibleTextEditors.find((e) => pieceOfDoc(e.document) === current);
    if (!ed || !current) return;
    ed.selection = new vscode.Selection(line, 0, line, 0);
    await followPseudo(ed, current);
  } else if (side === 'base') {
    const ed = vscode.window.visibleTextEditors.find((e) => e.viewColumn === vscode.ViewColumn.One && baseFileOfDoc(e.document));
    const file = ed && baseFileOfDoc(ed.document);
    if (!ed || !file) return;
    ed.selection = new vscode.Selection(line - 1, 0, line - 1, 0);
    followReal(ed, file, 'base');
  } else {
    const ed = vscode.window.visibleTextEditors.find((e) => isLeftEditor(e) && repoFileOfDoc(e.document));
    const file = ed && repoFileOfDoc(ed.document);
    if (!ed || !file) return;
    ed.selection = new vscode.Selection(line - 1, 0, line - 1, 0);
    followReal(ed, file);
  }
}

async function handleRequest(): Promise<void> {
  if (!fs.existsSync(REQUEST_FILE)) return;
  const request = JSON.parse(fs.readFileSync(REQUEST_FILE, 'utf8')) as Request;
  if (request.id === context.globalState.get(KEY_REQUEST)) return;
  await context.globalState.update(KEY_REQUEST, request.id);
  load(request.manifest);
  await openPiece(Number(request.piece || 0));
  log(`request ${request.id}: piece ${request.piece}`);
}

async function resume(): Promise<void> {
  const saved = context.globalState.get<string>(KEY_MANIFEST);
  if (!wt && saved && fs.existsSync(saved)) load(saved);
  if (!wt) {
    const example = 'Open the example';
    const choice = await vscode.window.showInformationMessage('No walkthrough is loaded yet.', example, 'Load walkthrough.json…');
    if (choice === example) await openExample();
    else if (choice) await vscode.commands.executeCommand('prWalkthrough.load');
    return;
  }
  await openPiece(current ? current.n : 0);
}

// Opened from a copy, so nothing is ever written in the extension's own folder.
async function openExample(): Promise<void> {
  const target = path.join(context.globalStorageUri.fsPath, 'pr-walkthrough-example');
  fs.mkdirSync(target, { recursive: true });
  fs.cpSync(context.asAbsolutePath('example'), target, { recursive: true, force: true });
  load(path.join(target, 'walkthrough.json'));
  await openPiece(0);
}

// ── activation ────────────────────────────────────────────────────────────

export function activate(ctx: vscode.ExtensionContext) {
  context = ctx;
  output = vscode.window.createOutputChannel('PR Walkthrough');
  decos.ref = vscode.window.createTextEditorDecorationType({
    before: { color: new vscode.ThemeColor('editorLineNumber.foreground') },
  });
  decos.foreignRef = vscode.window.createTextEditorDecorationType({
    before: { color: new vscode.ThemeColor('textLink.foreground') },
  });
  decos.baseRef = vscode.window.createTextEditorDecorationType({
    before: { color: new vscode.ThemeColor('gitDecoration.deletedResourceForeground') },
  });
  decos.hit = vscode.window.createTextEditorDecorationType({
    isWholeLine: true,
    backgroundColor: 'rgba(255, 191, 0, 0.18)',
    borderColor: 'rgba(255, 191, 0, 0.9)',
    borderStyle: 'solid',
    borderWidth: '0 0 0 3px',
    overviewRulerColor: 'rgba(255, 191, 0, 0.9)',
    overviewRulerLane: vscode.OverviewRulerLane.Full,
  });
  statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusItem.command = 'prWalkthrough.pick';
  tree = new PiecesTree();
  lenses = new PieceLenses();

  ctx.subscriptions.push(
    output,
    statusItem,
    ...Object.values(decos),
    vscode.window.createTreeView('prWalkthrough.pieces', { treeDataProvider: tree }),
    vscode.languages.registerCodeLensProvider({ scheme: 'file', pattern: '**/pr-walkthrough*/**' }, lenses),
    vscode.window.onDidChangeTextEditorSelection(onSelection),
    vscode.window.onDidChangeVisibleTextEditors((eds) => eds.forEach(decorateRefs)),
    vscode.commands.registerCommand('prWalkthrough.goto', (n: number) => openPiece(n)),
    vscode.commands.registerCommand('prWalkthrough.next', () => step(1)),
    vscode.commands.registerCommand('prWalkthrough.previous', () => step(-1)),
    vscode.commands.registerCommand('prWalkthrough.pick', pick),
    vscode.commands.registerCommand('prWalkthrough.ask', ask),
    vscode.commands.registerCommand('prWalkthrough.resume', resume),
    vscode.commands.registerCommand('prWalkthrough.example', openExample),
    vscode.commands.registerCommand('prWalkthrough.load', async () => {
      const picked = await vscode.window.showOpenDialog({ filters: { Walkthrough: ['json'] }, canSelectMany: false });
      if (picked) load(picked[0].fsPath);
    }),
    vscode.window.registerUriHandler({
      async handleUri(uri) {
        const q = new URLSearchParams(uri.query);
        try {
          const manifest = q.get('manifest');
          if (manifest) load(manifest);
          if (uri.path === '/open') await openPiece(Number(q.get('piece') || 0));
          if (uri.path === '/click') await simulateClick(q.get('side'), Number(q.get('line')));
          writeStateSoon(`uri ${uri.path}`);
        } catch (err) {
          log(reason(err));
          vscode.window.showErrorMessage(`PR Walkthrough: ${err instanceof Error ? err.message : err}`);
        }
      },
    }),
    {
      dispose: () => {
        if (wt) fs.unwatchFile(wt.path);
      },
    },
    { dispose: () => fs.unwatchFile(REQUEST_FILE) },
  );

  const saved = ctx.globalState.get<string>(KEY_MANIFEST);
  if (saved && fs.existsSync(saved)) {
    try {
      load(saved);
    } catch (err) {
      log(`could not load ${saved}: ${reason(err)}`);
    }
  }
  const onRequest = () => handleRequest().catch((err) => log(`request failed: ${reason(err)}`));
  fs.watchFile(REQUEST_FILE, { interval: 1000 }, onRequest);
  onRequest();

  // Used by the integration test (test/suite.ts).
  return {
    load,
    openPiece,
    simulateClick,
    ask,
    state: () => ({ current: current && current.n, lastHit }),
  };
}

export type Api = ReturnType<typeof activate>;

export function deactivate(): void {}
