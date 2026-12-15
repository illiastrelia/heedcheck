import path from "node:path";
import { type ItemGaps, KIND_WORDS, shortName } from "../check/gaps.ts";
import type { AgentReport, Analysis } from "../check/index.ts";
import { fileList, type SkillCopy, type SkillGaps } from "../check/skills.ts";
import { comparePaths, type DisplayRoots, displayPath, isInside } from "../core/paths.ts";
import { resolveRefs } from "../core/refs.ts";
import { formatTokens } from "../core/tokens.ts";
import type { Finding, Severity } from "../core/types.ts";
import { NAME, VERSION } from "../meta.ts";

export interface RenderOptions {
  /** Directory paths are shown relative to (the `[path]` argument). */
  base: string;
  color: boolean;
  /** List every skill instead of a count. */
  verbose?: boolean;
}

type Style = "bold" | "dim" | "red" | "green" | "yellow" | "blue" | "cyan";
const CODES: Record<Style, [number, number]> = {
  bold: [1, 22],
  dim: [2, 22],
  red: [31, 39],
  green: [32, 39],
  yellow: [33, 39],
  blue: [34, 39],
  cyan: [36, 39],
};

function painter(enabled: boolean) {
  return (style: Style, text: string) => {
    if (!enabled) return text;
    const [open, close] = CODES[style];
    return `\u001b[${open}m${text}\u001b[${close}m`;
  };
}

const GLYPH: Record<Severity, string> = { error: "✖", warning: "⚠", info: "ℹ" };
const COLOR: Record<Severity, Style> = { error: "red", warning: "yellow", info: "blue" };

interface UserEntry {
  agents: Set<string>;
  skills: Set<string>;
}

interface Row {
  glyph: string;
  glyphStyle: Style;
  path: string;
  detail: string;
}

/** The default terminal report. */
export function renderText(analysis: Analysis, opts: RenderOptions): string {
  const c = painter(opts.color);
  const roots: DisplayRoots = { cwd: opts.base, home: analysis.project.home };
  const show = (abs: string) => displayPath(abs, roots);
  const lines: string[] = [];

  const launch = show(analysis.project.cwd);
  const title = `${NAME} — ${path.basename(opts.base) || opts.base}`;
  lines.push(c("bold", title) + (launch === "." ? "" : c("dim", `  (launched in ${launch})`)), "");

  const userLevel = new Map<string, UserEntry>();
  for (const agent of analysis.agents) {
    lines.push(...agentBlock(agent, analysis, show, c, opts, userLevel));
  }

  if (userLevel.size > 0) {
    lines.push(c("bold", "User-level files"));
    const rows: Row[] = [...userLevel.entries()]
      .sort((a, b) => comparePaths(a[0], b[0]))
      .map(([p, e]) => ({
        glyph: e.skills.size > 0 ? "○" : "✓",
        glyphStyle: e.skills.size > 0 ? "dim" : "green",
        path: p,
        detail:
          (e.skills.size > 0 ? `${e.skills.size} skill${e.skills.size === 1 ? "" : "s"} · ` : "") +
          [...e.agents].join(", "),
      }));
    lines.push(...table(rows, c), "");
  }

  for (const g of analysis.skillGaps) {
    lines.push(...gapBlock(g, analysis, show, c, opts));
    for (const ig of analysis.itemGaps.filter((x) => x.agent === g.agent))
      lines.push(...itemBlock(ig, analysis, show, c, opts));
  }

  if (analysis.unreachable.length > 0) {
    lines.push(c("bold", "Not loaded by any agent"));
    const detail =
      launch === "." ? "no agent reads this file" : `no agent reads it when launched in ${launch}`;
    lines.push(
      ...table(
        analysis.unreachable.map((f) => ({ glyph: "✗", glyphStyle: "dim", path: show(f), detail })),
        c,
      ),
      "",
    );
  }

  if (analysis.findings.length > 0) {
    lines.push(c("bold", "Problems"));
    const names = new Map(analysis.agents.map((a) => [a.id, a.name]));
    const rows: Row[] = analysis.findings.map((f) => ({
      glyph: GLYPH[f.severity],
      glyphStyle: COLOR[f.severity],
      path: show(f.file) + (f.line ? `:${f.line}` : ""),
      detail:
        resolveRefs(f.message, show) +
        agentsSuffix(f, names, analysis.selected ? 0 : analysis.agents.length),
    }));
    lines.push(...table(rows, c), "");
  }

  lines.push(summaryLine(analysis, c));
  return `${lines.join("\n")}\n`;
}

