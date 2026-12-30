// The shape of walkthrough.json.

/** Real lines (1-based, inclusive) that a pseudo line stands for. */
export interface Ref {
  file: string;
  first: number;
  last: number;
}

/** Keyed by the 0-based line of the pseudo file. */
export type Refs = Record<string, Ref>;

export interface Section {
  start: number;
  end: number;
  name: string;
}

export interface Piece {
  n: number;
  title: string;
  file: string;
  /** Repo path shown on the left, or null for a piece without a diff. */
  diff: string | null;
  focus: Ref | null;
  refs: Refs;
  /** Lines that point into the "before" version instead. */
  baseRefs?: Refs;
  sections: Section[];
  question: { start: number; end: number } | null;
  why: string;
}

export interface FileInfo {
  /** Path of the "before" copy, relative to walkthrough.json. */
  base: string;
  label: string;
  short: string;
}

export interface Manifest {
  title: string;
  /** Absolute, or relative to walkthrough.json. */
  repoRoot: string;
  files: Record<string, FileInfo>;
  pieces: Piece[];
}

export type Side = 'base';

/** The last highlight, on either side. */
export interface Hit {
  file: string;
  lines: [number, number][];
  pseudoLines?: number[];
  side?: Side;
}
