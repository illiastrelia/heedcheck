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

/**
 * Subagents, MCP servers and hooks the agent gets, in precedence order: rules in spec order,
 * and within a rule the directory nearest the launch directory first. The first item of a name
 * wins, as in the agents this models; later ones with the same name are left out.
 */
export function collectItems(spec: Spec, project: Project): ConfigItem[] {
  const out: ConfigItem[] = [];
  const seen = new Set<string>();
  const add = (item: ConfigItem) => {
    const key = `${item.kind}\0${item.name}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(item);
  };
  for (const rule of spec.rules) {
    if (rule.behaviour === "agents-dir") agentsDir(rule, project).forEach(add);
    else if (rule.behaviour === "mcp-config") mcpConfig(rule, project).forEach(add);
    else if (rule.behaviour === "hooks-config") hooksConfig(rule, project).forEach(add);
  }
  return out;
}

/** Base directories nearest the launch directory first (they win over their parents). */
function nearestFirst(rule: { base: Parameters<typeof baseDirs>[0] }, project: Project): string[] {
  return [...baseDirs(rule.base, project)].reverse();
}

function agentsDir(rule: AgentsDirRule, project: Project): ConfigItem[] {
  const out: ConfigItem[] = [];
  for (const base of nearestFirst(rule, project)) {
    for (const d of rule.dirs) {
      const dir = path.join(base, d);
      for (const file of project.filesIn(dir, rule.recursive === true)) {
        const relPath = toPosix(path.relative(dir, file));
        const base = path.basename(file);
        const ext = rule.extensions.find((e) => base.endsWith(e) && base.length > e.length);
        if (ext === undefined) continue;
        if (rule.skipPrefix && base.startsWith(rule.skipPrefix)) continue;
        if (relPath.split("/").some((p) => p.startsWith("."))) continue;
        const text = project.read(file);
        if (text === null) continue;
        const stem = relPath.slice(0, -ext.length);
        let name = rule.name === "path" ? stem.split("/").join("--") : path.posix.basename(stem);
        let body = text;
        if (ext.endsWith(".toml")) {
          const data = tomlOf(text);
          // A definition that doesn't parse is not a subagent the agent can use.
          if (data === null) continue;
          if (rule.name === "frontmatter" && typeof data.name === "string") name = data.name;
          body =
            typeof data?.developer_instructions === "string" ? data.developer_instructions : "";
        } else {
          const fm = parseFrontmatter(text);
          const fmName = fm.data?.name ?? fm.lenient?.name;
          if (rule.name === "frontmatter" && typeof fmName === "string" && fmName.trim())
            name = fmName.trim();
          body = fm.body ?? text;
        }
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

function mcpConfig(rule: McpConfigRule, project: Project): ConfigItem[] {
  const out: ConfigItem[] = [];
  for (const base of nearestFirst(rule, project)) {
    // With firstFileOnly, the first file present in a folder hides the others there.
    const present = rule.files.map((f) => path.join(base, f)).filter((f) => project.exists(f));
    for (const file of rule.firstFileOnly ? present.slice(0, 1) : present) {
      const data = readConfig(project, file, rule.format);
      const servers = data?.[rule.key];
      if (!isObject(servers)) continue;
      for (const name of Object.keys(servers).sort()) {
        const server = servers[name];
        if (!isObject(server)) continue;
        const { label, compare } = describeServer(server);
        out.push({
          kind: "mcp",
          name,
          file,
          rule: rule.id,
          compare,
          label,
          ...(rule.trust && rule.base !== "home" ? { trust: true } : {}),
        });
      }
    }
  }
  return out;
}

/**
 * What a server runs, comparable across JSON and TOML: the command and its arguments, or the
 * URL. Environment variables and headers are left out on purpose: they hold secrets.
 */
export function describeServer(server: Record<string, unknown>): {
  label: string;
  compare: string;
} {
  const url = ["url", "httpUrl", "serverUrl"]
    .map((k) => server[k])
    .find((v) => typeof v === "string");
  if (typeof url === "string") return { label: url, compare: `url ${url}` };
  const command = typeof server.command === "string" ? server.command : "";
  const args = Array.isArray(server.args) ? server.args.filter((a) => typeof a === "string") : [];
  const label = [command, ...args].join(" ").trim();
  return { label, compare: `run ${JSON.stringify([command, ...args])}` };
}

function hooksConfig(rule: HooksConfigRule, project: Project): ConfigItem[] {
  const out: ConfigItem[] = [];
  for (const base of nearestFirst(rule, project)) {
    const files = [
      ...(rule.files ?? []).map((f) => path.join(base, f)),
      ...(rule.dirs ?? []).flatMap((d) =>
        project.filesIn(path.join(base, d), false).filter((f) => f.endsWith(".json")),
      ),
    ];
    for (const file of files) {
      const data = readConfig(project, file, rule.format);
      const hooks = data?.[rule.key];
      if (!isObject(hooks)) continue;
      for (const event of Object.keys(hooks).sort()) {
        for (const command of hookCommands(hooks[event])) {
          out.push({
            kind: "hook",
            // The name is shown in reports: never with the user's home path in it (hard rule 6).
            name: withoutHome(command, project.realHome),
            file,
            rule: rule.id,
            compare: command,
            label: event,
            ...(rule.trust && rule.base !== "home" ? { trust: true } : {}),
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

function readConfig(
  project: Project,
  file: string,
  format: "json" | "toml",
): Record<string, unknown> | null {
  if (!project.exists(file)) return null;
  const text = project.read(file);
  if (text === null) return null;
  return format === "toml" ? tomlOf(text) : jsoncOf(text);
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
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (inString) {
      out += c;
      if (c === "\\") out += text[++i] ?? "";
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
      out += c;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && text[i + 1] === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i++;
    } else out += c;
  }
  try {
    const data: unknown = JSON.parse(withoutTrailingCommas(out.replace(/^﻿/, "")));
    return isObject(data) ? data : null;
  } catch {
    return null;
  }
}

/** Drops a comma that only whitespace separates from `}` or `]`, outside strings. */
function withoutTrailingCommas(text: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (inString) {
      out += c;
      if (c === "\\") out += text[++i] ?? "";
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    if (c === ",") {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j] as string)) j++;
      if (text[j] === "}" || text[j] === "]") continue;
    }
    out += c;
  }
  return out;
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

/** Text compared for equality: line endings and surrounding blank space don't count. */
export function normalizeText(text: string): string {
  return text.replace(/\r\n/g, "\n").trim();
}