function agentBlock(
  agent: AgentReport,
  analysis: Analysis,
  show: (abs: string) => string,
  c: ReturnType<typeof painter>,
  opts: RenderOptions,
  userLevel: Map<string, UserEntry>,
): string[] {
  const home = analysis.project.home;
  const isHome = (f: string) =>
    home !== null && isInside(f, home) && !isInside(f, analysis.project.root);
  const rows: Row[] = [];
  const noteUser = (file: string, skillGroup?: string) => {
    const key = show(skillGroup ?? file);
    const entry = userLevel.get(key) ?? { agents: new Set<string>(), skills: new Set<string>() };
    entry.agents.add(agent.name);
    if (skillGroup) entry.skills.add(file);
    userLevel.set(key, entry);
  };

  for (const f of agent.start) {
    if (isHome(f.file)) {
      noteUser(f.file);
      continue;
    }
    const detail = [f.importedFrom ? `imported by ${show(f.importedFrom)}` : "", f.note ?? ""]
      .filter(Boolean)
      .join("; ");
    rows.push({ glyph: "✓", glyphStyle: "green", path: show(f.file), detail });
  }
  for (const s of [...agent.skipped].sort((a, b) => comparePaths(a.file, b.file))) {
    if (isHome(s.file)) continue;
    rows.push({
      glyph: "✗",
      glyphStyle: "dim",
      path: show(s.file),
      detail: resolveRefs(s.reason, show),
    });
  }
  let projectSkills = 0;
  for (const f of agent.conditional) {
    const skill = agent.kinds.get(f.file) === "skill";
    if (isHome(f.file)) {
      if (!skill || opts.verbose) noteUser(f.file);
      else noteUser(f.file, f.group ?? path.dirname(path.dirname(f.file)));
      continue;
    }
    if (skill && !opts.verbose) {
      projectSkills++;
      continue;
    }
    rows.push({ glyph: "○", glyphStyle: "dim", path: show(f.file), detail: f.trigger });
  }
  if (projectSkills > 0) {
    rows.push({
      glyph: "○",
      glyphStyle: "dim",
      path: `${projectSkills} skill${projectSkills === 1 ? "" : "s"}`,
      detail: "picked by description (--verbose lists them)",
    });
  }

  const header = `${c("bold", agent.name)} ${c("dim", `· ${agent.vendor}`)}`;
  const tokens = agent.tokens > 0 ? c("cyan", `≈${formatTokens(agent.tokens)} tokens`) : "";
  const width = 54;
  const plainHeader = `${agent.name} · ${agent.vendor}`;
  const pad = " ".repeat(Math.max(2, width - plainHeader.length));
  const out = [tokens ? header + pad + tokens : header];
  if (rows.length === 0) out.push(c("dim", "  no instruction files"));
  else out.push(...table(rows, c));
  out.push("");
  return out;
}

/** Rows past this many user-level skills collapse into a count, unless --verbose. */
const USER_GAP_ROWS = 10;

