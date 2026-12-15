import type { Spec } from "./spec.ts";

/** Everyday names for agents, mapped to spec ids. Used only when that spec is loaded. */
const ALIASES: Record<string, string> = {
  claude: "claude-code",
  chatgpt: "codex",
  openai: "codex",
  "codex-cli": "codex",
  gemini: "gemini-cli",
  copilot: "copilot-cli",
  grok: "grok-cli",
};

/** The project config file, at the project root. */
export const CONFIG_FILE = ".heedcheck.json";

export type Resolved = { ids: string[] } | { error: string };

/**
 * Turns agent names (spec ids or aliases, any case) into spec ids, in the order given, without
 * duplicates. Unknown names are an error that lists the valid ones.
 */
export function resolveAgents(names: string[], specs: Spec[], source: string): Resolved {
  const known = new Set(specs.map((s) => s.id));
  const ids: string[] = [];
  const unknown: string[] = [];
  for (const raw of names) {
    const name = raw.trim().toLowerCase();
    if (!name) continue;
    const id = known.has(name) ? name : ALIASES[name];
    if (id === undefined || !known.has(id)) unknown.push(raw.trim());
    else if (!ids.includes(id)) ids.push(id);
  }
  if (unknown.length > 0) {
    const valid = [...known].sort().join(", ");
    const aliases = Object.keys(ALIASES)
      .filter((a) => known.has(ALIASES[a] ?? ""))
      .sort()
      .join(", ");
    return {
      error: `${source}: unknown agent ${unknown.join(", ")}; known: ${valid} (also: ${aliases})`,
    };
  }
  if (ids.length === 0) return { error: `${source}: no agents given` };
  return { ids };
}

/** Splits a comma-separated `--agents` value. */
export function splitAgents(value: string): string[] {
  return value.split(",");
}

/**
 * Reads the agents from `.heedcheck.json` text: `{ "agents": ["codex"] }`. Anything else in the
 * file is an error, so a typo doesn't silently select every agent.
 */
export function parseConfig(text: string): { agents?: string[] } | { error: string } {
  let data: unknown;
  try {
    // Editors on Windows often save JSON with a byte-order mark.
    data = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { error: `${CONFIG_FILE} is not valid JSON: ${reason}` };
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return { error: `${CONFIG_FILE} must be a JSON object, like { "agents": ["codex"] }` };
  }
  const extra = Object.keys(data).filter((k) => k !== "agents" && k !== "$schema");
  if (extra.length > 0) {
    return { error: `${CONFIG_FILE}: unknown key ${extra.join(", ")}; only "agents" is supported` };
  }
  const schema = (data as { $schema?: unknown }).$schema;
  if (schema !== undefined && typeof schema !== "string") {
    return { error: `${CONFIG_FILE}: "$schema" must be a string` };
  }
  const agents = (data as { agents?: unknown }).agents;
  if (agents === undefined) return {};
  if (!Array.isArray(agents) || agents.some((a) => typeof a !== "string")) {
    return { error: `${CONFIG_FILE}: "agents" must be a list of agent names` };
  }
  return { agents: agents as string[] };
}
