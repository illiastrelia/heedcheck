import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { analyze } from "../src/check/index.ts";
import { discover } from "../src/discover/index.ts";
import { renderText } from "../src/report/index.ts";
import { loadSpecs } from "../src/simulate/load.ts";

/** A medium repo: 10,000 source files in 500 directories, instruction files at several levels. */
function makeRepo(): string {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "heedcheck-perf-")));
  mkdirSync(path.join(root, ".git"));
  writeFileSync(path.join(root, "AGENTS.md"), "- Repo rules.\n");
  writeFileSync(path.join(root, "CLAUDE.md"), "@AGENTS.md\n");
  mkdirSync(path.join(root, ".cursor/rules"), { recursive: true });
  writeFileSync(path.join(root, ".cursor/rules/ts.mdc"), "---\nglobs: src/**/*.ts\n---\n- TS.\n");
  for (let d = 0; d < 500; d++) {
    const dir = path.join(root, "src", `pkg${d % 25}`, `mod${d}`);
    mkdirSync(dir, { recursive: true });
    if (d % 50 === 0) writeFileSync(path.join(dir, "AGENTS.md"), `- Module ${d}.\n`);
    for (let f = 0; f < 20; f++) writeFileSync(path.join(dir, `file${f}.ts`), "export {};\n");
  }
  return root;
}

describe("performance", () => {
  const root = makeRepo();
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("analyzes a medium repo in under a second", () => {
    const specs = loadSpecs("specs/agents");
    const t0 = performance.now();
    const analysis = analyze(specs, discover({ cwd: root, home: null, ceiling: root }));
    renderText(analysis, { base: root, color: false });
    const ms = performance.now() - t0;
    console.log(`medium repo (10,000 files): ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(process.env.CI ? 3000 : 1000);
  });
});
