// NEXtickets status dashboard. Data comes straight from the repo, so the
// page is always as fresh as the last check run, without redeploying Pages.
const REPO = "Jochern/nex-status";
const LOCAL = location.protocol === "file:" || ["localhost", "127.0.0.1"].includes(location.hostname);
const DATA = LOCAL ? "../data/" : `https://raw.githubusercontent.com/${REPO}/main/data/`;
const TZ = "Europe/Berlin";

const STATE_LABEL = {
  up: "Funktioniert",
  degraded: "Eingeschränkt",
  down: "Störung",
  maintenance: "Wartung",
  unknown: "Keine Daten",
};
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

const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtDate = (iso, opts) => new Date(iso).toLocaleString("de-DE", { timeZone: TZ, ...opts });
const fmtDay = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString("de-DE", { day: "numeric", month: "short", year: "numeric" });
const fmtTime = (iso) => fmtDate(iso, { hour: "2-digit", minute: "2-digit" });
const fmtFull = (iso) => fmtDate(iso, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const pct = (v) => (v == null ? "–" : `${(Math.floor(v * 10000) / 100).toLocaleString("de-DE", { minimumFractionDigits: 2 })} %`);
const dayOf = (iso) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

/** Issue text: escaped, with **bold** and line breaks. Nothing else is rendered. */
const richText = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\n/g, "<br>");

async function load(name) {
  // A new URL each minute gets past browser caches; raw.githubusercontent.com itself caches ~5 min.
  const res = await fetch(`${DATA}${name}?m=${Math.floor(Date.now() / 60000)}`);
  if (!res.ok) throw new Error(`${name}: ${res.status}`);
  return res.json();
}

const ICONS = {
  up: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m7.5 12.5 3 3 6-6"/></svg>',
  degraded: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M12 3 2 21h20L12 3z"/><path d="M12 10v5M12 18v.01"/></svg>',
  down: '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m8 8 8 8M16 8l-8 8"/></svg>',
};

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

