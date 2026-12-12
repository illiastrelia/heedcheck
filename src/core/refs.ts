/**
 * Paths inside messages are stored as references and formatted by the report, so every path the
 * user sees goes through the same display rules (`./` for the project, `~/` for home, never an
 * absolute home path).
 */
const OPEN = "\uE000";
const CLOSE = "\uE001";

/** Embeds an absolute path in a message. */
export function ref(abs: string): string {
  return `${OPEN}${abs}${CLOSE}`;
}

/** Replaces every reference in a message with `show(abs)`. */
export function resolveRefs(message: string, show: (abs: string) => string): string {
  return message.replace(/\uE000([^\uE001]*)\uE001/g, (_, abs: string) => show(abs));
}

/** The absolute paths referenced in a message, in order. */
export function refsIn(message: string): string[] {
  return [...message.matchAll(/\uE000([^\uE001]*)\uE001/g)].map((m) => m[1] ?? "");
}
