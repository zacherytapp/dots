import assert from "node:assert/strict";
import { test } from "node:test";
import { OrgError, orgContext } from "./org-context.ts";

const hub = {
  alias: "hub",
  username: "hub@example.com",
  orgId: "00D000000000001",
  isDevHub: true,
  isDefaultDevHubUsername: true,
  accessToken: "secret",
};
const list = {
  result: {
    nonScratchOrgs: [
      hub,
      { alias: "uat", username: "uat@example.com", orgId: "00D2", isSandbox: true },
      { alias: "prod", username: "prod@example.com", orgId: "00D3" },
    ],
    devHubs: [hub],
    scratchOrgs: [
      {
        alias: "feature",
        username: "s@example.com",
        orgId: "00D4",
        isScratch: true,
        isDefaultUsername: true,
        instanceUrl: "https://x.scratch.my.salesforce.com",
      },
    ],
  },
};
const sf = () => list;

test("classifies orgs and names the default Dev Hub", () => {
  assert.deepEqual(orgContext(sf), {
    alias: "feature",
    username: "s@example.com",
    orgId: "00D4",
    type: "scratch",
    instanceUrl: "https://x.scratch.my.salesforce.com",
    isDefault: true,
    devHub: "hub",
  });
  const types = ["uat", "prod", "hub@example.com"].map((t) => orgContext(sf, t).type);
  assert.deepEqual(types, ["sandbox", "production", "devhub"]);
  assert.ok(!JSON.stringify(orgContext(sf, "hub")).includes("secret"));
});

test("an unknown or unset org is a usage error", () => {
  assert.throws(
    () => orgContext(sf, "nope"),
    (e: OrgError) => e.code === 2,
  );
  const noDefault = () => ({ result: { nonScratchOrgs: [hub] } });
  assert.throws(
    () => orgContext(noDefault),
    (e: OrgError) => e.code === 2,
  );
});
