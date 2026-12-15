/**
 * Agent loading specs: declarative YAML in specs/agents/*.yaml, validated by specs/schema.json.
 * A spec is an ordered list of rules. Each rule uses one behaviour from the closed set below;
 * the simulator implements each behaviour once, for every agent. Rule order is load order.
 */

export type Activation =
  /** Loaded once found. */
  | "always"
  /** Claude Code rules: `paths` frontmatter (list or comma string); absent → at start. */
  | "paths-frontmatter"
  /** Copilot instructions: `applyTo` globs; absent → never applied; `excludeAgent` honoured. */
  | "apply-to-frontmatter"
  /** Cursor .mdc: alwaysApply → start; globs → attached; description → agent-picked; else manual. */
  | "cursor-mdc";

/**
 * Directory sets a rule can look in.
 * - `home`: the user's home directory.
 * - `project-root`: the git root (cwd outside git).
 * - `launch`: the launch directory only.
 * - `root-to-launch`: every directory from the git root down to cwd (cwd only outside git).
 * - `filesystem-to-launch`: every directory from just below the filesystem root down to cwd.
 */
export type Base = "home" | "project-root" | "launch" | "root-to-launch" | "filesystem-to-launch";

interface RuleBase {
  /** Unique id within the spec, used in reports and `unless`. */
  id: string;
  /** Official doc URL (or source-code permalink) stating this rule. */
  source: string;
  /** YYYY-MM-DD the source was read. */
  checked: string;
  since?: string;
  note?: string;
  /** Apply this rule only if none of the listed rules put a file in the start set. */
  unless?: string[];
}

/** Named files looked for in each directory of a base. */
export interface FilesRule extends RuleBase {
  behaviour: "files";
  base: Base;
  /** Path of the directory inside each base directory, for example `.codex` (default: none). */
  dir?: string;
  names: string[];
  /** `all`: every name found loads; `first`: only the first existing one, the rest are shadowed. */
  pick: "all" | "first";
  /** In `pick: first`, skip a chosen file that is empty and take the next (Codex global scope). */
  firstNonEmpty?: boolean;
  /** Skip a directory's files if one of these names exists in that directory. */
  skipIfSiblings?: string[];
  /** Skip files matched by .gitignore. */
  respectGitignore?: boolean;
  /** Load at start (default) or only on demand with this trigger text. */
  trigger?: string;
  /** Warn that these files are deprecated. */
  deprecated?: string;
}

/** Named files in directories below the launch directory, loaded on demand (or scanned at start). */
export interface SubdirsRule extends RuleBase {
  behaviour: "on-demand-subdir";
  names: string[];
  pick: "all" | "first";
  skipIfSiblings?: string[];
  /** Trigger text shown in the report, for example "when Claude reads a file there". */
  trigger: string;
}

/** A directory of rule files, with an activation mode. */
export interface RulesDirRule extends RuleBase {
  behaviour: "rules-dir";
  base: Base;
  /** Directory inside each base directory, for example `.claude/rules`. */
  dir: string;
  /** Loaded file-name suffixes, for example `.md`, `.mdc`, `.instructions.md`. */
  suffixes: string[];
  /** Suffixes of files that exist in the directory but this agent ignores (reported). */
  ignoredSuffixes?: string[];
  recursive: boolean;
  activation: Activation;
  /** Copilot `excludeAgent` value that makes this surface ignore a file. */
  excludeAgent?: string;
  respectGitignore?: boolean;
}

/** Skill folders (`<dir>/<name>/SKILL.md`): descriptions at start, bodies on demand. */
export interface SkillsRule extends RuleBase {
  behaviour: "skills";
  base: Base;
  dirs: string[];
  /** Find SKILL.md at any depth under the dir (default: one level). */
  recursive?: boolean;
  /** With `recursive`: a SKILL.md at most this many folders below the dir. Absent: no limit. */
  maxDepth?: number;
  /**
   * The agent loads a skill whose folder is a symlink to a directory elsewhere (documented, with
   * its own source). Absent: such folders are not followed, as nothing says they are.
   */
  symlinkedFolders?: { source: string; checked: string; since?: string };
}

