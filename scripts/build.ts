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
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  build();
}
