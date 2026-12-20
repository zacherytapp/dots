import assert from "node:assert/strict";
import { test } from "node:test";
import { route } from "../routing.ts";

const records = ["@docs Read", "@test A", "@test B"].map((description, i) => ({
  id: `id${i}`,
  display: { description },
}));
const team = {
  listAgents: () => records,
  matchAgents: (id) => records.filter((a) => a.id.startsWith(id)),
};
const child = { agentId: "id1" };

test("peer messages resolve handles and supply a reply address", () => {
  const input = { agent_id: "@docs", message: " Question? " };
  assert.equal(route("MessageAgent", input, team, child), undefined);
  assert.deepEqual(input, { agent_id: "id0", message: "[From teammate id1]\nQuestion?" });
});

test("ambiguous, absent, self and cross-session targets fail closed", () => {
  for (const agent_id of ["@test", "@none", "id1"]) {
    assert.ok(route("MessageAgent", { agent_id }, team, child));
  }
  assert.ok(route("MessageAgent", { agent_id: "@docs" }, undefined, child));
  assert.ok(route("MessageAgent", {}, team));
});

test("parent routing preserves implicit and null targets and validates empty text upstream", () => {
  for (const agent_id of [undefined, null, "@coordinator"]) {
    const input = { agent_id, message: " " };
    assert.equal(route("MessageAgent", input, undefined, child), undefined);
    assert.deepEqual(input, { message: " " });
  }
});
