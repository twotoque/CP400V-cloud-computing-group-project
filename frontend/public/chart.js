(function () {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";

  function el(name, attrs, parent) {
    const n = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, v);
    if (parent) parent.appendChild(n);
    return n;
  }

  function niceTicks(min, max, count) {
    if (min === max) { min -= 1; max += 1; }
    const span = max - min;
    const step0 = span / count;
    const mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) || 10 * mag;
    const ticks = [];
    for (let v = Math.floor(min / step) * step; v <= max + step * 0.001; v += step) ticks.push(+v.toFixed(6));
    if (ticks[ticks.length - 1] < max) ticks.push(+(ticks[ticks.length - 1] + step).toFixed(6));
    return ticks;
  }

  function fmtTime(d, spanHours) {
    if (spanHours <= 24) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return d.toLocaleDateString([], { month: "short", day: "numeric" });
  }

    function render(container, tooltip, opts) {
    container.textContent = "";
    tooltip.hidden = true;
    const pts = opts.points.map((p) => ({ t: new Date(p.t), v: p.value }));
    if (!pts.length) return;

    const W = Math.max(320, container.clientWidth);
    const H = 260;
    const M = { top: 12, right: 64, bottom: 28, left: 44 };
    const iw = W - M.left - M.right;
    const ih = H - M.top - M.bottom;

    const t0 = pts[0].t.getTime();
    const t1 = Math.max(pts[pts.length - 1].t.getTime(), t0 + 1);
    let lo = Math.min(...pts.map((p) => p.v));
    let hi = Math.max(...pts.map((p) => p.v));
    const thr = opts.threshold;
    if (thr) { lo = Math.min(lo, thr.min); hi = Math.max(hi, thr.max); }
    const yt = niceTicks(lo, hi, 5);
    const y0 = yt[0], y1 = yt[yt.length - 1];

    const x = (t) => M.left + ((t - t0) / (t1 - t0)) * iw;
    const y = (v) => M.top + ih - ((v - y0) / (y1 - y0)) * ih;

    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: "viz" }, container);

    for (const v of yt) {
      el("line", { x1: M.left, x2: M.left + iw, y1: y(v), y2: y(v), class: "grid" }, svg);
      const lab = el("text", { x: M.left - 6, y: y(v) + 4, class: "axis", "text-anchor": "end" }, svg);
      lab.textContent = v;
    }
    const nx = Math.max(2, Math.floor(iw / 110));
    for (let i = 0; i <= nx; i++) {
      const t = t0 + ((t1 - t0) * i) / nx;
      const lab = el("text", {
        x: x(t), y: H - 8, class: "axis",
        "text-anchor": i === 0 ? "start" : i === nx ? "end" : "middle",
      }, svg);
      lab.textContent = fmtTime(new Date(t), opts.hours);
    }

    if (thr) {
      for (const [key, v] of [["max", thr.max], ["min", thr.min]]) {
        el("line", { x1: M.left, x2: M.left + iw, y1: y(v), y2: y(v), class: "threshold" }, svg);
        const lab = el("text", { x: M.left + iw + 6, y: y(v) + 4, class: "axis" }, svg);
        lab.textContent = `${key} ${v}`;
      }
    }

    const d = pts.map((p, i) => `${i ? "L" : "M"}${x(p.t.getTime()).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
    el("path", { d, class: "series" }, svg);

    const cross = el("line", { y1: M.top, y2: M.top + ih, class: "crosshair", visibility: "hidden" }, svg);
    const dot = el("circle", { r: 4, class: "marker", visibility: "hidden" }, svg);
    const hit = el("rect", { x: M.left, y: M.top, width: iw, height: ih, fill: "transparent" }, svg);

    function show(evt) {
      const rect = svg.getBoundingClientRect();
      const px = ((evt.clientX - rect.left) / rect.width) * W;
      const tt = t0 + ((px - M.left) / iw) * (t1 - t0);
      let best = 0;
      for (let i = 1; i < pts.length; i++) {
        if (Math.abs(pts[i].t - tt) < Math.abs(pts[best].t - tt)) best = i;
      }
      const p = pts[best];
      const cx = x(p.t.getTime()), cy = y(p.v);
      cross.setAttribute("x1", cx); cross.setAttribute("x2", cx); cross.setAttribute("visibility", "visible");
      dot.setAttribute("cx", cx); dot.setAttribute("cy", cy); dot.setAttribute("visibility", "visible");
      tooltip.textContent = "";
      const strong = document.createElement("strong");
      strong.textContent = `${p.v} ${opts.unit}`;
      const when = document.createElement("div");
      when.textContent = p.t.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
      tooltip.append(strong, when);
      tooltip.hidden = false;
      const scale = rect.width / W;
      const left = container.offsetLeft + cx * scale;
      tooltip.style.left = `${Math.min(left + 12, container.offsetLeft + rect.width - tooltip.offsetWidth)}px`;
      tooltip.style.top = `${container.offsetTop + cy * scale - tooltip.offsetHeight - 10}px`;
    }
    function hide() {
      cross.setAttribute("visibility", "hidden");
      dot.setAttribute("visibility", "hidden");
      tooltip.hidden = true;
    }
    hit.addEventListener("pointermove", show);
    hit.addEventListener("pointerleave", hide);
  }

  window.LineChart = { render };
})();
