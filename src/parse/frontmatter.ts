import { parseDocument } from "yaml";

export interface Frontmatter {
  /** Parsed YAML mapping, or null if there is no frontmatter block. */
  data: Record<string, unknown> | null;
  /** YAML errors, if the block exists but doesn't parse. */
  errors: string[];
  /** 1-based line of the first YAML error in the file, if any. */
  errorLine?: number;
  /**
   * The block read as plain `key: value` lines (values as strings, `true`/`false` as booleans),
   * for agents whose own parser is more forgiving than YAML: Cursor writes `globs: **\/*.py`
   * unquoted, which YAML can't parse. null if there is no block.
   */
  lenient: Record<string, string | boolean> | null;
  /** Markdown body after the frontmatter block. */
  body: string;
  /** 1-based line where the body starts. */
  bodyLine: number;
}

const OPEN = /^---[ \t]*\r?\n/;

/** Splits a leading `---` YAML block from Markdown text. */
export function parseFrontmatter(text: string): Frontmatter {
  const src = text.startsWith("﻿") ? text.slice(1) : text;
  const open = OPEN.exec(src);
  if (!open) return { data: null, errors: [], lenient: null, body: src, bodyLine: 1 };
  const rest = src.slice(open[0].length);
  const close = /^---[ \t]*$/m.exec(rest);
  if (!close) return { data: null, errors: [], lenient: null, body: src, bodyLine: 1 };
  const yamlText = rest.slice(0, close.index);
  const afterClose = rest.slice(close.index + close[0].length).replace(/^\r?\n/, "");
  const bodyLine = 1 + countLines(src.slice(0, src.length - afterClose.length));
  const doc = parseDocument(yamlText, { prettyErrors: false });
  const errors = doc.errors.map((e) => e.message.split("\n")[0] ?? e.message);
  // Line 1 is the opening ---.
  const lineAt = (offset: number) => 2 + countLines(yamlText.slice(0, offset));
  const lastLine = 1 + countLines(yamlText.replace(/\n$/, ""));
  let errorLine = doc.errors[0] ? Math.min(lineAt(doc.errors[0].pos[0]), lastLine) : undefined;
  let value: unknown = null;
  if (errors.length === 0) {
    try {
      value = doc.toJS();
    } catch (error) {
      // For example `globs: *.py`: YAML reads `*` as an alias. Treat it like any other bad YAML.
      errors.push(error instanceof Error ? error.message : String(error));
      // The first alias-like token: `*` after `:`, `-`, `[` or `,`.
      const lines = yamlText.split(/\r?\n/);
      const bad = lines.findIndex((l) => /(?:^|[:,[-])\s*\*/.test(l));
      errorLine = 2 + Math.max(0, Math.min(bad === -1 ? 0 : bad, lines.length - 1));
    }
  }
  const data = isRecord(value) ? value : value == null && errors.length === 0 ? {} : null;
  const result: Frontmatter = {
    data,
    errors,
    lenient: lenientParse(yamlText),
    body: afterClose,
    bodyLine,
  };
  if (errorLine !== undefined) result.errorLine = errorLine;
  return result;
}

/** `key: value` lines of a frontmatter block, without YAML semantics. */
function lenientParse(text: string): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^([A-Za-z_][\w-]*)\s*:\s*(.*?)\s*$/.exec(line);
    if (!m?.[1]) continue;
    let value = m[2] ?? "";
    // `[a, b]` and `"a", "b"` both become the comma-separated form the agents document; split
    // first, then strip each item's quotes.
    const list = /^\[(.*)\]$/.exec(value)?.[1] ?? (value.includes(",") ? value : null);
    if (list !== null) {
      value = list
        .split(",")
        .map((v) => v.trim().replace(/^(['"])(.*)\1$/, "$2"))
        .filter(Boolean)
        .join(", ");
    } else if (/^(['"]).*\1$/.test(value)) {
      value = value.slice(1, -1);
    }
    out[m[1]] = value === "true" ? true : value === "false" ? false : value;
  }
  return out;
}

function countLines(s: string): number {
  let n = 0;
  for (const ch of s) if (ch === "\n") n++;
  return n;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
