export interface Line {
  /** 1-based line number in the original file. */
  n: number;
  /** Line text with inline code spans blanked out (same length). */
  text: string;
  /** Original line text. */
  raw: string;
}

/**
 * Returns the lines of a Markdown document that are outside fenced code blocks, with inline code
 * spans replaced by spaces, so pattern matching (imports, rules) ignores code.
 */
export function proseLines(body: string, firstLine = 1): Line[] {
  const out: Line[] = [];
  const lines = body.split(/\r?\n/);
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    // Fences may be indented under list items, so any leading whitespace is allowed.
    const m = /^\s*(`{3,}|~{3,})/.exec(raw);
    if (fence !== null) {
      if (m?.[1] && m[1][0] === fence[0] && m[1].length >= fence.length && raw.trim() === m[1]) {
        fence = null;
      }
      continue;
    }
    if (m?.[1]) {
      fence = m[1];
      continue;
    }
    out.push({ n: firstLine + i, text: blankCodeSpans(raw), raw });
  }
  return out;
}

function blankCodeSpans(line: string): string {
  return line.replace(/(`+)([^`]|[^`].*?[^`])\1(?!`)/g, (s) => " ".repeat(s.length));
}

/** Markdown headings and non-empty prose, for emptiness checks. */
export function hasContent(body: string): boolean {
  return proseLines(body).some((l) => l.raw.trim() !== "") || /```|~~~/.test(body);
}
