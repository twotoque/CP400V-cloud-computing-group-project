(function () {
  "use strict";

  const POLL_MS = 2000;
  const HISTORY_REFRESH_MS = 60000;
  const STALE_AFTER_MS = 3 * 60000;
  const TYPE_LABEL = { temperature: "Temperature", humidity: "Humidity", occupancy: "Occupancy" };

  const $ = (id) => document.getElementById(id);
  const state = {
    user: null,
    readings: [],
    thresholds: [],
    lastOk: null,
    online: true,
    hours: 24,
    sensor: null,
    history: null,
    pollTimer: null,
    historyTimer: null,
  };

  function h(tag, props, ...children) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === "class") n.className = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v);
    }
    for (const c of children) if (c !== null && c !== undefined) n.append(c);
    return n;
  }

  function ago(iso) {
    const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
    if (s < 60) return `${s}s ago`;
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    return new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  function thresholdFor(type) {
    return state.thresholds.find((t) => t.type === type);
  }

  function statusOf(r) {
    if (Date.now() - new Date(r.received_at).getTime() > STALE_AFTER_MS) return { key: "stale", label: "No recent data", icon: "–" };
    const t = thresholdFor(r.type);
    if (t && r.value > t.max) return { key: "warning", label: `Above ${t.max}`, icon: "▲" };
    if (t && r.value < t.min) return { key: "warning", label: `Below ${t.min}`, icon: "▼" };
    return { key: "ok", label: "Normal", icon: "✓" };
  }

  function statusPill(s) {
    return h("span", { class: `pill pill-${s.key}` }, h("span", { class: "pill-icon", "aria-hidden": "true" }, s.icon), s.label);
  }

  function showLogin() {
    stopPolling();
    state.user = null;
    $("app-view").hidden = true;
    $("login-view").hidden = false;
    $("login-username").focus();
  }

  async function showApp(user) {
    state.user = user;
    $("login-view").hidden = true;
    $("app-view").hidden = false;
    $("demo-badge").hidden = !Api.isDemo;
    $("user-info").textContent = `${user.username} (${user.role})`;
    $("poll-seconds").textContent = POLL_MS / 1000;
    await loadThresholds();
    await poll();
    startPolling();
  }

  function handleError(e) {
    if (e.status === 401) { showLogin(); return true; }
    return false;
  }

  async function poll() {
    try {
      state.readings = await Api.latest();
      state.lastOk = new Date();
      setOnline(true);
      if (!state.sensor && state.readings.length) {
        state.sensor = state.readings[0].sensor_id;
        fillSensorSelect();
        loadHistory();
      }
    } catch (e) {
      if (handleError(e)) return;
      setOnline(false);
    }
    renderReadings();
    renderWarnings();
  }

  function startPolling() {
    stopPolling();
    state.pollTimer = setInterval(() => { if (!document.hidden) poll(); }, POLL_MS);
    state.historyTimer = setInterval(() => { if (!document.hidden && state.hours <= 24) loadHistory(); }, HISTORY_REFRESH_MS);
  }

  function stopPolling() {
    clearInterval(state.pollTimer);
    clearInterval(state.historyTimer);
  }

  function setOnline(ok) {
    state.online = ok;
    $("outage-banner").hidden = ok;
    const c = $("conn-status");
    c.textContent = ok ? "● Live" : "● Offline";
    c.className = ok ? "conn conn-ok" : "conn conn-bad";
    $("last-update").textContent = state.lastOk ? state.lastOk.toLocaleTimeString() : "—";
  }

  function renderReadings() {
    const type = $("type-filter").value;
    const onlyWarn = $("only-warn").checked;
    const body = $("readings-table").tBodies[0];
    const rows = state.readings
      .filter((r) => !type || r.type === type)
      .map((r) => ({ r, s: statusOf(r) }))
      .filter(({ s }) => !onlyWarn || s.key !== "ok");
    body.replaceChildren(...rows.map(({ r, s }) => h("tr", { class: `row-${s.key}${state.online ? "" : " row-outdated"}` },
      h("td", null, r.sensor_id),
      h("td", null, r.room),
      h("td", null, TYPE_LABEL[r.type] || r.type),
      h("td", { class: "num" }, `${r.value} ${r.unit}`),
      h("td", null, statusPill(s)),
      h("td", { title: new Date(r.received_at).toLocaleString() }, ago(r.received_at)),
      h("td", null, h("button", { type: "button", class: "link", onclick: () => selectSensor(r.sensor_id) }, "History")),
    )));
    if (!rows.length) body.append(h("tr", null, h("td", { colspan: 7, class: "muted" }, "No readings match the filter.")));
  }

  function renderWarnings() {
    const items = state.readings
      .map((r) => ({ r, s: statusOf(r) }))
      .filter(({ s }) => s.key !== "ok")
      .sort((a, b) => (a.s.key === b.s.key ? a.r.sensor_id.localeCompare(b.r.sensor_id) : a.s.key === "warning" ? -1 : 1));
    $("warn-count").textContent = items.length ? `(${items.length})` : "";
    const list = $("warning-list");
    if (!items.length) {
      list.replaceChildren(h("li", { class: "muted" }, "All readings are within thresholds."));
      return;
    }
    list.replaceChildren(...items.map(({ r, s }) => h("li", null,
      h("div", { class: "warn-main" }, statusPill(s), h("strong", null, `${r.value} ${r.unit}`)),
      h("div", null, `${r.room} · ${TYPE_LABEL[r.type]}`),
      h("div", { class: "muted small" }, `${r.sensor_id} · ${ago(r.received_at)}`),
    )));
  }

  function fillSensorSelect() {
    const sel = $("hist-sensor");
    sel.replaceChildren(...state.readings.map((r) =>
      h("option", { value: r.sensor_id, selected: r.sensor_id === state.sensor ? "" : null },
        `${r.sensor_id} · ${r.room} · ${TYPE_LABEL[r.type]}`)));
  }

  function selectSensor(id) {
    state.sensor = id;
    $("hist-sensor").value = id;
    loadHistory();
    $("hist-title").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function loadHistory() {
    if (!state.sensor) return;
    try {
      state.history = await Api.history(state.sensor, state.hours);
    } catch (e) {
      if (handleError(e)) return;
      state.history = null;
    }
    renderHistory();
  }

  function renderHistory() {
    const hist = state.history;
    const chart = $("hist-chart");
    const table = $("hist-table");
    const asTable = $("hist-table-toggle").checked;
    const empty = !hist || !hist.points.length;
    $("hist-empty").hidden = !empty;
    $("hist-empty").textContent = hist ? "No readings in this range." : "History could not be loaded.";
    if (empty) {
      chart.replaceChildren(); table.replaceChildren(); $("hist-title-line").textContent = "";
      return;
    }
    const range = { 1: "last hour", 24: "last 24 hours", 168: "last 7 days", 720: "last 30 days" }[state.hours];
    const avg = hist.bucket_minutes > 1 ? ` · ${hist.bucket_minutes}-minute averages` : "";
    $("hist-title-line").textContent = `${TYPE_LABEL[hist.type]} (${hist.unit}) · ${hist.room} · ${range}${avg}`;
    chart.setAttribute("aria-label", `${TYPE_LABEL[hist.type]} history for ${hist.room}, ${range}`);
    chart.hidden = asTable;
    table.hidden = !asTable;
    if (asTable) {
      table.replaceChildren(h("table", null,
        h("thead", null, h("tr", null, h("th", null, "Time"), h("th", { class: "num" }, `Value (${hist.unit})`))),
        h("tbody", null, ...hist.points.slice().reverse().map((p) =>
          h("tr", null, h("td", null, new Date(p.t).toLocaleString()), h("td", { class: "num" }, String(p.value))))),
      ));
    } else {
      LineChart.render(chart, $("hist-tooltip"), {
        points: hist.points, unit: hist.unit, hours: state.hours, threshold: thresholdFor(hist.type),
      });
    }
  }

  async function loadThresholds() {
    try {
      state.thresholds = await Api.thresholds();
    } catch (e) {
      if (handleError(e)) return;
    }
    renderThresholds();
  }

  function renderThresholds() {
    const admin = state.user && state.user.role === "admin";
    $("thr-note").textContent = admin
      ? "Readings outside these limits appear as warnings."
      : "Readings outside these limits appear as warnings. Only admins can change them.";
    $("thr-save").hidden = !admin;
    const input = (t, key) => h("input", {
      type: "number", step: "any", name: `${t.type}.${key}`, value: t[key], required: "",
      disabled: admin ? null : "", "aria-label": `${TYPE_LABEL[t.type]} ${key}`,
    });
    $("thr-table").tBodies[0].replaceChildren(...state.thresholds.map((t) => h("tr", null,
      h("td", null, TYPE_LABEL[t.type] || t.type),
      h("td", null, t.unit),
      h("td", { class: "num" }, input(t, "min")),
      h("td", { class: "num" }, input(t, "max")),
    )));
  }

  async function saveThresholds(evt) {
    evt.preventDefault();
    const form = $("thr-form");
    const msg = $("thr-msg");
    const list = state.thresholds.map((t) => ({
      type: t.type,
      min: Number(form.elements[`${t.type}.min`].value),
      max: Number(form.elements[`${t.type}.max`].value),
    }));
    const bad = list.find((t) => !(t.min < t.max));
    if (bad) {
      msg.textContent = `${TYPE_LABEL[bad.type]}: min must be less than max.`;
      msg.className = "small error";
      return;
    }
    try {
      state.thresholds = await Api.saveThresholds(list);
      msg.textContent = "Thresholds saved.";
      msg.className = "small ok";
      renderThresholds();
      renderReadings();
      renderWarnings();
      renderHistory();
    } catch (e) {
      if (handleError(e)) return;
      msg.textContent = e.status === 403 ? "You do not have permission to change thresholds." : `Could not save: ${e.message}`;
      msg.className = "small error";
    }
  }

  async function login(evt) {
    evt.preventDefault();
    const err = $("login-error");
    err.hidden = true;
    try {
      const user = await Api.login($("login-username").value.trim(), $("login-password").value);
      $("login-password").value = "";
      await showApp(user);
    } catch (e) {
      err.textContent = e.status === 401 ? "Invalid username or password."
        : e.status === 429 ? "Too many attempts. Try again later."
        : "Cannot reach the server. Try again shortly.";
      err.hidden = false;
    }
  }

  async function logout() {
    try { await Api.logout(); } catch (_) {}
    state.sensor = null;
    state.readings = [];
    showLogin();
  }

  function bind() {
    $("login-form").addEventListener("submit", login);
    $("logout-btn").addEventListener("click", logout);
    $("type-filter").addEventListener("change", renderReadings);
    $("only-warn").addEventListener("change", renderReadings);
    $("hist-sensor").addEventListener("change", (e) => { state.sensor = e.target.value; loadHistory(); });
    $("hist-table-toggle").addEventListener("change", renderHistory);
    $("thr-form").addEventListener("submit", saveThresholds);
    document.querySelectorAll(".seg button").forEach((b) => b.addEventListener("click", () => {
      document.querySelectorAll(".seg button").forEach((x) => x.classList.toggle("active", x === b));
      state.hours = Number(b.dataset.hours);
      loadHistory();
    }));
    document.addEventListener("visibilitychange", () => { if (!document.hidden && state.user) poll(); });
    let resizeTimer;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => { if (state.history && !$("hist-table-toggle").checked) renderHistory(); }, 150);
    });
  }

  async function start() {
    bind();
    try {
      await showApp(await Api.me());
    } catch (_) {
      showLogin();
    }
  }

  start();
})();
