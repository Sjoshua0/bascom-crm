/* BASCOM Student CRM — metric definitions: one place that defines each program metric (X-Y-Z) and calculates it.
   Every screen that shows one of these numbers asks this file for it, so changing a definition changes it everywhere.
   Calculations are built in; administrators edit their settings, wording, source and owner. */
(function () {
  "use strict";
  const C = window.CRM;
  const { esc, $, $$ } = C;

  // ---------- semesters and academic years (AY Y = Fall Y + Spring Y+1 + Summer Y+1) ----------
  const SIDX = { Spring: 0, Summer: 1, Fall: 2 };
  const semIdx = (label) => { const m = String(label || "").match(/(Spring|Summer|Fall)\s+(\d{4})/i); return m ? Number(m[2]) * 3 + SIDX[m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()] : null; };
  const semLabel = (i) => `${["Spring", "Summer", "Fall"][i % 3]} ${Math.floor(i / 3)}`;
  const ayOfSem = (i) => (i % 3 === 2 ? Math.floor(i / 3) : Math.floor(i / 3) - 1);
  const ayOfDate = (iso) => { if (!iso) return null; const d = new Date(String(iso).slice(0, 10) + "T12:00:00"); return d.getMonth() >= 7 ? d.getFullYear() : d.getFullYear() - 1; };
  const ayLabel = (y) => `${y}–${String(y + 1).slice(-2)}`;
  const curAY = () => ayOfDate(C.today());
  const median = (a) => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
  const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const stat = (a, which) => (which === "average" ? mean(a) : median(a));
  const pct = (n, d) => (d ? Math.round((n / d) * 100) : null);
  const realStages = (s) => (s.stages || []).filter((e) => e.source !== "start" && e.date);

  // ---------- funnel: the furthest stage a student has reached ----------
  const FUNNEL = ["Inquiry", "Applied", "Transcript Evaluated", "Admitted", "Enrolled", "Persisting", "Graduated", "Placed/Promoted"];
  const STATUS_FLOOR = { Prospect: 0, Admitted: 3, Active: 4, Graduated: 6, Inactive: 4 };
  function reachedIdx(s) {
    let r = s.status === "Unverified" ? -1 : STATUS_FLOOR[s.status] ?? 0;
    if (s.status === "Inactive" && !Object.values(s.courses || {}).some((v) => v) && !(s.drops || []).length) r = 3; // left before taking a course
    for (const e of s.stages || []) { const i = FUNNEL.indexOf(e.to); if (i > r) r = i; }
    if (s.status === "Graduated" && (s.outcomes?.promoted === "Yes")) r = Math.max(r, 7);
    return r;
  }

  // ---------- built-in calculations ----------
  // each returns { value, display, n?, d?, note? } for an academic year (opts.ay) or right now
  const CALCS = {
    countStatus: {
      describe: (p) => `Count of students whose status is ${(p.statuses || []).map(C.statusLabel).join(" or ") || "(none chosen)"}, right now.`,
      params: [{ k: "statuses", label: "Statuses that count", type: "statuses" }],
      run: (p, o = {}) => { const n = (o.list || C.students()).filter((s) => (p.statuses || []).includes(s.status)).length; return { value: n, display: String(n), n }; },
    },
    stopOuts: {
      describe: (p) => `Count of students who left in the academic year: a drop recorded on their record, or a stage change to Stopped Out${p.includeWithdrawn ? " or Withdrawn" : ""}. Each student counts once per year, and still counts after returning.`,
      params: [{ k: "includeWithdrawn", label: "Count Withdrawn as well as Stopped Out", type: "bool" }],
      run: (p, o) => {
        const ay = o.ay ?? curAY();
        const left = (s) => (s.drops || []).some((d) => ayOfDate(d.date) === ay)
          || realStages(s).some((e) => (e.to === "Stopped Out" || (p.includeWithdrawn && e.to === "Withdrawn")) && ayOfDate(e.date) === ay)
          || (s.status === "Inactive" && !(s.drops || []).length && !realStages(s).length && ayOfDate(s.inactiveDate) === ay);
        const n = (o.list || C.students()).filter(left).length; return { value: n, display: String(n), n };
      },
    },
    persistence: {
      describe: (p) => `Of the students recorded as Enrolled or Persisting in a semester, the share recorded as Enrolled or Persisting in the next ${p.skipSummer ? "fall or spring semester (summer skipped)" : "semester"}, or who graduated in between. Uses the dated stage records, so it starts with the semesters tracked since stage tracking began.`,
      params: [{ k: "skipSummer", label: "Skip summer (fall → spring, spring → fall)", type: "bool" }],
      run: (p, o) => {
        // default: the most recent semester whose next semester has already been recorded; for a year, its fall → next spring
        const terms = (s) => new Set(realStages(s).filter((e) => (e.to === "Enrolled" || e.to === "Persisting") && e.term).map((e) => semIdx(e.term)));
        const nxt = (i) => (p.skipSummer && (i + 1) % 3 === 1 ? i + 2 : i + 1);
        const all = o.list || C.students();
        let from;
        if (o.from !== undefined && o.from !== null) from = o.from;
        else if (o.ay !== undefined && o.ay !== null) from = o.ay * 3 + 2;
        else { const seen = [...new Set(all.flatMap((s) => [...terms(s)]))].sort((a, b) => b - a); from = seen.find((i) => seen.includes(nxt(i))); }
        if (from === undefined) return { value: null, display: "Not enough data yet", note: "Needs two semesters of stage records" };
        const to = nxt(from);
        const base = all.filter((s) => terms(s).has(from));
        // continued = recorded again next semester, or graduated in the starting semester
        const kept = base.filter((s) => terms(s).has(to) || (s.status === "Graduated" && semIdx(s.gradTerm) === from));
        if (!base.length) return { value: null, display: "Not enough data yet", note: `No stage records for ${semLabel(from)}` };
        const v = pct(kept.length, base.length);
        return { value: v, display: `${v}% (${kept.length} of ${base.length})`, n: kept.length, d: base.length, note: `${semLabel(from)} → ${semLabel(to)}` };
      },
    },
    timeToDegree: {
      describe: (p) => `The ${p.statistic === "average" ? "average" : "median"} time from start term to graduation term, in years, for students who graduated in the academic year and have a start term recorded.`,
      params: [{ k: "statistic", label: "Statistic", type: "select", options: ["median", "average"] }],
      run: (p, o) => {
        const ay = o.ay ?? curAY();
        const yrs = (o.list || C.students()).filter((s) => s.status === "Graduated" && semIdx(s.gradTerm) !== null && (ay === "all" || ayOfSem(semIdx(s.gradTerm)) === ay) && semIdx(s.startTerm) !== null)
          .map((s) => (semIdx(s.gradTerm) - semIdx(s.startTerm) + 1) / 3);
        const v = stat(yrs, p.statistic);
        return v === null ? { value: null, display: "—", n: 0 } : { value: v, display: `${v.toFixed(1)} yrs (n=${yrs.length})`, n: yrs.length };
      },
    },
    completers: {
      describe: () => "Count of students marked Alumni (graduated) whose graduation term falls in the academic year.",
      params: [],
      run: (p, o) => { const ay = o.ay ?? curAY(); const n = (o.list || C.students()).filter((s) => s.status === "Graduated" && (ay === "all" || (semIdx(s.gradTerm) !== null && ayOfSem(semIdx(s.gradTerm)) === ay))).length; return { value: n, display: String(n), n }; },
    },
    dropRate: {
      describe: (p) => `For each 8-week term, the share of students counted in that term's census (taking a course in the term, recorded automatically during its first two weeks) who then had that term's courses taken off in a drop. The average line is the mean of the last ${p.averageOver || 8} finished terms. Students in a 16-week course count in both halves.`,
      params: [{ k: "averageOver", label: "Average over the last (finished terms)", type: "number" }],
      run: (p, o = {}) => {
        const list = o.list || C.students(), curCode = C.currentTermCode(), curOrd = C.currentTermOrder();
        const codes = [...new Set([...Object.keys(C.state.db.censusTaken || {}), ...list.flatMap((s) => s.census || [])])]
          .map((code) => ({ code, ord: (C.parseTerm(code) || {}).order })).filter((t) => t.ord).sort((a, b) => a.ord - b.ord);
        const covers = (v, ord) => { const sp = C.termSpan(v); return !!sp && sp[0] <= ord && sp[1] >= ord; };
        const series = codes.map(({ code, ord }) => {
          const base = list.filter((s) => (s.census || []).includes(code));
          const dropped = base.filter((s) => (s.drops || []).some((d) => Object.values(d.courses || {}).some((v) => covers(v, ord))));
          return { code, label: C.termLabel(code), ord, n: dropped.length, d: base.length, rate: base.length ? (dropped.length / base.length) * 100 : null, current: ord >= curOrd };
        }).filter((x) => x.d);
        const done = series.filter((x) => !x.current), k = Math.max(1, Number(p.averageOver) || 8);
        const avgOver = done.slice(-k), avg = avgOver.length ? avgOver.reduce((a, x) => a + x.rate, 0) / avgOver.length : null;
        const last = done.at(-1);
        return { value: last ? Math.round(last.rate * 10) / 10 : null, display: last ? `${last.rate.toFixed(1)}% (${last.n} of ${last.d}, ${last.label})` : "Not enough data yet", n: last?.n, d: last?.d,
          series, avg, avgN: avgOver.length, note: series.length ? (series.some((x) => x.current) ? `${curCode ? C.termLabel(curCode) : "This term"} is still in progress` : "") : "Starts with the first term census" };
      },
    },
    placement: {
      describe: (p) => `Of graduates with an alumni outcome recorded, the share marked Promoted since graduating${p.countHealthcareJob ? " or working in healthcare" : ""}, or moved to the Placed/Promoted stage. Graduates with no outcome recorded are left out and counted separately.`,
      params: [{ k: "countHealthcareJob", label: "Also count graduates working in healthcare (not only promoted)", type: "bool" }],
      run: (p, o) => {
        const ay = o.ay ?? "all";
        const g = (o.list || C.students()).filter((s) => s.status === "Graduated" && (ay === "all" || (semIdx(s.gradTerm) !== null && ayOfSem(semIdx(s.gradTerm)) === ay)));
        const placedStage = (s) => realStages(s).some((e) => e.to === "Placed/Promoted") || (s.stages || []).at(-1)?.to === "Placed/Promoted";
        const rep = g.filter((s) => s.outcomes?.updatedAt || placedStage(s));
        const yes = rep.filter((s) => placedStage(s) || s.outcomes?.promoted === "Yes" || (p.countHealthcareJob && s.outcomes?.inHealthcare === "Yes"));
        if (!rep.length) return { value: null, display: "No outcomes recorded", n: 0, d: 0, note: g.length ? `${g.length} graduate${g.length === 1 ? "" : "s"}, none with an outcome recorded` : "" };
        const v = pct(yes.length, rep.length);
        return { value: v, display: `${v}% (${yes.length} of ${rep.length})`, n: yes.length, d: rep.length, note: `${rep.length} of ${g.length} graduates have an outcome recorded` };
      },
    },
    funnel: {
      describe: () => "For each stage from Inquiry to Placed/Promoted, the number of students who reached it or any later stage. Conversion is each stage's count divided by the stage before it. A student added part-way through (for example, already Enrolled) counts as having passed the earlier stages.",
      params: [],
      run: (p, o) => {
        const list = o.list || C.students();
        const steps = FUNNEL.map((stage) => ({ stage, n: 0 }));
        for (const s of list) { const r = reachedIdx(s); for (let i = 0; i <= r; i++) steps[i].n++; }
        steps.forEach((st, i) => { st.ofPrev = i ? pct(st.n, steps[i - 1].n) : null; st.ofFirst = pct(st.n, steps[0].n); });
        const last = steps.findLast((st) => st.n > 0);
        return { value: steps[0].n ? pct(steps[FUNNEL.indexOf("Graduated")].n, steps[0].n) : null, display: steps[0].n ? `${steps[FUNNEL.indexOf("Graduated")].n} of ${steps[0].n} reached Graduated` : "—", steps, n: steps[0].n, note: last ? `Furthest stage reached: ${last.stage}` : "" };
      },
    },
    transcriptTurnaround: {
      describe: (p) => `The ${p.statistic === "average" ? "average" : "median"} number of days from "Received – evaluation pending" to "Evaluated", for transcripts evaluated in the academic year. Flag at ${p.flagDays || 14} days (used by early alerts).`,
      params: [{ k: "statistic", label: "Statistic", type: "select", options: ["median", "average"] }, { k: "flagDays", label: "Flag when open longer than (days)", type: "number" }],
      run: (p, o) => {
        const ay = o.ay ?? curAY();
        const days = C.students().map((s) => s.transcriptDates || {}).filter((d) => d.received && d.evaluated && ayOfDate(d.evaluated) === ay)
          .map((d) => Math.max(0, Math.round((new Date(d.evaluated + "T12:00:00") - new Date(d.received + "T12:00:00")) / 86400000)));
        const open = C.students().filter((s) => s.transcripts === "Received – evaluation pending" && s.transcriptDates?.received).length;
        const v = stat(days, p.statistic);
        return v === null ? { value: null, display: "—", n: 0, note: open ? `${open} waiting now` : "" } : { value: v, display: `${Math.round(v)} days (n=${days.length})`, n: days.length, note: open ? `${open} waiting now` : "" };
      },
    },
    earlyDrop: {
      describe: (p) => `Count of drops recorded in the first ${p.weeks || 4} weeks of an 8-week term, using the start dates in Planning → Rotation & rules → Term calendar.`,
      params: [{ k: "weeks", label: "Early = within this many weeks of the term start", type: "number" }],
      run: (p, o) => {
        const ay = o.ay ?? curAY(), weeks = Number(p.weeks) || 4;
        const cal = Object.entries(C.state.db.termCalendar || {}).map(([code, d]) => ({ code, start: new Date(d + "T00:00:00") })).sort((a, b) => a.start - b.start);
        let n = 0, unplaced = 0;
        for (const s of C.students()) for (const d of s.drops || []) {
          if (!d.date || ayOfDate(d.date) !== ay) continue;
          const at = new Date(String(d.date).slice(0, 10) + "T12:00:00");
          const term = [...cal].reverse().find((t) => t.start <= at && at - t.start < 8 * 7 * 86400000);
          if (!term) { unplaced++; continue; }
          if (at - term.start < weeks * 7 * 86400000) n++;
        }
        return { value: n, display: String(n), n, note: unplaced ? `${unplaced} drop${unplaced === 1 ? "" : "s"} couldn't be placed in a term: add term start dates` : "" };
      },
    },
  };

  // ---------- the seeded definitions ----------
  const DEFAULTS = [
    { id: "funnel", name: "Funnel conversion", type: "KPV", calc: "funnel", params: {},
      definition: "How many students reach each stage, from first inquiry to placement or promotion after graduating.", source: "Stage records and status", owner: "Program coordinator",
      tells: "Where students fall out between first contact and graduation.", action: "Work on the stage with the lowest conversion first (e.g. slow transcript evaluation, admitted students who never enroll)." },
    { id: "active", name: "Active", type: "KPV", calc: "countStatus", params: { statuses: ["Active"] },
      definition: "Students currently taking courses in BASCOM.", source: "Student status (follows the stage)", owner: "Program coordinator",
      tells: "How many students we are serving this term.", action: "Plan sections and advising load; if it falls from last term, review the Stopped Out list." },
    { id: "stoppedOut", name: "Stopped Out", type: "KOV", calc: "stopOuts", params: { includeWithdrawn: true },
      definition: "Students who left the program during the academic year, whether or not they later returned.", source: "Drop history and stage records", owner: "Program coordinator",
      tells: "How many students we are losing, and in which year.", action: "Contact each one; look for a shared reason (financial, schedule) to address." },
    { id: "persistence", name: "Persistence (term to term)", type: "KPV", calc: "persistence", params: { skipSummer: true },
      definition: "The share of students enrolled in one semester who are enrolled again the next fall or spring semester (or graduated).", source: "Stage records (Enrolled / Persisting, by semester)", owner: "Program coordinator",
      tells: "Whether students keep moving through the program between semesters.", action: "If it drops, call the students who didn't continue before the next registration window." },
    { id: "timeToDegree", name: "Time to Degree", type: "KOV", calc: "timeToDegree", params: { statistic: "median" },
      definition: "How long graduates took, from their start term to their graduation term.", source: "Start term and graduation term on graduates' records", owner: "Program coordinator",
      tells: "How long the program takes in practice.", action: "If it grows, check course rotation and part-time loads for bottlenecks." },
    { id: "completer", name: "Completer", type: "KOV", calc: "completers", params: {},
      definition: "Students who graduated (moved to Alumni) with a graduation term in the academic year.", source: "Status Alumni and graduation term", owner: "Program coordinator",
      tells: "How many students the program finished each year.", action: "Compare with Expected graduates; follow up on anyone expected who didn't finish." },
    { id: "dropRate", name: "Drop rate (per 8-week term)", type: "KPV", calc: "dropRate", params: { averageOver: 8 },
      definition: "The share of students taking a course in an 8-week term who drop out of it.", source: "Term census (recorded automatically at the start of each term) and drop history", owner: "Program coordinator",
      tells: "Whether students are leaving mid-term more or less often than usual.", action: "A point well above the average line, or six terms in a row above it, means something changed: look at that term's drop reasons and courses." },
    { id: "placement", name: "Placement / Promotion", type: "KOV", calc: "placement", params: { countHealthcareJob: false },
      definition: "Graduates who were promoted, or placed in a new role, after finishing BASCOM.", source: "Alumni outcomes on graduates' records, and the Placed/Promoted stage", owner: "Program coordinator",
      tells: "Whether the degree pays off in graduates' careers.", action: "If it's low or few outcomes are recorded, run an alumni outcome survey; share success stories with prospects." },
    { id: "transcriptTurnaround", name: "Transcript Eval Turnaround (days)", type: "KPV", calc: "transcriptTurnaround", params: { statistic: "median", flagDays: 14 },
      definition: "Days from a transcript arriving to its evaluation being complete.", source: "Transcript received and evaluated dates", owner: "Admissions / records",
      tells: "Whether evaluations hold up admission.", action: "Over the flag: escalate the oldest waiting evaluations." },
    { id: "earlyDrop", name: "Early Drop (weeks 1–4)", type: "KPV", calc: "earlyDrop", params: { weeks: 4 },
      definition: "Drops recorded in the first four weeks of an 8-week term.", source: "Drop history and the term calendar", owner: "Program coordinator",
      tells: "Students leaving before they've settled in.", action: "Each one gets 48-hour outreach; a rise means onboarding needs attention." },
  ];
  const defs = () => { const saved = C.state.db.metricDefs || {}; return DEFAULTS.map((d) => ({ ...d, ...(saved[d.id] || {}), params: { ...d.params, ...(saved[d.id]?.params || {}) } })); };
  const def = (id) => defs().find((d) => d.id === id);
  const value = (id, opts = {}) => { const d = def(id); return d ? CALCS[d.calc].run(d.params, opts) : { value: null, display: "—" }; };
  C.metricDefs = { defs, def, value, describe: (d) => CALCS[d.calc].describe(d.params), ayOfDate, ayLabel, semIdx, semLabel, reachedIdx, FUNNEL };


  // ---------- "X over time": a small chart for each metric ----------
  // one series per chart (brand color, values labelled on the bars, hover for the counts); in-progress periods drawn lighter
  function seriesFor(d) {
    const ay = curAY(), years = [ay - 4, ay - 3, ay - 2, ay - 1, ay];
    const byYear = (fmt) => years.map((y) => { const r = value(d.id, { ay: y }); return { label: ayLabel(y), value: typeof r.value === "number" ? r.value : null, text: r.value === null || r.value === undefined ? "—" : fmt(r), tip: `${ayLabel(y)}${y === ay ? " (in progress)" : ""}: ${r.display}`, partial: y === ay }; });
    switch (d.calc) {
      case "countStatus": return { kind: "daily", caption: "Count recorded each day the CRM is opened" };
      case "stopOuts": case "completers": return { kind: "bars", caption: "By academic year (fall through summer)", points: byYear((r) => String(r.value)) };
      case "timeToDegree": return { kind: "bars", caption: `${d.params.statistic === "average" ? "Average" : "Median"} years, by graduation year`, points: byYear((r) => r.value.toFixed(1)) };
      case "transcriptTurnaround": return { kind: "bars", caption: `${d.params.statistic === "average" ? "Average" : "Median"} days, by the year evaluations were finished`, points: byYear((r) => String(Math.round(r.value))) };
      case "earlyDrop": return { kind: "bars", caption: "Early drops by academic year", points: byYear((r) => String(r.value)) };
      case "placement": return { kind: "bars", caption: "% of graduates with an outcome recorded, by graduation year", unit: "%", points: byYear((r) => `${r.value}%`) };
      case "persistence": {
        const sems = [...new Set(C.students().flatMap((s) => (s.stages || []).filter((e) => e.source !== "start" && e.date && (e.to === "Enrolled" || e.to === "Persisting") && e.term).map((e) => semIdx(e.term))))].filter((x) => x !== null).sort((a, b) => a - b);
        // only pairs whose second semester has started (otherwise "0%" would just mean "not yet")
        const curS = semIdx(semLabel(Math.floor(C.currentTermOrder() / 10) * 3 + ({ 1: 0, 2: 0, 3: 1, 4: 2, 5: 2 }[C.currentTermOrder() % 10])));
        const pts = sems.map((from) => value(d.id, { from })).filter((r) => r.d && semIdx(String(r.note).split("→")[1]) <= curS).map((r) => ({ label: r.note.replace(/(Spring|Summer|Fall) \d{2}(\d{2})/g, (m, s, yy) => `${s === "Summer" ? "Su" : s[0]}${yy}`).replace(/\s*→\s*/, "→"), value: r.value, text: `${r.value}%`, tip: `${r.note}: ${r.display}` }));
        return { kind: "bars", unit: "%", caption: "Semester to next semester", points: pts.slice(-6) };
      }
      case "dropRate": { const r = value(d.id); return { kind: "bars", unit: "%", caption: `By 8-week term${r.avg !== null && r.avg !== undefined ? ` (average ${r.avg.toFixed(1)}%)` : ""}`, points: (r.series || []).slice(-8).map((p) => ({ label: p.code, value: Math.round(p.rate * 10) / 10, text: `${p.rate.toFixed(1)}%`, tip: `${p.label}: ${p.n} of ${p.d} dropped (${p.rate.toFixed(1)}%)${p.current ? ", in progress" : ""}`, partial: p.current })) }; }
      case "funnel": { const r = value(d.id); return { kind: "hbars", caption: "Students who reached each stage (all students)", points: (r.steps || []).map((s, i) => ({ label: s.stage, value: s.n, text: String(s.n), tip: `${s.stage}: ${s.n}${i ? ` (${s.ofPrev ?? "—"}% of the stage before)` : ""}` })) }; }
      default: return null;
    }
  }
  function barsSvg(s) {
    const pts = s.points || [];
    if (!pts.length || pts.every((p) => p.value === null)) return `<p class="fine muted mc-empty">Not enough data yet to chart.</p>`;
    if (s.kind === "hbars") {
      const max = Math.max(...pts.map((p) => p.value || 0), 1);
      return `<div class="mc-h">${pts.map((p) => `<div class="mc-hrow" title="${esc(p.tip)}"><span>${esc(p.label)}</span><span class="mc-hbar"><i style="width:${((p.value || 0) / max) * 100}%"></i></span><span class="num">${esc(p.text)}</span></div>`).join("")}</div>`;
    }
    const W = 520, H = 150, L = 8, Rr = 8, T = 18, B = 26, n = pts.length;
    const max = Math.max(...pts.map((p) => p.value || 0), s.unit === "%" ? 1 : 1);
    const top = s.unit === "%" ? Math.min(100, Math.max(10, Math.ceil(max / 10) * 10)) : max * 1.15;
    const slot = (W - L - Rr) / n, bw = Math.min(56, slot * 0.6);
    const y = (v) => T + (H - T - B) * (1 - v / top);
    return `<svg class="mc-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(s.caption)}">
      <line x1="${L}" x2="${W - Rr}" y1="${H - B}" y2="${H - B}" class="mc-base"/>
      ${pts.map((p, i) => { const cx = L + slot * i + slot / 2;
        return `<g><title>${esc(p.tip)}</title>${p.value === null ? `<text x="${cx}" y="${H - B - 6}" class="mc-val" text-anchor="middle">—</text>`
          : `<rect x="${cx - bw / 2}" y="${y(p.value)}" width="${bw}" height="${Math.max(1, H - B - y(p.value))}" rx="4" class="mc-bar ${p.partial ? "mc-partial" : ""}"/><text x="${cx}" y="${y(p.value) - 5}" class="mc-val" text-anchor="middle">${esc(p.text)}</text>`}
          <text x="${cx}" y="${H - 8}" class="mc-lab" text-anchor="middle">${esc(p.label)}</text></g>`; }).join("")}
    </svg>`;
  }
  async function fillDaily(box, d) {
    const map = { Active: "active", Graduated: "alumni", Inactive: "inactive" }, keys = (d.params.statuses || []).map((x) => map[x]);
    if (!keys.length || keys.some((k) => !k)) { box.innerHTML = `<p class="fine muted mc-empty">Daily history is kept for Active, Alumni and Inactive only, so this definition can't be charted over time.</p>`; return; }
    let m = {}; try { m = await C.api("metrics"); } catch { /* offline */ }
    const dates = Object.keys(m).sort().slice(-30);
    if (!dates.length) { box.innerHTML = `<p class="fine muted mc-empty">History starts the first day the CRM is opened with student data.</p>`; return; }
    const pts = dates.map((dt) => { const v = keys.reduce((a, k) => a + (m[dt][k] || 0), 0); return { label: new Date(dt + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" }), value: v, text: String(v), tip: `${C.fmtDate(dt)}: ${v}` }; });
    const step = Math.ceil(pts.length / 8), shown = pts.filter((_, i) => i % step === 0 || i === pts.length - 1);
    box.innerHTML = barsSvg({ points: shown, caption: "Daily count" }) + (pts.length > shown.length ? `<p class="fine muted">Showing ${shown.length} of the last ${pts.length} recorded days.</p>` : "");
  }

  // ---------- Reports → Metric definitions ----------
  C.routes.metrics = (v) => {
    const canEdit = C.isAdmin(), ay = curAY(), saved = C.state.db.metricDefs || {};
    const paramInput = (d, p) => {
      const val = d.params[p.k];
      if (p.type === "bool") return `<label class="inline fine" style="align-items:center"><input type="checkbox" data-p="${p.k}" ${val ? "checked" : ""} ${canEdit ? "" : "disabled"} style="width:auto"> ${esc(p.label)}</label>`;
      if (p.type === "select") return `<label class="fine">${esc(p.label)}<select data-p="${p.k}" ${canEdit ? "" : "disabled"}>${p.options.map((x) => `<option ${val === x ? "selected" : ""}>${x}</option>`).join("")}</select></label>`;
      if (p.type === "number") return `<label class="fine">${esc(p.label)}<input type="number" min="1" data-p="${p.k}" value="${esc(val ?? "")}" ${canEdit ? "" : "disabled"} style="width:90px"></label>`;
      if (p.type === "statuses") return `<div class="fine">${esc(p.label)}: ${C.STATUSES.map((st) => `<label class="inline" style="align-items:center;display:inline-flex;margin-right:10px"><input type="checkbox" data-ps="${st}" ${(val || []).includes(st) ? "checked" : ""} ${canEdit ? "" : "disabled"} style="width:auto"> ${esc(C.statusLabel(st))}</label>`).join("")}</div>`;
      return "";
    };
    const field = (d, k, label, rows = 1) => canEdit ? `<label class="fine">${label}${rows > 1 ? `<textarea data-f="${k}" rows="${rows}">${esc(d[k] || "")}</textarea>` : `<input data-f="${k}" value="${esc(d[k] || "")}">`}</label>` : `<div class="fine"><strong>${label}</strong> ${esc(d[k] || "—")}</div>`;
    v.innerHTML = `
      <div class="page-head"><div><h1>Reports</h1><div class="muted">One definition for each program metric. Dashboards and Program review calculate from these, so a change here changes the number everywhere.</div></div></div>
      <div class="tabs"><a href="#/reports">Charts</a><a href="#/outcomes">Outcomes</a><a href="#/review">Program review</a><a href="#/metrics" class="active">Metric definitions</a></div>
      ${canEdit ? "" : `<p class="fine">Only administrators can change these definitions.</p>`}
      <div class="metric-list">${defs().map((d) => { const r = value(d.id); return `<div class="panel metric" data-m="${d.id}">
        <div class="page-head" style="margin:0 0 8px"><div>${canEdit ? `<input class="metric-name" data-f="name" value="${esc(d.name)}" size="${Math.max(18, d.name.length + 2)}" aria-label="Metric name">` : `<h2 style="margin:0">${esc(d.name)}</h2>`}
          <div class="fine"><span class="pill ${d.type === "KOV" ? "ok" : d.type === "KIV" ? "plan" : "Admitted"}">${esc(d.type)}</span> ${d.type === "KOV" ? "Key output" : d.type === "KIV" ? "Key input" : "Key process"} variable</div></div>
          <div class="metric-value"><div class="fine">Now (${esc(ayLabel(ay))})</div><strong>${esc(r.display)}</strong>${r.note ? `<div class="fine">${esc(r.note)}</div>` : ""}</div></div>
        ${field(d, "definition", "Definition", 2)}
        <div class="xyz">
          <div><div class="fine"><strong>X · What we measure</strong></div><div class="fine">${esc(CALCS[d.calc].describe(d.params))}</div>${CALCS[d.calc].params.map((p) => paramInput(d, p)).join("")}</div>
          <div>${field(d, "tells", "Y · What it tells us", 2)}</div>
          <div>${field(d, "action", "Z · Action it triggers", 2)}</div>
        </div>
        ${(() => { const s = seriesFor(d); return s ? `<div class="mc"><div class="fine"><strong>X over time</strong> · ${esc(s.caption)}</div><div class="mc-box" data-chart="${d.id}">${s.kind === "daily" ? `<p class="fine muted">Loading…</p>` : barsSvg(s)}</div></div>` : ""; })()}
        <div class="form-grid" style="margin-top:8px">${field(d, "source", "Data source")}${field(d, "owner", "Owner")}</div>
        <p class="fine" style="margin:8px 0 0">${saved[d.id]?.updatedAt ? `Last changed ${esc(C.fmtDate(saved[d.id].updatedAt))} by ${esc(saved[d.id].updatedBy || "")}` : "Standard definition"}${canEdit && saved[d.id] ? ` · <a href="javascript:void 0" data-reset="${d.id}">Reset to standard</a>` : ""}</p>
      </div>`; }).join("")}</div>`;
    defs().forEach((d) => { if (seriesFor(d)?.kind === "daily") fillDaily(v.querySelector(`[data-chart="${d.id}"]`), d); });
    $$(".metric-name", v).forEach((el) => el.addEventListener("input", () => (el.size = Math.max(18, el.value.length + 2))));
    if (!canEdit) return;
    const persist = async (id, patch) => {
      const next = { ...(C.state.db.metricDefs || {}) };
      next[id] = { ...(next[id] || {}), ...patch, updatedAt: C.today(), updatedBy: C.state.user };
      try { await C.api("meta/metricDefs", { method: "PUT", body: JSON.stringify({ value: next }) }); C.state.db.metricDefs = next; C.toast("Definition saved"); const y = scrollY; C.routes.metrics(v); scrollTo(0, y); }
      catch (e) { C.toast(e.message, true); }
    };
    $$("[data-m]", v).forEach((box) => {
      const id = box.dataset.m, d = def(id);
      $$("[data-f]", box).forEach((el) => el.addEventListener("change", () => persist(id, { [el.dataset.f]: el.value.trim() })));
      $$("[data-p]", box).forEach((el) => el.addEventListener("change", () => persist(id, { params: { ...(saved[id]?.params || {}), [el.dataset.p]: el.type === "checkbox" ? el.checked : el.type === "number" ? Number(el.value) : el.value } })));
      $$("[data-ps]", box).forEach((el) => el.addEventListener("change", () => persist(id, { params: { ...(saved[id]?.params || {}), statuses: $$("[data-ps]", box).filter((x) => x.checked).map((x) => x.dataset.ps) } })));
    });
    $$("[data-reset]", v).forEach((a) => a.addEventListener("click", async () => {
      if (!confirm("Put this metric back to its standard definition and settings?")) return;
      const next = { ...(C.state.db.metricDefs || {}) }; delete next[a.dataset.reset];
      try { await C.api("meta/metricDefs", { method: "PUT", body: JSON.stringify({ value: next }) }); C.state.db.metricDefs = next; C.toast("Back to the standard definition"); C.routes.metrics(v); } catch (e) { C.toast(e.message, true); }
    }));
  };
})();
