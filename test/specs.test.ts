import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { loadSpecs } from "../src/simulate/load.ts";

const schema = JSON.parse(readFileSync("specs/schema.json", "utf8"));
const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
const specs = loadSpecs("specs/agents");

describe("agent specs", () => {
  it("has the launch set", () => {
    expect(specs.map((s) => s.id)).toEqual([
      "claude-code",
      "codex",
      "copilot-cli",
      "cursor",
      "gemini-cli",
      "grok-cli",
    ]);
  });

  for (const spec of specs) {
    describe(spec.id, () => {
      it("matches specs/schema.json", () => {
        const ok = validate(spec);
        expect(validate.errors ?? [], JSON.stringify(validate.errors, null, 2)).toEqual([]);
        expect(ok).toBe(true);
      });

      it("has unique rule ids and valid references", () => {
        const ids = spec.rules.map((r) => r.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const rule of spec.rules) {
          for (const ref of rule.unless ?? []) expect(ids).toContain(ref);
          if ("in" in rule) for (const ref of rule.in ?? []) expect(ids).toContain(ref);
        }
      });

      it("is verified, with notes on disk", () => {
        expect(spec.status).toBe("verified");
        expect(() => readFileSync(spec.notes)).not.toThrow();
      });
    });
  }
});

describe("schema", () => {
  const base = specs[0];
  it("rejects a rule without a source", () => {
    const bad = structuredClone(base) as unknown as { rules: Record<string, unknown>[] };
    delete bad.rules[0]?.source;
    expect(validate(bad)).toBe(false);
  });
  it("rejects an unknown behaviour", () => {
    const bad = structuredClone(base) as unknown as { rules: Record<string, unknown>[] };
    if (bad.rules[0]) bad.rules[0].behaviour = "guess";
    expect(validate(bad)).toBe(false);
  });
  it("rejects an unknown field", () => {
    const bad = structuredClone(base) as unknown as { rules: Record<string, unknown>[] };
    if (bad.rules[0]) bad.rules[0].sorce = "typo";
    expect(validate(bad)).toBe(false);
  });
});

describe("conflict patterns", () => {
  const conflictSchema = JSON.parse(readFileSync("specs/conflicts.schema.json", "utf8"));
  const validateConflicts = new Ajv2020({ allErrors: true, strict: false }).compile(conflictSchema);
  const data = parseYaml(readFileSync("specs/conflicts.yaml", "utf8"));

  it("matches specs/conflicts.schema.json", () => {
    expect(validateConflicts(data), JSON.stringify(validateConflicts.errors)).toBe(true);
  });

  it("compiles every pattern", () => {
    for (const topic of data.topics) {
      for (const v of topic.values)
        for (const m of v.match) expect(() => new RegExp(m, "gi")).not.toThrow();
    }
  });
});
