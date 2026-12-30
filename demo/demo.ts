// The demo page: the same two linked panes as the extension, on a made-up PR.
import type { Ref } from '../src/types';

interface RealLine {
  n: number | null;
  text: string;
  kind: '' | 'add' | 'del';
}

interface DemoPiece {
  title: string;
  why: string;
  lines: { text: string; ref: Ref }[];
  question: string;
  answers: { text: string; right?: true; because: string }[];
}

/** "+" added, "-" removed, " " unchanged, then the line itself. */
function diff(source: string): RealLine[] {
  let n = 0;
  return source.split('\n').map((raw) => {
    const kind = raw[0] === '+' ? 'add' : raw[0] === '-' ? 'del' : '';
    return { n: kind === 'del' ? null : ++n, text: raw.slice(1), kind };
  });
}

const PRICE = 'shop/price.py';
const TEST = 'tests/test_price.py';

const files: Record<string, RealLine[]> = {
  [PRICE]: diff(`+def discount(amount, percent):
+    if percent < 0 or percent > 100:
+        raise ValueError("percent must be 0 to 100")
+    return amount * (100 - percent) / 100
+
-def total(items):
+def total(items, percent=0):
     result = 0
     for item in items:
         result += item["price"] * item["count"]
-    return result
+    return discount(result, percent)`),
  [TEST]: diff(`+from shop.price import discount, total
+
+def test_discount():
+    assert discount(200, 10) == 180
+
+def test_total_without_a_code():
+    assert total([{"price": 5, "count": 2}]) == 10`),
};

const at = (file: string, first: number, last = first): Ref => ({ file, first, last });

const pieces: DemoPiece[] = [
  {
    title: 'The discount rule',
    why: 'Shoppers can now type a code to pay less. This works out the new price, and refuses codes that make no sense.',
    lines: [
      { text: 'def discount(amount, percent):', ref: at(PRICE, 1) },
      { text: '    stop if percent is not 0 to 100', ref: at(PRICE, 2, 3) },
      { text: '    return amount, minus that percent', ref: at(PRICE, 4) },
    ],
    question: 'A code takes 10% off a basket of 200. What does discount(200, 10) return?',
    answers: [
      { text: '20', because: 'Not quite. 20 is what comes off. The function returns what is left to pay.' },
      { text: '180', right: true, because: 'Right. 200 times 90, divided by 100, is 180.' },
      { text: 'An error', because: 'Not quite. 10 is between 0 and 100, so the check lets it through.' },
    ],
  },
  {
    title: 'The total uses it',
    why: 'The basket adds up every item first. The discount comes off once, at the very end.',
    lines: [
      { text: 'def total(items, percent=0):', ref: at(PRICE, 6) },
      { text: '    add up price times count', ref: at(PRICE, 7, 9) },
      { text: '    return discount(that sum)', ref: at(PRICE, 10) },
    ],
    question: 'Old code still calls total(items), without a percent. What happens to it?',
    answers: [
      { text: 'It crashes', because: 'Not quite. percent=0 fills in the missing value.' },
      { text: 'It works as before', right: true, because: 'Right. No percent means 0, and 0% off changes nothing.' },
    ],
  },
  {
    title: 'The tests',
    why: 'Two small examples, with numbers you can check in your head.',
    lines: [
      { text: '10% off 200 leaves 180', ref: at(TEST, 3, 4) },
      { text: 'no code: 2 items at 5 cost 10', ref: at(TEST, 6, 7) },
      { text: '# the rule from piece 1', ref: at(PRICE, 1, 4) },
    ],
    question: 'Which case do these tests miss?',
    answers: [
      { text: 'A percent of 150', right: true, because: 'Right. Nothing checks that a senseless code is refused.' },
      { text: 'A basket without a code', because: 'Not quite. The second test covers exactly that.' },
    ],
  },
];

function find(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`#${id} is missing`);
  return element;
}

