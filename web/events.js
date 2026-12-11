// Renders the "Active events" card: recent SWPC alerts + DONKI CME arrivals.
// One uniform row layout for alerts + CMEs so columns align.

import { swpcAlerts, donkiCmes, rtswSeries, cmeArrivalCheck, substormWatch } from "./sources.js";

const utFmt = t => t.toISOString().slice(11, 16);
const dayFmt = t => t.toISOString().slice(5, 10) + " " + utFmt(t);

function relHours(from, to) {
  const h = (to - from) / 3600e3;
  if (Math.abs(h) < 1) return `${Math.round(h * 60)} min`;
  return `${h >= 0 ? "+" : ""}${h.toFixed(1)} h`;
}

const SEVERITY_COLOR = {
  info:     "var(--text-muted)",
  warn:     "var(--warning)",
  serious:  "var(--serious)",
  critical: "var(--critical)",
};

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function alertRow(a, now) {
  const dot = SEVERITY_COLOR[a.severity] || SEVERITY_COLOR.info;
  const ageH = (now - a.time) / 3600e3;
  const ageTxt = ageH < 1 ? `${Math.round(ageH * 60)} min ago` : `${ageH.toFixed(1)} h ago`;
  const validUntil = a.fields.nowValidUntil || a.fields.validUntil;
  const validTxt = validUntil ? ` · valid until ${escapeHtml(validUntil)}` : "";
  const threshold = a.fields.thresholdReached ? ` · threshold reached ${escapeHtml(a.fields.thresholdReached)}` : "";
  return `
    <div class="ev-row">
      <div class="ev-left">
        <span class="dot" style="background:${dot}"></span>
        <span class="ev-kind">${a.kind}</span>
        <span class="ev-code">${escapeHtml(a.code)}</span>
      </div>
      <div class="ev-main">
        <div class="ev-headline">${escapeHtml(a.summary || "(no headline)")}</div>
        <div class="ev-desc">${escapeHtml(a.desc)}${validTxt}${threshold}</div>
      </div>
      <div class="ev-right">
        <div class="ev-time">${ageTxt}</div>
      </div>
    </div>`;
}

// DONKI CME type codes → word. See NASA DONKI reference.
const CME_TYPE_WORD = { S: "Slow", C: "Common", O: "Occasional", R: "Rare", ER: "Extreme" };

function cmeImpact(c) {
  // Glancing blows only couple a fraction of the CME flux rope into Earth's
  // magnetosphere — cap severity at "warn" and reframe the impact text.
  if (c.isGlancing === true) {
    const kp = typeof c.kpPeak === "number" && c.kpPeak > 0
      ? `Enlil wing forecast Kp ${c.kpPeak.toFixed(1)}`
      : "weak flank impact";
    return ["info", `${kp} — actual outcome usually below the wing forecast`];
  }
  // Rough geoeffectiveness heuristic by shock speed, assuming favourable Bz.
  const v = c.speed || 0;
  if (v >= 1500) return ["critical", "likely G3–G4 if Bz turns south"];
  if (v >= 1000) return ["serious",  "likely G2–G3 if Bz turns south"];
  if (v >= 700)  return ["warn",     "G1–G2 possible if Bz turns south"];
  if (v >= 500)  return ["warn",     "G1 possible if Bz turns south"];
  return ["info", "weak geomagnetic impact likely; Bz orientation sets outcome"];
}