/** `@path` imports inside loaded files. Imported files load with the file that imports them. */
export interface ImportsRule extends RuleBase {
  behaviour: "import-syntax";
  syntax: "at-path";
  maxDepth: number;
  /** Rule ids whose files are scanned for imports. */
  in: string[];
  allowAbsolute: boolean;
  allowHome: boolean;
  /** Imports resolving outside the project root are not loaded. */
  withinProject: boolean;
  /** What relative paths resolve against. `either`: the importing file's directory, else the root. */
  relativeTo?: "file" | "project-root" | "either";
  /** File names whose imports are not expanded, for example GEMINI.md in Copilot CLI. */
  exceptNames?: string[];
}

/** Size limits. */
export interface LimitRule extends RuleBase {
  behaviour: "size-limit";
  /** Files larger than this many bytes are skipped. */
  maxFileBytes?: number;
  /** Warn when one file exceeds this many characters. */
  warnFileChars?: number;
  /** Combined bytes of the files of rules `in`; files past it are truncated or skipped. */
  maxTotalBytes?: number;
  in?: string[];
}

/**
 * Subagent definitions: files in `dirs` (relative to each base directory). Nothing loads into the
 * context; the agent can delegate to them by name.
 */
export interface AgentsDirRule extends RuleBase {
  behaviour: "agents-dir";
  base: Base;
  dirs: string[];
  /** File suffixes that count, longest first (`.agent.md` before `.md`). */
  extensions: string[];
  /** Look in subfolders too (default: top level only). */
  recursive?: boolean;
  /**
   * How a definition's name is found:
   * - `frontmatter`: `name` in YAML frontmatter (Markdown) or top-level `name` (TOML), else the
   *   file name without its suffix;
   * - `path`: the path below the folder without its suffix, `/` replaced by `--` (Copilot CLI).
   */
  name: "frontmatter" | "path";
  /** File names starting with this are skipped (Gemini CLI: `_`). */
  skipPrefix?: string;
  /**
   * Keys a definition must have to load (frontmatter or TOML). With any listed, frontmatter that
   * isn't valid YAML also means the file is skipped, and `name` never falls back to the file.
   */
  requires?: string[];
}

/** MCP server configuration files: each server is an entry under `key`. */
export interface McpConfigRule extends RuleBase {
  behaviour: "mcp-config";
  base: Base;
  /** Paths relative to each base directory. */
  files: string[];
  format: "json" | "toml";
  /** Key of the object that holds the servers, by name (`mcpServers`, `mcp_servers`). */
  key: string;
  /** Project servers wait for the user to trust the folder or approve them. */
  trust?: boolean;
  /** In each folder only the first of `files` present is read (Copilot CLI). */
  firstFileOnly?: boolean;
}

/** Hook configuration: files (or every `*.json` in folders) with hooks under `key`, per event. */
export interface HooksConfigRule extends RuleBase {
  behaviour: "hooks-config";
  base: Base;
  files?: string[];
  /** Folders whose `*.json` files each hold hooks. */
  dirs?: string[];
  format: "json" | "toml";
  key: string;
  trust?: boolean;
}

export type Rule =
  | FilesRule
  | SubdirsRule
  | RulesDirRule
  | SkillsRule
  | ImportsRule
  | LimitRule
  | AgentsDirRule
  | McpConfigRule
  | HooksConfigRule;

export interface Spec {
  id: string;
  name: string;
  vendor: string;
  /** The product surface this spec models. */
  surface: string;
  status: "verified" | "unverified";
  /** Research notes for this spec, relative to the repository root. */
  notes: string;
  docs: string[];
  /** Kinds the agent has that heedcheck can't model yet (undocumented format): not "missing". */
  unmodelled?: ("rule" | "agent" | "mcp" | "hook")[];
  /** Documented headless command, for `heedcheck test` (M6). `{prompt}` is replaced. */
  headless?: { command: string[]; source: string; checked: string };
  rules: Rule[];
}
