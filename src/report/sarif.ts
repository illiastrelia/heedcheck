import type { Analysis } from "../check/index.ts";
import { type DisplayRoots, displayPath, isInside } from "../core/paths.ts";
import { refsIn, resolveRefs } from "../core/refs.ts";
import type { Severity } from "../core/types.ts";
import { NAME, VERSION } from "../meta.ts";

const LEVEL: Record<Severity, "error" | "warning" | "note"> = {
  error: "error",
  warning: "warning",
  info: "note",
};

const RULES: Record<string, string> = {
  "broken-import": "An @path import points at a file that doesn't exist.",
  "import-too-deep": "An import chain goes past the agent's maximum depth.",
  "unsupported-import": "An import the agent won't follow (~/, absolute, or outside the project).",
  "dead-glob": "A rule's globs match no files, so it never applies.",
  "missing-apply-to": "A Copilot instructions file without applyTo never applies.",
  "no-instructions": "Some agents get no project instructions while others do.",
  "empty-file": "An instruction file is empty.",
  "empty-shadowing": "An empty override file hides a real instruction file.",
  truncated: "Instructions past the agent's size limit are cut off.",
  "file-too-large": "An instruction file is larger than the agent recommends.",
  "deprecated-file": "A legacy instruction file the agent plans to drop.",
  "skill-no-description": "A skill without a description can't be picked.",
  "duplicate-file": "Two instruction files have identical content.",
  "local-import": "An @path import points at a gitignored local file that isn't in the repository.",
  "invalid-frontmatter": "A rule's frontmatter isn't valid YAML, so its fields are ignored.",
  "skill-missing": "A skill other agents get is in no folder the chosen agent reads.",
  "skill-differs":
    "A skill the chosen agent gets differs from another agent's copy with the same name.",
  "rule-missing": "A rule other agents get doesn't reach the chosen agent.",
  "rule-differs":
    "A rule the chosen agent gets differs from another agent's rule with the same name.",
  "agent-missing": "A subagent other agents get isn't defined for the chosen agent.",
  "agent-differs":
    "A subagent the chosen agent gets differs from another agent's with the same name.",
  "mcp-missing": "An MCP server other agents get isn't configured for the chosen agent.",
  "mcp-differs":
    "An MCP server the chosen agent gets runs a different command or URL than another agent's.",
  "hook-missing": "A hook other agents run isn't set up for the chosen agent.",
  "unreadable-config": "An MCP or hooks config file doesn't parse, so it is left out.",
  conflict: "One agent is told two different things.",
  divergence: "Different agents are told different things.",
};

/**
 * SARIF 2.1.0 for GitHub code scanning. Paths are repository-relative URIs (no `./`); findings
 * about files outside the project (home, parents) are left out, since code scanning can't show them.
 */
export function renderSarif(analysis: Analysis, opts: { base: string }): string {
  // %SRCROOT% is the repository root, whatever path was passed on the command line.
  const root = analysis.project.gitRoot ?? opts.base;
  const roots: DisplayRoots = { cwd: root, home: analysis.project.home };
  const show = (abs: string) => displayPath(abs, roots);
  const results = analysis.findings
    .map((f) => {
      // "No project instructions" is about the project, not a file: point at the shared file the
      // other agents read, which is where the fix goes.
      const target = f.check === "no-instructions" ? (refsIn(f.message)[0] ?? f.file) : f.file;
      return { f, p: show(target) };
    })
    .filter(({ p }) => p.startsWith("./"))
    .map(({ f, p }) => {
      const uri = p.slice(2).split("/").map(encodeURIComponent).join("/");
      const region = f.line ? { region: { startLine: f.line } } : {};
      return {
        ruleId: f.check,
        level: LEVEL[f.severity],
        message: { text: resolveRefs(f.message, show) },
        locations: [
          { physicalLocation: { artifactLocation: { uri, uriBaseId: "%SRCROOT%" }, ...region } },
        ],
        ...(f.agents.length > 0 ? { properties: { agents: f.agents } } : {}),
      };
    });
  const ids = [...new Set(results.map((r) => r.ruleId))].sort();
  const sarif = {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: NAME,
            version: VERSION,
            informationUri: "https://github.com/illiastrelia/heedcheck",
            rules: ids.map((id) => ({
              id,
              shortDescription: { text: RULES[id] ?? id },
              helpUri: "https://github.com/illiastrelia/heedcheck#checks",
            })),
          },
        },
        results,
      },
    ],
  };
  return `${JSON.stringify(sarif, null, 2)}\n`;
}

/** Markdown for a shields.io badge: how many agents get project instructions. */
export function renderBadge(analysis: Analysis): string {
  const total = analysis.agents.length;
  const blocked = new Set(
    analysis.findings.find((f) => f.check === "no-instructions")?.agents ?? [],
  );
  const ok = analysis.agents.filter(
    (a) => !blocked.has(a.id) && a.start.some((f) => isInside(f.file, analysis.project.root)),
  ).length;
  const color =
    analysis.summary.error > 0 ? "red" : ok === total ? "brightgreen" : ok > 0 ? "yellow" : "red";
  const message = encodeURIComponent(`${ok}/${total} agents`).replace(/-/g, "--");
  const url = `https://img.shields.io/badge/instructions-${message}-${color}`;
  return `[![${NAME}: ${ok}/${total} agents get instructions](${url})](https://github.com/illiastrelia/heedcheck)\n`;
}
