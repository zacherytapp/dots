import assert from "node:assert/strict";
import { test } from "node:test";
import { serve, Session } from "./interview.ts";

const ask = (id: string) => ({
  id,
  title: `Title ${id}`,
  options: [
    { k: "A", text: "First" },
    { k: "B", text: "Second" },
  ],
  rec: { option: "A", why: "Because" },
});
const answers = (session: Session) => session.questions.map((q) => q.answer?.option ?? null);
// What the server does when the agent picks events up
const deliver = (session: Session) => (session.delivered = session.events.length);

test("answers settle questions and the next publish opens a new round", () => {
  const session = new Session("t");
  session.publish({ questions: [ask("q1"), ask("q2")] });
  session.receive({ type: "answers", answers: [{ q: "q1", option: "B", text: " but smaller " }] });
  assert.deepEqual(session.events, [
    {
      type: "answers",
      answers: [{ q: "q1", option: "B", text: "but smaller", accepted: false }],
    },
  ]);
  deliver(session);
  session.publish({ questions: [ask("q3")] });
  assert.deepEqual(
    session.questions.map((q) => q.round),
    [1, 1, 2],
  );
  assert.deepEqual(answers(session), ["B", null, null]);
  assert.equal(session.events.length, 0);
});

test("a rejected turn changes nothing", () => {
  const session = new Session("t");
  session.publish({ questions: [ask("q1")] });
  const before = structuredClone(session.questions);
  const bad = { ...ask("q3"), rec: { option: "Z", why: "x" } };
  assert.throws(() => session.publish({ questions: [ask("q2"), bad] }), /q3: rec.option/);
  assert.throws(
    () => session.publish({ questions: [ask("q2")], replies: [{ q: "q9", text: "x" }] }),
    /unknown question q9/,
  );
  assert.throws(() => session.publish({ question: [] }), /unknown key question/);
  assert.deepEqual(session.questions, before);
  assert.equal(session.round, 1);
});

test("a delivered discussion message must get a reply", () => {
  const session = new Session("t");
  session.publish({ questions: [ask("q1")] });
  session.receive({ type: "wait-what", q: "q1" });
  deliver(session);
  // Arrives after delivery, so it must survive the publish that answers the first one
  session.receive({ type: "ask", q: "q1", text: "And cost?" });
  assert.throws(() => session.publish({ questions: [ask("q2")] }), /q1: the user asked/);
  session.publish({ replies: [{ q: "q1", text: "In plain words…" }] });
  assert.deepEqual(session.events, [{ type: "ask", q: "q1", text: "And cost?" }]);
  assert.equal(session.questions[0].answer, null);
});

test("take-all keeps explicit picks, accepts the rest, and covers later questions", () => {
  const session = new Session("t");
  session.publish({ questions: [ask("q1"), ask("q2")] });
  session.receive({ type: "answers", takeAll: true, answers: [{ q: "q1", option: "B" }] });
  assert.deepEqual(answers(session), ["B", "A"]);
  deliver(session);
  assert.throws(() => session.publish({ questions: [ask("q3")] }), /done in one turn/);
  session.publish({ questions: [ask("q3")], done: "Summary" });
  assert.deepEqual(answers(session), ["B", "A", "A"]);
  assert.equal(session.done, "Summary");
});

test("changing an answer in review withdraws the summary until the agent settles it", () => {
  const session = new Session("t");
  session.publish({ questions: [ask("q1"), ask("q2")] });
  assert.throws(() => session.publish({ done: "Too early" }), /every question settled/);
  session.receive({
    type: "answers",
    answers: [
      { q: "q1", option: "A" },
      { q: "q2", option: "A" },
    ],
  });
  deliver(session);
  assert.throws(() => session.publish({}), /nothing is open/);
  session.publish({ done: "Summary" });
  session.receive({ type: "answers", answers: [{ q: "q1", option: "B" }] });
  assert.equal(session.done, null);
  assert.throws(() => session.receive({ type: "confirm" }), /still working/);
  deliver(session);
  session.publish({ questions: [ask("q1")], drop: ["q2"] });
  assert.deepEqual(answers(session), [null]);
});

test("a question without options takes a text answer", () => {
  const session = new Session("t");
  session.publish({
    questions: [{ id: "q1", title: "Name", rec: { text: "grill", why: "short" } }],
  });
  session.receive({ type: "answers", answers: [{ q: "q1", text: "grill" }] });
  assert.equal(session.questions[0].answer?.accepted, true);
});

test("the server redelivers unacknowledged input and ends after confirmation", async () => {
  let ended = () => {};
  const closed = new Promise<void>((resolve) => (ended = resolve));
  const { url, end } = await serve("t", ended);
  try {
    const post = (route: string, body: unknown) =>
      fetch(url + route, { method: "POST", body: JSON.stringify(body) });
    const next = async () => (await fetch(`${url}next`)).json();

    assert.equal((await fetch(new URL("/", url))).status, 404);
    assert.equal((await fetch(url)).status, 200);
    assert.equal((await post("publish", { questions: [] })).status, 400);
    assert.equal((await post("publish", { questions: [ask("q1")] })).status, 200);
    await post("event", { type: "answers", answers: [{ q: "q1", option: "A" }] });
    const first = await next();
    assert.deepEqual(first, {
      events: [{ type: "answers", answers: [{ q: "q1", option: "A", accepted: true }] }],
      open: [],
    });
    assert.deepEqual(await next(), first);

    await post("publish", { done: "Summary" });
    const waiting = next();
    await post("event", { type: "confirm" });
    assert.deepEqual(await waiting, { events: [{ type: "confirm" }], open: [] });
    await closed;
  } finally {
    end();
  }
});
