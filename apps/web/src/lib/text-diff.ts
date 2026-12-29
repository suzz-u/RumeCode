export type PreviewDiffKind = 'same' | 'add' | 'del' | 'gap';

export interface PreviewDiffLine {
  kind: PreviewDiffKind;
  text: string;
}

export interface PreviewDiffResult {
  lines: PreviewDiffLine[];
  additions: number;
  deletions: number;
  truncated: boolean;
}

const MAX_LCS_CELLS = 250_000;
const MAX_PREVIEW_LINES = 1200;
const CONTEXT_LINES = 3;

function splitLines(text: string): string[] {
  return text === '' ? [] : text.split('\n');
}

export function buildPreviewDiff(currentText: string, nextText: string): PreviewDiffResult {
  const oldLines = splitLines(currentText);
  const newLines = splitLines(nextText);

  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const oldMiddle = oldLines.slice(prefix, oldLines.length - suffix);
  const newMiddle = newLines.slice(prefix, newLines.length - suffix);
  const changes: Array<{ kind: 'same' | 'add' | 'del'; text: string }> = [];
  for (let index = 0; index < prefix; index += 1) {
    changes.push({ kind: 'same', text: oldLines[index]! });
  }

  if (oldMiddle.length === 0) {
    for (const line of newMiddle) changes.push({ kind: 'add', text: line });
  } else if (newMiddle.length === 0) {
    for (const line of oldMiddle) changes.push({ kind: 'del', text: line });
  } else if (oldMiddle.length * newMiddle.length > MAX_LCS_CELLS) {
    for (const line of oldMiddle) changes.push({ kind: 'del', text: line });
    for (const line of newMiddle) changes.push({ kind: 'add', text: line });
  } else {
    const rows = oldMiddle.length;
    const cols = newMiddle.length;
    const table: Uint32Array[] = [];
    for (let row = 0; row <= rows; row += 1) {
      table.push(new Uint32Array(cols + 1));
    }
    for (let row = 1; row <= rows; row += 1) {
      for (let col = 1; col <= cols; col += 1) {
        if (oldMiddle[row - 1] === newMiddle[col - 1]) {
          table[row]![col] = table[row - 1]![col - 1]! + 1;
        } else {
          table[row]![col] = Math.max(table[row - 1]![col]!, table[row]![col - 1]!);
        }
      }
    }
    const middle: Array<{ kind: 'same' | 'add' | 'del'; text: string }> = [];
    let row = rows;
    let col = cols;
    while (row > 0 || col > 0) {
      if (
        row > 0 &&
        col > 0 &&
        oldMiddle[row - 1] === newMiddle[col - 1]
      ) {
        middle.push({ kind: 'same', text: oldMiddle[row - 1]! });
        row -= 1;
        col -= 1;
      } else if (col > 0 && (row === 0 || table[row]![col - 1]! >= table[row - 1]![col]!)) {
        middle.push({ kind: 'add', text: newMiddle[col - 1]! });
        col -= 1;
      } else {
        middle.push({ kind: 'del', text: oldMiddle[row - 1]! });
        row -= 1;
      }
    }
    middle.reverse();
    changes.push(...middle);
  }

  for (let index = oldLines.length - suffix; index < oldLines.length; index += 1) {
    changes.push({ kind: 'same', text: oldLines[index]! });
  }

  const additions = changes.reduce((total, change) => total + (change.kind === 'add' ? 1 : 0), 0);
  const deletions = changes.reduce((total, change) => total + (change.kind === 'del' ? 1 : 0), 0);
  if (additions === 0 && deletions === 0) {
    return { lines: [], additions: 0, deletions: 0, truncated: false };
  }

  const keep = new Array<boolean>(changes.length).fill(false);
  changes.forEach((change, index) => {
    if (change.kind === 'same') return;
    const start = Math.max(0, index - CONTEXT_LINES);
    const end = Math.min(changes.length - 1, index + CONTEXT_LINES);
    for (let cursor = start; cursor <= end; cursor += 1) keep[cursor] = true;
  });

  const lines: PreviewDiffLine[] = [];
  let lastKept = -1;
  let truncated = false;
  for (let index = 0; index < changes.length; index += 1) {
    if (!keep[index]) continue;
    if (lastKept !== -1 && index > lastKept + 1) {
      if (lines.length >= MAX_PREVIEW_LINES) {
        truncated = true;
        break;
      }
      lines.push({ kind: 'gap', text: '…' });
    }
    if (lines.length >= MAX_PREVIEW_LINES) {
      truncated = true;
      break;
    }
    lines.push(changes[index]!);
    lastKept = index;
  }

  return { lines, additions, deletions, truncated };
}
