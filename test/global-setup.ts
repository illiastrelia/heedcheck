import { build } from "../scripts/build.ts";

/** Build the bundle once so the tests exercise the file that ships. */
export default function setup(): void {
  build();
}
