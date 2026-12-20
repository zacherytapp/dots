import type { Hit } from "./extract.ts";

export type Role = "all" | "user" | "llm" | "tools";
const groups = {
  all: ["user", "bash", "assistant", "call", "result"],
  user: ["user", "bash"],
  llm: ["assistant"],
  tools: ["call", "result"],
  call: ["call"],
  result: ["result"],
} satisfies Record<string, Hit["role"][]>;

export function parseQuery(input: string, role: Role = "all") {
  const terms: string[] = [];
  let roles: Hit["role"][] = groups[role];
  let cwd = "",
    tool = "";
  // Keep quoted whitespace, including in cwd:"two words" and open quotes as the user types.
  for (const [word] of input.matchAll(/(?:[^\s"]+|"[^"]*"?)+/g)) {
    const value = word.slice(word.indexOf(":") + 1).replaceAll('"', "");
    const prefix = word.slice(0, word.indexOf(":") + 1);
    switch (prefix) {
      case "cwd:":
        cwd = value;
        continue;
      case "u:":
      case "user:":
        roles = groups.user;
        tool = "";
        break;
      case "a:":
      case "assistant:":
      case "llm:":
        roles = groups.llm;
        tool = "";
        break;
      case "t:":
      case "tool:":
        roles = groups.tools;
        tool = value;
        continue;
      case "tc:":
      case "call:":
        roles = groups.call;
        tool = value;
        continue;
      case "tr:":
      case "result:":
        roles = groups.result;
        tool = value;
        continue;
      default: {
        const literal = word.replaceAll('"', "");
        if (literal) terms.push(literal);
        continue;
      }
    }
    if (value) terms.push(value);
  }
  const sensitive = terms.some((term) => term !== term.toLowerCase());
  return { terms, sensitive, roles, tool: tool.toLowerCase(), cwd: cwd.toLowerCase() };
}

export type Query = ReturnType<typeof parseQuery>;

export function matches(text: string, query: Query, fuzzy = false) {
  if (!query.terms.length) return true;
  if (fuzzy) text = text.slice(0, 500);
  if (!query.sensitive) text = text.toLowerCase();
  return query.terms.every((term) => {
    if (!fuzzy) return text.includes(term);
    let from = 0;
    for (const char of term) {
      const index = text.indexOf(char, from);
      if (index < 0) return false;
      from = index + char.length;
    }
    return true;
  });
}

// detail=none only accepts single-token searches. Cap the expression for large
// pastes: this is just a prefilter, and matches() verifies every original term.
export function trigrams(query: Query) {
  const grams = new Set<string>();
  for (const term of query.terms) {
    const chars = Array.from(term.toLowerCase());
    for (let i = 2; i < chars.length; i++) {
      const gram = chars.slice(i - 2, i + 1).join("");
      if (!gram.includes("\0")) grams.add(`"${gram.replaceAll('"', '""')}"`);
      if (grams.size === 128) return [...grams].join(" AND ");
    }
  }
  return [...grams].join(" AND ");
}
