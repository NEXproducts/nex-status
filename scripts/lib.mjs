// Pure helpers for the checker. No I/O here, so `node --test` can cover them.

export const STATUS = Object.freeze({ UP: "up", DEGRADED: "degraded", DOWN: "down" });

/** Calendar day (YYYY-MM-DD) of an instant in the given IANA time zone. */
export function localDay(date, timeZone) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** Shift a YYYY-MM-DD day by n days (calendar arithmetic, no time zone). */
export function addDays(day, n) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The environment the page currently watches (config.environment). */
export function currentEnv(config) {
  const env = config.environments?.[config.environment];
  if (!env) throw new Error(`unknown environment "${config.environment}"`);
  return { id: config.environment, ...env };
}

/** Full URL of a component in the current environment, or null if its host does not exist there. */
export function componentUrl(config, c) {
  if (c.url) return c.url;
  const host = currentEnv(config).hosts?.[c.host];
  return host ? `https://${host}${c.path ?? "/"}` : null;
}

/** Components that are checked: enabled and with a host in the current environment. */
export function enabledComponents(config) {
  return config.groups.flatMap((g) =>
    g.components
      .filter((c) => c.enabled !== false && componentUrl(config, c))
      .map((c) => ({ ...c, url: componentUrl(config, c), group: g.id })),
  );
}

/**
 * Classify one HTTP attempt.
 * @param {{ok:boolean, http?:number, ms:number, body?:string, error?:string}} attempt
 */
export function classify(component, attempt) {
  if (!attempt.ok) return { status: STATUS.DOWN, error: attempt.error || "request failed" };
  const expected = component.expectStatus ?? 200;
  if (attempt.http !== expected) {
    return { status: STATUS.DOWN, error: `HTTP ${attempt.http}, erwartet ${expected}` };
  }
  if (component.expectBody && !(attempt.body || "").includes(component.expectBody)) {
    return { status: STATUS.DOWN, error: "unerwartete Antwort" };
  }
  if (component.expectLocationHost) {
    let host = "";
    try {
      host = new URL(attempt.location || "", component.url).host;
    } catch {
      /* unreadable Location counts as wrong */
    }
    if (host !== component.expectLocationHost) return { status: STATUS.DOWN, error: `Weiterleitung nach „${host || "–"}“` };
  }
  if (attempt.ms > (component.degradedMs ?? 3000)) {
    return { status: STATUS.DEGRADED, error: `langsam (${attempt.ms} ms)` };
  }
  return { status: STATUS.UP, error: "" };
}

/** CSV-safe single field (errors may contain commas or quotes). */
export function csvField(v) {
  const s = String(v ?? "");
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""').replace(/[\r\n]+/g, " ")}"` : s;
}

export const CSV_HEADER = "time,component,status,http,ms,error";

export function csvRow(r) {
  return [r.time, r.component, r.status, r.http ?? "", r.ms ?? "", r.error ?? ""].map(csvField).join(",");
}

/** Minimal CSV parser for our own files (handles quoted fields). */
export function parseCsv(text) {
  const lines = text.split("\n").filter((l) => l.trim() !== "");
  if (lines.length === 0) return [];
  const header = splitCsvLine(lines[0]);
  return lines.slice(1).map((line) => {
    const cells = splitCsvLine(line);
    return Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ""]));
  });
}

function splitCsvLine(line) {
  const out = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

/** Add one check result into a day bucket {n, up, degraded, down, msSum, msN, msMax}. */
export function addToDay(bucket, result) {
  const b = bucket ?? { n: 0, up: 0, degraded: 0, down: 0, msSum: 0, msN: 0, msMax: 0 };
  b.n += 1;
  b[result.status] += 1;
  if (result.status !== STATUS.DOWN && Number.isFinite(result.ms)) {
    b.msSum += result.ms;
    b.msN += 1;
    b.msMax = Math.max(b.msMax, result.ms);
  }
  return b;
}

/** Share of checks that answered (degraded counts as available), or null without data. */
export function uptime(buckets) {
  let n = 0;
  let down = 0;
  for (const b of buckets) {
    if (!b) continue;
    n += b.n;
    down += b.down;
  }
  return n === 0 ? null : (n - down) / n;
}

/**
 * Colour class of a day bar, like a status page: none / up / degraded /
 * partial (some outage) / major (>= 25 % of checks down).
 */
export function dayLevel(b) {
  if (!b || b.n === 0) return "none";
  const down = b.down / b.n;
  if (down >= 0.25) return "major";
  if (down > 0) return "partial";
  if (b.degraded / b.n >= 0.1) return "degraded";
  return "up";
}

/**
 * Next per-component state after a check. Opens an incident after
 * `downAfter` consecutive failures, resolves on the first good check.
 * Returns {state, action} with action "open" | "resolve" | null.
 */
export function nextState(prev, result, now, downAfter) {
  const p = prev ?? { status: STATUS.UP, since: now, failures: 0, issue: null };
  const failures = result.status === STATUS.DOWN ? p.failures + 1 : 0;
  // A single failed run is reported as degraded, not as an outage: GitHub
  // runners and the network in between fail more often than our servers do.
  let status = result.status;
  if (status === STATUS.DOWN && failures < downAfter) status = STATUS.DEGRADED;
  const since = status === p.status ? p.since : now;
  let action = null;
  if (status === STATUS.DOWN && !p.issue) action = "open";
  if (status !== STATUS.DOWN && p.issue && p.issueAuto) action = "resolve";
  return {
    state: { ...p, status, since, failures, lastCheck: now, lastError: result.error || "" },
    action,
  };
}

/** Worst status first; used for the overall banner. */
export function overall(statuses) {
  if (statuses.includes(STATUS.DOWN)) return STATUS.DOWN;
  if (statuses.includes(STATUS.DEGRADED)) return STATUS.DEGRADED;
  return STATUS.UP;
}