function arrivalStatus(c, check, now) {
  const rel = relHours(now, c.arrival);
  if (!check || check.state === "pending") {
    return { sev: null, right: `arrives in ${rel.replace("+", "")}`, line: null };
  }
  if (check.state === "observed") {
    const s = check.shock;
    return {
      sev: "serious",
      right: `arrived ${relHours(s.time, now).replace("-", "")} ago`,
      line: `L1 shock at ${dayFmt(s.time)} UT — Δv +${Math.round(s.dv)} km/s, ΔBt +${s.dBt.toFixed(1)} nT (v ${Math.round(s.vBefore)}→${Math.round(s.vAfter)} km/s, Bt ${s.btBefore.toFixed(1)}→${s.btAfter.toFixed(1)} nT)`,
    };
  }
  if (check.state === "waiting") {
    return {
      sev: null,
      right: `due ±${check.hoursUntilClose.toFixed(1)} h`,
      line: `inside arrival window — no shock signature at L1 yet`,
    };
  }
  if (check.state === "missed") {
    const vTxt = check.vNow != null ? `v=${Math.round(check.vNow)} km/s` : "v=?";
    const btTxt = check.btNow != null ? `Bt=${check.btNow.toFixed(1)} nT` : "Bt=?";
    return {
      sev: "info",
      right: `expected ${check.hoursSince.toFixed(1)} h ago`,
      line: `no shock signature at L1 (${vTxt}, ${btTxt}) — likely missed Earth or still delayed`,
    };
  }
  // nodata
  const past = c.arrival < now;
  return {
    sev: null,
    right: past ? `arrived ${rel.replace("-", "")} ago` : `arrives in ${rel.replace("+", "")}`,
    line: `L1 data unavailable — can't confirm arrival`,
  };
}

// Headline classification uses Enlil's own impact flags, not just arrival time
// or Kp magnitude. A glancing blow routinely produces Kp 3-5, so a non-zero
// Kp forecast doesn't make it a direct hit — isEarthGB wins.
function cmeHeadline(c) {
  const arr = `${dayFmt(c.arrival)} UT ±${c.arrivalErrH.toFixed(0)} h`;
  const kp = typeof c.kpPeak === "number" && c.kpPeak > 0
    ? `, forecast Kp ${c.kpPeak.toFixed(1)}`
    : "";
  if (c.isGlancing === true) {
    return `Glancing-blow CME${kp}, closest approach ${arr}`;
  }
  if (c.isGlancing === false) {
    return `Earth-directed CME${kp}, arrival ${arr}`;
  }
  // isGlancing === null: no impact classification. Fall back to kp_peak as a
  // weak directionality signal — Enlil only publishes Kp forecasts for runs
  // that modelled Earth, so Kp > 0 is at least evidence of Earth-modelling.
  if (typeof c.kpPeak === "number" && c.kpPeak > 0) {
    return `Possible Earth impact${kp}, modelled arrival ${arr}`;
  }
  return `CME in transit — direction not resolved, modelled arrival ${arr}`;
}

// Visible tag shown next to "CME" in the left column AND as a prefix on the
// headline, so the direction classification can't be missed when scanning.
function cmeTag(c) {
  if (c.isGlancing === true) return { label: "GLANCING",  cls: "glancing" };
  if (c.isGlancing === false) return { label: "EARTH-DIRECTED", cls: "earth" };
  if (typeof c.kpPeak === "number" && c.kpPeak > 0) return { label: "POSSIBLE HIT", cls: "possible" };
  return { label: "DIRECTION ?", cls: "unknown" };
}

function cmeRow(c, now, check) {
  const [impSev, impact] = cmeImpact(c);
  const st = arrivalStatus(c, check, now);
  const sev = st.sev || impSev;
  const dot = SEVERITY_COLOR[sev];
  const ar = c.ar ? ` · AR ${escapeHtml(String(c.ar))}` : "";
  const speed = c.speed ? `${Math.round(c.speed)} km/s` : "v=?";
  const uncertainty = c.nRuns > 1
    ? `${c.nRuns} Enlil runs`
    : "1 Enlil run (climatological ±)";
  const typeWord = CME_TYPE_WORD[c.type] || null;
  const statusLine = st.line ? `<div class="ev-status">${escapeHtml(st.line)}</div>` : "";
  const tag = cmeTag(c);
  return `
    <div class="ev-row">
      <div class="ev-left">
        <span class="dot" style="background:${dot}"></span>
        <span class="ev-kind">CME</span>
        <span class="ev-tag ev-tag-${tag.cls}">${tag.label}</span>
      </div>
      <div class="ev-main">
        <div class="ev-headline">${escapeHtml(cmeHeadline(c))}</div>
        <div class="ev-desc">${typeWord ? `${typeWord} CME` : "CME"} — ${impact} · launched ${dayFmt(c.launch)} UT from ${escapeHtml(c.source)}${c.sourceInferred ? " (inferred from analyst note)" : ""}${ar} · ${speed} · ${uncertainty}</div>
        ${statusLine}
      </div>
      <div class="ev-right">
        <div class="ev-time">${st.right}</div>
      </div>
    </div>`;
}

