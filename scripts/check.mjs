#!/usr/bin/env node
// One check run: probe every enabled component, append raw results to
// data/checks, update daily aggregates, open/close incident issues, sync
// incidents and write data/status.json for the dashboard.
//
// Usage: node scripts/check.mjs            (GITHUB_TOKEN + GITHUB_REPOSITORY enable issues)
//        node scripts/check.mjs --no-probe (only rebuild status.json / incidents)

import { readFile, writeFile, mkdir, appendFile, access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  STATUS, CSV_HEADER, addDays, addToDay, classify, csvRow, dayLevel,
  currentEnv, enabledComponents, localDay, nextState, overall, parseCsv, uptime,
} from "./lib.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "data");
const config = JSON.parse(await readFile(path.join(ROOT, "status.config.json"), "utf8"));
const TZ = config.timezone;
const ENV = currentEnv(config);
// Measurements and state live per environment (data/<env>/…), so switching
// from dev to prod starts a clean history and keeps the old one.
const ENV_DATA = path.join(DATA, ENV.id);
const TIMEOUT_MS = 15000;
const USER_AGENT = `nex-status/1.0 (+https://github.com/${config.repo})`;
const noProbe = process.argv.includes("--no-probe");

const token = process.env.GITHUB_TOKEN;
const repo = process.env.GITHUB_REPOSITORY || config.repo;

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return fallback;
  }
}

async function writeJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(value, null, 1) + "\n");
}

const exists = (f) => access(f).then(() => true, () => false);

async function attempt(url, extraHeaders = {}, redirect = "follow") {
  const started = performance.now();
  try {
    const res = await fetch(url, {
      redirect,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "user-agent": USER_AGENT, "cache-control": "no-cache", ...extraHeaders },
    });
    const body = await res.text();
    return { ok: true, http: res.status, ms: Math.round(performance.now() - started), body: body.slice(0, 4096), location: res.headers.get("location") || "" };
  } catch (err) {
    const msg = err?.name === "TimeoutError" ? `Timeout nach ${TIMEOUT_MS / 1000} s` : (err?.cause?.code || err?.message || "Fehler");
    return { ok: false, ms: Math.round(performance.now() - started), error: String(msg) };
  }
}

/** Probe with one retry after 5 s, so a single dropped connection is not counted. */
async function probe(component) {
  let a = await attempt(component.url, component.headers, component.redirect);
  let c = classify(component, a);
  if (c.status === STATUS.DOWN) {
    await new Promise((r) => setTimeout(r, 5000));
    a = await attempt(component.url, component.headers, component.redirect);
    c = classify(component, a);
  }
  return { component: component.id, status: c.status, http: a.http ?? "", ms: a.ms, error: c.error };
}

// ---------- GitHub issues (incidents) ----------

