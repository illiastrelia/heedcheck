import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseTopics, scanFile } from "../src/check/conflicts.ts";

const topics = parseTopics(readFileSync("specs/conflicts.yaml", "utf8"));
const values = (line: string) =>
  scanFile(`${line}\n`, "/x/AGENTS.md", topics)
    .map((e) => `${e.topic}=${e.value}`)
    .sort();

describe("scanFile", () => {
  it.each([
    ["- Indent with tabs.", ["indentation=tabs"]],
    ["- Use 2 spaces for indentation.", ["indentation=2 spaces"]],
    ["- Indent Python with 4 spaces.", ["indentation=4 spaces"]],
    ["- Install with `pnpm install`.", ["js-package-manager=pnpm"]],
    ["- Use bun: `bun install`.", ["js-package-manager=bun"]],
    ["- Run `yarn test`.", ["js-package-manager=yarn"]],
    ["- `poetry install` sets up the venv.", ["python-package-manager=poetry"]],
    ["- `uv sync` installs everything.", ["python-package-manager=uv"]],
    ["- Write tests with Mocha.", ["js-test-runner=Mocha"]],
    ["- Prefer single quotes.", ["quotes=single quotes"]],
    ["- Omit semicolons.", ["semicolons=no semicolons"]],
    ["- Always use semicolons.", ["semicolons=semicolons"]],
  ])("finds %s", (line, expected) => {
    expect(values(line)).toEqual(expected);
  });

  it.each([
    ["- Never run `npm install`; use the lockfile.", []],
    ["- Never use **npm install**.", []],
    ['- Never use "npm install".', []],
    ["- Do not ever use npm install.", []],
    ["- Indent with 2 spaces, not tabs.", ["indentation=2 spaces"]],
    ["- Use 4 spaces for indentation, never tabs.", ["indentation=4 spaces"]],
    ["- Use `vi.fn()` (not `jest.fn()`).", []],
    ["- We migrated from Jest.", []],
    ["- Install pnpm with `npm install -g pnpm`.", []],
    ["- Install uv with `pip install uv`.", []],
    ["- Use `uv pip install` for one-off packages.", ["python-package-manager=uv"]],
    ["- Tests use @testing-library/jest-dom and ts-jest presets.", []],
    ["- End a line with two spaces for a Markdown line break.", []],
    ["- Do not omit semicolons.", []],
    ["<!-- old: npm install -->", []],
    ["- Use pnpm, not npm.", ["js-package-manager=pnpm"]],
  ])("ignores the negated or incidental part of %s", (line, expected) => {
    expect(values(line)).toEqual(expected);
  });

  it("skips fenced code indented under a list item", () => {
    const text = "- Setup:\n\n    ```bash\n    npm install\n    ```\n- Use pnpm install.\n";
    expect(scanFile(text, "/x/A.md", topics).map((e) => e.value)).toEqual(["pnpm"]);
  });

  it("ignores <!-- inside inline code", () => {
    const text = "- HTML comments start with `<!--`.\n- Run npm install.\n";
    expect(scanFile(text, "/x/A.md", topics).map((e) => e.value)).toEqual(["npm"]);
  });

  it("skips multi-line HTML comments", () => {
    const text = "<!-- old\n- yarn install\n-->\n- Run npm install.\n";
    expect(scanFile(text, "/x/A.md", topics).map((e) => e.value)).toEqual(["npm"]);
  });

  it("reads CRLF files with frontmatter", () => {
    const text = "---\r\ndescription: x\r\n---\r\n- Indent with tabs.\r\n";
    expect(scanFile(text, "/x/A.md", topics).map((e) => [e.value, e.line])).toEqual([["tabs", 4]]);
  });

  it("doesn't hang on a pattern that matches an empty string", () => {
    const t = parseTopics(
      'topics:\n  - id: t\n    label: t\n    values:\n      - {value: a, match: ["(?=npm)"]}\n      - {value: b, match: ["b"]}\n',
    );
    expect(scanFile("- Never npm.\n", "/x/A.md", t)).toEqual([]);
  });
});