function ensureStyle() {
  if (document.getElementById("ev-style")) return;
  const s = document.createElement("style");
  s.id = "ev-style";
  s.textContent = `
    .ev-row { display: grid; grid-template-columns: 170px 1fr 120px; gap: 12px;
              align-items: start; padding: 8px 0; border-bottom: 1px solid var(--border); }
    .ev-row:last-child { border-bottom: none; }
    .ev-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .ev-kind { font-weight: 600; font-size: 12px; letter-spacing: 0.3px; color: var(--text-primary); }
    .ev-code { color: var(--text-muted); font-size: 12px; font-variant-numeric: tabular-nums; }
    .ev-tag { font-size: 10px; font-weight: 700; letter-spacing: 0.6px;
              padding: 2px 6px; border-radius: 3px; text-transform: uppercase;
              border: 1px solid transparent; white-space: nowrap; }
    .ev-tag-earth    { background: rgba(255, 90, 90, 0.18);  color: #ff8a8a;
                       border-color: rgba(255, 90, 90, 0.45); }
    .ev-tag-glancing { background: rgba(255, 180, 60, 0.18); color: #ffc55a;
                       border-color: rgba(255, 180, 60, 0.50); }
    .ev-tag-possible { background: rgba(130, 170, 255, 0.15); color: #9cc0ff;
                       border-color: rgba(130, 170, 255, 0.40); }
    .ev-tag-unknown  { background: rgba(160, 160, 160, 0.12); color: var(--text-muted);
                       border-color: rgba(160, 160, 160, 0.30); }
    .ev-main { min-width: 0; }
    .ev-headline { font-size: 13px; color: var(--text-primary); }
    .ev-desc { font-size: 12px; color: var(--text-secondary); margin-top: 2px; }
    .ev-right { text-align: right; font-size: 12px; color: var(--text-secondary);
                font-variant-numeric: tabular-nums; }
    .ev-status { font-size: 12px; color: var(--text-primary); margin-top: 3px;
                 padding: 2px 6px; background: var(--card-bg, rgba(255,255,255,0.03));
                 border-left: 2px solid var(--border); border-radius: 2px;
                 font-variant-numeric: tabular-nums; }
    .ev-sep { margin: 6px 0 2px; font-size: 12px; color: var(--text-muted);
              text-transform: uppercase; letter-spacing: 0.5px; }
    .ev-empty { padding: 8px 0; color: var(--text-secondary); font-size: 13px; }
    .sw-banner { padding: 8px 10px; margin: 0 0 10px; border-left: 3px solid;
                 background: rgba(255,255,255,0.025); border-radius: 2px; }
    .sw-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .sw-tag { font-size: 10px; font-weight: 700; letter-spacing: 0.8px;
              padding: 2px 6px; border-radius: 3px; border: 1px solid;
              text-transform: uppercase; white-space: nowrap; }
    .sw-headline { font-size: 13px; color: var(--text-primary); font-weight: 600; }
    .sw-detail { font-size: 12px; color: var(--text-secondary); margin-top: 4px; }
    @media (max-width: 620px) {
      .ev-row { grid-template-columns: 1fr; }
      .ev-right { text-align: left; }
    }
  `;
  document.head.appendChild(s);
}

const SW_COLOR = {
  quiet:    "var(--text-muted)",
  weak:     "var(--text-muted)",
  loading:  "var(--warning)",
  imminent: "var(--serious)",
  onset:    "var(--critical)",
  nodata:   "var(--text-muted)",
};
const SW_LABEL = {
  quiet: "QUIET", weak: "WEAK", loading: "LOADING",
  imminent: "IMMINENT", onset: "SUBSTORM", nodata: "NO DATA",
};

