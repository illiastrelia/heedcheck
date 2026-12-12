// Renders the README demo (docs/demo.svg) from a real heedcheck run on test/fixtures/basic.txt.
// Usage: node scripts/demo.ts
import { readFileSync, writeFileSync } from "node:fs";
import { materialize, parseFixture, runFixture } from "../test/harness.ts";

const fixture = parseFixture(readFileSync("test/fixtures/basic.txt", "utf8"));
const m = materialize(fixture);
let text: string;
try {
  text = runFixture(fixture, m).text.replace(
    "heedcheck — fixture",
    "$ npx heedcheck\n\nheedcheck — my-project",
  );
} finally {
  m.cleanup();
}

const lines = text.trimEnd().split("\n");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const colorOf = (line: string): string => {
  const t = line.trimStart();
  if (t.startsWith("$")) return "#8b949e";
  if (t.startsWith("✓")) return "#3fb950";
  if (t.startsWith("✖")) return "#f85149";
  if (t.startsWith("⚠")) return "#d29922";
  if (t.startsWith("✗") || t.startsWith("○")) return "#8b949e";
  return "#e6edf3";
};
const bold = (line: string) => /^[A-Z][^ ].* · |^heedcheck —|^Problems$|^User-level/.test(line);
const lineHeight = 19;
const width = 40 + Math.ceil(Math.max(...lines.map((l) => [...l].length)) * 8.2);
const height = 40 + lines.length * lineHeight;
const body = lines
  .map((line, i) => {
    const y = 30 + i * lineHeight;
    const weight = bold(line) ? ' font-weight="700"' : "";
    return `  <text x="20" y="${y}" fill="${colorOf(line)}"${weight} xml:space="preserve">${esc(line)}</text>`;
  })
  .join("\n");
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="13" role="img" aria-labelledby="title">
  <title id="title">heedcheck report: for each agent, the instruction files it loads, the ones it skips and why, and the problems found</title>
  <rect width="100%" height="100%" rx="8" fill="#0d1117"/>
${body}
</svg>
`;
writeFileSync("docs/demo.svg", svg);
console.log(`docs/demo.svg: ${lines.length} lines`);
