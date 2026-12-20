// A backstop for common accidental disclosures, not a substitute for review.
export function redact(text: string) {
  return text
    .replace(
      /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
      "[redacted]",
    )
    .replace(/\bBearer\s+[\w.~+/=-]+/gi, "Bearer [redacted]")
    .replace(
      /(\b[\w-]*(?:api[_-]?key|password|secret|token)["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi,
      "$1[redacted]",
    )
    .replace(/\b(?:sk-|gh[pousr]_|github_pat_)[\w-]{16,}/g, "[redacted]")
    .replace(/\b[\w.+-]{1,64}@[\w.-]{1,253}\.[a-z]{2,}/gi, "[redacted email]");
}
