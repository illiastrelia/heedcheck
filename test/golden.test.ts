import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fixFixture, materialize, parseFixture, runFixture } from "./harness.ts";

const DIR = "test/fixtures";
const UPDATE = process.env.UPDATE_GOLDEN === "1";

describe("golden fixtures", () => {
  const names = readdirSync(DIR)
    .filter((f) => f.endsWith(".txt") && !f.includes(".expected"))
    .map((f) => f.slice(0, -4))
    .sort();

  for (const name of names) {
    it(name, () => {
      const fixture = parseFixture(readFileSync(path.join(DIR, `${name}.txt`), "utf8"));
      const m = materialize(fixture);
      try {
        const { text, json } = runFixture(fixture, m);
        for (const [ext, actual] of [
          ["expected.txt", text],
          ["expected.json", json],
        ] as const) {
          const file = path.join(DIR, `${name}.${ext}`);
          if (!existsSync(file) && process.env.CI) throw new Error(`missing golden file ${file}`);
          if (UPDATE || !existsSync(file)) writeFileSync(file, actual);
          expect(actual, `${file} (run with UPDATE_GOLDEN=1 to accept)`).toBe(
            readFileSync(file, "utf8"),
          );
        }
        // Path references must always be resolved before output.
        expect(text + json).not.toMatch(/[\uE000\uE001]/);
        expect(json).not.toContain(m.dir);
        // Determinism: a second run over the same tree gives identical output.
        expect(runFixture(fixture, m).json).toBe(json);

        // fix: golden plan and before → after, then idempotence and no new errors.
        const fixed = fixFixture(fixture, m);
        const file = path.join(DIR, `${name}.expected.fix.txt`);
        if (!existsSync(file) && process.env.CI) throw new Error(`missing golden file ${file}`);
        if (UPDATE || !existsSync(file)) writeFileSync(file, fixed.text);
        expect(fixed.text, `${file} (run with UPDATE_GOLDEN=1 to accept)`).toBe(
          readFileSync(file, "utf8"),
        );
        expect(fixed.second.fixes, "fixes must be idempotent").toEqual([]);
        expect(fixed.after.summary.error).toBeLessThanOrEqual(fixed.before.summary.error);
      } finally {
        m.cleanup();
      }
    });
  }
});