async function gh(method, url, body) {
  const res = await fetch(`https://api.github.com${url}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": USER_AGENT,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

async function ghAll(url) {
  const out = [];
  for (let page = 1; page < 50; page++) {
    const sep = url.includes("?") ? "&" : "?";
    const items = await gh("GET", `${url}${sep}per_page=100&page=${page}`);
    out.push(...items);
    if (items.length < 100) break;
  }
  return out;
}

async function openIncident(component, st) {
  const body = [
    `**${component.name}** ist seit ${new Date(st.since).toLocaleString("de-DE", { timeZone: TZ })} nicht erreichbar.`,
    "",
    `Fehler: ${st.lastError || "unbekannt"}`,
    "",
    "Dieses Issue wurde automatisch angelegt und wird geschlossen, sobald die Prüfung wieder gelingt.",
    "Updates für die Statusseite bitte als Kommentar schreiben.",
  ].join("\n");
  const issue = await gh("POST", `/repos/${repo}/issues`, {
    title: `Störung: ${component.name}${ENV.id === "prod" ? "" : ` (${ENV.label})`}`,
    body,
    labels: ["incident", "auto", `component:${component.id}`, `env:${ENV.id}`, "major"],
  });
  return issue.number;
}

async function resolveIncident(component, st) {
  await gh("POST", `/repos/${repo}/issues/${st.issue}/comments`, {
    body: `Behoben: **${component.name}** antwortet wieder normal (${new Date().toLocaleString("de-DE", { timeZone: TZ })}).`,
  });
  await gh("PATCH", `/repos/${repo}/issues/${st.issue}`, { state: "closed", state_reason: "completed" });
}

// Only people with write access can label issues, so the label filter keeps
// strangers' issues off the public page. Comments are filtered by role too.
const TRUSTED = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

async function syncIncidents() {
  const file = path.join(DATA, "incidents.json");
  const known = await readJson(file, { incidents: [] });
  const byNumber = new Map(known.incidents.map((i) => [i.number, i]));
  const issues = [
    ...(await ghAll(`/repos/${repo}/issues?labels=incident&state=all`)),
    ...(await ghAll(`/repos/${repo}/issues?labels=maintenance&state=all`)),
  ].filter((i) => !i.pull_request);
  const seen = new Set();
  for (const issue of issues) {
    if (seen.has(issue.number)) continue;
    seen.add(issue.number);
    const prev = byNumber.get(issue.number);
    if (prev && prev.updatedAt === issue.updated_at) continue;
    const labels = issue.labels.map((l) => (typeof l === "string" ? l : l.name));
    const comments = issue.comments > 0 ? await ghAll(`/repos/${repo}/issues/${issue.number}/comments`) : [];
    byNumber.set(issue.number, {
      number: issue.number,
      title: issue.title,
      kind: labels.includes("maintenance") ? "maintenance" : "incident",
      severity: labels.includes("major") ? "major" : labels.includes("minor") ? "minor" : "minor",
      auto: labels.includes("auto"),
      components: labels.filter((l) => l.startsWith("component:")).map((l) => l.slice(10)),
      // Without an env label a manual notice applies to whatever the page watches.
      env: labels.find((l) => l.startsWith("env:"))?.slice(4) ?? null,
      state: issue.state,
      createdAt: issue.created_at,
      closedAt: issue.closed_at,
      updatedAt: issue.updated_at,
      url: issue.html_url,
      body: issue.body || "",
      updates: comments
        .filter((c) => TRUSTED.has(c.author_association) || c.user?.type === "Bot")
        .map((c) => ({ at: c.created_at, body: c.body || "" })),
    });
  }
  // Issues that lost their label (or were deleted) leave the page.
  for (const n of byNumber.keys()) if (!seen.has(n)) byNumber.delete(n);
  const incidents = [...byNumber.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  await writeJson(file, { incidents });
  return incidents;
}

// ---------- data files ----------

const checksFile = (day) => path.join(ENV_DATA, "checks", day.slice(0, 4), day.slice(5, 7), `${day}.csv`);
const dailyFile = (day) => path.join(ENV_DATA, "daily", `${day.slice(0, 7)}.json`);

async function appendChecks(day, rows) {
  const file = checksFile(day);
  await mkdir(path.dirname(file), { recursive: true });
  const header = (await exists(file)) ? "" : CSV_HEADER + "\n";
  await appendFile(file, header + rows.map(csvRow).join("\n") + "\n");
}

async function loadDaily(days) {
  const months = new Map();
  for (const d of days) {
    const f = dailyFile(d);
    if (!months.has(f)) months.set(f, await readJson(f, {}));
  }
  return (day, id) => months.get(dailyFile(day))?.[day]?.[id];
}

async function recentSeries(today, ids, sinceMs) {
  const rows = [];
  for (const day of [addDays(today, -1), today]) {
    try {
      rows.push(...parseCsv(await readFile(checksFile(day), "utf8")));
    } catch {
      /* no file yet */
    }
  }
  const series = Object.fromEntries(ids.map((id) => [id, []]));
  for (const r of rows) {
    const t = Date.parse(r.time);
    if (!series[r.component] || t < sinceMs) continue;
    // Compact triple: [epoch ms, response ms, status] with u=up, s=slow, x=down (raw measurement).
    series[r.component].push([t, r.ms === "" ? null : Number(r.ms), { up: "u", degraded: "s", down: "x" }[r.status] ?? "x"]);
  }
  return series;
}

// ---------- main ----------

const now = new Date();
const nowIso = now.toISOString();
const today = localDay(now, TZ);
const components = enabledComponents(config).map((c) =>
  c.expectLocationHost ? { ...c, expectLocationHost: ENV.hosts[c.expectLocationHost] } : c,
);
const statePath = path.join(ENV_DATA, "state.json");
const state = await readJson(statePath, {});

if (!noProbe) {
  // Sequential on purpose: parallel requests from one runner skew each other's timings.
  const results = [];
  for (const c of components) results.push(await probe(c));
  await appendChecks(today, results.map((r) => ({ ...r, time: nowIso })));

  const daily = await readJson(dailyFile(today), {});
  daily[today] ??= {};
  for (const r of results) {
    const c = components.find((x) => x.id === r.component);
    const { state: st, action } = nextState(state[r.component], r, nowIso, config.downAfterFailures);
    // Aggregates use the smoothed status the page shows; the raw CSV keeps what was measured.
    daily[today][r.component] = addToDay(daily[today][r.component], { status: st.status, ms: r.ms });
    if (token && action === "open") {
      st.issue = await openIncident(c, st);
      st.issueAuto = true;
    } else if (token && action === "resolve") {
      await resolveIncident(c, st);
      st.issue = null;
      st.issueAuto = false;
    }
    state[r.component] = st;
    console.log(`${r.component.padEnd(10)} ${st.status.padEnd(9)} ${String(r.http).padEnd(4)} ${r.ms} ms ${r.error}`);
  }
  await writeJson(dailyFile(today), daily);
  await writeJson(statePath, state);
}

const allIncidents = token ? await syncIncidents() : (await readJson(path.join(DATA, "incidents.json"), { incidents: [] })).incidents;
const incidents = allIncidents.filter((i) => !i.env || i.env === ENV.id);

// status.json: everything the dashboard needs in one small file.
const days = Array.from({ length: config.historyDays }, (_, i) => addDays(today, i - config.historyDays + 1));
const getDay = await loadDaily(days);
const recent = await recentSeries(today, components.map((c) => c.id), now.getTime() - 24 * 3600 * 1000);
const openByComponent = new Map();
for (const i of incidents) {
  if (i.state !== "open") continue;
  for (const id of i.components) openByComponent.set(id, i.kind === "maintenance" ? "maintenance" : i.severity);
}

const comp = (c) => {
  const st = state[c.id];
  const buckets = days.map((d) => getDay(d, c.id));
  let status = st?.status ?? "unknown";
  if (openByComponent.get(c.id) === "maintenance" && status !== STATUS.UP) status = "maintenance";
  return {
    id: c.id,
    name: c.name,
    description: c.description,
    status,
    since: st?.since ?? null,
    lastCheck: st?.lastCheck ?? null,
    uptime: {
      day: uptime(buckets.slice(-1)),
      d30: uptime(buckets.slice(-30)),
      d90: uptime(buckets),
    },
    days: buckets.map((b, i) => ({
      date: days[i],
      level: dayLevel(b),
      n: b?.n ?? 0,
      down: b?.down ?? 0,
      degraded: b?.degraded ?? 0,
      avgMs: b?.msN ? Math.round(b.msSum / b.msN) : null,
    })),
    recent: recent[c.id] ?? [],
  };
};

const groups = config.groups
  .map((g) => ({ id: g.id, name: g.name, components: g.components.filter((c) => components.some((x) => x.id === c.id)).map(comp) }))
  .filter((g) => g.components.length > 0);
const all = groups.flatMap((g) => g.components);

await writeJson(path.join(DATA, "status.json"), {
  title: config.title,
  repo: config.repo,
  timezone: TZ,
  environment: ENV.id,
  environmentLabel: ENV.label,
  notice: ENV.notice || "",
  generatedAt: nowIso,
  overall: overall(all.map((c) => c.status)),
  groups,
  planned: config.groups.flatMap((g) => g.components.filter((c) => !components.some((x) => x.id === c.id)).map((c) => c.name)),
});
