import type { Analysis } from "../check/index.ts";
import { type DisplayRoots, displayPath } from "../core/paths.ts";
import { formatTokens } from "../core/tokens.ts";
import { unifiedDiff } from "./diff.ts";
import { type Change, combinedChanges, type Plan } from "./index.ts";

type Paint = (style: "red" | "green" | "cyan" | "bold" | "dim", text: string) => string;

export function painter(enabled: boolean): Paint {
  const codes = { red: [31, 39], green: [32, 39], cyan: [36, 39], bold: [1, 22], dim: [2, 22] };
  return (style, text) =>
    enabled ? `\u001b[${codes[style][0]}m${text}\u001b[${codes[style][1]}m` : text;
}

/** The plan as a numbered list of fixes, one unified diff per file, and suggestions. */
export function renderPlan(plan: Plan, analysis: Analysis, base: string, paint: Paint): string {
  const roots: DisplayRoots = { cwd: base, home: analysis.project.home };
  const show = (abs: string) => displayPath(abs, roots).replace(/^\.\//, "");
  const out: string[] = [];
  if (plan.fixes.length === 0) {
    out.push("Nothing to fix automatically.");
  } else {
    out.push(paint("bold", `${plan.fixes.length} fix${plan.fixes.length === 1 ? "" : "es"}:`));
    plan.fixes.forEach((f, i) => {
      out.push(`  ${i + 1}. ${f.title}`);
    });
    out.push("");
    for (const c of combinedChanges(plan.fixes)) out.push(colorDiff(diffOf(c, show), paint));
  }
  if (plan.suggestions.length > 0) {
    out.push(paint("bold", "Needs a person:"));
    for (const s of plan.suggestions) {
      out.push(`  - ${show(s.file)}${s.line ? `:${s.line}` : ""}: ${s.text}`);
    }
    out.push("");
  }
  return `${out.join("\n").replace(/\n+$/, "")}\n`;
}

function diffOf(c: Change, show: (abs: string) => string): string {
  return unifiedDiff(show(c.file), c.before, c.after);
}

function colorDiff(diff: string, paint: Paint): string {
  return diff
    .split("\n")
    .map((l) =>
      l.startsWith("+++") || l.startsWith("---")
        ? paint("bold", l)
        : l.startsWith("+")
          ? paint("green", l)
          : l.startsWith("-")
            ? paint("red", l)
            : l.startsWith("@@")
              ? paint("cyan", l)
              : l,
    )
    .join("\n");
}

/** Before → after summary after fixes are applied. */
export function renderBeforeAfter(before: Analysis, after: Analysis, paint: Paint): string {
  const out: string[] = [paint("bold", "Before → after")];
  for (const key of ["error", "warning", "info"] as const) {
    const a = before.summary[key];
    const b = after.summary[key];
    if (a === 0 && b === 0) continue;
    const label = key === "info" ? "notes" : `${key}s`;
    out.push(`  ${label.padEnd(10)}${a} → ${b}`);
  }
  for (const agentAfter of after.agents) {
    const agentBefore = before.agents.find((a) => a.id === agentAfter.id);
    if (!agentBefore) continue;
    const tb = agentBefore.tokens;
    const ta = agentAfter.tokens;
    if (tb === ta) continue;
    const fmt = (n: number) => (n === 0 ? "nothing" : `≈${formatTokens(n)} tokens`);
    out.push(`  ${agentAfter.name.padEnd(14)}${fmt(tb)} → ${fmt(ta)}`);
  }
  return `${out.join("\n")}\n`;
}
