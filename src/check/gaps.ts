import path from "node:path";
import { comparePaths, isInside, toPosix } from "../core/paths.ts";
import { ref } from "../core/refs.ts";
import type { ConfigItem, Finding, ItemKind } from "../core/types.ts";
import type { Project } from "../discover/index.ts";
import { parseFrontmatter } from "../parse/frontmatter.ts";
import { normalizeText } from "../simulate/items.ts";
import type { Rule, Spec } from "../simulate/spec.ts";
import type { AgentReport } from "./index.ts";

/** Kinds compared besides skills, in report order. */
export const ITEM_KINDS: ItemKind[] = ["rule", "agent", "mcp", "hook"];

/** Words for each kind: singular for messages, plural for titles and advice. */
export const KIND_WORDS: Record<ItemKind, { one: string; many: string }> = {
  rule: { one: "rule", many: "rules" },
  agent: { one: "subagent", many: "subagents" },
  mcp: { one: "MCP server", many: "MCP servers" },
  hook: { one: "hook", many: "hooks" },
};

/** One rule, subagent, MCP server or hook definition that some agent gets. */
export interface ItemCopy extends ConfigItem {
  /** Ids of the agents that get this definition, in report order. */
  seenBy: string[];
  /** Outside the project (user-level). */
  user: boolean;
  /** The file's real path (symlinks resolved). */
  real: string;
}

export interface ItemDiff {
  name: string;
  mine: ItemCopy;
  other: ItemCopy;
}

export interface ItemGaps {
  agent: string;
  kind: ItemKind;
  /** "no": the agent has no such mechanism; "unmodelled": it has, but heedcheck can't tell. */
  support: "yes" | "no" | "unmodelled";
  /** How many names any agent has of this kind (0: the section is left out). */
  total: number;
  missing: ItemCopy[];
  differs: ItemDiff[];
}

/** What a chosen agent supports, and where an item of each kind would go for it. */
export interface ItemSupport {
  supports: Record<ItemKind, boolean>;
  unmodelled: ItemKind[];
  /** Advice for adding a missing item: "add it to .codex/config.toml as [mcp_servers.<name>]". */
  target: Partial<Record<ItemKind, string>>;
  /** The same for a user-level item, in the home folder. */
  userTarget: Partial<Record<ItemKind, string>>;
}

const KIND_OF_BEHAVIOUR: Partial<Record<Rule["behaviour"], ItemKind>> = {
  "rules-dir": "rule",
  "agents-dir": "agent",
  "mcp-config": "mcp",
  "hooks-config": "hook",
};

export function itemSupport(spec: Spec): ItemSupport {
  const supports: Record<ItemKind, boolean> = {
    rule: false,
    agent: false,
    mcp: false,
    hook: false,
  };
  const target: Partial<Record<ItemKind, string>> = {};
  const userTarget: Partial<Record<ItemKind, string>> = {};
  for (const r of spec.rules) {
    const kind = KIND_OF_BEHAVIOUR[r.behaviour];
    if (!kind) continue;
    supports[kind] = true;
    const home = "base" in r && r.base === "home";
    const into = home ? userTarget : target;
    if (into[kind] !== undefined) continue;
    const at = (p: string) => (home ? `~/${p}` : p);
    switch (r.behaviour) {
      case "rules-dir":
        into.rule = `add it to ${at(r.dir)}/`;
        break;
      case "agents-dir":
        into.agent = `add ${at(r.dirs[0] ?? "")}/<name>${r.extensions[0]}${r.extensions[0] === ".toml" ? " (TOML: name, description, developer_instructions)" : ""}`;
        break;
      case "mcp-config":
        into.mcp =
          r.format === "toml"
            ? `add it to ${at(r.files[0] ?? "")} as [${r.key}.<name>]`
            : `add it to ${at(r.files[0] ?? "")} under "${r.key}"`;
        break;
      case "hooks-config":
        into.hook = `add it to ${at(r.files?.[0] ?? `${r.dirs?.[0]}/<name>.json`)} under "${r.key}"`;
        break;
      default:
        break;
    }
  }
  return { supports, unmodelled: spec.unmodelled ?? [], target, userTarget };
}

/** Rules an agent loads (start or on demand), as items: the file's stem, its body to compare. */
export function ruleItems(agent: AgentReport, project: Project): ConfigItem[] {
  const out: ConfigItem[] = [];
  for (const f of [...agent.start, ...agent.conditional]) {
    // A file a rule imports comes with that rule; it isn't a rule of its own.
    if (agent.kinds.get(f.file) !== "rule" || f.importedFrom) continue;
    // Named by the path below its rules folder, so a/style.mdc and b/style.mdc stay apart.
    const posix = toPosix(path.relative(project.root, f.file));
    const below = /(?:^|\/)(?:\.(?:cursor|claude|grok)\/rules|\.github\/instructions)\/(.+)$/.exec(
      posix,
    );
    const name = (below?.[1] ?? path.basename(f.file)).replace(
      /(\.instructions\.md|\.mdc|\.md)$/,
      "",
    );
    const text = project.read(f.file) ?? "";
    out.push({
      kind: "rule",
      name,
      file: f.file,
      rule: f.rule,
      compare: normalizeText(parseFrontmatter(text).body),
      label: "",
    });
  }
  return out;
}

