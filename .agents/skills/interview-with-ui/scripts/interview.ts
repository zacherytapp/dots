#!/usr/bin/env node
// Local browser page for an interview. One process holds one session in memory.
//   start --topic "<topic>" [--no-open]   start the page server, print its URL
//   publish <url> < turn.json             publish a turn, then wait for the user
//   wait <url>                            wait again after an interrupted publish
//   stop <url>                            end the session early

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

interface Option {
  k: string;
  text: string;
}
interface Recommendation {
  option?: string;
  text?: string;
  why: string;
}
interface Answer {
  option?: string;
  text?: string;
  accepted: boolean;
}
interface Question {
  id: string;
  round: number;
  title: string;
  body: string;
  options: Option[];
  rec: Recommendation;
  thread: { who: "user" | "agent"; text: string }[];
  answer: Answer | null;
}
type SentAnswer = Answer & { q: string; changed?: true };
type InterviewEvent =
  | { type: "answers"; takeAll?: true; answers: SentAnswer[] }
  | { type: "ask"; q: string; text: string }
  | { type: "wait-what"; q: string }
  | { type: "confirm" };

const IDLE_MS = 2 * 60 * 60 * 1000;
const BODY_LIMIT = 1_000_000;

class BadInput extends Error {}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new BadInput(message);
}
const isText = (value: unknown): value is string => typeof value === "string" && !!value.trim();
function record(value: unknown, label: string): Record<string, unknown> {
  check(value && typeof value === "object" && !Array.isArray(value), `${label} must be an object`);
  return value as Record<string, unknown>;
}
function list(value: unknown, label: string): unknown[] {
  check(value === undefined || Array.isArray(value), `${label} must be an array`);
  return value ?? [];
}

function parseQuestion(value: unknown): Omit<Question, "round" | "thread" | "answer"> {
  const q = record(value, "question");
  check(isText(q.id), "every question needs an id");
  check(isText(q.title), `${q.id}: title is missing`);
  check(q.body === undefined || typeof q.body === "string", `${q.id}: body must be a string`);
  const options = list(q.options, `${q.id}: options`).map((entry) => {
    const option = record(entry, `${q.id}: option`);
    check(isText(option.k) && isText(option.text), `${q.id}: every option needs k and text`);
    return { k: option.k, text: option.text };
  });
  check(new Set(options.map((o) => o.k)).size === options.length, `${q.id}: duplicate option k`);
  const rec = record(q.rec, `${q.id}: rec`);
  check(isText(rec.why), `${q.id}: rec.why is missing`);
  if (options.length) {
    check(
      options.some((o) => o.k === rec.option),
      `${q.id}: rec.option must name one of its options`,
    );
    return {
      id: q.id,
      title: q.title,
      body: q.body ?? "",
      options,
      rec: { option: rec.option as string, why: rec.why },
    };
  }
  check(isText(rec.text), `${q.id}: without options, rec.text is the recommended answer`);
  return {
    id: q.id,
    title: q.title,
    body: q.body ?? "",
    options,
    rec: { text: rec.text, why: rec.why },
  };
}

const recommended = ({ rec }: Question): Answer => ({
  ...(rec.option ? { option: rec.option } : { text: rec.text }),
  accepted: true,
});

export class Session {
  questions: Question[] = [];
  round = 0;
  takeAll = false;
  done: string | null = null;
  confirmed = false;
  // Events stay queued until the agent's next publish, so an interrupted wait loses nothing
  events: InterviewEvent[] = [];
  delivered = 0;
  readonly topic: string;

  constructor(topic: string) {
    this.topic = topic;
  }

  find(id: unknown): Question {
    const question = this.questions.find((q) => q.id === id);
    check(question, `unknown question ${String(id)}`);
    return question;
  }