// ---------- incidents ----------
function incidentHtml(i, { compact = false } = {}) {
  const cls = i.kind === "maintenance" ? "maintenance" : i.severity;
  const span = i.closedAt ? `${fmtFull(i.createdAt)} – ${i.closedAt.slice(0, 10) === i.createdAt.slice(0, 10) ? fmtTime(i.closedAt) : fmtFull(i.closedAt)}` : `seit ${fmtFull(i.createdAt)}`;
  const updates = [...i.updates].reverse();
  const first = { at: i.createdAt, body: i.body };
  const list = compact ? updates.slice(0, 1) : [...updates, first];
  return `<article class="incident ${cls}">
    <h3><a href="${esc(i.url)}">${esc(i.title)}</a></h3>
    ${list.map((u) => `<div class="update">${richText(u.body)} <div class="when">${fmtFull(u.at)}</div></div>`).join("")}
    <div class="meta">${i.state === "open" ? (i.kind === "maintenance" ? "Wartung läuft" : "Ungelöst") : "Behoben"} · ${span}</div>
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
function renderComponent(c, incidents) {
  const n = c.days.length;
  const bars = c.days
    .map((d, idx) => `<div class="bar l-${d.level}${idx < n - 30 ? " old60" : ""}" tabindex="0" data-c="${esc(c.id)}" data-i="${idx}" aria-label="${fmtDay(d.date)}: ${LEVEL_LABEL[d.level]}"></div>`)
    .join("");
  return `<div class="comp">
    <div class="comp-head">
      <div><div class="comp-name">${esc(c.name)}</div><div class="comp-desc">${esc(c.description || "")}</div></div>
      <div class="state s-${c.status}"><span class="dot"></span>${STATE_LABEL[c.status] ?? c.status}</div>
    </div>
    <div class="bars" role="list" aria-label="Verlauf ${esc(c.name)}">${bars}</div>
    <div class="bars-foot"><span><span class="days-label-90">vor ${n} Tagen</span><span class="days-label-30">vor 30 Tagen</span></span><span class="rule"></span><span class="days-label-90">${pct(c.uptime.d90)} verfügbar (90 Tage)</span><span class="days-label-30">${pct(c.uptime.d30)} verfügbar (30 Tage)</span><span class="rule"></span><span>Heute</span></div>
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
  const pts = comp.recent.filter((p) => p[1] != null && p[2] !== "x");
  const fails = comp.recent.filter((p) => p[2] === "x");
  if (pts.length < 2) {
    box.innerHTML = '<div class="empty">Noch zu wenige Messungen für ein Diagramm.</div>';
    return;
  }
  // Drawn at the real pixel width so axis text keeps its size on phones.
  const W = Math.max(300, box.clientWidth - 24), H = 200, L = 44, R = 8, T = 10, B = 24;
  const t1 = Date.now(), t0 = t1 - 24 * 3600 * 1000;
  const maxMs = Math.max(...pts.map((p) => p[1]));
  const step = [100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000].find((s) => s * 4 >= maxMs) || 5000;
  const yMax = step * 4;
  const x = (t) => L + ((t - t0) / (t1 - t0)) * (W - L - R);
  const y = (v) => T + (1 - Math.min(v, yMax) / yMax) * (H - T - B);
  const ticks = [0, 1, 2, 3, 4].map((k) => k * step);
  const hours = [];
  for (let h = Math.ceil(t0 / 3600000 / 6) * 6; h * 3600000 <= t1; h += 6) hours.push(h * 3600000);
  // Break the line where there is a gap of more than 30 minutes (no runs or an outage).
  let d = "";
  pts.forEach((p, k) => {
    const gap = k === 0 || p[0] - pts[k - 1][0] > 30 * 60000;
    d += `${gap ? "M" : "L"}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`;
  });
  const avg = Math.round(pts.reduce((s, p) => s + p[1], 0) / pts.length);
  const sorted = pts.map((p) => p[1]).sort((a, b) => a - b);
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  box.innerHTML = `
    <div class="stat"><div><strong>${avg} ms</strong>Durchschnitt</div><div><strong>${p95} ms</strong>95 % schneller als</div><div><strong>${comp.recent.length}</strong>Prüfungen</div><div><strong>${fails.length}</strong>fehlgeschlagen</div></div>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Antwortzeit ${esc(comp.name)}, letzte 24 Stunden, Durchschnitt ${avg} ms">
      <g class="grid">${ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>`).join("")}</g>
      <g class="axis">${ticks.map((v) => `<text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v >= 1000 ? `${v / 1000} s` : `${v}`}</text>`).join("")}
        ${hours.map((t) => `<text x="${x(t)}" y="${H - 6}" text-anchor="middle">${fmtTime(new Date(t).toISOString())}</text>`).join("")}</g>
      <path d="${d}" fill="none" stroke="var(--line)" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
      ${fails.map((p) => `<rect x="${x(p[0]) - 2}" y="${H - B - 8}" width="4" height="8" rx="1" fill="var(--critical)"/>`).join("")}
      <line id="xh" y1="${T}" y2="${H - B}" stroke="var(--text-2)" stroke-width="1" vector-effect="non-scaling-stroke" visibility="hidden"/>
      <circle id="xd" r="4" fill="var(--line)" stroke="var(--surface)" stroke-width="2" visibility="hidden"/>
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
    const label = best[2] === "x" ? "Fehlgeschlagen" : best[2] === "s" ? "Langsam" : "OK";
    showTip(`<b>${fmtFull(new Date(best[0]).toISOString())}</b>${label}${best[2] !== "x" ? ` · ${best[1]} ms` : ""}`, r.left + (px / W) * r.width, e.clientY);
  });
  hit.addEventListener("pointerleave", () => { hideTip(); xh.setAttribute("visibility", "hidden"); xd.setAttribute("visibility", "hidden"); });
}

function renderTable(status) {
  const rows = status.groups.flatMap((g) => g.components).map((c) =>
    `<tr><td>${esc(c.name)}</td><td>${STATE_LABEL[c.status]}</td><td class="num">${pct(c.uptime.day)}</td><td class="num">${pct(c.uptime.d30)}</td><td class="num">${pct(c.uptime.d90)}</td></tr>`).join("");
  return `<details><summary>Verfügbarkeit als Tabelle</summary><div class="table-wrap"><table class="data">
    <thead><tr><th>System</th><th>Status</th><th class="num">Heute</th><th class="num">30 Tage</th><th class="num">90 Tage</th></tr></thead><tbody>${rows}</tbody></table></div></details>`;
}