/** Every item of `kind` any agent gets, one entry per definition (file and name). */
export function itemCatalog(
  kind: ItemKind,
  agents: AgentReport[],
  itemsOf: (a: AgentReport) => ConfigItem[],
  project: Project,
): ItemCopy[] {
  const byKey = new Map<string, ItemCopy>();
  for (const a of agents) {
    for (const item of itemsOf(a)) {
      if (item.kind !== kind) continue;
      const key = `${project.realpath(item.file)}\0${item.kind === "hook" ? `${item.label}\0` : ""}${item.name}`;
      const copy = byKey.get(key) ?? {
        ...item,
        seenBy: [],
        user: !isInside(item.file, project.root),
        real: project.realpath(item.file),
      };
      if (!copy.seenBy.includes(a.id)) copy.seenBy.push(a.id);
      byKey.set(key, copy);
    }
  }
  const order = new Map(agents.map((a, i) => [a.id, i]));
  const out = [...byKey.values()].sort(
    (x, y) => comparePaths(x.name, y.name) || comparePaths(toPosix(x.file), toPosix(y.file)),
  );
  for (const c of out) c.seenBy.sort((x, y) => (order.get(x) ?? 0) - (order.get(y) ?? 0));
  return out;
}

/** What one chosen agent misses of one kind, or gets in another version. */
export function itemGaps(
  agent: AgentReport,
  kind: ItemKind,
  support: ItemSupport,
  catalog: ItemCopy[],
): ItemGaps {
  const names = [...new Set(catalog.map((c) => c.name))].sort(comparePaths);
  const base = { agent: agent.id, kind, total: names.length, missing: [], differs: [] };
  if (support.unmodelled.includes(kind)) return { ...base, support: "unmodelled" };
  const has = support.supports[kind];
  const missing: ItemCopy[] = [];
  const differs: ItemDiff[] = [];
  // Rules and subagents are one file each: a file the agent gets under another name (Copilot
  // CLI names a subagent by its path, Claude Code by `name`) is not missing.
  const oneFileEach = kind === "rule" || kind === "agent";
  const myFiles = new Set(catalog.filter((c) => c.seenBy.includes(agent.id)).map((c) => c.real));
  const listed = new Set<string>();
  for (const name of names) {
    const copies = catalog.filter((c) => c.name === name);
    const mine = copies.filter((c) => c.seenBy.includes(agent.id));
    const others = copies.filter((c) => !c.seenBy.includes(agent.id));
    if (mine.length === 0) {
      const candidates = oneFileEach ? others.filter((c) => !myFiles.has(c.real)) : others;
      const shown = candidates.find((c) => !c.user) ?? candidates[0];
      // One file read under two names by other agents is listed once.
      if (shown && !(oneFileEach && listed.has(shown.real))) {
        missing.push(shown);
        listed.add(shown.real);
      }
      continue;
    }
    const first = mine[0] as ItemCopy;
    for (const o of others) {
      if (mine.some((m) => m.compare === o.compare)) continue;
      differs.push({ name, mine: first, other: o });
    }
  }
  return { ...base, support: has ? "yes" : "no", missing, differs };
}

/** A hook's command, shortened for messages and the report. */
export function shortName(kind: ItemKind, name: string): string {
  if (kind !== "hook") return name;
  return name.length > 60 ? `${name.slice(0, 57)}...` : name;
}

/** `<kind>-missing` and `<kind>-differs` findings (warnings), as for skills. */
export function itemFindings(gaps: ItemGaps[], agents: AgentReport[]): Finding[] {
  const names = new Map(agents.map((a) => [a.id, a.name]));
  const who = (ids: string[]) => ids.map((id) => names.get(id) ?? id).join(", ");
  const out: Finding[] = [];
  for (const g of gaps) {
    const words = KIND_WORDS[g.kind];
    for (const c of g.missing) {
      const what = `${words.one} "${shortName(g.kind, c.name)}"${g.kind === "hook" ? ` (${c.label})` : ""}`;
      out.push({
        check: `${g.kind}-missing`,
        severity: "warning",
        agents: [g.agent],
        file: c.file,
        message:
          g.support === "no"
            ? `${what}: this agent has no ${words.many}; seen by ${who(c.seenBy)}`
            : `${what} is not set up for this agent; seen by ${who(c.seenBy)}`,
      });
    }
    for (const d of g.differs) {
      out.push({
        check: `${g.kind}-differs`,
        severity: "warning",
        agents: [g.agent],
        file: d.mine.file,
        message:
          g.kind === "mcp"
            ? `${words.one} "${d.name}" runs something else in ${ref(d.other.file)} (command, arguments or URL differ)`
            : `${words.one} "${d.name}" differs from ${ref(d.other.file)}`,
      });
    }
  }
  return out;
}
