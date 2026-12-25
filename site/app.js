// NEX status dashboard. Data comes straight from the repo, so the
// page is always as fresh as the last check run, without redeploying Pages.
const REPO = "NEXproducts/nex-status";
const LOCAL = location.protocol === "file:" || ["localhost", "127.0.0.1"].includes(location.hostname);
const DATA = LOCAL ? "../data/" : `https://raw.githubusercontent.com/${REPO}/main/data/`;
const TZ = "Europe/Berlin";
const MIN = 60000, DAY = 24 * 3600 * 1000;

const STATE_LABEL = {
  up: "Funktioniert",
  degraded: "Eingeschränkt",
  down: "Störung",
  maintenance: "Wartung",
  unknown: "Keine Daten",
};
// The big line says it the way a person would; the sentence below says it exactly.
const HEADLINE = { up: "Alles läuft", degraded: "Es hakt", down: "Störung", stale: "Funkstille" };
const BANNER = {
  up: "Alle Systeme funktionieren",
  degraded: "Einige Systeme sind eingeschränkt",
  down: "Störung bei mindestens einem System",
};
const LEVEL_LABEL = {
  none: "Keine Daten",
  up: "Keine Störung",
  degraded: "Langsam",
  partial: "Teilweise Störung",
  major: "Größere Störung",
};
const POINT_LABEL = { u: "OK", s: "Langsam", x: "Fehlgeschlagen" };
const FAVICON = { up: "%2312a82e", degraded: "%23f0a400", stale: "%23f0a400", down: "%23dc3c3d" };

const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtDate = (iso, opts) => new Date(iso).toLocaleString("de-DE", { timeZone: TZ, ...opts });
const fmtDay = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString("de-DE", { day: "numeric", month: "short", year: "numeric" });
const fmtDayShort = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString("de-DE", { day: "numeric", month: "short" });
const fmtTime = (iso) => fmtDate(iso, { hour: "2-digit", minute: "2-digit" });
const fmtFull = (iso) => fmtDate(iso, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const pct = (v) => (v == null ? "–" : `${(Math.floor(v * 10000) / 100).toLocaleString("de-DE", { minimumFractionDigits: 2 })} %`);
const fmtMs = (ms) => (ms >= 1000 ? `${(ms / 1000).toLocaleString("de-DE", { maximumFractionDigits: 2 })} s` : `${Math.round(ms)} ms`);
const dayOf = (iso) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
const fmtAgo = (iso) => {
  const min = Math.floor((Date.now() - Date.parse(iso)) / MIN);
  if (min < 1) return "gerade eben";
  if (min < 60) return `vor ${min} ${min === 1 ? "Minute" : "Minuten"}`;
  return fmtFull(iso);
};

/** Issue text: escaped, with **bold** and line breaks. Nothing else is rendered. */
const richText = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\n/g, "<br>");

async function load(name) {
  // A new URL each minute gets past browser caches; raw.githubusercontent.com itself caches ~5 min.
  const res = await fetch(`${DATA}${name}?m=${Math.floor(Date.now() / MIN)}`);
  if (!res.ok) throw new Error(`${name}: ${res.status}`);
  return res.json();
}

function setState(state) {
  document.body.dataset.state = state;
  const link = $('link[rel="icon"]');
  if (link && FAVICON[state]) link.href = `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><circle cx='8' cy='8' r='7' fill='${FAVICON[state]}'/></svg>`;
}

// ---------- tooltip ----------
const tip = document.createElement("div");
tip.className = "tip";
tip.hidden = true;
tip.setAttribute("role", "tooltip");
document.body.append(tip);
function showTip(html, x, y) {
  tip.innerHTML = html;
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  const left = Math.min(Math.max(8, x - r.width / 2), innerWidth - r.width - 8);
  const top = y - r.height - 12 < 8 ? y + 16 : y - r.height - 12;
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}
const hideTip = () => (tip.hidden = true);

/** Lights up one system in the clock and in the matrix at once. */
function highlight(id) {
  document.querySelectorAll(".hl").forEach((el) => el.classList.remove("hl"));
  $("#dial")?.classList.toggle("dim", !!id);
  if (id) document.querySelectorAll(`[data-ring="${CSS.escape(id)}"], [data-row="${CSS.escape(id)}"]`).forEach((el) => el.classList.add("hl"));
}

