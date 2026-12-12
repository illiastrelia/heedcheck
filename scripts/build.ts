import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

/** Bundles the CLI into one file. Shared by `npm run build` and the test setup. */
export function build(): void {
  buildSync({
    entryPoints: ["src/cli.ts"],
    bundle: true,
    platform: "node",
    target: "node22",
    format: "esm",
    outfile: "dist/cli.js",
    logLevel: "warning",
    // Bundled CommonJS dependencies call require() for Node built-ins.
    banner: {
      js: 'import { createRequire as __heedcheckRequire } from "node:module"; const require = __heedcheckRequire(import.meta.url);',
    },
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  build();
}
