import { test } from "node:test";
import assert from "node:assert/strict";
import {
  componentUrl, enabledComponents, addDays, addToDay, classify, csvRow, dayLevel, localDay, nextState, overall, parseCsv, uptime, CSV_HEADER,
} from "./lib.mjs";

const comp = { id: "api", expectStatus: 200, expectBody: '"ok"', degradedMs: 1000 };

test("classify", () => {
  assert.equal(classify(comp, { ok: false, ms: 1, error: "ECONNREFUSED" }).status, "down");
  assert.equal(classify(comp, { ok: true, http: 502, ms: 10, body: "" }).status, "down");
  assert.equal(classify(comp, { ok: true, http: 200, ms: 10, body: "nope" }).status, "down");
  assert.equal(classify(comp, { ok: true, http: 200, ms: 1500, body: '"ok"' }).status, "degraded");
  assert.equal(classify(comp, { ok: true, http: 200, ms: 10, body: '"ok"' }).status, "up");
});

test("csv round trip keeps commas and quotes", () => {
  const row = { time: "t", component: "api", status: "down", http: "", ms: 5, error: 'a, "b"' };
  const [parsed] = parseCsv(`${CSV_HEADER}\n${csvRow(row)}\n`);
  assert.equal(parsed.error, 'a, "b"');
  assert.equal(parsed.ms, "5");
});

test("days and time zones", () => {
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  // 23:30 UTC on 31 Dec is already New Year in Berlin.
  assert.equal(localDay(new Date("2026-12-31T23:30:00Z"), "Europe/Berlin"), "2027-01-01");
});

test("aggregates, uptime and day level", () => {
  let b;
  for (let i = 0; i < 9; i++) b = addToDay(b, { status: "up", ms: 100 });
  b = addToDay(b, { status: "down", ms: 15000 });
  assert.equal(b.n, 10);
  assert.equal(b.msN, 9);
  assert.equal(uptime([b, undefined]), 0.9);
  assert.equal(uptime([undefined]), null);
  assert.equal(dayLevel(b), "partial");
  assert.equal(dayLevel(undefined), "none");
  assert.equal(dayLevel({ n: 4, down: 1, degraded: 0 }), "major");
});

test("one failure is degraded, two open an incident, recovery resolves", () => {
  const down = { status: "down", error: "x" };
  const up = { status: "up", error: "" };
  let r = nextState(undefined, down, "t1", 2);
  assert.equal(r.state.status, "degraded");
  assert.equal(r.action, null);
  r = nextState(r.state, down, "t2", 2);
  assert.equal(r.state.status, "down");
  assert.equal(r.state.since, "t2");
  assert.equal(r.action, "open");
  r.state.issue = 7;
  r.state.issueAuto = true;
  r = nextState(r.state, down, "t3", 2);
  assert.equal(r.action, null, "no second issue while one is open");
  r = nextState(r.state, up, "t4", 2);
  assert.equal(r.state.status, "up");
  assert.equal(r.action, "resolve");
});

test("overall picks the worst", () => {
  assert.equal(overall(["up", "degraded", "up"]), "degraded");
  assert.equal(overall(["up", "down", "degraded"]), "down");
  assert.equal(overall(["up", "unknown"]), "up");
});

test("environment decides URLs and which components run", () => {
  const config = {
    environment: "prod",
    environments: { prod: { hosts: { tickets: "nex-tickets.de", verein: null } }, dev: { hosts: { tickets: "dev.nex-tickets.de", verein: "dev.nex-verein.de" } } },
    groups: [{ id: "g", components: [{ id: "a", host: "tickets", path: "/api/health" }, { id: "v", host: "verein", path: "/" }] }],
  };
  assert.equal(componentUrl(config, config.groups[0].components[0]), "https://nex-tickets.de/api/health");
  assert.deepEqual(enabledComponents(config).map((c) => c.id), ["a"]);
  config.environment = "dev";
  assert.deepEqual(enabledComponents(config).map((c) => c.url), ["https://dev.nex-tickets.de/api/health", "https://dev.nex-verein.de/"]);
});

test("redirect checks compare the Location host", () => {
  const c = { url: "https://dev.nex-verein.de/auth/login", expectStatus: 303, expectLocationHost: "account.dev.nex-products.de" };
  assert.equal(classify(c, { ok: true, http: 303, ms: 5, location: "https://account.dev.nex-products.de/oauth2/auth?x=1" }).status, "up");
  assert.equal(classify(c, { ok: true, http: 303, ms: 5, location: "/error" }).status, "down");
  assert.equal(classify(c, { ok: true, http: 200, ms: 5 }).status, "down");
});