const TOKENS =
  /(?<comment>#.*)|(?<string>"[^"]*")|(?<keyword>\b(?:def|return|if|or|for|in|raise|from|import|assert)\b)|(?<number>\b\d+\b)/g;

function paint(text: string): Node[] {
  const nodes: Node[] = [];
  let from = 0;
  for (const match of text.matchAll(TOKENS)) {
    const kind = Object.entries(match.groups ?? {}).find(([, value]) => value !== undefined)?.[0] ?? '';
    const token = document.createElement('span');
    token.className = kind;
    token.textContent = match[0];
    nodes.push(document.createTextNode(text.slice(from, match.index)), token);
    from = match.index + match[0].length;
  }
  nodes.push(document.createTextNode(text.slice(from)));
  return nodes;
}

function line(label: string, text: string, className: string, onClick?: () => void): HTMLElement {
  const element = document.createElement(onClick ? 'button' : 'div');
  element.className = `line ${className}`.trim();
  const number = document.createElement('span');
  number.className = 'num';
  number.textContent = label;
  const code = document.createElement('span');
  code.append(...paint(text));
  element.append(number, code);
  if (onClick) element.addEventListener('click', onClick);
  return element;
}

const covers = (ref: Ref, file: string, n: number | null) => n !== null && ref.file === file && ref.first <= n && n <= ref.last;

/** One band across the gap, from the lit lines on the left to the lit line on the right. */
function drawRibbon(): void {
  const box = find('panes').getBoundingClientRect();
  const edges = (id: string) => {
    const lit = [...find(id).querySelectorAll('.lit')].map((e) => e.getBoundingClientRect());
    return { top: lit[0].top - box.top, bottom: lit[lit.length - 1].bottom - box.top };
  };
  const [left, right] = [edges('real'), edges('pseudo')];
  const x1 = find('real').getBoundingClientRect().right - box.left - 1;
  const x2 = find('pseudo').getBoundingClientRect().left - box.left + 1;
  const mid = (x1 + x2) / 2;
  document
    .querySelector('#ribbon path')
    ?.setAttribute(
      'd',
      `M${x1} ${left.top}C${mid} ${left.top} ${mid} ${right.top} ${x2} ${right.top}V${right.bottom}` +
        `C${mid} ${right.bottom} ${mid} ${left.bottom} ${x1} ${left.bottom}Z`,
    );
}

function ask(piece: DemoPiece): void {
  find('question').textContent = piece.question;
  find('verdict').textContent = '';
  find('answers').replaceChildren(
    ...piece.answers.map((answer) => {
      const button = document.createElement('button');
      button.textContent = answer.text;
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => {
        for (const other of find('answers').children) other.setAttribute('aria-pressed', String(other === button));
        find('verdict').textContent = answer.because;
      });
      return button;
    }),
  );
}

function open(piece: DemoPiece): void {
  find('why').textContent = piece.why;
  find('pieces').replaceChildren(
    ...pieces.map((p) => {
      const button = document.createElement('button');
      button.textContent = p.title;
      button.setAttribute('aria-current', String(p === piece));
      button.addEventListener('click', () => {
        open(p);
        find('pieces').querySelector<HTMLElement>('[aria-current="true"]')?.focus();
      });
      return button;
    }),
  );
  ask(piece);
  light(piece, piece === pieces[0] ? 1 : 0);
}

function light(piece: DemoPiece, lit: number, focus?: 'real' | 'pseudo', focusLine?: number): void {
  const { ref } = piece.lines[lit];
  const { file } = ref;
  find('file').textContent = file;
  const real = files[file].map(({ n, text, kind }) => {
    const target = piece.lines.findIndex((l) => covers(l.ref, file, n));
    const classes = covers(ref, file, n) ? 'lit' : kind;
    return line(n === null ? '−' : String(n), text, classes, target < 0 ? undefined : () => light(piece, target, 'real', n ?? 0));
  });
  find('real').replaceChildren(...real);
  const pseudo = piece.lines.map((l, i) => {
    const range = `L${l.ref.first}${l.ref.last > l.ref.first ? `-${l.ref.last}` : ''}`;
    return line(range, l.text, i === lit ? 'lit' : '', () => light(piece, i, 'pseudo'));
  });
  find('pseudo').replaceChildren(...pseudo);
  drawRibbon();

  // Rebuilding the lines drops the keyboard focus: put it back on the same line.
  if (focus === 'pseudo') pseudo[lit].focus({ preventScroll: true });
  if (focus === 'real') real[files[file].findIndex((l) => l.n === focusLine)]?.focus({ preventScroll: true });
}

open(pieces[0]);
new ResizeObserver(drawRibbon).observe(find('panes'));
void document.fonts.ready.then(drawRibbon);
