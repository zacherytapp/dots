import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { type Run, digest, main, parseLimits } from "./log-digest.ts";

let n = 1000;
/** One Apex log line with a monotonically increasing timestamp. */
const ev = (event: string, ...fields: string[]) =>
  `12:00:00.0 (${n++})|${[event, ...fields].join("|")}`;

const limits = (soql: number, cpu = 100) => [
  ev("CUMULATIVE_LIMIT_USAGE"),
  ev("LIMIT_USAGE_FOR_NS", "(default)", ""),
  `  Number of SOQL queries: ${soql} out of 100`,
  "  Number of query rows: 10 out of 50000",
  `  Maximum CPU time: ${cpu} out of 10000`,
  "  Number of callouts: 0 out of 100",
  "",
  ev("CUMULATIVE_LIMIT_USAGE_END"),
];

const complete = [
  "63.0 APEX_CODE,FINEST;DB,INFO",
  ev("EXECUTION_STARTED"),
  ev("CODE_UNIT_STARTED", "[EXTERNAL]", "01p000000000001", "AccountService.run"),
  ev("METHOD_ENTRY", "[10]", "01p000000000001", "AccountService.load()"),
  ev("SOQL_EXECUTE_BEGIN", "[45]", "Aggregations:0", "SELECT Id FROM Account"),
  ev("SOQL_EXECUTE_END", "[45]", "Rows:1"),
  ev("SOQL_EXECUTE_BEGIN", "[45]", "Aggregations:0", "SELECT Id FROM Account"),
  ev("SOQL_EXECUTE_END", "[45]", "Rows:1"),
  ev("SOQL_EXECUTE_BEGIN", "[52]", "Aggregations:0", "SELECT Id FROM Contact"),
  ev("DML_BEGIN", "[60]", "Op:Insert", "Type:Account", "Rows:1"),
  ev("CALLOUT_REQUEST", "[70]", "System.HttpRequest[Endpoint=https://x.example.com, Method=GET]"),
  ev("EXCEPTION_THROWN", "[61]", "System.DmlException: Insert failed. REQUIRED_FIELD_MISSING"),
  ev("METHOD_EXIT", "[10]", "01p000000000001", "AccountService.load()"),
  ev("FATAL_ERROR", "System.DmlException: Insert failed"),
  "Class.AccountService.load: line 61, column 1",
  ev("CODE_UNIT_FINISHED", "AccountService.run"),
  ...limits(3),
  ...limits(85, 9000),
  ev("EXECUTION_FINISHED"),
].join("\n");

test("digest reports a complete log, its entry point and no truncation warning", () => {
  const d = digest(complete, { bytes: complete.length });
  assert.equal(d.completeness.executionStarted, true);
  assert.equal(d.completeness.executionFinished, true);
  assert.equal(d.completeness.entryPoint, "AccountService.run");
  assert.deepEqual(d.completeness.warnings, []);
});

test("a log without end events or hitting the size cap warns of truncation", () => {
  const cut = complete.split("\n").slice(0, 8).join("\n");
  const d = digest(cut, { bytes: cut.length });
  assert.equal(d.completeness.executionFinished, false);
  assert.match(d.completeness.warnings.join(" "), /EXECUTION_FINISHED/);
  const capped = `${complete}\n${ev("MAXIMUM DEBUG LOG SIZE REACHED")}`;
  assert.match(digest(capped, { bytes: 10 }).completeness.warnings.join(" "), /size/i);
  assert.match(digest(complete, { bytes: 20_500_000 }).completeness.warnings.join(" "), /20 MB/);
});

test("exceptions and fatal errors carry line numbers, context and the enclosing frames", () => {
  const d = digest(complete, { bytes: 1 });
  const [thrown, fatal] = d.errors;
  assert.equal(thrown.event, "EXCEPTION_THROWN");
  assert.equal(thrown.lineNumber, 12);
  assert.match(thrown.message, /DmlException/);
  assert.deepEqual(thrown.enclosing, ["AccountService.run", "AccountService.load()"]);
  assert.ok(thrown.context.some((l) => l.includes("DML_BEGIN")));
  assert.equal(fatal.event, "FATAL_ERROR");
  assert.ok(fatal.context.some((l) => l.includes("Class.AccountService.load: line 61")));
});