/** "Skills Codex CLI doesn't get": skills other agents see that this one misses or sees differently. */
function gapBlock(
  g: SkillGaps,
  analysis: Analysis,
  show: (abs: string) => string,
  c: ReturnType<typeof painter>,
  opts: RenderOptions,
): string[] {
  const names = new Map(analysis.allAgents.map((a) => [a.id, a.name]));
  const name = names.get(g.agent) ?? g.agent;
  const seen = (copy: SkillCopy) =>
    `seen by ${copy.seenBy.map((id) => names.get(id) ?? id).join(", ")}`;
  const rowsFor = (user: boolean): Row[] => [
    ...g.missing
      .filter((m) => m.user === user)
      .map((m) => ({
        glyph: "✗",
        glyphStyle: "yellow" as Style,
        path: m.name,
        detail: `${show(m.dir)} · ${seen(m)}`,
      })),
    ...g.differs
      .filter((d) => d.other.user === user)
      .map((d) => ({
        glyph: "≠",
        glyphStyle: "yellow" as Style,
        path: d.name,
        detail: `${show(d.mine.dir)} ≠ ${show(d.other.dir)}: ${fileList(d.files)}`,
      })),
  ];
  const project = rowsFor(false);
  const user = rowsFor(true);
  if (g.skills === 0) return [];
  const out = [c("bold", `Skills ${name} doesn't get`)];
  if (project.length + user.length === 0) {
    out.push(
      `  ${c("green", "✓")} ${c("dim", "every skill the other agents get, in the same version")}`,
      "",
    );
    return out;
  }
  if (project.length > 0) out.push(...table(project, c));
  if (user.length > 0) {
    out.push(c("dim", "  your user-level skills"));
    if (user.length > USER_GAP_ROWS && !opts.verbose) {
      const missing = user.filter((r) => r.glyph === "✗").length;
      const differ = user.length - missing;
      const parts = [
        missing ? `${missing} missing` : "",
        differ ? `${differ} different` : "",
      ].filter(Boolean);
      out.push(
        ...table(
          [
            {
              glyph: "✗",
              glyphStyle: "yellow",
              path: `${user.length} skills`,
              detail: `${parts.join(", ")} (--verbose lists them)`,
            },
          ],
          c,
        ),
      );
    } else out.push(...table(user, c));
  }
  out.push("");
  return out;
}

/** "Rules Codex CLI doesn't get", and the same for subagents, MCP servers and hooks. */
function itemBlock(
  g: ItemGaps,
  analysis: Analysis,
  show: (abs: string) => string,
  c: ReturnType<typeof painter>,
  opts: RenderOptions,
): string[] {
  if (g.total === 0) return [];
  const names = new Map(analysis.allAgents.map((a) => [a.id, a.name]));
  const name = names.get(g.agent) ?? g.agent;
  const words = KIND_WORDS[g.kind];
  const title = words.many.charAt(0).toUpperCase() + words.many.slice(1);
  const out = [c("bold", `${title} ${name} doesn't get`)];
  if (g.support === "unmodelled") {
    out.push(
      `  ${c("dim", "?")} ${c("dim", `not checked: how ${name} finds ${words.many} isn't documented`)}`,
      "",
    );
    return out;
  }
  const seen = (ids: string[]) => `seen by ${ids.map((id) => names.get(id) ?? id).join(", ")}`;
  const rowsFor = (user: boolean): Row[] => [
    ...g.missing
      .filter((m) => m.user === user)
      .map((m) => ({
        glyph: "✗",
        glyphStyle: "yellow" as Style,
        path: shortName(g.kind, m.name),
        detail: [
          show(m.file),
          g.kind === "hook" ? m.label : "",
          g.support === "no" ? `${name} has no ${words.many}` : seen(m.seenBy),
        ]
          .filter(Boolean)
          .join(" · "),
      })),
    ...g.differs
      .filter((d) => d.other.user === user)
      .map((d) => ({
        glyph: "≠",
        glyphStyle: "yellow" as Style,
        path: shortName(g.kind, d.name),
        detail: `${show(d.mine.file)} ≠ ${show(d.other.file)}${g.kind === "mcp" ? ": command, arguments or URL differ" : ""}`,
      })),
  ];
  const project = rowsFor(false);
  const user = rowsFor(true);
  if (project.length + user.length === 0) {
    out.push(
      `  ${c("green", "✓")} ${c("dim", `every ${words.one} the other agents get, in the same version`)}`,
      "",
    );
    return out;
  }
  if (project.length > 0) out.push(...table(project, c));
  if (user.length > 0) {
    out.push(c("dim", `  your user-level ${words.many}`));
    if (user.length > USER_GAP_ROWS && !opts.verbose) {
      out.push(
        ...table(
          [
            {
              glyph: "✗",
              glyphStyle: "yellow",
              path: `${user.length} ${words.many}`,
              detail: "(--verbose lists them)",
            },
          ],
          c,
        ),
      );
    } else out.push(...table(user, c));
  }
  out.push("");
  return out;
}

function table(rows: Row[], c: ReturnType<typeof painter>): string[] {
  const width = Math.min(40, Math.max(...rows.map((r) => r.path.length)));
  return rows.map((r) => {
    const gap = r.detail ? " ".repeat(Math.max(2, width - r.path.length + 2)) : "";
    return `  ${c(r.glyphStyle, r.glyph)} ${r.path}${gap}${c("dim", r.detail)}`.trimEnd();
  });
}

