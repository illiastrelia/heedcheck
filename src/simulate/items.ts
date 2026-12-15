import path from "node:path";
import { parse as parseToml } from "smol-toml";
import { toPosix } from "../core/paths.ts";
import type { ConfigItem, ItemKind } from "../core/types.ts";
import type { Project } from "../discover/index.ts";
import { parseFrontmatter } from "../parse/frontmatter.ts";
import { baseDirs } from "./index.ts";
import type { AgentsDirRule, HooksConfigRule, McpConfigRule, Rule, Spec } from "./spec.ts";

/** The kind of item a rule produces, if it produces items rather than context files. */
export function itemKindOf(rule: Rule): ItemKind | null {
  switch (rule.behaviour) {
    case "agents-dir":
      return "agent";
    case "mcp-config":
      return "mcp";
    case "hooks-config":
      return "hook";
    default:
      return null;
  }
}

export interface Items {
  items: ConfigItem[];
  /** Config files that exist but don't parse: their servers and hooks are left out. */
  unreadable: string[];
}

/**
 * Subagents, MCP servers and hooks the agent gets, in precedence order: rules in spec order,
 * and within a rule the directory nearest the launch directory first. The first item of a name
 * wins (for hooks, of an event and command), as in the agents this models.
 */
export function collectItems(spec: Spec, project: Project): Items {
  const out: ConfigItem[] = [];
  const unreadable = new Set<string>();
  const seen = new Set<string>();
  const add = (item: ConfigItem) => {
    const key = `${item.kind}\0${item.kind === "hook" ? `${item.label}\0` : ""}${item.name}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(item);
  };
  const read: Reader = (file, format) => {
    const r = readConfig(project, file, format);
    if (r === "unreadable") {
      unreadable.add(file);
      return null;
    }
    return r;
  };
  for (const rule of spec.rules) {
    if (rule.behaviour === "agents-dir") agentsDir(rule, project).forEach(add);
    else if (rule.behaviour === "mcp-config") mcpConfig(rule, project, read).forEach(add);
    else if (rule.behaviour === "hooks-config") hooksConfig(rule, project, read).forEach(add);
  }
  return { items: out, unreadable: [...unreadable].sort() };
}

type Reader = (file: string, format: "json" | "toml") => Record<string, unknown> | null;

/** Base directories nearest the launch directory first (they win over their parents). */
function nearestFirst(rule: { base: Parameters<typeof baseDirs>[0] }, project: Project): string[] {
  return [...baseDirs(rule.base, project)].reverse();
}

function agentsDir(rule: AgentsDirRule, project: Project): ConfigItem[] {
  const out: ConfigItem[] = [];
  const requires = rule.requires ?? [];
  for (const base of nearestFirst(rule, project)) {
    for (const d of rule.dirs) {
      const dir = path.join(base, d);
      for (const file of project.filesIn(dir, rule.recursive === true)) {
        const relPath = toPosix(path.relative(dir, file));
        const fileName = path.basename(file);
        const ext = rule.extensions.find((e) => fileName.endsWith(e) && fileName.length > e.length);
        if (ext === undefined) continue;
        if (rule.skipPrefix && fileName.startsWith(rule.skipPrefix)) continue;
        if (relPath.split("/").some((p) => p.startsWith("."))) continue;
        const text = project.read(file);
        if (text === null) continue;
        const stem = relPath.slice(0, -ext.length);
        // A definition that doesn't parse, or lacks a key the agent requires, isn't loaded.
        let fields: Record<string, unknown> | null;
        let body: string;
        if (ext.endsWith(".toml")) {
          fields = tomlOf(text);
          if (fields === null) continue;
          body =
            typeof fields.developer_instructions === "string" ? fields.developer_instructions : "";
        } else {
          const fm = parseFrontmatter(text);
          if (requires.length > 0 && fm.errors.length > 0) continue;
          fields = requires.length > 0 ? fm.data : (fm.data ?? fm.lenient);
          body = fm.body ?? text;
        }
        const has = (k: string) =>
          typeof fields?.[k] === "string" && String(fields[k]).trim() !== "";
        if (!requires.every(has)) continue;
        let name = rule.name === "path" ? stem.split("/").join("--") : path.posix.basename(stem);
        if (rule.name === "frontmatter" && has("name")) name = String(fields?.name).trim();
        out.push({
          kind: "agent",
          name,
          file,
          rule: rule.id,
          compare: normalizeText(body),
          label: "",
        });
      }
    }
  }
  return out;
}

function mcpConfig(rule: McpConfigRule, project: Project, read: Reader): ConfigItem[] {
  const out: ConfigItem[] = [];
  for (const base of nearestFirst(rule, project)) {
    // With firstFileOnly, the first file present in a folder hides the others there.
    const present = rule.files.map((f) => path.join(base, f)).filter((f) => project.exists(f));
    for (const file of rule.firstFileOnly ? present.slice(0, 1) : present) {
      const servers = read(file, rule.format)?.[rule.key];
      if (!isObject(servers)) continue;
      for (const name of Object.keys(servers).sort()) {
        const server = servers[name];
        if (!isObject(server)) continue;
        // No label: a server's command line and URL can hold tokens, so they are never shown.
        out.push({ kind: "mcp", name, file, rule: rule.id, compare: serverKey(server), label: "" });
      }
    }
  }
  return out;
}

/**
 * What a server runs, comparable across JSON and TOML: the command and its arguments, or the
 * URL. Used only for comparison, never shown. Environment variables and headers are left out.
 */
export function serverKey(server: Record<string, unknown>): string {
  const url = ["url", "httpUrl", "serverUrl"]
    .map((k) => server[k])
    .find((v) => typeof v === "string");
  if (typeof url === "string") return `url ${url}`;
  const command = typeof server.command === "string" ? server.command : "";
  const args = Array.isArray(server.args) ? server.args.filter((a) => typeof a === "string") : [];
  return `run ${JSON.stringify([command, ...args])}`;
}

function hooksConfig(rule: HooksConfigRule, project: Project, read: Reader): ConfigItem[] {
  const out: ConfigItem[] = [];
  for (const base of nearestFirst(rule, project)) {
    const files = [
      ...(rule.files ?? []).map((f) => path.join(base, f)),
      ...(rule.dirs ?? []).flatMap((d) =>
        project.filesIn(path.join(base, d), false).filter((f) => f.endsWith(".json")),
      ),
    ];
    for (const file of files) {
      const hooks = read(file, rule.format)?.[rule.key];
      if (!isObject(hooks)) continue;
      for (const event of Object.keys(hooks).sort()) {
        for (const command of hookCommands(hooks[event])) {
          out.push({
            kind: "hook",
            // Shown in reports: credentials masked, the home folder as ~ (hard rule 6).
            name: maskSecrets(withoutHome(command, project.realHome)),
            file,
            rule: rule.id,
            compare: command,
            label: event,
          });
        }
      }
    }
  }
  return out;
}

/**
 * Commands of one event's hooks, in the shapes the agents use: Claude Code's
 * `[{ matcher, hooks: [{ type, command }] }]`, and flat `[{ command }]` or `[{ bash }]` lists.
 * Hooks without a command (`type: "http"`, `prompt`, `agent`) are not compared.
 */
function hookCommands(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  const one = (h: unknown) => {
    if (!isObject(h)) return;
    const c = [h.command, h.bash, h.powershell].find((v) => typeof v === "string");
    if (typeof c === "string" && c.trim()) out.push(c.trim());
  };
  for (const entry of list) {
    if (isObject(entry) && Array.isArray(entry.hooks)) entry.hooks.forEach(one);
    else one(entry);
  }
  return out;
}

/** Parsed config files per project view: several agents read the same file. */
const parsed = new WeakMap<Project, Map<string, Record<string, unknown> | "unreadable" | null>>();

function readConfig(
  project: Project,
  file: string,
  format: "json" | "toml",
): Record<string, unknown> | "unreadable" | null {
  let cache = parsed.get(project);
  if (!cache) {
    cache = new Map();
    parsed.set(project, cache);
  }
  const key = `${format}\0${file}`;
  if (cache.has(key)) return cache.get(key) ?? null;
  let result: Record<string, unknown> | "unreadable" | null = null;
  if (project.exists(file)) {
    const text = project.read(file);
    if (text !== null) result = (format === "toml" ? tomlOf(text) : jsoncOf(text)) ?? "unreadable";
  }
  cache.set(key, result);
  return result;
}

function tomlOf(text: string): Record<string, unknown> | null {
  try {
    const data = parseToml(text, { integersAsBigInt: "asNeeded" });
    return isObject(data) ? data : null;
  } catch {
    return null;
  }
}

/** JSON with comments and trailing commas allowed (Copilot CLI accepts both). */
export function jsoncOf(text: string): Record<string, unknown> | null {
  const src = text.replace(/^﻿/, "");
  try {
    // Most files are plain JSON: no scan needed (and ~/.claude.json can be megabytes).
    const data: unknown = JSON.parse(src);
    return isObject(data) ? data : null;
  } catch {
    // Fall through to the forgiving reader.
  }
  try {
    const data: unknown = JSON.parse(stripJsonc(src));
    return isObject(data) ? data : null;
  } catch {
    return null;
  }
}

/** Index just past the comments and whitespace starting at `i`. */
function skipBlank(text: string, i: number): number {
  let j = i;
  while (j < text.length) {
    if (/\s/.test(text[j] as string)) j++;
    else if (text[j] === "/" && text[j + 1] === "/") {
      const end = text.indexOf("\n", j);
      j = end === -1 ? text.length : end;
    } else if (text[j] === "/" && text[j + 1] === "*") {
      const end = text.indexOf("*/", j + 2);
      j = end === -1 ? text.length : end + 2;
    } else break;
  }
  return j;
}

/** Removes comments and trailing commas outside strings, copying unchanged runs in slices. */
function stripJsonc(text: string): string {
  const parts: string[] = [];
  let from = 0;
  let i = 0;
  const cut = (to: number, resume: number) => {
    parts.push(text.slice(from, to));
    from = resume;
  };
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      i++;
      while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
      i++;
    } else if (c === "/" && (text[i + 1] === "/" || text[i + 1] === "*")) {
      const stop = skipBlank(text, i);
      cut(i, stop);
      i = stop;
    } else if (c === ",") {
      const next = skipBlank(text, i + 1);
      if (text[next] === "}" || text[next] === "]") cut(i, i + 1);
      i++;
    } else i++;
  }
  parts.push(text.slice(from));
  return parts.join("");
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** A command with the home directory written as `~` (also with forward slashes on Windows). */
export function withoutHome(command: string, home: string | null): string {
  if (home === null || home === "") return command;
  let out = command;
  for (const h of new Set([home, home.split(path.sep).join("/")])) out = out.split(h).join("~");
  return out;
}

/**
 * A command with likely credentials replaced by `***`: bearer tokens, `--token`-style options,
 * `SECRET=` assignments, URL query strings and user:password in URLs.
 */
export function maskSecrets(command: string): string {
  return command
    .replace(/(\bBearer\s+)[^\s'"]+/gi, "$1***")
    .replace(
      /(--?[\w-]*(?:token|key|secret|password|passwd|auth|credential)[\w-]*(?:=|\s+))(?!-)[^\s'"]+/gi,
      "$1***",
    )
    .replace(/(\b[A-Z0-9_]*(?:TOKEN|KEY|SECRET|PASSWORD|PASSWD|AUTH)[A-Z0-9_]*=)[^\s'"]+/g, "$1***")
    .replace(/(:\/\/)[^/\s:@'"]+:[^/\s@'"]+@/g, "$1***@")
    .replace(/(https?:\/\/[^\s?#'"]+)\?[^\s'"]+/g, "$1?***");
}

/** Text compared for equality: line endings and surrounding blank space don't count. */
export function normalizeText(text: string): string {
  return text.replace(/\r\n/g, "\n").trim();
}
