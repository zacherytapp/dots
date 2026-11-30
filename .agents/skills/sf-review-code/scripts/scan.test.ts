import assert from "node:assert/strict";
import { test } from "node:test";
import { addedLines, report, scan } from "./scan.ts";

const PATCH = `diff --git a/force-app/classes/AccountService.cls b/force-app/classes/AccountService.cls
--- a/force-app/classes/AccountService.cls
+++ b/force-app/classes/AccountService.cls
@@ -3,0 +4,6 @@ public with sharing class AccountService {
+    private static Boolean alreadyRan = false;
+    public static void touch(List<Account> rows) {
+        for (Account a : rows) {
+            Contact c = [SELECT Id FROM Contact WHERE AccountId = :a.Id LIMIT 1];
+            update c;
+        }
@@ -20 +26 @@
-    System.assertEquals(1, 1);
+    // System.assertEquals(1, 2) in a comment is not code
diff --git a/force-app/classes/Other.cls b/force-app/classes/Other.cls
new file mode 100644
--- /dev/null
+++ b/force-app/classes/Other.cls
@@ -0,0 +1,3 @@
+public class Other {
+    String endpoint = 'https://api.example.com';
+}
diff --git a/force-app/classes/Gone.cls b/force-app/classes/Gone.cls
deleted file mode 100644
--- a/force-app/classes/Gone.cls
+++ /dev/null
@@ -1 +0,0 @@
-public class Gone {}
`;

const FLOW = `<?xml version="1.0" encoding="UTF-8"?>
<Flow>
    <recordUpdates>
        <name>Update_Owner</name>
    </recordUpdates>
    <recordCreates>
        <name>Create_Task</name>
        <faultConnector><targetReference>Log</targetReference></faultConnector>
    </recordCreates>
</Flow>`;

test("reads added line numbers from a zero-context diff", () => {
  const files = addedLines(PATCH);
  assert.deepEqual(
    [...files.keys()],
    ["force-app/classes/AccountService.cls", "force-app/classes/Other.cls"],
  );
  assert.deepEqual(
    files.get("force-app/classes/AccountService.cls")?.map((l) => l.line),
    [4, 5, 6, 7, 8, 9, 26],
  );
});

test("flags candidates on added code lines and Flow elements without a fault path", () => {
  const changes = addedLines(PATCH);
  changes.set("force-app/flows/Owner.flow-meta.xml", [
    { line: 4, text: "<name>Update_Owner</name>" },
  ]);
  const found = scan(changes, () => FLOW).map(
    (c) => `${c.path.split("/").pop()}:${c.line} ${c.rule}`,
  );
  assert.deepEqual(found, [
    "AccountService.cls:4 static-boolean",
    "AccountService.cls:7 soql",
    "AccountService.cls:8 dml",
    "Other.cls:1 no-sharing-keyword",
    "Other.cls:2 hardcoded-url",
    "Owner.flow-meta.xml:3 flow-no-fault",
  ]);
});

test("the report lists what to trace for each rule that hit", () => {
  const text = report(scan(addedLines(PATCH), () => null));
  assert.match(text, /soql: runs inside a per-record loop/);
  assert.doesNotMatch(text, /inner-html/);
  assert.equal(report([]), "no candidates");
});
