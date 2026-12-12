import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import type { Spec } from "./spec.ts";

/** Finds the bundled specs/agents directory, from src/ (dev) or dist/ (installed). */
export function bundledSpecsDir(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const candidate = path.join(dir, "specs", "agents");
    if (existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error("bundled specs/agents directory not found");
    dir = parent;
  }
}

/** Loads every `*.yaml` spec in a directory, sorted by id. */
export function loadSpecs(dir: string = bundledSpecsDir()): Spec[] {
  const specs = readdirSync(dir)
    .filter((f) => f.endsWith(".yaml"))
    .sort()
    .map((f) => {
      const spec = parse(readFileSync(path.join(dir, f), "utf8")) as Spec;
      if (!spec || typeof spec.id !== "string" || !Array.isArray(spec.rules)) {
        throw new Error(`invalid spec file: ${f}`);
      }
      return spec;
    });
  return specs;
}
