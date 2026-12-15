/** Shared types for the pipeline. Paths in results are absolute; the report formats them. */

export type Severity = "error" | "warning" | "info";

export interface Finding {
  /** Check id, for example `broken-import`. */
  check: string;
  severity: Severity;
  /** Agents the finding applies to (empty for project-wide findings). */
  agents: string[];
  /** Absolute path of the file the finding is about. */
  file: string;
  /** 1-based line, when the finding points at one. */
  line?: number;
  /**
   * Message text. Paths inside it are references (see core/refs.ts): always render it with
   * `resolveRefs`, never print it as is.
   */
  message: string;
  /** The offending line, trimmed, for context (never more than one line). */
  excerpt?: string;
}

export type FileKind = "instructions" | "rule" | "skill";

export interface LoadedFile {
  file: string;
  /** Id of the spec rule that loaded it. */
  rule: string;
  /** File that imported this one, when it was loaded through an import. */
  importedFrom?: string;
  /** Human-readable note shown next to the file. */
  note?: string;
  /** Approximate tokens of this file's own content. */
  tokens: number;
}

export interface ConditionalFile extends LoadedFile {
  /** For skills: the skills directory it was found in. */
  group?: string;
  /** For skills: the skill's name (frontmatter `name`, else its folder name). */
  skill?: string;
  /** When it loads, in words: "when working in ./api", "files matching src/**". */
  trigger: string;
}

export interface SkippedFile {
  file: string;
  /** Why it doesn't load: "shadowed by ./AGENTS.override.md", "not read by Codex CLI". */
  reason: string;
}

export interface AgentResult {
  id: string;
  name: string;
  vendor: string;
  start: LoadedFile[];
  conditional: ConditionalFile[];
  skipped: SkippedFile[];
  /** Approximate tokens of the start set. */
  tokens: number;
}
