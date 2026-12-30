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
  file: string;
  lines: { text: string; ref?: Ref }[];
  question: string;
}

/** "+" added, "-" removed, " " unchanged, then the line itself. */
function diff(source: string): RealLine[] {
  let n = 0;
  return source.split('\n').map((raw) => {
    const kind = raw[0] === '+' ? 'add' : raw[0] === '-' ? 'del' : '';
    return { n: kind === 'del' ? null : ++n, text: raw.slice(1), kind };
  });
}

const files: Record<string, RealLine[]> = {
  'shop/price.py': diff(`+def discount(amount, percent):
+    if percent < 0 or percent > 100:
+        raise ValueError("percent must be 0 to 100")
+    return amount * (100 - percent) / 100
+
+
-def total(items):
+def total(items, percent=0):
     result = 0
     for item in items:
         result += item["price"]
-    return result
+    return discount(result, percent)`),
  'tests/test_price.py': diff(`+from shop.price import discount
+
+
+def test_discount():
+    assert discount(200, 10) == 180`),
};

const PRICE = 'shop/price.py';
const TEST = 'tests/test_price.py';
const pieces: DemoPiece[] = [
  {
    title: '1. The discount rule',
    why: 'The shop wants to take a percentage off, without ever paying the customer by mistake.',
    file: PRICE,
    lines: [
      { text: 'def discount(amount, percent):', ref: { file: PRICE, first: 1, last: 1 } },
      { text: '    stop if percent is not 0 to 100', ref: { file: PRICE, first: 2, last: 3 } },
      { text: '    return amount minus that percent', ref: { file: PRICE, first: 4, last: 4 } },
    ],
    question: 'Your turn: what does discount(200, 10) return?',
  },
  {
    title: '2. The total uses it',
    why: 'The total adds up every price first, and takes the discount off at the end.',
    file: PRICE,
    lines: [
      { text: 'def total(items, percent=0):  # 0 = no discount', ref: { file: PRICE, first: 7, last: 7 } },
      { text: '    add up every price', ref: { file: PRICE, first: 8, last: 10 } },
      { text: '    return discount(result, percent)', ref: { file: PRICE, first: 11, last: 11 } },
    ],
    question: 'Your turn: what happens to old code that calls total(items)?',
  },
  {
    title: '3. The test',
    why: 'One example, with numbers you can check in your head.',
    file: TEST,
    lines: [
      { text: '# 10% off 200 leaves 180', ref: { file: TEST, first: 4, last: 5 } },
      { text: '# it calls the rule from piece 1', ref: { file: PRICE, first: 1, last: 4 } },
    ],
    question: 'Your turn: which case would you test next?',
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

const covers = (ref: Ref | undefined, file: string, n: number | null) =>
  ref !== undefined && n !== null && ref.file === file && ref.first <= n && n <= ref.last;

function show(piece: DemoPiece, lit: number, focus?: 'real' | 'pseudo', focusLine?: number): void {
  const ref = piece.lines[lit].ref;
  const file = ref?.file ?? piece.file;
  find('file').textContent = `${file}, before and after`;
  find('why').textContent = piece.why;
  find('question').textContent = piece.question;

  find('pieces').replaceChildren(
    ...pieces.map((p) => {
      const button = document.createElement('button');
      button.textContent = p.title;
      button.setAttribute('aria-current', String(p === piece));
      button.addEventListener('click', () => show(p, 0));
      return button;
    }),
  );
  const real = files[file].map(({ n, text, kind }) => {
    const target = piece.lines.findIndex((l) => covers(l.ref, file, n));
    const classes = `${kind} ${covers(ref, file, n) ? 'lit' : ''}`;
    return line(n === null ? '−' : String(n), text, classes, target < 0 ? undefined : () => show(piece, target, 'real', n ?? 0));
  });
  find('real').replaceChildren(...real);
  const pseudo = piece.lines.map((l, i) => {
    const range = l.ref ? `L${l.ref.first}${l.ref.last > l.ref.first ? `-${l.ref.last}` : ''}` : '';
    return line(range, l.text, i === lit ? 'lit' : '', () => show(piece, i, 'pseudo'));
  });
  find('pseudo').replaceChildren(...pseudo);

  // Rebuilding the lines drops the keyboard focus: put it back on the same line.
  if (focus === 'pseudo') pseudo[lit].focus();
  if (focus === 'real') real[files[file].findIndex((l) => l.n === focusLine)]?.focus();
}

show(pieces[0], 1);
