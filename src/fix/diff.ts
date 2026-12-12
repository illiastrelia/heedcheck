/** Minimal unified diff (LCS-based). Instruction files are small, so O(n·m) is fine. */

interface Line {
  text: string;
  /** False only for a last line without a trailing newline. */
  eol: boolean;
}

type Op = { kind: " " | "-" | "+"; line: Line };

function lines(text: string | null): Line[] {
  if (text === null || text === "") return [];
  const parts = text.split("\n");
  const out: Line[] = parts.map((t) => ({ text: t, eol: true }));
  if (parts.at(-1) === "") out.pop();
  else {
    const last = out.at(-1);
    if (last) last.eol = false;
  }
  return out;
}

const same = (a: Line | undefined, b: Line | undefined) =>
  a !== undefined && b !== undefined && a.text === b.text && a.eol === b.eol;

function ops(a: Line[], b: Line[]): Op[] {
  const n = a.length;
  const m = b.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    const row = lcs[i] as number[];
    for (let j = m - 1; j >= 0; j--) {
      row[j] = same(a[i], b[j])
        ? (lcs[i + 1]?.[j + 1] ?? 0) + 1
        : Math.max(lcs[i + 1]?.[j] ?? 0, row[j + 1] ?? 0);
    }
  }
  const out: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (same(a[i], b[j])) {
      out.push({ kind: " ", line: a[i] as Line });
      i++;
      j++;
    } else if ((lcs[i + 1]?.[j] ?? 0) >= (lcs[i]?.[j + 1] ?? 0)) {
      out.push({ kind: "-", line: a[i++] as Line });
    } else {
      out.push({ kind: "+", line: b[j++] as Line });
    }
  }
  while (i < n) out.push({ kind: "-", line: a[i++] as Line });
  while (j < m) out.push({ kind: "+", line: b[j++] as Line });
  return out;
}

/**
 * Unified diff of one file, accepted by `git apply` and `patch`. `before`/`after` null mean the
 * file doesn't exist (created/deleted). `name` is the path without the a/ b/ prefixes.
 */
export function unifiedDiff(
  name: string,
  before: string | null,
  after: string | null,
  context = 3,
): string {
  if (before === after) return "";
  const header = [
    `--- ${before === null ? "/dev/null" : `a/${name}`}`,
    `+++ ${after === null ? "/dev/null" : `b/${name}`}`,
  ];
  const all = ops(lines(before), lines(after));
  // Creating or deleting an empty file has no lines to show; the header says it.
  if (all.every((o) => o.kind === " ")) return `${header.join("\n")}\n`;
  const out: string[] = [...header];
  let k = 0;
  while (k < all.length) {
    if (all[k]?.kind === " ") {
      k++;
      continue;
    }
    const start = Math.max(0, k - context);
    let end = k;
    for (;;) {
      while (end < all.length && all[end]?.kind !== " ") end++;
      let next = end;
      while (next < all.length && all[next]?.kind === " ") next++;
      if (next < all.length && next - end <= 2 * context) {
        end = next;
        continue;
      }
      end = Math.min(all.length, end + context);
      break;
    }
    let aLine = 1;
    let bLine = 1;
    for (let x = 0; x < start; x++) {
      if (all[x]?.kind !== "+") aLine++;
      if (all[x]?.kind !== "-") bLine++;
    }
    const slice = all.slice(start, end);
    const aCount = slice.filter((o) => o.kind !== "+").length;
    const bCount = slice.filter((o) => o.kind !== "-").length;
    out.push(
      `@@ -${aCount === 0 ? aLine - 1 : aLine},${aCount} +${bCount === 0 ? bLine - 1 : bLine},${bCount} @@`,
    );
    for (const o of slice) {
      out.push(`${o.kind}${o.line.text}`);
      if (!o.line.eol) out.push("\\ No newline at end of file");
    }
    k = end;
  }
  return `${out.join("\n")}\n`;
}