test("only the last cumulative limit block is used and 80 percent or more is flagged", () => {
  const rows = digest(complete, { bytes: 1 }).limits;
  assert.deepEqual(rows[0], {
    name: "Number of SOQL queries",
    used: 85,
    limit: 100,
    pct: 85,
    flagged: true,
  });
  assert.equal(rows.find((r) => r.name === "Maximum CPU time")?.flagged, true);
  assert.equal(rows.find((r) => r.name === "Number of query rows")?.flagged, false);
});

test("parseLimits labels non-default namespaces and returns nothing without a block", () => {
  const text = [
    ev("CUMULATIVE_LIMIT_USAGE"),
    ev("LIMIT_USAGE_FOR_NS", "ns1", ""),
    "  Number of DML statements: 1 out of 150",
    ev("CUMULATIVE_LIMIT_USAGE_END"),
  ].join("\n");
  assert.equal(parseLimits(text)[0].name, "ns1: Number of DML statements");
  assert.deepEqual(parseLimits(ev("EXECUTION_STARTED")), []);
});

test("SOQL, DML and callouts are grouped by source line and sorted by count", () => {
  const { hotspots } = digest(complete, { bytes: 1 });
  assert.deepEqual(
    hotspots.map((h) => [h.kind, h.line, h.count]),
    [
      ["SOQL", 45, 2],
      ["SOQL", 52, 1],
      ["DML", 60, 1],
      ["CALLOUT", 70, 1],
    ],
  );
  assert.equal(hotspots[0].sample, "SELECT Id FROM Account");
  assert.equal(hotspots[0].frame, "AccountService.load()");
  assert.match(hotspots[2].sample, /Insert.*Account/);
});

test("text output includes the leads-not-proof caveat; --json is structured", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "digest-"));
  const file = path.join(dir, "a.log");
  fs.writeFileSync(file, complete);
  const run: Run = () => ({ code: 1, stdout: "", stderr: "no sf" });
  const text = main(["--file", file], { run, cwd: dir });
  assert.equal(text.code, 0);
  assert.match(text.stdout, /leads, not proof/);
  assert.match(text.stdout, /85\/100 85% FLAGGED|Number of SOQL queries: 85\/100 \(85%\)/);
  const json = JSON.parse(main(["--file", file, "--json"], { run, cwd: dir }).stdout);
  assert.equal(json.completeness.entryPoint, "AccountService.run");
});

test("--log-id fetches into .tmp/logs under cwd and digests the saved file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "digest-"));
  const calls: string[] = [];
  const run: Run = (cmd, args) => {
    calls.push([cmd, ...args].join(" "));
    const out = path.join(dir, args[args.indexOf("--output-dir") + 1]);
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, "07L000000000001AAA.log"), complete);
    return { code: 0, stdout: "", stderr: "" };
  };
  const r = main(["--log-id", "07L000000000001AAA", "--target-org", "dev"], { run, cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(calls, [
    "sf apex get log --log-id 07L000000000001AAA --target-org dev --output-dir .tmp/logs",
  ]);
  assert.match(r.stdout, /AccountService\.run/);
});

test("--number digests each newly saved log", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "digest-"));
  fs.mkdirSync(path.join(dir, ".tmp/logs"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".tmp/logs/old.log"), "old");
  const run: Run = (_c, args) => {
    assert.deepEqual(args.slice(0, 4), ["apex", "get", "log", "--number"]);
    for (const id of ["07L000000000001AAA", "07L000000000002AAA"]) {
      fs.writeFileSync(path.join(dir, ".tmp/logs", `${id}.log`), complete);
    }
    return { code: 0, stdout: "", stderr: "" };
  };
  const r = main(["--number", "2", "--target-org", "dev", "--json"], { run, cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).length, 2);
});

test("usage errors exit 2 and sf failures exit 1", () => {
  const run: Run = () => ({ code: 1, stdout: "", stderr: "auth expired" });
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "digest-"));
  assert.equal(main([], { run, cwd }).code, 2);
  assert.equal(main(["--log-id", "07L000000000001AAA"], { run, cwd }).code, 2);
  assert.equal(main(["--log-id", "nope", "--target-org", "d"], { run, cwd }).code, 2);
  assert.equal(main(["--number", "0", "--target-org", "d"], { run, cwd }).code, 2);
  assert.equal(main(["--file", "/missing.log"], { run, cwd }).code, 1);
  const fail = main(["--log-id", "07L000000000001AAA", "--target-org", "d"], { run, cwd });
  assert.equal(fail.code, 1);
  assert.match(fail.stderr, /auth expired/);
});
