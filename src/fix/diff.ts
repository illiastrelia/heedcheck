/** Minimal unified diff (LCS-based). Instruction files are small, so O(n·m) is fine. */

type Op = { kind: " " | "-" | "+"; line: string };

function lines(text: string | null): string[] {
  if (text === null || text === "") return [];
  const out = text.split("\n");
  if (out.at(-1) === "") out.pop();
  return out;
}

function ops(a: string[], b: string[]): Op[] {
  const n = a.length;
  const m = b.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const row = lcs[i] as number[];
      row[j] =
        a[i] === b[j]
          ? (lcs[i + 1]?.[j + 1] ?? 0) + 1
          : Math.max(lcs[i + 1]?.[j] ?? 0, row[j + 1] ?? 0);
    }
  }
  const out: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: " ", line: a[i] ?? "" });
      i++;
      j++;
    } else if ((lcs[i + 1]?.[j] ?? 0) >= (lcs[i]?.[j + 1] ?? 0)) {
      out.push({ kind: "-", line: a[i++] ?? "" });
    } else {
      out.push({ kind: "+", line: b[j++] ?? "" });
    }
  }
  while (i < n) out.push({ kind: "-", line: a[i++] ?? "" });
  while (j < m) out.push({ kind: "+", line: b[j++] ?? "" });
  return out;
}

/**
 * Unified diff of one file. `before`/`after` null mean the file doesn't exist (created/deleted).
 * `name` is the display path without the a/ b/ prefixes.
 */
export function unifiedDiff(
  name: string,
  before: string | null,
  after: string | null,
  context = 3,
): string {
  const a = lines(before);
  const b = lines(after);
  const all = ops(a, b);
  const header = [
    `--- ${before === null ? "/dev/null" : `a/${name}`}`,
    `+++ ${after === null ? "/dev/null" : `b/${name}`}`,
  ];
  if (all.every((o) => o.kind === " ")) {
    // Same lines: only creating or deleting an empty file is a change worth showing.
    return (before === null) !== (after === null) ? `${header.join("\n")}\n` : "";
  }
  const hunks: string[] = [];
  let k = 0;
  while (k < all.length) {
    if (all[k]?.kind === " ") {
      k++;
      continue;
    }
    let start = Math.max(0, k - context);
    let end = k;
    // Extend while changes are within 2·context of each other.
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
    // Line numbers at the hunk start.
    let aLine = 1;
    let bLine = 1;
    for (let x = 0; x < start; x++) {
      if (all[x]?.kind !== "+") aLine++;
      if (all[x]?.kind !== "-") bLine++;
    }
    const slice = all.slice(start, end);
    const aCount = slice.filter((o) => o.kind !== "+").length;
    const bCount = slice.filter((o) => o.kind !== "-").length;
    hunks.push(
      `@@ -${aCount === 0 ? aLine - 1 : aLine},${aCount} +${bCount === 0 ? bLine - 1 : bLine},${bCount} @@`,
      ...slice.map((o) => `${o.kind}${o.line}`),
    );
    k = end;
    start = end;
  }
  const noNewline = (t: string | null) => t !== null && t !== "" && !t.endsWith("\n");
  if (noNewline(before) || noNewline(after)) hunks.push("\\ No newline at end of file");
  return `${[...header, ...hunks].join("\n")}\n`;
}
