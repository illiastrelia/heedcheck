import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync, type Metafile } from "esbuild";

/** Bundles the CLI into one file. Shared by `npm run build` and the test setup. */
export function build(): void {
  const result = buildSync({
    entryPoints: ["src/cli.ts"],
    bundle: true,
    platform: "node",
    target: "node22",
    format: "esm",
    outfile: "dist/cli.js",
    logLevel: "warning",
    metafile: true,
    // Bundled CommonJS dependencies call require() for Node built-ins.
    banner: {
      js: 'import { createRequire as __heedcheckRequire } from "node:module"; const require = __heedcheckRequire(import.meta.url);',
    },
  });
  writeFileSync("dist/THIRD_PARTY_LICENSES.txt", thirdPartyLicenses(result.metafile));
}

/**
 * The license notices of every package bundled into dist/cli.js. Their licenses (MIT, ISC)
 * require the notice to travel with copies, and the package ships no node_modules.
 */
export function thirdPartyLicenses(metafile: Metafile): string {
  const packages = new Map<string, string>();
  for (const input of Object.keys(metafile.inputs)) {
    const match = /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(input);
    const name = match?.[1];
    if (match && name) packages.set(name, input.slice(0, match.index + match[0].length));
  }
  const sections = [...packages.keys()].sort().map((name) => {
    const dir = packages.get(name) as string;
    const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    const file = readdirSync(dir)
      .sort()
      .find((f) => /^(licen[cs]e|copying)/i.test(f));
    if (!file) throw new Error(`no license file for bundled package ${name}`);
    const text = readFileSync(join(dir, file), "utf8").replace(/\r\n/g, "\n").trim();
    return `${name}@${manifest.version} (${manifest.license})\n\n${text}`;
  });
  return `dist/cli.js bundles the following packages.\n\n${sections.join(`\n\n${"-".repeat(72)}\n\n`)}\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  build();
}