function substormBanner(watch) {
  if (!watch || watch.status === "nodata") return "";
  const c = SW_COLOR[watch.status] || "var(--text-muted)";
  const label = SW_LABEL[watch.status] || "L1";
  return `
    <div class="sw-banner" style="border-left-color:${c}">
      <div class="sw-row">
        <span class="sw-tag" style="color:${c};border-color:${c}">${label}</span>
        <span class="sw-headline">${escapeHtml(watch.headline)}</span>
      </div>
      <div class="sw-detail">${escapeHtml(watch.detail)}</div>
    </div>`;
}

function renderEvents(card, body, alerts, cmes, errs, series) {
  const now = new Date();
  const watch = series ? substormWatch(series, now) : null;
  const substormActive = watch && (watch.status === "loading" || watch.status === "imminent" || watch.status === "onset");
  if (!alerts.length && !cmes.length && !errs.length && !substormActive) {
    card.style.display = "none";
    return;
  }
  card.style.display = "";
  ensureStyle();
  const parts = [];
  if (watch && watch.status !== "nodata" && watch.status !== "quiet") {
    parts.push(substormBanner(watch));
  }
  parts.push(`<div class="ev-sep">SWPC — last 48 h</div>`);
  if (alerts.length) {
    // Dedupe by headline (SWPC often re-issues the same alert): keep latest.
    const seen = new Set();
    const uniq = [];
    for (const a of [...alerts].reverse()) {
      const key = (a.summary || a.code).toUpperCase();
      if (seen.has(key)) continue;
      seen.add(key);
      uniq.push(a);
    }
    uniq.reverse();
    for (const a of uniq.slice(-5)) parts.push(alertRow(a, now));
  } else {
    parts.push(`<div class="ev-empty">No active geomagnetic warnings. Nothing in the last 48 h is still within its validity window.</div>`);
  }
  if (cmes.length) {
    const src = cmes._source || {};
    const srcBits = [];
    if (src.from) srcBits.push(src.from);
    if (src.cacheAgeMin != null) srcBits.push(`cached ${src.cacheAgeMin.toFixed(0)} min ago`);
    const srcTag = srcBits.length ? ` · ${srcBits.join(" · ")}` : "";
    parts.push(`<div class="ev-sep">DONKI — CMEs with predicted Earth arrival${srcTag}</div>`);
    for (const c of cmes) {
      const check = cmeArrivalCheck(c, series, now);
      parts.push(cmeRow(c, now, check));
    }
  }
  if (errs.length) {
    parts.push(`<div class="errors" style="margin-top:8px">Events data problems:\n${errs.map(e => "• " + escapeHtml(e)).join("\n")}</div>`);
  }
  body.innerHTML = parts.join("");
}

let _lastAlerts = [], _lastCmes = [], _lastErrs = [], _lastSeries = null;

async function loadAndRender() {
  const card = document.getElementById("events-card");
  const body = document.getElementById("events-body");
  if (!card || !body) return;
  body.innerHTML = `<div class="muted">Loading alerts and CMEs…</div>`;
  card.style.display = "";
  const errs = [];
  const safe = async (p, name) => { try { return await p; } catch (e) { errs.push(`${name}: ${e.message}`); return []; } };
  // donkiCmes uses stale-while-revalidate: returns cached data fast (if any),
  // revalidates in the background, re-renders via onFresh when fresh arrives.
  const onFresh = (freshCmes, err) => {
    if (err) { _lastErrs = _lastErrs.concat([`DONKI CMEs (background refresh): ${err.message}`]); }
    if (freshCmes) { _lastCmes = freshCmes; }
    renderEvents(card, body, _lastAlerts, _lastCmes, _lastErrs, _lastSeries);
  };
  const [alerts, cmes, series] = await Promise.all([
    safe(swpcAlerts(), "SWPC alerts"),
    safe(donkiCmes({ onFresh }), "DONKI CMEs"),
    safe(rtswSeries(), "L1 series (CME arrival check)"),
  ]);
  _lastAlerts = alerts; _lastCmes = cmes; _lastErrs = errs;
  _lastSeries = series && series.mag ? series : null;
  renderEvents(card, body, alerts, cmes, errs, _lastSeries);
}

loadAndRender();
window.addEventListener("aurora:data", () => loadAndRender());
