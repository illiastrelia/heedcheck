import { parseFrontmatter } from "./frontmatter.ts";
import { proseLines } from "./markdown.ts";

export interface Import {
  /** Path as written after `@`, with `\ ` unescaped. */
  target: string;
  line: number;
  excerpt: string;
}

/**
 * `@path` imports: an `@` at the start of a line or after whitespace, followed by a path that
 * ends at the first unescaped whitespace. Code spans and fenced blocks are skipped. A path must
 * look like a file (contain `/` or `.`), so `@mentions` and emails are not imports.
 */
export function findImports(text: string, _syntax: "at-path"): Import[] {
  const fm = parseFrontmatter(text);
  const out: Import[] = [];
  const re = /(^|\s)@((?:\\ |[^\s`"'()<>[\]])+)/g;
  for (const line of proseLines(fm.body, fm.bodyLine)) {
    re.lastIndex = 0;
    for (let m = re.exec(line.text); m !== null; m = re.exec(line.text)) {
      let target = (m[2] ?? "").replace(/\\ /g, " ");
      target = target.replace(/[.,;:!?]+$/, "");
      if (!/[./]/.test(target) || /^[a-z]+:\/\//i.test(target) || target.includes("@")) continue;
      out.push({ target, line: line.n, excerpt: line.raw.trim().slice(0, 120) });
    }
  }
  return out;
}