  // Validates everything against a copy first: a rejected turn changes nothing
  publish(value: unknown) {
    const turn = record(value, "turn");
    const unknown = Object.keys(turn).filter(
      (key) => !["questions", "replies", "drop", "done"].includes(key),
    );
    check(!unknown.length, `unknown key ${unknown.join(", ")}`);
    check(turn.done === undefined || isText(turn.done), "done must be the summary text");

    let questions = structuredClone(this.questions);
    const dropped = list(turn.drop, "drop");
    for (const id of dropped) this.find(id);
    questions = questions.filter((q) => !dropped.includes(q.id));

    let round = this.round;
    const incoming = list(turn.questions, "questions").map(parseQuestion);
    check(new Set(incoming.map((q) => q.id)).size === incoming.length, "duplicate question id");
    if (incoming.some((q) => !questions.some((known) => known.id === q.id))) round++;
    for (const question of incoming) {
      const known = questions.find((q) => q.id === question.id);
      if (known) Object.assign(known, question, { answer: null });
      else questions.push({ ...question, round, thread: [], answer: null });
    }

    const replied = new Set<string>();
    for (const entry of list(turn.replies, "replies")) {
      const reply = record(entry, "reply");
      const question = questions.find((q) => q.id === reply.q);
      check(question, `reply to unknown question ${String(reply.q)}`);
      check(isText(reply.text), `${question.id}: reply text is missing`);
      question.thread.push({ who: "agent", text: reply.text });
      replied.add(question.id);
    }
    for (const event of this.events.slice(0, this.delivered)) {
      if (event.type !== "ask" && event.type !== "wait-what") continue;
      check(
        replied.has(event.q) || !questions.some((q) => q.id === event.q),
        `${event.q}: the user asked about this question; add a reply`,
      );
    }

    if (this.takeAll) for (const q of questions) q.answer ??= recommended(q);
    const done = turn.done ?? this.done;
    const open = questions.some((q) => !q.answer);
    check(!(turn.done && open), "done needs every question settled");
    check(
      open || done || this.events.length > this.delivered,
      this.takeAll
        ? "the user took every recommendation: publish the rest of the tree and done in one turn"
        : "nothing is open: publish the next round, or done",
    );

    this.questions = questions;
    this.round = round;
    this.done = open ? null : done;
    this.events.splice(0, this.delivered);
    this.delivered = 0;
  }

  receive(value: unknown) {
    const event = record(value, "event");
    check(!this.confirmed, "this session is already confirmed");
    if (event.type === "answers") {
      const answers = list(event.answers, "answers").map((entry): SentAnswer => {
        const sent = record(entry, "answer");
        const question = this.find(sent.q);
        const option = sent.option || undefined;
        const text = isText(sent.text) ? sent.text.trim() : undefined;
        check(option || text, `${question.id}: empty answer`);
        check(
          !option || question.options.some((o) => o.k === option),
          `${question.id}: no option ${String(option)}`,
        );
        const accepted = question.rec.option
          ? option === question.rec.option && !text
          : text === question.rec.text;
        return {
          q: question.id,
          ...(option ? { option: option as string } : {}),
          ...(text ? { text } : {}),
          accepted,
          ...(question.answer ? { changed: true as const } : {}),
        };
      });
      const takeAll = event.takeAll === true;
      if (takeAll) {
        const given = new Set(answers.map((a) => a.q));
        for (const q of this.questions)
          if (!q.answer && !given.has(q.id)) answers.push({ q: q.id, ...recommended(q) });
        this.takeAll = true;
      }
      check(answers.length || takeAll, "no answers");
      for (const { q, option, text, accepted } of answers)
        this.find(q).answer = { option, text, accepted };
      this.done = null;
      this.events.push({
        type: "answers",
        ...(takeAll ? { takeAll: true as const } : {}),
        answers,
      });
    } else if (event.type === "ask") {
      const question = this.find(event.q);
      check(isText(event.text), "empty question");
      question.thread.push({ who: "user", text: event.text.trim() });
      this.events.push({ type: "ask", q: question.id, text: event.text.trim() });
    } else if (event.type === "wait-what") {
      const question = this.find(event.q);
      question.thread.push({ who: "user", text: "Wait, what?" });
      this.events.push({ type: "wait-what", q: question.id });
    } else if (event.type === "confirm") {
      check(this.done && !this.events.length, "the agent is still working");
      this.confirmed = true;
      this.events.push({ type: "confirm" });
    } else {
      throw new BadInput("unknown event type");
    }
  }
}

async function readBody(stream: AsyncIterable<Buffer | string>): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk);
    size += buffer.length;
    check(size <= BODY_LIMIT, "body is too large");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new BadInput(`invalid JSON: ${(error as Error).message}`);
  }
}

