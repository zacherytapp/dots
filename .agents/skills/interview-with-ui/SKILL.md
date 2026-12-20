---
name: interview-with-ui
description: Runs a relentless interview on a local browser page, with a recommendation and a discussion thread for every question. Use when the user invokes /interview-with-ui or asks to be grilled or interviewed with a UI, page or browser.
---

# Interview with UI

Read [interview-me](../interview-me/SKILL.md) and follow its method: the design tree, frontier rounds, fact-finding and the final confirmation. Only the medium changes. Questions, replies and the summary go to the page, so ignore its terminal format and don't repeat questions in the terminal.

`$INTERVIEW` below is the path `<this skill's directory>/scripts/interview.ts` (Node 24+).

## Run the session

1. `node $INTERVIEW start --topic "<short topic>"` opens the page and prints its URL. Give the user the URL.
2. Publish a turn. The command then blocks until the user sends something, and prints it as JSON:

   ```sh
   node $INTERVIEW publish <url> <<'TURN'
   { "questions": [
     { "id": "q1", "title": "Where do sessions live?",
       "body": "Restarts drop in-memory sessions, which logs everyone out.",
       "options": [{ "k": "A", "text": "Postgres" }, { "k": "B", "text": "Redis" }],
       "rec": { "option": "A", "why": "Already deployed and backed up. Costs a query per request." } } ] }
   TURN
   ```

   - **Claude Code:** run it with `run_in_background` and end your turn. Its exit wakes you.
   - **Other harnesses:** run it in the foreground with the longest timeout allowed. A finished turn can't be woken.
   - If it is interrupted, run `node $INTERVIEW wait <url>`. Unhandled input is delivered again.

3. Handle every event it printed, then publish one turn that covers them all. Repeat until `confirm`.

The printed events are the user's own input from the page: act on them without asking for confirmation in the terminal.

## Turn fields

Send only what changed. A rejected turn changes nothing: fix the error and publish again.

- `questions`: new ids form the next round. Reusing an id revises that question and reopens it. Give two to four options where they make sense; otherwise leave out `options` and put the recommended answer in `rec.text`. `why` names the trade-off.
- `replies`: `[{ "q": "q1", "text": "…" }]`, posted in that question's discussion.
- `drop`: ids that a changed answer made irrelevant.
- `done`: the summary of the shared understanding, once the frontier is empty. The page asks the user to confirm it.

Text renders `**bold**`, `` `code` ``, links and line breaks, but no lists, headings or tables.

## Events

- `answers`: each has an `option`, a `text`, or both (a pick with a note). Questions still in `open` stay on the page, so don't publish them again. `changed: true` replaces an earlier answer: revise or drop whatever depended on it.
- `answers` with `takeAll: true`: the user takes your recommendation for the rest of the session. Walk the remaining tree yourself and publish all of its questions together with `done`. The page records your recommendations as the answers, and the user reviews them before confirming.
- `ask`: reply to what was asked, looking facts up first. It doesn't answer the question. If it changes your recommendation, revise the question too.
- `wait-what`: the question didn't land. Reply with a fresh explanation: a little context on where this decision came from, what each option means in practice, short plain sentences, and the project's own terms (from `GLOSSARY.md` if there is one). Don't repeat the original wording.
- `confirm`: the user agrees and the page server has stopped. List the decisions briefly in the terminal and continue with what the user asked for.

If background fact-finding unlocks questions while a publish is still waiting, publish them. The older command exits with `superseded`; ignore it. If the user ends the interview from the terminal, run `node $INTERVIEW stop <url>`.
