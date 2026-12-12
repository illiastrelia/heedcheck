import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import pkg from "../package.json" with { type: "json" };
import { NAME } from "../src/meta.ts";

function run(...args: string[]) {
  const result = spawnSync(process.execPath, ["dist/cli.js", ...args], { encoding: "utf8" });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe("cli smoke test", () => {
  it("prints the version with --version", () => {
    const { code, stdout } = run("--version");
    expect(code).toBe(0);
    expect(stdout).toBe(`${pkg.version}\n`);
  });

  it("prints a report for a directory", () => {
    const { code, stdout } = run("--no-home", "--no-color", "test/fixtures");
    expect(code).toBe(0);
    expect(stdout).toContain(`${NAME} — fixtures`);
    expect(stdout).toContain("Claude Code");
  });

  it("prints valid JSON with --json", () => {
    const { code, stdout } = run("--no-home", "--json", "test/fixtures");
    expect(code).toBe(0);
    const report = JSON.parse(stdout);
    expect(report.tool).toEqual({ name: NAME, version: pkg.version });
    expect(report.home).toBe(false);
  });

  it("exits 2 when the path is not a directory", () => {
    const { code, stderr } = run("does-not-exist");
    expect(code).toBe(2);
    expect(stderr).toContain("not a directory");
  });

  it("prints help with --help", () => {
    const { code, stdout } = run("--help");
    expect(code).toBe(0);
    expect(stdout).toContain(`Usage:\n  ${NAME} [path]`);
  });

  it("exits 2 on an unknown option", () => {
    const { code, stderr } = run("--nope");
    expect(code).toBe(2);
    expect(stderr).toContain("--nope");
  });
});