// ---------- incidents ----------
function incidentHtml(i, { compact = false } = {}) {
  const cls = i.kind === "maintenance" ? "maintenance" : i.severity;
  const span = i.closedAt ? `${fmtFull(i.createdAt)} – ${i.closedAt.slice(0, 10) === i.createdAt.slice(0, 10) ? fmtTime(i.closedAt) : fmtFull(i.closedAt)}` : `seit ${fmtFull(i.createdAt)}`;
  const updates = [...i.updates].reverse();
  const first = { at: i.createdAt, body: i.body };
  const list = compact ? updates.slice(0, 1) : [...updates, first];
  const open = i.state === "open";
  return `<article class="incident ${cls}">
    <h3><a href="${esc(i.url)}">${esc(i.title)}</a></h3>
    <div class="meta"><span class="pill${open ? " open" : ""}">${open ? (i.kind === "maintenance" ? "Wartung läuft" : "Ungelöst") : "Behoben"}</span>${span}</div>
    ${list.map((u) => `<div class="update">${richText(u.body)}<div class="when">${fmtFull(u.at)}</div></div>`).join("")}
  </article>`;
}

function incidentsOnDay(incidents, componentId, day) {
  return incidents.filter((i) => {
    if (componentId && !i.components.includes(componentId)) return false;
    const from = dayOf(i.createdAt);
    const to = i.closedAt ? dayOf(i.closedAt) : "9999-12-31";
    return from <= day && day <= to;
  });
}

// ---------- main page ----------
/** What the page shows right now; refreshed in place while the tab stays open. */
let view = null;
let chartId = null;
let dialGeo = null;

function renderHero() {
  const { status, comps } = view;
  // Old data must not look like "all good": after 30 minutes without a run the
  // page says the status is unknown instead of repeating the last result.
  const ageMin = (Date.now() - Date.parse(status.generatedAt)) / MIN;
  const stale = ageMin > 30;
  const state = stale ? "stale" : status.overall;
  setState(state);
  $("#live").textContent = stale ? `Letzte Prüfung ${fmtFull(status.generatedAt)}` : `Live · geprüft ${fmtAgo(status.generatedAt)}`;
  $("#live").title = fmtFull(status.generatedAt);
  $("#headline").innerHTML = `${HEADLINE[state]}<span class="punkt">.</span>`;
  const hit = comps.filter((c) => c.status !== "up");
  $("#lead").innerHTML = stale
    ? `<strong>Status zurzeit unbekannt.</strong> Die letzte Prüfung liegt ${Math.round(ageMin)} Minuten zurück, die Werte hier sind nicht aktuell.`
    : `<strong>${BANNER[state]}.</strong>${hit.length ? ` Betroffen: ${hit.map((c) => esc(c.name)).join(", ")}.` : ` Wir prüfen ${comps.length} Systeme alle fünf Minuten von außen.`}`;

  const today = comps.map((c) => c.uptime.day).filter((v) => v != null);
  const ms = comps.flatMap((c) => c.recent.filter((p) => p[1] != null && p[2] !== "x").map((p) => p[1]));
  const checks = comps.reduce((s, c) => s + c.recent.length, 0);
  const facts = [
    [today.length ? pct(today.reduce((a, b) => a + b, 0) / today.length) : "–", "heute verfügbar"],
    [ms.length ? fmtMs(ms.reduce((a, b) => a + b, 0) / ms.length) : "–", "Antwortzeit im Schnitt"],
    [checks.toLocaleString("de-DE"), "Prüfungen in 24 Stunden"],
  ];
  $("#facts").innerHTML = facts.map(([v, l]) => `<div><dt>${l}</dt><dd>${v}</dd></div>`).join("");
  const notice = $("#notice");
  notice.textContent = status.notice || "";
  notice.hidden = !status.notice;
}

/**
 * The last 24 hours as a clock face: 0 Uhr at the top, one ring per system,
 * each check an arc at its time of day. The hand points at now; an outage that
 * hits several systems shows as a red wedge through the rings.
 */
