import { accountRecords, accountTotal, fileTotal, groupRecords, groupTotal, hasBadAmounts } from './calc';
import { parse, splitLines } from './parser';
import { BaiRecord, Edit } from './types';

/** Applies edits (as produced by the validator) to a document's text. */
export function applyEdits(text: string, edits: Edit[]): string {
  const { lines, eol, trailingEol } = splitLines(text);

  const replaces = edits
    .filter((e): e is Extract<Edit, { type: 'replace' }> => e.type === 'replace')
    .sort((a, b) => b.line - a.line || b.start - a.start);
  for (const e of replaces) {
    const line = lines[e.line] ?? '';
    lines[e.line] = line.substring(0, e.start) + e.text + line.substring(e.end);
  }

  const deletes = edits
    .filter((e): e is Extract<Edit, { type: 'deleteLines' }> => e.type === 'deleteLines')
    .sort((a, b) => b.from - a.from);
  for (const e of deletes) {
    lines.splice(e.from, e.to - e.from + 1);
  }

  for (const e of edits) {
    if (e.type === 'appendLines') {
      lines.push(...e.lines);
    }
  }
  return lines.join(eol) + (trailingEol ? eol : '');
}

/**
 * Rewrites every Account (49), Group (98) and File (99) trailer from the data records.
 * A trailer split over 88 continuations is collapsed to one line. Data records are untouched,
 * and missing trailers are not invented. Returns the text unchanged if any amount is not numeric,
 * because the totals would silently leave it out.
 */
export function recalculateControls(text: string): string {
  const { file } = parse(text);
  if (hasBadAmounts(file.groups.flatMap((g) => g.accounts))) {
    return text;
  }
  const rewrite = new Map<number, string>();
  const drop = new Set<number>();
  const set = (r: BaiRecord, fields: (bigint | number)[]) => {
    const line = `${r.type},${fields.join(',')}/`;
    // Keep fixed-width padding if the original line had it.
    rewrite.set(r.line, line.padEnd(file.lines[r.line].length > file.lines[r.line].trimEnd().length ? file.lines[r.line].length : 0, ' '));
    r.lines.slice(1).forEach((l) => drop.add(l));
  };

  // Record counts must reflect trailers collapsing to a single line.
  const extra = (r: BaiRecord | undefined) => (r ? r.lines.length - 1 : 0);
  let fileDropped = 0;
  for (const g of file.groups) {
    let groupDropped = 0;
    for (const a of g.accounts) {
      if (a.trailer) {
        const lost = extra(a.trailer);
        set(a.trailer, [accountTotal(a), accountRecords(a) - lost]);
        groupDropped += lost;
      }
    }
    if (g.trailer) {
      const lost = extra(g.trailer) + groupDropped;
      set(g.trailer, [groupTotal(g), g.accounts.length, groupRecords(g) - lost]);
      fileDropped += lost;
    } else {
      fileDropped += groupDropped;
    }
  }
  if (file.trailer) {
    set(file.trailer, [fileTotal(file), file.groups.length, file.recordCount - fileDropped - extra(file.trailer)]);
  }

  const out = file.lines.map((l, i) => rewrite.get(i) ?? l).filter((_, i) => !drop.has(i));
  return out.join(file.eol) + (file.trailingEol ? file.eol : '');
}