/** Who a finding is about. `total` 0 always names them (with chosen agents, "all" would mislead). */
function agentsSuffix(f: Finding, names: Map<string, string>, total: number): string {
  if (f.agents.length === 0) return "";
  if (f.check === "no-instructions" || f.check === "divergence") return "";
  if (f.agents.length === total && total > 1) return " (all agents)";
  return ` (${f.agents.map((id) => names.get(id) ?? id).join(", ")})`;
}

function summaryLine(analysis: Analysis, c: ReturnType<typeof painter>): string {
  const { error, warning, info } = analysis.summary;
  if (error + warning + info === 0) return c("green", "No problems found.");
  const parts: string[] = [];
  if (error) parts.push(c("red", `${error} error${error === 1 ? "" : "s"}`));
  if (warning) parts.push(c("yellow", `${warning} warning${warning === 1 ? "" : "s"}`));
  if (info) parts.push(c("blue", `${info} note${info === 1 ? "" : "s"}`));
  return parts.join(" · ");
}

/** Stable JSON report. Paths are relative (`./`, `../`) or home-relative (`~/`). */
export function renderJson(analysis: Analysis, opts: { base: string }): string {
  const roots: DisplayRoots = { cwd: opts.base, home: analysis.project.home };
  const show = (abs: string) => displayPath(abs, roots);
  const report = {
    schema: 1,
    tool: { name: NAME, version: VERSION },
    launch: show(analysis.project.cwd),
    root: show(analysis.project.root),
    home: analysis.project.home !== null,
    agents: analysis.agents.map((a) => ({
      id: a.id,
      name: a.name,
      vendor: a.vendor,
      tokens: a.tokens,
      start: a.start.map((f) => ({
        path: show(f.file),
        kind: a.kinds.get(f.file) ?? "instructions",
        rule: f.rule,
        tokens: f.tokens,
        ...(f.importedFrom ? { importedFrom: show(f.importedFrom) } : {}),
        ...(f.note ? { note: f.note } : {}),
      })),
      conditional: a.conditional.map((f) => ({
        path: show(f.file),
        kind: a.kinds.get(f.file) ?? "instructions",
        rule: f.rule,
        trigger: f.trigger,
        tokens: f.tokens,
        ...(f.importedFrom ? { importedFrom: show(f.importedFrom) } : {}),
      })),
      notLoaded: [...a.skipped]
        .sort((x, y) => comparePaths(x.file, y.file))
        .map((s) => ({ path: show(s.file), reason: resolveRefs(s.reason, show) })),
    })),
    unreachable: analysis.unreachable.map(show),
    ...(analysis.selected
      ? {
          selected: analysis.selected,
          skillGaps: analysis.skillGaps.map((g) => ({
            agent: g.agent,
            missing: g.missing.map((m) => ({
              name: m.name,
              path: show(m.dir),
              seenBy: m.seenBy,
            })),
            differs: g.differs.map((d) => ({
              name: d.name,
              path: show(d.mine.dir),
              other: show(d.other.dir),
              otherSeenBy: d.other.seenBy,
              files: d.files,
            })),
          })),
          gaps: analysis.itemGaps.map((g) => ({
            agent: g.agent,
            kind: g.kind,
            support: g.support,
            missing: g.missing.map((m) => ({
              name: shortName(g.kind, m.name),
              path: show(m.file),
              ...(g.kind === "hook" ? { event: m.label } : {}),
              seenBy: m.seenBy,
            })),
            differs: g.differs.map((d) => ({
              name: d.name,
              path: show(d.mine.file),
              other: show(d.other.file),
              otherSeenBy: d.other.seenBy,
            })),
          })),
        }
      : {}),
    findings: analysis.findings.map((f) => ({
      check: f.check,
      severity: f.severity,
      agents: f.agents,
      path: show(f.file),
      ...(f.line ? { line: f.line } : {}),
      message: resolveRefs(f.message, show),
      ...(f.excerpt ? { excerpt: f.excerpt } : {}),
    })),
    summary: analysis.summary,
  };
  return `${JSON.stringify(report, null, 2)}\n`;
}