export async function serve(topic: string, onEnd: () => void = () => {}) {
  const session = new Session(topic);
  const page = fs.readFileSync(new URL("./page.html", import.meta.url));
  // Other local sites can reach this port, so every route sits behind an unguessable path
  const base = `/${randomBytes(16).toString("hex")}/`;
  const tabs = new Set<http.ServerResponse>();
  let waiter: http.ServerResponse | null = null;
  let touched = Date.now();

  const broadcast = () => {
    const { events, delivered, ...state } = session;
    const agent = waiter ? "waiting" : delivered ? "working" : events.length ? "queued" : "away";
    const data = `data: ${JSON.stringify({ ...state, agent, busy: events.length > 0 })}\n\n`;
    for (const tab of tabs) tab.write(data);
  };
  const json = (res: http.ServerResponse, status: number, value: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(value));
  };
  const deliver = () => {
    if (!waiter || !session.events.length) return;
    const res = waiter;
    waiter = null;
    session.delivered = session.events.length;
    const open = session.questions.filter((q) => !q.answer).map((q) => q.id);
    json(res, 200, { events: session.events, open });
    if (session.confirmed) res.once("finish", () => setTimeout(end, 300));
  };

  const server = http.createServer(async (req, res) => {
    touched = Date.now();
    res.setHeader("cache-control", "no-store");
    res.setHeader("referrer-policy", "no-referrer");
    const route = req.url?.startsWith(base) ? `${req.method} ${req.url.slice(base.length)}` : "";
    try {
      if (route === "GET ") {
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "content-security-policy":
            "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        });
        res.end(page);
      } else if (route === "GET stream") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        tabs.add(res);
        res.on("close", () => tabs.delete(res));
        broadcast();
      } else if (route === "GET next") {
        if (waiter) json(waiter, 200, { superseded: true });
        waiter = res;
        res.on("close", () => {
          if (waiter !== res) return;
          waiter = null;
          broadcast();
        });
        deliver();
        broadcast();
      } else if (route === "POST publish" || route === "POST event") {
        const body = parseJson(await readBody(req));
        if (route === "POST publish") session.publish(body);
        else session.receive(body);
        json(res, 200, { ok: true });
        deliver();
        broadcast();
      } else if (route === "POST stop") {
        json(res, 200, { ok: true });
        res.once("finish", end);
      } else {
        json(res, 404, { error: "not found" });
      }
    } catch (error) {
      json(res, error instanceof BadInput ? 400 : 500, { error: (error as Error).message });
    }
  });
  const idle = setInterval(() => {
    if (!tabs.size && !waiter && Date.now() - touched > IDLE_MS) end();
  }, 60_000);
  let ended = false;
  function end() {
    if (ended) return;
    ended = true;
    clearInterval(idle);
    server.close();
    server.closeAllConnections();
    onEnd();
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}${base}`, end };
}

// node:http rather than fetch, which gives up on a reply after five minutes
function call(method: string, url: string, body?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method }, (res) => {
      readBody(res).then((text) => {
        if (res.statusCode === 200) resolve(text);
        else reject(new Error((JSON.parse(text) as { error: string }).error));
      }, reject);
    });
    req.on("error", reject);
    req.end(body);
  });
}

function openBrowser(url: string) {
  const [command, ...args] =
    process.platform === "darwin"
      ? ["open"]
      : process.platform === "win32"
        ? ["cmd", "/c", "start", ""]
        : ["xdg-open"];
  const child = spawn(command, [...args, url], { detached: true, stdio: "ignore" });
  child.on("error", () => {}); // The printed URL is the way in
  child.unref();
}

async function start(topic: string, open: boolean) {
  const child = spawn(
    process.execPath,
    [fileURLToPath(import.meta.url), "serve", "--topic", topic],
    { detached: true, stdio: ["ignore", "ignore", "ignore", "ipc"] },
  );
  const url = await new Promise<string>((resolve, reject) => {
    child.once("message", (message) => resolve(String(message)));
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`page server exited with code ${code}`)));
  });
  child.removeAllListeners("exit");
  child.disconnect();
  child.unref();
  if (open) openBrowser(url);
  console.log(url);
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    allowNegative: true,
    options: { topic: { type: "string" }, open: { type: "boolean", default: true } },
  });
  const [command, url] = positionals;
  if (command === "start" || command === "serve") {
    check(isText(values.topic), `${command} needs --topic`);
    if (command === "start") return start(values.topic, values.open);
    const { url: address } = await serve(values.topic, () => process.exit(0));
    process.send?.(address);
    return;
  }
  check(
    url && ["publish", "wait", "stop"].includes(command),
    "usage: interview.ts start --topic <topic> | publish <url> | wait <url> | stop <url>",
  );
  if (command === "stop") return void (await call("POST", `${url}stop`));
  if (command === "publish") await call("POST", `${url}publish`, await readBody(process.stdin));
  console.log(await call("GET", `${url}next`));
}

if (import.meta.main) {
  main().catch((error: Error) => {
    console.error(`interview: ${error.message || String(error)}`);
    process.exit(1);
  });
}
