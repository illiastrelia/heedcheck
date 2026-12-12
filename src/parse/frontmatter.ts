import { parseDocument } from "yaml";

export interface Frontmatter {
  /** Parsed YAML mapping, or null if there is no frontmatter block. */
  data: Record<string, unknown> | null;
  /** YAML errors, if the block exists but doesn't parse. */
  errors: string[];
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
  if (!open) return { data: null, errors: [], body: src, bodyLine: 1 };
  const rest = src.slice(open[0].length);
  const close = /^---[ \t]*$/m.exec(rest);
  if (!close) return { data: null, errors: [], body: src, bodyLine: 1 };
  const yamlText = rest.slice(0, close.index);
  const afterClose = rest.slice(close.index + close[0].length).replace(/^\r?\n/, "");
  const bodyLine = 1 + countLines(src.slice(0, src.length - afterClose.length));
  const doc = parseDocument(yamlText, { prettyErrors: false });
  const errors = doc.errors.map((e) => e.message.split("\n")[0] ?? e.message);
  let value: unknown = null;
  if (errors.length === 0) {
    try {
      value = doc.toJS();
    } catch (error) {
      // For example `globs: *.py`: YAML reads `*` as an alias. Treat it like any other bad YAML.
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  const data = isRecord(value) ? value : value == null && errors.length === 0 ? {} : null;
  return { data, errors, body: afterClose, bodyLine };
}

function countLines(s: string): number {
  let n = 0;
  for (const ch of s) if (ch === "\n") n++;
  return n;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
