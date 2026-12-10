/* BASCOM Student CRM — Reports: seven charts computed live from the CRM's data.
   Charts are plain SVG (no library). Every chart has a hover tooltip, keyboard focus,
   a table view, and PNG / CSV download. Colors: validated categorical slots 1–4. */
(function () {
  "use strict";
  const C = window.CRM;
  const { esc, $, $$ } = C;

  // ---------- tokens ----------
  const COL = { blue: "#2a78d6", orange: "#eb6834", aqua: "#1baf7a", yellow: "#eda100" };
  const INK = { primary: "#18212e", secondary: "#5d6b7e", muted: "#898781", grid: "#e9ecf1", axis: "#c3c9d3" };
  const SURF = "#ffffff";
  const FONT = 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif';
  const onFill = (hex) => (hex === COL.yellow ? "#0b0b0b" : "#ffffff");

  // ---------- term helpers ----------
  const SORD = { S1: 1, S2: 2, Sm: 3, F1: 4, F2: 5 };
  const SEAS = ["S1", "S2", "Sm", "F1", "F2"];
  const codeOf = (o) => `${SEAS.find((k) => SORD[k] === o % 10)} ${String(Math.floor(o / 10)).slice(-2)}`;
  const nextOrder = (o) => { const y = Math.floor(o / 10), s = o % 10; return s === 5 ? (y + 1) * 10 + 1 : y * 10 + s + 1; };
  const GSORD = { spring: 1, summer: 2, fall: 3 };
  const gradKey = (t) => { const m = String(t || "").match(/(spring|summer|fall)\s+(\d{4})/i); return m ? Number(m[2]) * 10 + GSORD[m[1].toLowerCase()] : null; };
  const gradName = (k) => `${["", "Spring", "Summer", "Fall"][k % 10]} ${Math.floor(k / 10)}`;

  // ---------- tooltip ----------
  let tip;
  function tooltip() {
    if (tip) return tip;
    tip = document.createElement("div");
    tip.className = "rtip";
    tip.setAttribute("role", "status");
    document.body.appendChild(tip);
    return tip;
  }
  // rows: [{color, label, value}] — built with textContent (labels are data)
  function showTip(evt, title, rows, foot) {
    const t = tooltip();
    t.textContent = "";
    const h = document.createElement("div"); h.className = "rtip-title"; h.textContent = title; t.appendChild(h);
    for (const r of rows) {
      const row = document.createElement("div"); row.className = "rtip-row";
      const key = document.createElement("span"); key.className = "rtip-key"; key.style.background = r.color || "transparent"; row.appendChild(key);
      const val = document.createElement("strong"); val.textContent = r.value; row.appendChild(val);
      const lab = document.createElement("span"); lab.textContent = r.label; row.appendChild(lab);
      t.appendChild(row);
    }
    if (foot) { const f = document.createElement("div"); f.className = "rtip-foot"; f.textContent = foot; t.appendChild(f); }
    t.style.display = "block";
    let x, y;
    if (evt && evt.clientX != null && evt.type !== "focus") { x = evt.clientX; y = evt.clientY; }
    else { const b = evt.target.getBoundingClientRect(); x = b.left + b.width / 2; y = b.top; }
    const w = t.offsetWidth, hgt = t.offsetHeight;
    t.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, x + 14)) + "px";
    t.style.top = Math.max(8, y - hgt - 12) + "px";
  }
  const hideTip = () => { if (tip) tip.style.display = "none"; };

  // ---------- geometry ----------
  function niceTicks(max, count = 4) {
    if (!(max > 0)) return [0, 1];
    const rough = max / count, mag = Math.pow(10, Math.floor(Math.log10(rough)));
    const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= rough);
    const top = Math.ceil(max / step) * step;
    const out = [];
    for (let v = 0; v <= top + 1e-9; v += step) out.push(Math.round(v));
    return out;
  }
  const fmt = (n) => Number(n).toLocaleString();
  function topRounded(x, y, w, h, r = 4) {
    r = Math.min(r, h, w / 2);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }
  function rightRounded(x, y, w, h, r = 4) {
    r = Math.min(r, w, h / 2);
    return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
  }
  const textW = (s, px = 11) => String(s).length * px * 0.58;
  const svgText = (x, y, s, { anchor = "middle", size = 11, fill = INK.secondary, weight = 400, cls = "" } = {}) =>
    `<text x="${x}" y="${y}" text-anchor="${anchor}" font-size="${size}" font-weight="${weight}" fill="${fill}" font-family='${FONT}' class="${cls}">${esc(s)}</text>`;

  // ---------- column chart (stacked and/or grouped) ----------
  // cfg: { cats:[{key,label,sub}], groups:[[series...]...], val(catKey, seriesKey), height, onClick(cat), totals:true, tipFoot(cat) }
  function columns(el, cfg) {
    const W = Math.max(300, el.clientWidth || 600), H = cfg.height || 260;
    const m = { t: 20, r: 10, b: 42, l: 42 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const n = cfg.cats.length, band = pw / Math.max(1, n), nG = cfg.groups.length;
    const barW = Math.max(4, Math.min(24, (band * 0.72 - (nG - 1) * 2) / nG));
    const groupW = nG * barW + (nG - 1) * 2;
    const stackSum = (c, g) => g.reduce((a, s) => a + (cfg.val(c.key, s.key) || 0), 0);
    const max = Math.max(0, ...cfg.cats.flatMap((c) => cfg.groups.map((g) => stackSum(c, g))));
    const ticks = niceTicks(max), top = ticks[ticks.length - 1] || 1;
    const yOf = (v) => m.t + ph - (v / top) * ph;
    let out = "";
    for (const t of ticks) out += `<line x1="${m.l}" x2="${W - m.r}" y1="${yOf(t)}" y2="${yOf(t)}" stroke="${t === 0 ? INK.axis : INK.grid}" stroke-width="1"/>` + svgText(m.l - 6, yOf(t) + 4, fmt(t), { anchor: "end", fill: INK.muted, cls: "tnum" });
    const every = band < 30 ? Math.ceil(30 / band) : 1;
    cfg.cats.forEach((c, i) => {
      const gx = m.l + i * band + (band - groupW) / 2;
      cfg.groups.forEach((g, gi) => {
        const x = gx + gi * (barW + 2);
        let acc = 0;
        const segs = g.map((s) => ({ s, v: cfg.val(c.key, s.key) || 0 })).filter((x) => x.v > 0);
        segs.forEach((seg, si) => {
          const y0 = yOf(acc), y1 = yOf(acc + seg.v);
          const gapBelow = si > 0 ? 2 : 0;
          const h = Math.max(0, y0 - y1 - gapBelow);
          if (h > 0) out += si === segs.length - 1 ? `<path d="${topRounded(x, y1, barW, h)}" fill="${seg.s.color}"/>` : `<rect x="${x}" y="${y1}" width="${barW}" height="${h}" fill="${seg.s.color}"/>`;
          acc += seg.v;
        });
        if (cfg.totals !== false && acc > 0 && (nG === 1 || band >= 40)) out += svgText(x + barW / 2, yOf(acc) - 5, fmt(acc), { fill: INK.secondary, size: 11, weight: 600, cls: "tnum" });
      });
      if (i % every === 0) {
        out += svgText(m.l + i * band + band / 2, H - m.b + 16, c.label, { fill: INK.secondary });
        if (c.sub) out += svgText(m.l + i * band + band / 2, H - m.b + 30, c.sub, { fill: INK.muted });
      }
      out += `<rect class="hit" data-i="${i}" x="${m.l + i * band}" y="${m.t}" width="${band}" height="${ph + 2}" fill="transparent" tabindex="0" role="button" aria-label="${esc(c.label + " " + (c.sub || ""))}"/>`;
    });
    el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(cfg.aria || "")}">${out}</svg>`;
    const series = cfg.groups.flat();
    $$(".hit", el).forEach((r) => {
      const c = cfg.cats[+r.dataset.i];
      const show = (e) => { r.setAttribute("fill", "rgba(42,120,214,0.06)"); showTip(e, `${c.label}${c.sub ? " " + c.sub : ""}`, series.map((s) => ({ color: s.color, label: s.label, value: fmt(cfg.val(c.key, s.key) || 0) })), cfg.tipFoot?.(c)); };
      const hide = () => { r.setAttribute("fill", "transparent"); hideTip(); };
      r.addEventListener("pointermove", show); r.addEventListener("pointerleave", hide);
      r.addEventListener("focus", show); r.addEventListener("blur", hide);
      if (cfg.onClick) { r.style.cursor = "pointer"; r.addEventListener("click", () => { hideTip(); cfg.onClick(c); }); r.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); hideTip(); cfg.onClick(c); } }); }
    });
  }

  // ---------- horizontal stacked bars ----------
  // cfg: { rows:[{key,label}], series:[...], val(rowKey, seriesKey), onClick(row, series), totalLabel(row,total) }
  function hbars(el, cfg) {
    const W = Math.max(300, el.clientWidth || 600);
    const labelW = Math.min(190, Math.max(70, ...cfg.rows.map((r) => textW(r.label, 12) + 14)));
    const rowH = 34, barH = 18;
    const m = { t: 6, r: 74, b: 26, l: labelW };
    const H = m.t + cfg.rows.length * rowH + m.b;
    const pw = W - m.l - m.r;
    const totals = cfg.rows.map((r) => cfg.series.reduce((a, s) => a + (cfg.val(r.key, s.key) || 0), 0));
    const ticks = niceTicks(Math.max(0, ...totals)), top = ticks[ticks.length - 1] || 1;
    const xOf = (v) => m.l + (v / top) * pw;
    let out = "";
    for (const t of ticks) out += `<line x1="${xOf(t)}" x2="${xOf(t)}" y1="${m.t}" y2="${H - m.b}" stroke="${t === 0 ? INK.axis : INK.grid}"/>` + svgText(xOf(t), H - m.b + 16, fmt(t), { fill: INK.muted, cls: "tnum" });
    cfg.rows.forEach((r, i) => {
      const y = m.t + i * rowH + (rowH - barH) / 2;
      out += svgText(m.l - 10, y + barH / 2 + 4, r.label, { anchor: "end", fill: INK.primary, size: 12 });
      const segs = cfg.series.map((s) => ({ s, v: cfg.val(r.key, s.key) || 0 })).filter((x) => x.v > 0);
      let acc = 0;
      segs.forEach((seg, si) => {
        const x0 = xOf(acc) + (si > 0 ? 2 : 0), x1 = xOf(acc + seg.v);
        const w = Math.max(0, x1 - x0);
        if (w > 0) {
          out += si === segs.length - 1 ? `<path d="${rightRounded(x0, y, w, barH)}" fill="${seg.s.color}"/>` : `<rect x="${x0}" y="${y}" width="${w}" height="${barH}" fill="${seg.s.color}"/>`;
          if (w >= textW(fmt(seg.v)) + 12) out += svgText(x0 + 6, y + barH / 2 + 4, fmt(seg.v), { anchor: "start", fill: onFill(seg.s.color), weight: 600, cls: "tnum" });
          out += `<rect class="hit" data-r="${i}" data-s="${esc(seg.s.key)}" x="${x0 - 1}" y="${y - 6}" width="${w + 2}" height="${barH + 12}" fill="transparent" tabindex="0" role="button" aria-label="${esc(`${r.label}, ${seg.s.label}: ${seg.v}`)}"/>`;
        }
        acc += seg.v;
      });
      out += svgText(xOf(acc) + 8, y + barH / 2 + 4, cfg.totalLabel ? cfg.totalLabel(r, acc) : fmt(acc), { anchor: "start", fill: INK.secondary, weight: 600, cls: "tnum" });
    });
    el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(cfg.aria || "")}">${out}</svg>`;
    $$(".hit", el).forEach((h) => {
      const r = cfg.rows[+h.dataset.r], s = cfg.series.find((x) => x.key === h.dataset.s);
      const total = cfg.series.reduce((a, x) => a + (cfg.val(r.key, x.key) || 0), 0);
      const show = (e) => showTip(e, r.label, cfg.series.map((x) => ({ color: x.color, label: x.label, value: fmt(cfg.val(r.key, x.key) || 0) })), `Total ${fmt(total)}${cfg.onClick ? " · click to see these students" : ""}`);
      h.addEventListener("pointermove", show); h.addEventListener("pointerleave", hideTip);
      h.addEventListener("focus", show); h.addEventListener("blur", hideTip);
      if (cfg.onClick && cfg.canClick?.(r, s) !== false) {
        h.style.cursor = "pointer";
        h.addEventListener("click", () => { hideTip(); cfg.onClick(r, s); });
        h.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); hideTip(); cfg.onClick(r, s); } });
      }
    });
  }

  // ---------- line chart with crosshair ----------
  // cfg: { points:[{key,label}], series:[...], val(i, seriesKey), height }
  function lines(el, cfg) {
    const W = Math.max(300, el.clientWidth || 600), H = cfg.height || 240;
    const m = { t: 18, r: 110, b: 34, l: 42 };
    const pw = W - m.l - m.r, ph = H - m.t - m.b;
    const n = cfg.points.length;
    const vals = cfg.series.flatMap((s) => cfg.points.map((_, i) => cfg.val(i, s.key) || 0));
    const ticks = niceTicks(Math.max(0, ...vals)), top = ticks[ticks.length - 1] || 1;
    const xOf = (i) => (n === 1 ? m.l + pw / 2 : m.l + (i / (n - 1)) * pw);
    const yOf = (v) => m.t + ph - (v / top) * ph;
    let out = "";
    for (const t of ticks) out += `<line x1="${m.l}" x2="${m.l + pw}" y1="${yOf(t)}" y2="${yOf(t)}" stroke="${t === 0 ? INK.axis : INK.grid}"/>` + svgText(m.l - 6, yOf(t) + 4, fmt(t), { anchor: "end", fill: INK.muted, cls: "tnum" });
    const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(pw / 70))));
    cfg.points.forEach((p, i) => { if (i % every === 0 || i === n - 1) out += svgText(xOf(i), H - m.b + 18, p.label, { fill: INK.muted }); });
    const ends = [];
    for (const s of cfg.series) {
      const pts = cfg.points.map((_, i) => [xOf(i), yOf(cfg.val(i, s.key) || 0)]);
      if (n > 1) out += `<path d="M${pts.map((p) => p.join(",")).join("L")}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
      const last = pts[pts.length - 1];
      out += `<circle cx="${last[0]}" cy="${last[1]}" r="4.5" fill="${s.color}" stroke="${SURF}" stroke-width="2"/>`;
      if (n === 1) pts.slice(0, -1).forEach((p) => (out += `<circle cx="${p[0]}" cy="${p[1]}" r="4.5" fill="${s.color}" stroke="${SURF}" stroke-width="2"/>`));
      ends.push({ s, y: last[1], v: cfg.val(n - 1, s.key) || 0 });
    }
    // end labels; push apart only if they would overlap (with a leader line)
    ends.sort((a, b) => a.y - b.y);
    for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 14) ends[i].ly = (ends[i - 1].ly ?? ends[i - 1].y) + 14;
    for (const e of ends) {
      const ly = e.ly ?? e.y, x = xOf(n - 1) + 10;
      if (e.ly != null) out += `<line x1="${xOf(n - 1) + 5}" y1="${e.y}" x2="${x - 2}" y2="${ly}" stroke="${INK.axis}"/>`;
      out += svgText(x, ly + 4, `${fmt(e.v)} ${e.s.label}`, { anchor: "start", fill: INK.secondary, weight: 600 });
    }
    out += `<line class="xhair" x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}" stroke="${INK.axis}" visibility="hidden"/>`;
    out += `<rect class="hitarea" x="${m.l - 10}" y="${m.t}" width="${pw + 20}" height="${ph}" fill="transparent" tabindex="0" aria-label="${esc(cfg.aria || "")}"/>`;
    el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(cfg.aria || "")}">${out}</svg>`;
    const svg = $("svg", el), area = $(".hitarea", el), xh = $(".xhair", el);
    let focusIdx = n - 1;
    const at = (i, e) => {
      i = Math.max(0, Math.min(n - 1, i)); focusIdx = i;
      xh.setAttribute("x1", xOf(i)); xh.setAttribute("x2", xOf(i)); xh.setAttribute("visibility", "visible");
      showTip(e, cfg.points[i].label, cfg.series.map((s) => ({ color: s.color, label: s.label, value: fmt(cfg.val(i, s.key) || 0) })));
    };
    area.addEventListener("pointermove", (e) => {
      const b = svg.getBoundingClientRect(), x = e.clientX - b.left;
      at(n === 1 ? 0 : Math.round(((x - m.l) / pw) * (n - 1)), e);
    });
    area.addEventListener("pointerleave", () => { xh.setAttribute("visibility", "hidden"); hideTip(); });
    area.addEventListener("focus", (e) => at(focusIdx, e));
    area.addEventListener("blur", () => { xh.setAttribute("visibility", "hidden"); hideTip(); });
    area.addEventListener("keydown", (e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); at(focusIdx + (e.key === "ArrowRight" ? 1 : -1), { target: area }); } });
  }

  // ---------- card scaffold: title, legend, chart, note, table, downloads ----------
  function legendHtml(series, kind = "rect") {
    if (series.length < 2) return "";
    return `<div class="rlegend">${series.map((s) => `<span>${kind === "line" ? `<i class="lk" style="background:${s.color}"></i>` : `<i style="background:${s.color}"></i>`}${esc(s.label)}</span>`).join("")}</div>`;
  }
  function card(id, title, subtitle, { wide = false } = {}) {
    return `<div class="panel rcard ${wide ? "wide" : ""}" id="${id}">
      <div class="rhead"><div><h2>${esc(title)}</h2><div class="fine">${subtitle}</div></div>
        <div class="inline rtools"><button class="btn sm" data-png="${id}" title="Download chart as an image">PNG</button><button class="btn sm" data-csv="${id}" title="Download the numbers">CSV</button></div></div>
      <div class="rleg"></div><div class="rchart"></div><div class="rnote fine"></div>
      <details class="rtable"><summary class="fine">Show as table</summary><div class="table-wrap"></div></details>
    </div>`;
  }
  const tables = {}; // id -> {title, head, rows, series}
  function fill(id, { series, kind, draw, head, rows, note, title }) {
    const box = document.getElementById(id);
    if (!box) return;
    $(".rleg", box).innerHTML = legendHtml(series, kind);
    draw($(".rchart", box));
    $(".rnote", box).innerHTML = note || "";
    $(".rtable .table-wrap", box).innerHTML = `<table class="small-table"><thead><tr>${head.map((h, i) => `<th class="${i ? "num" : ""}">${esc(h)}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td class="${i ? "num" : ""}">${esc(typeof c === "number" ? fmt(c) : c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    tables[id] = { title, head, rows, series };
  }
  function downloadCsv(id) {
    const t = tables[id]; if (!t) return;
    const q = (x) => `"${String(x ?? "").replace(/"/g, '""')}"`;
    C.download(new Blob([[t.head, ...t.rows].map((r) => r.map(q).join(",")).join("\r\n")], { type: "text/csv" }), `bascom-${id}-${C.today()}.csv`);
    C.logExport(`Report CSV: ${t.title}`);
  }
  function downloadPng(id) {
    const t = tables[id], svg = $(`#${id} .rchart svg`);
    if (!svg || !t) return;
    const W = +svg.getAttribute("width"), H = +svg.getAttribute("height");
    const head = 34 + (t.series.length > 1 ? 22 : 0);
    let legend = "", lx = 12;
    if (t.series.length > 1) for (const s of t.series) { legend += `<rect x="${lx}" y="${34}" width="10" height="10" rx="2" fill="${s.color}"/>` + svgText(lx + 15, 43, s.label, { anchor: "start", fill: INK.secondary }); lx += 30 + textW(s.label); }
    const clone = svg.cloneNode(true);
    clone.querySelectorAll(".hit, .hitarea, .xhair").forEach((n) => n.remove());
    const ser = new XMLSerializer();
    const inner = [...clone.childNodes].map((n) => ser.serializeToString(n)).join("");
    const src = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H + head}"><rect width="100%" height="100%" fill="#fff"/>${svgText(12, 22, t.title, { anchor: "start", fill: INK.primary, size: 15, weight: 700 })}${legend}<g transform="translate(0,${head})">${inner}</g></svg>`;
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement("canvas"); cv.width = W * 2; cv.height = (H + head) * 2;
      const ctx = cv.getContext("2d"); ctx.scale(2, 2); ctx.drawImage(img, 0, 0);
      cv.toBlob((b) => { C.download(b, `bascom-${id}-${C.today()}.png`); C.logExport(`Report image: ${t.title}`); }, "image/png");
    };
    img.onerror = () => C.toast("Couldn't create the image. Try the CSV download instead.", true);
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(src);
  }

  // ---------- data ----------
  function filtered(f) { return C.students().filter((s) => !f.conc || (s.concentration || "Not recorded") === f.conc); }
  const active = (list) => list.filter((s) => s.status === "Active");

  // 1. Graduates by semester
  function chartGrads(id, f, height) {
    const list = filtered(f);
    const S = [
      { key: "alumni", label: "Alumni (graduated)", color: COL.blue },
      { key: "sub", label: "Expected: submitted or accepted for Program Completion", color: COL.aqua },
      { key: "not", label: "Expected: not yet submitted", color: COL.orange },
    ];
    const by = {};
    for (const s of list) {
      const k = gradKey(s.gradTerm);
      if (!k || k > 20363) continue;
      let key = null;
      if (s.status === "Graduated") key = "alumni";
      else if (s.status === "Active") key = C.completion(s) !== "Not submitted" ? "sub" : "not";
      if (!key) continue;
      (by[k] = by[k] || { alumni: 0, sub: 0, not: 0 })[key]++;
    }
    const keys = Object.keys(by).map(Number);
    const now = new Date(), curGrad = now.getFullYear() * 10 + (now.getMonth() <= 4 ? 1 : 3);
    const lo = Math.min(20243, ...keys), hi = Math.min(20363, Math.max(curGrad + 10, ...keys));
    const cats = [];
    for (let k = lo; k <= hi; k = k % 10 === 1 ? k + 2 : k + 8) {
      cats.push(k);
      if (k % 10 === 1 && by[k + 1]) cats.push(k + 1); // a Summer that has graduates
    }
    const catObjs = cats.map((k) => ({ key: k, label: ["", "Spring", "Summer", "Fall"][k % 10], sub: String(Math.floor(k / 10)) }));
    const val = (k, sk) => by[k]?.[sk] || 0;
    const totalAlumni = list.filter((s) => s.status === "Graduated").length;
    const expected = keys.filter((k) => k >= curGrad).reduce((a, k) => a + by[k].sub + by[k].not, 0);
    fill(id, {
      title: "Graduates by semester", series: S,
      draw: (el) => columns(el, { cats: catObjs, groups: [S], val, height, aria: "Graduates by semester",
        onClick: (c) => C.goStudents({ status: by[c.key]?.alumni && !by[c.key]?.sub && !by[c.key]?.not ? "Graduated" : "", req: "grad:" + gradName(c.key) }),
        tipFoot: () => "Click to see these students" }),
      head: ["Semester", ...S.map((s) => s.label), "Total"],
      rows: cats.map((k) => [gradName(k), val(k, "alumni"), val(k, "sub"), val(k, "not"), val(k, "alumni") + val(k, "sub") + val(k, "not")]),
      note: `${fmt(totalAlumni)} alumni on record · ${fmt(expected)} students expected to graduate from ${gradName(curGrad)} on. Students only count here once they have a graduation semester.`,
    });
  }

  // 2. Where active students are in the program
  function chartProgress(id, f, height) {
    const act = active(filtered(f));
    const BINS = [["0-2", "0–2"], ["3-5", "3–5"], ["6-8", "6–8"], ["9-10", "9–10"], ["11-11", "All 11"]];
    const counts = Object.fromEntries(BINS.map(([k]) => [k, 0]));
    for (const s of act) { const d = C.metrics(s).done; const b = BINS.find(([k]) => { const [lo, hi] = k.split("-").map(Number); return d >= lo && d <= hi; }); counts[b[0]]++; }
    const S = [{ key: "n", label: "Active students", color: COL.blue }];
    fill(id, {
      title: "Where active students are in the program", series: S,
      draw: (el) => columns(el, { cats: BINS.map(([k, l]) => ({ key: k, label: l, sub: "courses" })), groups: [S], val: (k) => counts[k], height, aria: "Active students by MHSM courses completed",
        onClick: (c) => C.goStudents({ status: "Active", req: "done:" + c.key }), tipFoot: () => "Click to see these students" }),
      head: ["MHSM courses complete", "Active students"],
      rows: BINS.map(([k, l]) => [l, counts[k]]),
      note: `${fmt(act.length)} active students. Counts the 11 MHSM program courses marked Complete.`,
    });
  }

  // 3. Seat demand by term
  function chartSeats(id, f) {
    const act = active(filtered(f));
    const cur = C.currentTermOrder();
    const terms = []; let o = cur; for (let i = 0; i < 5; i++) { terms.push(o); o = nextOrder(o); }
    const sched = {}, sugg = {}, seats = {};
    for (const t of terms) { sched[t] = 0; sugg[t] = 0; seats[t] = 0; }
    for (const s of act) {
      for (const c of C.COURSES) { const t = C.parseTerm(s.courses?.[c.code])?.order; if (t in sched) sched[t]++; }
      if (f.suggested) { const pt = C.planTerms(s); for (const c of C.COURSES) { if (C.courseState(s.courses?.[c.code])) continue; const t = pt[c.code]; if (t && t.start in sugg) sugg[t.start]++; } }
    }
    for (const x of C.state.db.sections || []) { const t = C.parseTerm(x.term)?.order; if (t in seats) seats[t] += Number(x.cap) || 0; }
    const need = [{ key: "sched", label: "Seats needed: scheduled", color: COL.blue }, ...(f.suggested ? [{ key: "sugg", label: "Seats needed: study plans", color: COL.aqua }] : [])];
    const have = [{ key: "seats", label: "Seats planned (Sections)", color: COL.orange }];
    const val = (t, k) => ({ sched, sugg, seats }[k][t] || 0);
    const short = terms.filter((t) => seats[t] < sched[t] + (f.suggested ? sugg[t] : 0));
    fill(id, {
      title: "Seat demand by term", series: [...need, ...have],
      draw: (el) => columns(el, { cats: terms.map((t) => { const [lab, yr] = C.termLabel(codeOf(t)).split(/ (?=\d{4}$)/); return { key: t, label: lab, sub: yr + (t === cur ? " (now)" : "") }; }),
        groups: [need, have], val, height: 270, aria: "Seats needed versus seats planned by term",
        onClick: (c) => { C.ssSet("bascom.secTerm", c.key); location.hash = "#/planning/sections"; },
        tipFoot: (c) => { const n = sched[c.key] + (f.suggested ? sugg[c.key] : 0), g = seats[c.key] - n; return `${g < 0 ? `${fmt(-g)} seats short` : `${fmt(g)} seats open`} · click to plan sections`; } }),
      head: ["Term", "Scheduled", ...(f.suggested ? ["On study plans"] : []), "Seats planned", "Seats vs need"],
      rows: terms.map((t) => { const n = sched[t] + (f.suggested ? sugg[t] : 0); return [C.termLabel(codeOf(t)), sched[t], ...(f.suggested ? [sugg[t]] : []), seats[t], seats[t] - n]; }),
      note: (short.length ? `<span class="err">Short of seats: ${short.map((t) => esc(C.termLabel(codeOf(t)))).join(", ")}.</span> ` : "No term is short of seats. ") +
        `Seat demand counts one seat per student per course.${f.conc ? " Seats planned are for the whole program, not just this concentration." : ""}${f.suggested ? " Study-plan seats count MHSM courses on students' study plans that aren't already scheduled." : ""}`,
    });
  }

  // 4. Requirements still open
  function chartReqs(id, f) {
    const act = active(filtered(f));
    const S = [
      { key: "Needed", label: "Needed", color: COL.blue }, { key: "In progress", label: "In progress", color: COL.orange },
      { key: "Sent", label: "Sent", color: COL.aqua }, { key: "Not recorded", label: "Not recorded", color: COL.yellow },
      { key: "Received", label: "Transcript received, evaluation pending or not confirmed", color: "#8a63d2" },
    ];
    const ROWS = [{ key: "lower44", label: "Lower 44", tab: "lower44" }, { key: "genEd", label: "Core (Gen Ed)", tab: "core" }, { key: "transcripts", label: "Transcript evaluation" }];
    const counts = {};
    for (const r of ROWS) {
      counts[r.key] = Object.fromEntries(S.map((s) => [s.key, 0]));
      for (const s of act) {
        const v = s[r.key] || "";
        if (r.key === "transcripts") {
          if (v === "Evaluated") continue;
          const k = !v ? "Not recorded" : v === "Received – evaluation pending" || v === "Complete" ? "Received" : S.some((x) => x.key === v) ? v : "Needed";
          counts[r.key][k]++; continue;
        }
        if (v === "Complete") continue;
        const k = !v ? "Not recorded" : S.some((x) => x.key === v) ? v : "Needed";
        counts[r.key][k]++;
      }
    }
    const val = (rk, sk) => counts[rk][sk];
    fill(id, {
      title: "Requirements still open", series: S,
      draw: (el) => hbars(el, { rows: ROWS, series: S, val, aria: "Open requirements among active students",
        totalLabel: (r, t) => `${fmt(t)} of ${fmt(act.length)}`,
        onClick: (r, s) => {
          if (r.tab) { C.ssSet("bascom.reqFilter." + r.tab, { status: "Active", q: "", only: false, val: s.key === "Not recorded" ? "blank" : s.key }); location.hash = "#/requirements/" + r.tab; }
          else C.goStudents({ status: "Active", req: "transcripts" });
        } }),
      head: ["Requirement", ...S.map((s) => s.label), "Not complete", "Active students"],
      rows: ROWS.map((r) => { const t = S.reduce((a, s) => a + counts[r.key][s.key], 0); return [r.label, ...S.map((s) => counts[r.key][s.key]), t, act.length]; }),
      note: "Active students only. Click a segment to open those students.",
    });
  }

  // 5. Students by concentration
  function chartConc(id, f) {
    const list = C.students();
    const S = [{ key: "Active", label: "Active students", color: COL.blue }, { key: "Graduated", label: "Alumni", color: COL.orange }];
    const by = {};
    for (const s of list) {
      if (s.status !== "Active" && s.status !== "Graduated") continue;
      const c = s.concentration || "Not recorded";
      (by[c] = by[c] || { Active: 0, Graduated: 0 })[s.status]++;
    }
    let rows = Object.entries(by).filter(([c]) => c !== "Not recorded").sort((a, b) => b[1].Active + b[1].Graduated - (a[1].Active + a[1].Graduated) || a[0].localeCompare(b[0]));
    const TOP = 10;
    const other = rows.slice(TOP).reduce((a, [, v]) => ({ Active: a.Active + v.Active, Graduated: a.Graduated + v.Graduated }), { Active: 0, Graduated: 0 });
    const otherN = rows.length - TOP;
    rows = rows.slice(0, TOP);
    if (otherN > 0) rows.push([`Other (${otherN} more)`, other]);
    if (by["Not recorded"]) rows.push(["Not recorded", by["Not recorded"]]);
    const R = rows.map(([c]) => ({ key: c, label: c }));
    const data = Object.fromEntries(rows);
    fill(id, {
      title: "Students by concentration", series: S,
      draw: (el) => hbars(el, { rows: R, series: S, val: (rk, sk) => data[rk][sk], aria: "Active students and alumni by concentration",
        canClick: (r) => !/^Other \(|^Not recorded$/.test(r.key),
        onClick: (r, s) => C.goStudents({ status: s.key, conc: r.key }) }),
      head: ["Concentration", "Active students", "Alumni", "Total"],
      rows: [...Object.entries(by)].sort((a, b) => a[0].localeCompare(b[0])).map(([c, v]) => [c, v.Active, v.Graduated, v.Active + v.Graduated]),
      note: `Top ${TOP} concentrations by size; the rest are grouped as Other (all are listed in the table).${f.conc ? " The concentration filter doesn't apply to this chart." : ""}`,
    });
  }

  // 6. Program size over time (from daily snapshots)
  let metricsCache = { at: 0, data: null };
  async function metrics() {
    if (metricsCache.data && Date.now() - metricsCache.at < 5 * 60 * 1000) return metricsCache.data;
    try { metricsCache = { at: Date.now(), data: await C.api("metrics") }; } catch { metricsCache = { at: Date.now(), data: {} }; }
    return metricsCache.data;
  }
  async function chartTrend(id, f) {
    const m = await metrics();
    const dates = Object.keys(m).sort();
    const S = [{ key: "active", label: "Active students", color: COL.blue }, { key: "alumni", label: "Alumni", color: COL.orange }];
    const get = (d, k) => (f.conc ? m[d]?.byConc?.[f.conc]?.[k] || 0 : m[d]?.[k] || 0);
    if (!dates.length) {
      const box = document.getElementById(id);
      if (box) { $(".rchart", box).innerHTML = `<p class="muted">Tracking starts the first time the CRM is opened with student data. Check back tomorrow.</p>`; tables[id] = { title: "Program size over time", head: ["Date"], rows: [], series: S }; }
      return;
    }
    const pts = dates.map((d) => ({ key: d, label: new Date(d + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" }) }));
    const first = dates[0], last = dates[dates.length - 1];
    const delta = (k) => { const a = get(first, k), b = get(last, k), d = b - a; return `${fmt(a)} → ${fmt(b)} (${d > 0 ? "+" : d < 0 ? "−" : "±"}${fmt(Math.abs(d))})`; };
    fill(id, {
      title: "Program size over time", series: S, kind: "line",
      draw: (el) => lines(el, { points: pts, series: S, val: (i, k) => get(dates[i], k), aria: "Active students and alumni over time" }),
      head: ["Date", "Active students", "Alumni", "Inactive"],
      rows: dates.map((d) => [d, get(d, "active"), get(d, "alumni"), get(d, "inactive")]),
      note: dates.length === 1
        ? `Tracking started ${esc(C.fmtDate(first))}. A new point is added each day the CRM is used, so the trend line builds up from here.`
        : `Since ${esc(C.fmtDate(first))}: active students ${delta("active")} · alumni ${delta("alumni")}. One point per day the CRM was used.`,
    });
  }

  // 7. Advising activity per month
  function staffNames() {
    const n = new Set((C.state.directory || []).map((u) => u.name));
    for (const s of C.students()) { (s.activity || []).forEach((a) => a.by && n.add(a.by)); (s.tasks || []).forEach((t) => { (t.notes || []).forEach((x) => x.by && n.add(x.by)); if (t.doneBy) n.add(t.doneBy); }); }
    return [...n].sort();
  }
  function chartAdvising(id, f) {
    const now = new Date();
    const months = []; for (let i = 11; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`); }
    const logged = Object.fromEntries(months.map((k) => [k, 0])), done = Object.fromEntries(months.map((k) => [k, 0]));
    const mine = (name) => !f.staff || name === f.staff;
    for (const s of filtered(f)) {
      for (const a of s.activity || []) { const k = String(a.date || "").slice(0, 7); if (k in logged && mine(a.by)) logged[k]++; }
      for (const t of s.tasks || []) {
        for (const n of t.notes || []) { const k = String(n.at || "").slice(0, 7); if (k in logged && mine(n.by)) logged[k]++; }
        if (t.done && t.doneAt) { const k = t.doneAt.slice(0, 7); if (k in done && mine(t.doneBy || t.by)) done[k]++; }
      }
    }
    const S1 = [{ key: "logged", label: "Notes & activity logged", color: COL.blue }], S2 = [{ key: "done", label: "Follow-ups completed", color: COL.orange }];
    const lab = (k) => new Date(k + "-15T12:00:00").toLocaleDateString(undefined, { month: "short" });
    const tot = (o) => Object.values(o).reduce((a, b) => a + b, 0);
    fill(id, {
      title: `Advising activity${f.staff ? ` — ${f.staff}` : ""}`, series: [...S1, ...S2],
      draw: (el) => columns(el, { cats: months.map((k) => ({ key: k, label: lab(k), sub: k.slice(0, 4) })), groups: [S1, S2], val: (k, sk) => (sk === "logged" ? logged[k] : done[k]) || 0, height: 250, aria: "Advising activity per month" }),
      head: ["Month", "Notes & activity logged", "Follow-ups completed"],
      rows: months.map((k) => [k, logged[k], done[k]]),
      note: `Last 12 months${f.staff ? ` for ${esc(f.staff)}` : " for all staff"}: ${fmt(tot(logged))} notes and activity entries, ${fmt(tot(done))} follow-ups completed. "Logged" counts activity-log entries plus notes on follow-ups.`,
    });
  }

  // ---------- Reports page ----------
  C.routes.reports = (v) => {
    const f = C.ssGet("bascom.reportFilter", { conc: "", staff: "", suggested: true });
    const concs = [...new Set(C.students().map((s) => s.concentration || "Not recorded"))].sort();
    if (f.conc && !concs.includes(f.conc)) f.conc = "";
    v.innerHTML = `
      <div class="page-head"><div><h1>Reports</h1><div class="muted">Live charts built from the CRM's current data. They update as student records change. Click a bar to see the students behind it.</div></div></div>
      <div class="tabs"><a href="#/reports" class="active">Charts</a><a href="#/outcomes">Outcomes</a><a href="#/review">Program review</a><a href="#/metrics">Metric definitions</a></div>
      <div class="filters" style="align-items:center">
        <select id="rpConc" style="width:auto"><option value="">All concentrations</option>${concs.map((c) => `<option ${f.conc === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>
        <select id="rpStaff" style="width:auto" title="Applies to Advising activity"><option value="">Advising activity: all staff</option>${staffNames().map((n) => `<option value="${esc(n)}" ${f.staff === n ? "selected" : ""}>Advising activity: ${esc(n)}</option>`).join("")}</select>
      </div>
      <div class="rgrid">
        ${card("r-grads", "Graduates by semester", "Alumni in past semesters; expected graduates split by Program Completion status", { wide: true })}
        ${card("r-progress", "Where active students are in the program", "Active students by number of MHSM courses complete")}
        ${card("r-reqs", "Requirements still open", "Active students who haven't completed each requirement")}
        ${card("r-conc", "Students by concentration", "Active students and alumni")}
        ${card("r-trend", "Program size over time", "Active students and alumni, recorded daily")}
        ${card("r-advising", "Advising activity", "Notes logged and follow-ups completed per month", { wide: true })}
      </div>`;
    const upd = (k, val) => { f[k] = val; C.ssSet("bascom.reportFilter", f); C.routes.reports(v); };
    $("#rpConc").addEventListener("change", (e) => upd("conc", e.target.value));
    $("#rpStaff").addEventListener("change", (e) => upd("staff", e.target.value));
    chartGrads("r-grads", f, 270);
    chartProgress("r-progress", f, 240);
    chartReqs("r-reqs", f);
    chartConc("r-conc", f);
    chartTrend("r-trend", f);
    chartAdvising("r-advising", f);
    bindDownloads(v);
  };
  function bindDownloads(v) {
    $$("[data-png]", v).forEach((b) => b.addEventListener("click", () => downloadPng(b.dataset.png)));
    $$("[data-csv]", v).forEach((b) => b.addEventListener("click", () => downloadCsv(b.dataset.csv)));
  }

  // ---------- dashboard: two small charts ----------
  C.reports = {
    dashboard(box) {
      if (!box) return;
      box.innerHTML = card("d-grads", "Graduates by semester", `Alumni and expected graduates · <a href="#/reports">More reports →</a>`) +
        card("d-progress", "Where active students are", `By MHSM courses complete · <a href="#/reports">More reports →</a>`);
      const f = { conc: "", staff: "", suggested: false };
      chartGrads("d-grads", f, 220);
      chartProgress("d-progress", f, 220);
      bindDownloads(box);
    },
  };

  // redraw on resize so charts fit their cards
  let rz;
  window.addEventListener("resize", () => {
    clearTimeout(rz);
    rz = setTimeout(() => { const h = location.hash.replace(/^#\/?/, ""); if (h.startsWith("reports") || h === "") C.render(); }, 250);
  });
})();
