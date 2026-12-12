// Usage: node aggregate.mjs <path to heedcheck dist/cli.js> <out dir> <sample.txt>
// Runs `heedcheck --json --no-home` on every fetched repository in the sample and prints
// start-set statistics.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const [cli, outDir, sampleFile] = process.argv.slice(2);
const sample = new Set(readFileSync(sampleFile, "utf8").split("\n").filter(Boolean));
const rows = [];
for (const name of readdirSync(outDir).sort()) {
  if (!sample.has(name.replace("__", "/"))) continue;
  const repo = path.join(outDir, name, "repo");
  if (!existsSync(path.join(outDir, name, ".done"))) continue;
  let report;
  try {
    report = JSON.parse(
      execFileSync("node", [cli, repo, "--json", "--no-home"], {
        encoding: "utf8",
        maxBuffer: 1 << 28,
      }),
    );
  } catch (e) {
    console.error("failed", name, String(e).slice(0, 200));
    continue;
  }
  const agent = (id) => report.agents.find((a) => a.id === id);
  const projectStart = (a) => a.start.filter((f) => !f.path.startsWith("~"));
  const has = (p) =>
    report.agents.some((a) =>
      [...a.start, ...a.notLoaded, ...a.conditional].some((f) => f.path === p),
    );
  const checks = new Set(report.findings.map((f) => f.check));
  const claude = agent("claude-code");
  rows.push({
    repo: name.replace("__", "/"),
    agentsMd: has("./AGENTS.md"),
    claudeMd: has("./CLAUDE.md"),
    claudeSkipsAgents: claude.notLoaded.some(
      (f) => f.path === "./AGENTS.md" && f.reason.startsWith("not loaded"),
    ),
    covered: report.agents.filter((a) => projectStart(a).length > 0).map((a) => a.id),
    tokens: Object.fromEntries(report.agents.map((a) => [a.id, a.tokens])),
    checks: [...checks].sort(),
    errors: report.summary.error,
    warnings: report.summary.warning,
  });
}
writeFileSync("rows.json", JSON.stringify(rows, null, 1));
const n = rows.length;
const pct = (k) => `${k} (${((100 * k) / n).toFixed(1)}%)`;
const count = (f) => rows.filter(f).length;
const both = rows.filter((r) => r.agentsMd && r.claudeMd);
console.log(`repos analysed: ${n}`);
console.log(
  `AGENTS.md: ${pct(count((r) => r.agentsMd))}, CLAUDE.md: ${pct(count((r) => r.claudeMd))}, both: ${pct(both.length)}`,
);
console.log(
  `both files, Claude Code skips AGENTS.md: ${both.filter((r) => r.claudeSkipsAgents).length} of ${both.length}`,
);
for (const id of ["claude-code", "codex", "gemini-cli", "cursor", "grok-cli", "copilot-cli"]) {
  console.log(`no project instructions reach ${id}: ${pct(count((r) => !r.covered.includes(id)))}`);
}
console.log(`all six agents covered: ${pct(count((r) => r.covered.length === 6))}`);
for (const c of [
  "broken-import",
  "dead-glob",
  "conflict",
  "divergence",
  "truncated",
  "file-too-large",
  "duplicate-file",
  "empty-file",
  "deprecated-file",
  "skill-no-description",
]) {
  console.log(`${c}: ${pct(count((r) => r.checks.includes(c)))}`);
}
console.log(`at least one error: ${pct(count((r) => r.errors > 0))}`);
