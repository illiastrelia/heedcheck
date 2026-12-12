import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { materialize, parseFixture, runFixture } from "./harness.ts";

const DIR = "test/fixtures";
const UPDATE = process.env.UPDATE_GOLDEN === "1";

describe("golden fixtures", () => {
  const names = readdirSync(DIR)
    .filter((f) => f.endsWith(".txt") && !f.includes(".expected."))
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
      } finally {
        m.cleanup();
      }
    });
  }
});
