/**
 * Approximate token count: one token per four UTF-8 bytes, rounded up. Agents use different
 * tokenizers, so the report always labels this "≈". Deterministic and dependency-free.
 */
export function estimateTokens(text: string): number {
  if (text.length === 0) return 0;
  return Math.ceil(Buffer.byteLength(text, "utf8") / 4);
}

/** 3200 → "3.2k", 950 → "950". */
export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  const k = n / 1000;
  return `${k >= 10 ? Math.round(k) : Math.round(k * 10) / 10}k`;
}
