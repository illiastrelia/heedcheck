import pkg from "../package.json" with { type: "json" };

/**
 * The project's name, in one place. The name was chosen in M0 (see docs/plan.md);
 * every user-facing string should use this constant rather than a literal.
 */
export const NAME = "heedcheck";

export const VERSION: string = pkg.version;
