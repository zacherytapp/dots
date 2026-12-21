import { stripVTControlCharacters } from "node:util";

export interface Question {
  source: string;
  number: string;
  question: string;
  recommendation: string;
  answer?: "accept" | "custom";
  response?: string;
  feedback?: string;
}

// Match the interview-me skill's round format. Numbers are local to the author, not IDs.
export function parseRound(text: string, source: string): Question[] {
  const clean = stripVTControlCharacters(text).replace(/\r\n?/g, "\n").replace(/\t/g, "  ");
  // Keep offsets intact: fenced examples aren't questions, but code inside an option matters.
  const masked = clean.replace(/^ *(```|~~~)[^\n]*\n[\s\S]*?^ *\1 *$/gm, (s) =>
    " ".repeat(s.length),
  );
  const headers = [
    ...masked.matchAll(/^ *(?:#{1,5} *)?(?:❓\uFE0F? *)?\**(Q\d+)\b\** *(?:[-–—:.)] *)?\** */gim),
  ];
  const items: Question[] = [];
  for (const [i, header] of headers.entries()) {
    const start = header.index + header[0].length;
    const block = masked.slice(start, headers[i + 1]?.index).split(/^ *---+ *$/m)[0];
    const marker = /^ *(?:➡\uFE0F?|→|➜|\**(?:my )?recommend(?:ation|ed answer)\** *:\**)/im.exec(
      block,
    );
    if (!marker) continue;
    const question = clean
      .slice(start, start + marker.index)
      .trim()
      .replace(/^([^*\n]+)\*\*/, "$1");
    const recommendation = clean
      .slice(start + marker.index + marker[0].length, start + block.length)
      .trim()
      .replace(/^\**(?:my )?recommend(?:ation|ed answer)\** *:\** */i, "");
    if (question && recommendation)
      items.push({ source, number: header[1].toUpperCase(), question, recommendation });
  }
  return items;
}

export function merge(queue: Question[], incoming: Question[]) {
  for (const item of incoming) {
    if (
      !queue.some((q) => q.question === item.question && q.recommendation === item.recommendation)
    ) {
      queue.push(item);
    }
  }
}

export function decision(q: Question) {
  return q.answer === "accept"
    ? `Accept: ${q.recommendation}`
    : q.answer === "custom"
      ? `My answer: ${q.response}`
      : "Unanswered";
}

export function reply(queue: Question[]) {
  if (!queue.length || queue.some((q) => !q.answer)) throw new Error("Incomplete round");
  return (
    "My interview-me answers:\n\n" +
    queue
      .map(
        (q, i) =>
          `${i + 1}. [${q.source} · ${q.number}] ${q.question}\n${decision(q)}` +
          (q.feedback ? `\nFeedback: ${q.feedback}` : ""),
      )
      .join("\n\n")
  );
}