async function mainPage() {
  let status, incidents;
  try {
    [status, { incidents }] = await Promise.all([load("status.json"), load("incidents.json").catch(() => ({ incidents: [] }))]);
  } catch (err) {
    $("#banner").className = "banner loading";
    $("#banner").textContent = "Status konnte nicht geladen werden. Bitte später erneut versuchen.";
    console.error(err);
    return;
  }
  incidents = incidents.filter((i) => !i.env || i.env === status.environment);
  const notice = $("#notice");
  notice.textContent = status.notice || "";
  notice.hidden = !status.notice;
  const comps = status.groups.flatMap((g) => g.components);
  const openInc = incidents.filter((i) => i.state === "open");
  // Old data must not look like "all good": after 30 minutes without a run the
  // banner says the status is unknown instead of repeating the last result.
  const ageMin = (Date.now() - Date.parse(status.generatedAt)) / 60000;
  const stale = ageMin > 30;
  const ov = stale ? "degraded" : status.overall;
  $("#banner").className = `banner ${ov}`;
  $("#banner").innerHTML = stale
    ? `${ICONS.degraded}<div>Status zurzeit unbekannt<small>Die letzte Prüfung liegt ${Math.round(ageMin)} Minuten zurück (${fmtFull(status.generatedAt)}). Die angezeigten Werte sind nicht aktuell.</small></div>`
    : `${ICONS[ov]}<div>${BANNER[ov]}<small>Zuletzt geprüft ${fmtFull(status.generatedAt)}</small></div>`;

  $("#active").innerHTML = openInc.length ? `<h2>Aktuelle Meldungen</h2>${openInc.map((i) => incidentHtml(i)).join("")}` : "";
  $("#active").hidden = !openInc.length;

  $("#components").innerHTML = status.groups.map((g) =>
    `<h2 class="group-title">${esc(g.name)}</h2>${g.components.map((c) => renderComponent(c, incidents)).join("")}`).join("") +
    `<div class="legend"><span><i class="l-up"></i>Keine Störung</span><span><i class="l-degraded"></i>Langsam</span><span><i class="l-partial"></i>Teilweise Störung</span><span><i class="l-major"></i>Größere Störung</span><span><i style="background:var(--none)"></i>Keine Daten</span></div>` +
    renderTable(status) +
    (status.planned?.length ? `<div class="legend">Bald hier: ${status.planned.map(esc).join(", ")}</div>` : "");

  const byId = Object.fromEntries(comps.map((c) => [c.id, c]));
  const onBar = (e) => {
    const el = e.target.closest(".bar");
    if (!el) return;
    const c = byId[el.dataset.c];
    const r = el.getBoundingClientRect();
    showTip(dayTip(c, c.days[+el.dataset.i], incidents), r.left + r.width / 2, r.top);
  };
  const comp = $("#components");
  comp.addEventListener("pointerover", onBar);
  comp.addEventListener("focusin", onBar);
  comp.addEventListener("pointerout", hideTip);
  comp.addEventListener("focusout", hideTip);

  const sel = $("#chart-select");
  sel.innerHTML = comps.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("");
  sel.addEventListener("change", () => renderChart(byId[sel.value]));
  renderChart(comps[0]);
  let resizeTimer;
  addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => renderChart(byId[sel.value]), 150);
  });

  // Past 14 days, newest first, like a classic status page.
  const today = dayOf(new Date().toISOString());
  const days = Array.from({ length: 14 }, (_, k) => {
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - k);
    return d.toISOString().slice(0, 10);
  });
  $("#past").innerHTML = `<h2>Vergangene Meldungen</h2>` + days.map((day) => {
    const list = incidents.filter((i) => dayOf(i.createdAt) === day);
    return `<div class="day"><h3>${fmtDay(day)}</h3>${list.length ? list.map((i) => incidentHtml(i, { compact: true })).join("") : '<div class="none">Keine Störungen gemeldet.</div>'}</div>`;
  }).join("");
}

// ---------- history page ----------
async function historyPage() {
  let incidents;
  try {
    const [{ incidents: all }, status] = await Promise.all([load("incidents.json"), load("status.json")]);
    incidents = all.filter((i) => !i.env || i.env === status.environment);
  } catch {
    incidents = [];
  }
  const box = $("#history");
  if (!incidents.length) {
    box.innerHTML = '<section class="card"><h2>Alle Meldungen</h2><div class="empty">Bisher keine Störungen gemeldet.</div></section>';
    return;
  }
  const byMonth = new Map();
  for (const i of incidents) {
    const key = new Date(i.createdAt).toLocaleDateString("de-DE", { timeZone: TZ, month: "long", year: "numeric" });
    if (!byMonth.has(key)) byMonth.set(key, []);
    byMonth.get(key).push(i);
  }
  box.innerHTML = [...byMonth].map(([m, list]) => `<section class="card"><h2>${esc(m)}</h2>${list.map((i) => incidentHtml(i)).join("")}</section>`).join("");
}

(document.body.dataset.page === "history" ? historyPage : mainPage)();