function renderDial() {
  const { comps } = view;
  const n = comps.length, C = 220, R0 = 186, step = Math.min(16, 118 / n), sw = Math.max(3, step - 5.5);
  const t1 = Date.now(), t0 = t1 - DAY;
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(t1));
  const nowMin = +parts.find((p) => p.type === "hour").value * 60 + +parts.find((p) => p.type === "minute").value;
  const ang = (t) => ((nowMin - (t1 - t) / MIN) / 1440) * 360;
  const pt = (r, a) => {
    const rad = ((a - 90) * Math.PI) / 180;
    return `${(C + r * Math.cos(rad)).toFixed(1)},${(C + r * Math.sin(rad)).toFixed(1)}`;
  };
  const arc = (r, a0, a1) => {
    // Achtung: in Stücken von höchstens 90°. Bei einem fast vollen Kreis liegen
    // Anfang und Ende dicht beieinander, und der Browser rechnet die Mitte aus
    // diesen gerundeten Punkten: der Ring rutscht dann sichtbar aus der Mitte.
    const span = Math.min(a1 - a0, 359.9), k = Math.max(1, Math.ceil(span / 90));
    let d = `M${pt(r, a0)}`;
    for (let i = 1; i <= k; i++) d += `A${r},${r} 0 0 1 ${pt(r, a0 + (span * i) / k)}`;
    return d;
  };
  const rings = comps.map((c, i) => {
    const r = +(R0 - i * step).toFixed(1);
    // Neighbouring checks with the same result become one arc; a pause of more
    // than 12 minutes (no run) stays an empty stretch of the ring.
    const runs = [];
    for (const p of c.recent) {
      if (p[0] < t0) continue;
      const last = runs[runs.length - 1];
      if (last && last.code === p[2] && p[0] - last.to <= 12 * MIN) last.to = p[0];
      else runs.push({ code: p[2], from: p[0], to: p[0] });
    }
    const arcs = runs.map((run) =>
      `<path class="dial-arc a-${run.code}" stroke-width="${sw}" d="${arc(r, ang(Math.max(t0, run.from - 2.5 * MIN)), ang(Math.min(t1, run.to + 2.5 * MIN)))}"/>`).join("");
    return `<g class="ring" data-ring="${esc(c.id)}"><circle class="dial-track" cx="${C}" cy="${C}" r="${r}" stroke-width="${sw}"/>${arcs}</g>`;
  }).join("");
  const rIn = R0 - (n - 1) * step - sw / 2 - 4, rOut = R0 + sw / 2 + 4;
  const ticks = Array.from({ length: 24 }, (_, h) => {
    const a = (h / 24) * 360, len = h % 6 === 0 ? 7 : 3;
    const [x1, y1] = pt(rOut, a).split(","), [x2, y2] = pt(rOut + len, a).split(",");
    return `<line class="dial-tick" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
  }).join("");
  const hours = [0, 6, 12, 18].map((h) => {
    const [x, y] = pt(rOut + 19, (h / 24) * 360).split(",");
    return `<text class="dial-hour" x="${x}" y="${y}">${String(h).padStart(2, "0")}</text>`;
  }).join("");
  const nowA = (nowMin / 1440) * 360;
  const [hx1, hy1] = pt(rIn, nowA).split(","), [hx2, hy2] = pt(rOut, nowA).split(","), [dx, dy] = pt(rOut, nowA).split(",");
  const up = comps.filter((c) => c.status === "up").length;
  $("#dial").innerHTML = `<svg viewBox="0 0 440 440" role="img" aria-label="Die letzten 24 Stunden: ${up} von ${n} Systemen in Betrieb. Die Einzelwerte stehen in der Tabelle weiter unten.">
    ${ticks}${hours}${rings}
    <line class="dial-hand" x1="${hx1}" y1="${hy1}" x2="${hx2}" y2="${hy2}"/><circle class="dial-now" cx="${dx}" cy="${dy}" r="3.5"/>
    <text class="dial-count" x="${C}" y="${C + 8}">${up}/${n}</text><text class="dial-label" x="${C}" y="${C + 28}">in Betrieb</text>
  </svg>`;
  $("#dial-cap").textContent = `Die letzten 24 Stunden als Uhr. Jeder Ring ist ein System, von außen (${comps[0].name}) nach innen (${comps[n - 1].name}).`;
  dialGeo = { n, R0, step, nowMin, t1 };
}

function onDial(e) {
  const svg = $("#dial svg");
  if (!svg || !dialGeo || !view) return;
  const g = dialGeo, r = svg.getBoundingClientRect(), k = 440 / r.width;
  const dx = (e.clientX - r.left) * k - 220, dy = (e.clientY - r.top) * k - 220;
  const rad = Math.hypot(dx, dy), idx = Math.round((g.R0 - rad) / g.step);
  if (idx < 0 || idx >= g.n || Math.abs(g.R0 - idx * g.step - rad) > g.step / 2) return leaveDial();
  const c = view.comps[idx];
  const minute = ((((Math.atan2(dy, dx) * 180) / Math.PI + 90 + 360) % 360) / 360) * 1440;
  const t = g.t1 - (((g.nowMin - minute) % 1440) + 1440) % 1440 * MIN;
  let best = null;
  for (const p of c.recent) if (!best || Math.abs(p[0] - t) < Math.abs(best[0] - t)) best = p;
  highlight(c.id);
  const found = best && Math.abs(best[0] - t) <= 6 * MIN;
  showTip(`<b>${esc(c.name)}</b>${found
    ? `${fmtTime(new Date(best[0]).toISOString())} Uhr · ${POINT_LABEL[best[2]] ?? ""}${best[2] !== "x" && best[1] != null ? ` · ${best[1]} ms` : ""}`
    : `<span class="muted">${fmtTime(new Date(t).toISOString())} Uhr · keine Messung</span>`}`, e.clientX, e.clientY - 8);
}
function leaveDial() {
  hideTip();
  highlight(null);
}

function renderRow(c) {
  const n = c.days.length;
  const cells = c.days
    .map((d, idx) => `<i class="cell l-${d.level}${idx < n - 30 ? " old60" : ""}" tabindex="0" data-c="${esc(c.id)}" data-i="${idx}" aria-label="${fmtDay(d.date)}: ${LEVEL_LABEL[d.level]}"></i>`)
    .join("");
  // A young history must not read like "90 days without an outage": name the
  // first measured day instead of the window when the window is not full yet.
  const firstIdx = c.days.findIndex((d) => d.n > 0);
  const label = (windowDays, value) =>
    firstIdx < 0 ? "noch keine Messung" : `${pct(value)} ${firstIdx > n - windowDays ? `seit ${fmtDayShort(c.days[firstIdx].date)}` : `in ${windowDays} Tagen`}`;
  return `<div class="row s-${c.status}" data-row="${esc(c.id)}">
    <div class="row-name"><span class="dot"></span><div><b>${esc(c.name)}</b><small>${esc(c.description || "")}</small></div></div>
    <div class="cells" role="list" aria-label="Verlauf ${esc(c.name)}">${cells}</div>
    <div class="row-side"><b>${STATE_LABEL[c.status] ?? c.status}</b><small><span class="days-90">${label(n, c.uptime.d90)}</span><span class="days-30">${label(30, c.uptime.d30)}</span></small></div>
  </div>`;
}

function renderMatrix(open) {
  const { status } = view;
  const days = status.groups[0]?.components[0]?.days.length ?? 90;
  const groups = status.groups.map((g) => {
    const total = g.components.length, up = g.components.filter((c) => c.status === "up").length;
    const cls = up === total ? "" : g.components.some((c) => c.status === "down") ? "bad" : "warn";
    return `<div class="group"><h3>${esc(g.name)}</h3><span class="${cls}">${up}/${total} in Betrieb</span></div>${g.components.map(renderRow).join("")}`;
  }).join("");
  const rows = status.groups.flatMap((g) => g.components).map((c) =>
    `<tr><td>${esc(c.name)}</td><td>${STATE_LABEL[c.status]}</td><td class="num">${pct(c.uptime.day)}</td><td class="num">${pct(c.uptime.d30)}</td><td class="num">${pct(c.uptime.d90)}</td></tr>`).join("");
  return `<div class="panel matrix">
    <div class="axis"><div><span>vor ${days} Tagen</span><span>heute</span></div></div>
    ${groups}
    <div class="matrix-foot"><span><i class="l-up"></i>Keine Störung</span><span><i class="l-degraded"></i>Langsam</span><span><i class="l-partial"></i>Teilweise Störung</span><span><i class="l-major"></i>Größere Störung</span><span><i style="background:var(--muted);opacity:.4"></i>Keine Daten</span>${status.planned?.length ? `<span class="planned">Bald hier: ${status.planned.map(esc).join(", ")}</span>` : ""}</div>
    <details id="table"${open ? " open" : ""}><summary>Verfügbarkeit als Tabelle</summary><div class="table-wrap"><table class="data">
      <thead><tr><th>System</th><th>Status</th><th class="num">Heute</th><th class="num">30 Tage</th><th class="num">90 Tage</th></tr></thead><tbody>${rows}</tbody></table></div></details>
  </div>`;
}

function dayTip(c, d, incidents) {
  const inc = incidentsOnDay(incidents, c.id, d.date);
  const up = d.n ? (d.n - d.down) / d.n : null;
  return `<b>${fmtDay(d.date)}</b>
    <div>${LEVEL_LABEL[d.level]}</div>
    ${d.n ? `<div class="muted">${pct(up)} verfügbar · ${d.n} Prüfungen${d.avgMs != null ? ` · Ø ${d.avgMs} ms` : ""}</div>` : ""}
    ${inc.map((i) => `<div>• ${esc(i.title)}</div>`).join("")}`;
}

function renderChart(comp) {
  const box = $("#chart");
  document.querySelectorAll("#chart-tabs .chip").forEach((b) => b.setAttribute("aria-pressed", b.dataset.id === comp.id));
  const pts = comp.recent.filter((p) => p[1] != null && p[2] !== "x");
  const fails = comp.recent.filter((p) => p[2] === "x");
  if (pts.length < 2) {
    box.innerHTML = '<p class="quiet">Noch zu wenige Messungen für ein Diagramm.</p>';
    return;
  }
  // Drawn at the real pixel width so axis text keeps its size on phones.
  const cs = getComputedStyle(box);
  const W = Math.max(280, box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)), H = 220, L = 44, R = 6, T = 10, B = 26;
  const t1 = Date.now(), t0 = t1 - DAY;
  const maxMs = Math.max(...pts.map((p) => p[1]));
  const step = [100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000].find((s) => s * 4 >= maxMs) || 5000;
  const yMax = step * 4;
  const x = (t) => L + ((t - t0) / (t1 - t0)) * (W - L - R);
  const y = (v) => T + (1 - Math.min(v, yMax) / yMax) * (H - T - B);
  const ticks = [0, 1, 2, 3, 4].map((k) => k * step);
  const hours = [];
  for (let h = Math.ceil(t0 / 3600000 / 6) * 6; h * 3600000 <= t1; h += 6) hours.push(h * 3600000);
  // Break the line where there is a gap of more than 30 minutes (no runs or an outage).
  let d = "", area = "", segStart = null;
  const closeArea = (last) => (area += `L${x(last[0]).toFixed(1)},${y(0)}L${x(segStart[0]).toFixed(1)},${y(0)}Z`);
  pts.forEach((p, k) => {
    const gap = k === 0 || p[0] - pts[k - 1][0] > 30 * MIN;
    const xy = `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`;
    if (gap) {
      if (segStart) closeArea(pts[k - 1]);
      segStart = p;
    }
    d += `${gap ? "M" : "L"}${xy}`;
    area += `${gap ? "M" : "L"}${xy}`;
  });
  closeArea(pts[pts.length - 1]);
  const avg = Math.round(pts.reduce((s, p) => s + p[1], 0) / pts.length);
  const sorted = pts.map((p) => p[1]).sort((a, b) => a - b);
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  box.innerHTML = `
    <div class="stat"><div><strong>${fmtMs(avg)}</strong>im Schnitt</div><div><strong>${fmtMs(p95)}</strong>95 % sind schneller</div><div><strong>${comp.recent.length}</strong>Prüfungen</div><div${fails.length ? ' class="bad"' : ""}><strong>${fails.length}</strong>fehlgeschlagen</div></div>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Antwortzeit ${esc(comp.name)}, letzte 24 Stunden, Durchschnitt ${avg} ms">
      <defs>
        <linearGradient id="nexLine" gradientUnits="userSpaceOnUse" x1="${L}" x2="${W - R}" y1="0" y2="0"><stop offset="0" stop-color="#ff9a2e"/><stop offset=".55" stop-color="#ff5a63"/><stop offset="1" stop-color="#ec2f86"/></linearGradient>
        <linearGradient id="nexArea" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#ff5a63" stop-opacity=".28"/><stop offset="1" stop-color="#ff5a63" stop-opacity="0"/></linearGradient>
      </defs>
      <g class="grid">${ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>`).join("")}</g>
      <g class="axis-t">${ticks.map((v) => `<text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v >= 1000 ? `${(v / 1000).toLocaleString("de-DE")} s` : `${v}`}</text>`).join("")}
        ${hours.map((t) => `<text x="${x(t)}" y="${H - 6}" text-anchor="middle">${fmtTime(new Date(t).toISOString())}</text>`).join("")}</g>
      <path d="${area}" fill="url(#nexArea)"/>
      <path d="${d}" fill="none" stroke="url(#nexLine)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
      ${fails.map((p) => `<rect x="${x(p[0]) - 2}" y="${H - B - 10}" width="4" height="10" rx="2" fill="var(--critical)"/>`).join("")}
      <line id="xh" y1="${T}" y2="${H - B}" stroke="var(--muted)" stroke-width="1" visibility="hidden"/>
      <circle id="xd" r="5" fill="var(--text)" stroke="var(--bg)" stroke-width="2" visibility="hidden"/>
      <rect x="${L}" y="0" width="${W - L - R}" height="${H}" fill="transparent" id="hit"/>
    </svg>`;
  const svg = $("svg", box);
  const hit = $("#hit", box), xh = $("#xh", box), xd = $("#xd", box);
  const all = comp.recent;
  hit.addEventListener("pointermove", (e) => {
    const r = svg.getBoundingClientRect();
    const t = t0 + ((e.clientX - r.left) / r.width * W - L) / (W - L - R) * (t1 - t0);
    let best = all[0];
    for (const p of all) if (Math.abs(p[0] - t) < Math.abs(best[0] - t)) best = p;
    const px = x(best[0]);
    xh.setAttribute("x1", px); xh.setAttribute("x2", px); xh.setAttribute("visibility", "visible");
    if (best[2] !== "x" && best[1] != null) {
      xd.setAttribute("cx", px); xd.setAttribute("cy", y(best[1])); xd.setAttribute("visibility", "visible");
    } else xd.setAttribute("visibility", "hidden");
    showTip(`<b>${fmtFull(new Date(best[0]).toISOString())}</b>${POINT_LABEL[best[2]] ?? "OK"}${best[2] !== "x" ? ` · ${best[1]} ms` : ""}`, r.left + (px / W) * r.width, e.clientY);
  });
  hit.addEventListener("pointerleave", () => { hideTip(); xh.setAttribute("visibility", "hidden"); xd.setAttribute("visibility", "hidden"); });
}

function renderPast() {
  const { incidents } = view;
  // Past 14 days, newest first. Quiet days are not listed one by one.
  const today = dayOf(new Date().toISOString());
  const from = new Date(`${today}T12:00:00Z`);
  from.setUTCDate(from.getUTCDate() - 13);
  const since = from.toISOString().slice(0, 10);
  const list = incidents.filter((i) => dayOf(i.createdAt) >= since && i.state !== "open");
  $("#past").innerHTML = list.length
    ? `<div class="block-head"><h2>Meldungen</h2><p>Was in den letzten 14 Tagen los war.</p></div>
       <div class="incidents">${list.map((i) => incidentHtml(i, { compact: true })).join("")}</div>
       <p class="after">An allen anderen Tagen gab es nichts zu melden. <a href="history.html">Alle früheren Meldungen</a></p>`
    : `<div class="calm"><p>14 Tage ohne Meldung<span class="punkt">.</span></p><span>Keine Störung, keine Wartung. <a href="history.html">Frühere Meldungen</a></span></div>`;
}

function renderMain() {
  const { incidents, comps, byId } = view;
  leaveDial();
  renderHero();
  renderDial();

  const openInc = incidents.filter((i) => i.state === "open");
  $("#active").innerHTML = openInc.length ? `<h2>Gerade aktuell</h2><div>${openInc.map((i) => incidentHtml(i)).join("")}</div>` : "";
  $("#active").hidden = !openInc.length;

  $("#components").innerHTML = renderMatrix($("#table")?.open);

  if (!byId[chartId]) chartId = comps[0].id;
  $("#chart-tabs").innerHTML = comps.map((c) => `<button type="button" class="chip" data-id="${esc(c.id)}">${esc(c.name)}</button>`).join("");
  renderChart(byId[chartId]);
  renderPast();
}

async function refresh() {
  let status, incidents;
  try {
    [status, { incidents }] = await Promise.all([load("status.json"), load("incidents.json").catch(() => ({ incidents: [] }))]);
  } catch (err) {
    console.error(err);
    if (view) return tick(); // keep what is shown; it turns "unknown" once it is too old
    $("#live").textContent = "Keine Verbindung";
    $("#headline").innerHTML = 'Moment<span class="punkt">.</span>';
    $("#lead").textContent = "Der Status konnte nicht geladen werden. Bitte später erneut versuchen.";
    return;
  }
  const incidentsRaw = JSON.stringify(incidents);
  if (view && view.status.generatedAt === status.generatedAt && view.incidentsRaw === incidentsRaw) return tick();
  incidents = incidents.filter((i) => !i.env || i.env === status.environment);
  const comps = status.groups.flatMap((g) => g.components);
  view = { status, incidents, incidentsRaw, comps, byId: Object.fromEntries(comps.map((c) => [c.id, c])) };
  renderMain();
}

/** Between two check runs only the clock moves on: the age line, the hand, the stale warning. */
function tick() {
  if (!view) return;
  renderHero();
  if (tip.hidden) renderDial();
}

async function mainPage() {
  const comp = $("#components");
  const onCell = (e) => {
    const row = e.target.closest?.(".row");
    highlight(row ? row.dataset.row : null);
    const el = e.target.closest?.(".cell");
    if (!el || !view) return hideTip();
    const c = view.byId[el.dataset.c];
    const r = el.getBoundingClientRect();
    showTip(dayTip(c, c.days[+el.dataset.i], view.incidents), r.left + r.width / 2, r.top);
  };
  comp.addEventListener("pointerover", onCell);
  comp.addEventListener("focusin", onCell);
  comp.addEventListener("pointerleave", leaveDial);
  comp.addEventListener("focusout", leaveDial);

  const dial = $("#dial");
  dial.addEventListener("pointermove", onDial);
  dial.addEventListener("pointerdown", onDial);
  dial.addEventListener("pointerleave", leaveDial);

  $("#chart-tabs").addEventListener("click", (e) => {
    const b = e.target.closest(".chip");
    if (!b || !view) return;
    chartId = b.dataset.id;
    renderChart(view.byId[chartId]);
  });
  let resizeTimer;
  addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => view && renderChart(view.byId[chartId]), 150);
  });

  await refresh();
  // The entrance animation plays once, not on every refresh.
  setTimeout(() => document.body.classList.remove("boot"), 1600);
  // An open tab follows the checks instead of showing an old all-clear.
  setInterval(() => !document.hidden && refresh(), MIN);
  document.addEventListener("visibilitychange", () => !document.hidden && refresh());
}

// ---------- history page ----------
async function historyPage() {
  let incidents;
  try {
    const [{ incidents: all }, status] = await Promise.all([load("incidents.json"), load("status.json")]);
    incidents = all.filter((i) => !i.env || i.env === status.environment);
    setState(Date.now() - Date.parse(status.generatedAt) > 30 * MIN ? "stale" : status.overall);
  } catch {
    incidents = [];
  }
  const box = $("#history");
  if (!incidents.length) {
    box.innerHTML = '<p class="quiet">Bisher wurde keine Störung gemeldet.</p>';
    return;
  }
  const byMonth = new Map();
  for (const i of incidents) {
    const key = new Date(i.createdAt).toLocaleDateString("de-DE", { timeZone: TZ, month: "long", year: "numeric" });
    if (!byMonth.has(key)) byMonth.set(key, []);
    byMonth.get(key).push(i);
  }
  box.innerHTML = [...byMonth].map(([m, list]) => `<section class="month"><h2>${esc(m)}</h2><div class="incidents">${list.map((i) => incidentHtml(i)).join("")}</div></section>`).join("");
}

(document.body.dataset.page === "history" ? historyPage : mainPage)();
