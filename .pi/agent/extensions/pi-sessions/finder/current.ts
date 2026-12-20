import { extract, type Hit } from "./extract.ts";
import { matches, type Query } from "./query.ts";

export function searchCurrent(
  entries: unknown[],
  session: Pick<Hit, "file" | "cwd" | "name">,
  query: Query,
) {
  const candidates = entries
    .flatMap(extract)
    .filter(
      (part) =>
        query.roles.includes(part.role) && (!query.tool || part.tool?.toLowerCase() === query.tool),
    );
  let found = candidates.filter((part) => matches(part.text, query));
  if (!found.length) found = candidates.filter((part) => matches(part.text, query, true));
  return found.sort((a, b) => b.timestamp - a.timestamp).map((part) => ({ ...session, ...part }));
}
