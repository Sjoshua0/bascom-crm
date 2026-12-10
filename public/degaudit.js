/* BASCOM Student CRM — degree audit engine + Requirements → Student audit screen.
   Reads the degree plan (Requirements → Degree plan), the student's course card, grades, degree-audit hours
   and Core credits remaining. Anything it can't resolve is listed under "Needs your review" — it never guesses. */
(function () {
  "use strict";
  const C = window.CRM;
  const { esc, $ } = C;
  const SEASON_KEYS = { 1: "S1", 2: "S2", 3: "Sm", 4: "F1", 5: "F2" };
  const codeOf = (o) => `${SEASON_KEYS[o % 10]} ${String(Math.floor(o / 10)).slice(-2)}`;
  const nextOrder = (o) => (o % 10 === 5 ? (Math.floor(o / 10) + 1) * 10 + 1 : o + 1);
  const semLabel = (o) => `${o % 10 <= 2 ? "Spring" : o % 10 === 3 ? "Summer" : "Fall"} ${Math.floor(o / 10)}`;
  const sessLabel = (code) => {
    const t = C.parseTerm(code); if (!t) return code;
    const n = { S1: "1st 8-week", S2: "2nd 8-week", F1: "1st 8-week", F2: "2nd 8-week", Sm: "Summer", F: "16-week", S: "16-week" }[t.season];
    return t.season === "Sm" ? `Summer ${t.year}` : `${t.season[0] === "F" ? "Fall" : "Spring"} ${t.year} ${n}`;
  };

  /** Run the audit.
   *  opts.plan     — degree plan (defaults to the saved one)
   *  opts.cur      — current 8-week term order (defaults to today), so tests are repeatable
   *  opts.settings — rotation, maxPerTerm, maxSummer, capstone */
  function run(s, opts = {}) {
    const plan = opts.plan || C.degreePlan.plan();
    const st = opts.settings || C.planning.settings();
    const cur = opts.cur || C.currentTermOrder();
    const rot = st.rotation || {}, capstone = st.capstone || "MHSM 4440";
    const isFull = (code) => C.degreePlan.isFull(code);
    const flags = [];
    const flag = (text, kind = "review") => { if (!flags.some((f) => f.text === text)) flags.push({ text, kind }); };
    const byCode = Object.fromEntries(plan.courses.map((c) => [c.code, c]));
    const hrs = (code) => Number(byCode[code]?.hours) || 0;
    const courseGroups = plan.groups.filter((g) => g.mode === "courses");

    // ---- each course's state from the course card ----
    const completed = [], inProgress = [], registered = [], remaining = [];
    for (const c of plan.courses.filter((c) => courseGroups.some((g) => g.id === c.group))) {
      const v = s.courses?.[c.code] || "", grade = s.grades?.[c.code] || "";
      if (!c.hours) flag(`${c.code}: credit hours aren't set in the degree plan, so hour totals are incomplete`, "plan");
      if (v === "COMPLETE") {
        if (C.degreePlan.passes(grade, plan.minGrade)) completed.push({ ...c, grade });
        else { remaining.push({ ...c, why: `grade ${grade} is below the minimum (${plan.minGrade})` }); flag(`${c.code}: grade ${grade} is below the minimum passing grade (${plan.minGrade}); it must be retaken`); }
        continue;
      }
      const sp = C.termSpan(v);
      if (sp && sp[1] < cur) { remaining.push({ ...c, why: "term has passed" }); flag(`${c.code}: scheduled for ${C.termLabel(v)}, which has ended, but it isn't marked Complete (grade unknown)`); continue; }
      if (sp && sp[0] <= cur) { inProgress.push({ ...c, term: v, session: sessLabel(v), span: sp }); continue; }
      if (sp) { registered.push({ ...c, term: v, session: sessLabel(v), span: sp }); continue; }
      if (v) flag(`${c.code}: the course card says "${v}", which the audit can't read`);
      remaining.push({ ...c });
    }
    // courses on the card that aren't in the plan
    for (const code of Object.keys(s.courses || {})) if (s.courses[code] && !byCode[code]) flag(`${code} is on the course card but isn't in the degree plan`);

    // ---- credit-hour groups (transfer block, Core) ----
    const creditGroups = plan.groups.filter((g) => g.mode === "credits").map((g) => {
      let left = null;
      if (g.source === "lower44") left = C.techRemaining(s);
      else if (g.source === "core") { const v = s.capstone?.coreRemaining; left = v !== undefined && v !== null && v !== "" ? Number(v) : s.genEd === "Complete" ? 0 : null; }
      if (!g.requiredHours) flag(`${g.name}: hours required aren't set in the degree plan`, "plan");
      if (left === null) flag(`${g.name}: no record of how many hours remain${g.source === "lower44" ? " (enter the hours awarded on the degree audit)" : g.source === "core" ? " (enter Core credits remaining)" : ""}`);
      const req = Number(g.requiredHours) || null;
      return { id: g.id, name: g.name, mode: "credits", required: req, remainingHours: left, completedHours: req !== null && left !== null ? Math.max(0, req - left) : null };
    });

    // ---- prerequisites ----
    const doneSet = new Set(completed.map((c) => c.code));
    const endOf = {}; [...inProgress, ...registered].forEach((c) => (endOf[c.code] = c.span[1]));
    const metBefore = (code, start) => (byCode[code]?.prereqs || []).every((q) => doneSet.has(q) || (endOf[q] !== undefined && endOf[q] < start));
    for (const c of [...inProgress, ...registered]) {
      const missing = (c.prereqs || []).filter((q) => !(doneSet.has(q) || (endOf[q] !== undefined && endOf[q] < c.span[0])));
      if (missing.length) flag(`${c.code} is scheduled for ${C.termLabel(c.term)}, but its prerequisite ${missing.join(", ")} isn't complete or scheduled before it`);
    }
    for (const c of plan.courses) for (const q of c.prereqs || []) if (!byCode[q]) flag(`${c.code}: prerequisite ${q} isn't in the degree plan`, "plan");

    // ---- eligible next, and a simple projection ----
    const load = Math.max(1, Number(s.typicalLoad) || Number(st.maxPerTerm) || 2), sumLoad = Math.min(load, Number(st.maxSummer) || load);
    const offeredIn = (code, o) => { const k = SEASON_KEYS[o % 10]; const r = rot[code] || []; if (isFull(code)) return (k === "F1" || k === "S1" || k === "Sm") && r.includes(k); return r.includes(k); }; // 16-week: starts in the 1st 8-week (or runs in summer)
    const spanAt = (code, o) => (isFull(code) && o % 10 !== 3 ? [o, o + 1] : [o, o]);
    const termCode = (code, o) => (isFull(code) && o % 10 !== 3 ? `${SEASON_KEYS[o % 10][0]} ${String(Math.floor(o / 10)).slice(-2)}` : codeOf(o));
    const taken = {}; // order -> courses occupying it
    [...inProgress, ...registered].forEach((c) => { for (let o = c.span[0]; o <= c.span[1]; o = nextOrder(o)) (taken[o] = taken[o] || []).push(c.code); });
    const placed = {}; // code -> {o, span}
    const todo = remaining.filter((c) => !endOf[c.code]);
    const otherCourses = (code) => plan.courses.filter((c) => c.code !== code && courseGroups.some((g) => g.id === c.group));
    const doneOrPlacedBy = (q, start) => doneSet.has(q) || (endOf[q] !== undefined && endOf[q] < start) || (placed[q] && placed[q].span[1] < start);
    const canPlace = (c, o) => {
      if (!offeredIn(c.code, o)) return false;
      if (!(c.prereqs || []).every((q) => doneOrPlacedBy(q, o))) return false;
      if (c.code === capstone && !otherCourses(c.code).every((x) => doneSet.has(x.code) || (endOf[x.code] !== undefined && endOf[x.code] <= o) || (placed[x.code] && placed[x.code].span[1] <= o))) return false;
      return spanAt(c.code, o).every((t) => (taken[t] || []).length < (t % 10 === 3 ? sumLoad : load));
    };
    // eligible next: first upcoming session each unscheduled course could be taken, counting only what's done or already scheduled
    const eligible = [], notYet = [];
    const upcoming = []; { let o = nextOrder(cur); for (let i = 0; i < 6; i++) { upcoming.push(o); o = nextOrder(o); } }
    for (const c of todo) {
      const first = upcoming.find((o) => offeredIn(c.code, o) && metBefore(c.code, o));
      if (first !== undefined) eligible.push({ ...c, term: termCode(c.code, first), session: sessLabel(termCode(c.code, first)), order: first });
      else {
        const need = (c.prereqs || []).filter((q) => !doneSet.has(q) && endOf[q] === undefined);
        notYet.push({ ...c, need, reason: need.length ? `needs ${need.join(", ")} first` : !(rot[c.code] || []).length ? "not offered in any session (Rotation & rules)" : "not offered in the next six terms" });
      }
    }
    const eligibleBySession = [];
    for (const c of eligible.sort((a, b) => a.order - b.order || a.code.localeCompare(b.code))) {
      let g = eligibleBySession.find((x) => x.term === c.term); if (!g) eligibleBySession.push(g = { term: c.term, label: c.session, order: c.order, courses: [] }); g.courses.push(c);
    }
    // projection: place the rest, term by term, respecting rotation, prerequisites, load and "capstone last"
    let o = nextOrder(cur), guard = 0;
    const pending = () => todo.filter((c) => !placed[c.code]);
    const blocks = (code) => plan.courses.filter((x) => (x.prereqs || []).includes(code)).length;
    while (pending().length && guard++ < 30) {
      for (const c of pending().sort((a, b) => (a.code === capstone) - (b.code === capstone) || blocks(b.code) - blocks(a.code) || a.code.localeCompare(b.code))) {
        if (!canPlace(c, o)) continue;
        const sp = spanAt(c.code, o); placed[c.code] = { o, span: sp, term: termCode(c.code, o) };
        for (let t = sp[0]; t <= sp[1]; t = nextOrder(t)) (taken[t] = taken[t] || []).push(c.code);
      }
      o = nextOrder(o);
    }
    let estimate = null;
    const unplaceable = pending();
    if (unplaceable.length) flag(`Can't estimate graduation: ${unplaceable.map((c) => c.code).join(", ")} can't be fitted into the next ${guard} terms (check Rotation & rules and prerequisites)`);
    else {
      const ends = [...inProgress, ...registered].map((c) => c.span[1]).concat(Object.values(placed).map((p) => p.span[1]));
      const last = ends.length ? Math.max(...ends) : null;
      estimate = last ? { term: semLabel(last), order: last, load, basis: `${load} course${load === 1 ? "" : "s"} per 8-week term${s.typicalLoad ? " (student's typical load)" : " (program default)"}, following the course rotation, prerequisites and the capstone last` } : { term: null, basis: "All courses in the degree plan are complete" };
    }
    const creditLeft = creditGroups.filter((g) => g.remainingHours > 0);
    if (estimate && creditLeft.length) estimate.note = `Assumes ${creditLeft.map((g) => `${g.name} (${g.remainingHours} hours)`).join(" and ")} ${creditLeft.length > 1 ? "are" : "is"} finished by then`;

    // ---- transcript ----
    if (!C.transcriptEvaluated(s)) flag(`Transcript evaluation isn't complete (${s.transcripts ? `status: ${s.transcripts}` : "not recorded"}), so transfer credit may change`, "student");

    // ---- totals ----
    const courseGroupRows = courseGroups.map((g) => {
      const inG = (arr) => arr.filter((c) => c.group === g.id);
      const done = inG(completed).reduce((a, c) => a + hrs(c.code), 0), ip = [...inG(inProgress), ...inG(registered)].reduce((a, c) => a + hrs(c.code), 0);
      const req = Number(g.requiredHours) || null;
      if (!req) flag(`${g.name}: hours required aren't set in the degree plan`, "plan");
      return { id: g.id, name: g.name, mode: "courses", required: req, completedHours: done, inProgressHours: ip, remainingHours: req !== null ? Math.max(0, req - done) : null,
        completed: inG(completed), inProgress: inG(inProgress), registered: inG(registered), remaining: inG(remaining) };
    });
    const groups = [...creditGroups, ...courseGroupRows];
    const known = groups.every((g) => g.completedHours !== null);
    const completedHours = groups.reduce((a, g) => a + (g.completedHours || 0), 0);
    const total = Number(plan.totalHours) || null;
    if (!total) flag("Total credit hours for the degree aren't set in the degree plan", "plan");
    return {
      student: s.cwid, total, completedHours, completedKnown: known, inProgressHours: courseGroupRows.reduce((a, g) => a + g.inProgressHours, 0),
      remainingHours: total !== null && known ? Math.max(0, total - completedHours) : null,
      groups, completed, inProgress, registered, remaining, eligibleBySession, notYet, placed, estimate, flags, load, sumLoad,
      // unscheduled courses this student could take in a given 8-week term (offered then, prerequisites met by what's done or scheduled before it)
      eligibleIn: (o) => todo.filter((c) => offeredIn(c.code, o) && metBefore(c.code, o)).map((c) => ({ ...c, term: termCode(c.code, o), session: sessLabel(termCode(c.code, o)) })),
      blocks,
    };
  }

  C.degreeAudit = { run, sessLabel, semLabel };

  // ---------- Requirements → Student audit ----------
  C.routes["student-audit"] = (v, cwid) => {
    const all = C.students().filter((s) => s.status !== "Graduated").sort((a, b) => C.sortName(a).localeCompare(C.sortName(b)));
    const s = cwid ? C.state.db.students[cwid] : null;
    const a = s ? run(s) : null;
    const h = (n) => (n === null || n === undefined ? "?" : n);
    const list = (arr, fn) => (arr.length ? `<ul class="au-list">${arr.map(fn).join("")}</ul>` : `<p class="muted">None</p>`);
    const cl = (c, extra = "") => `<li><strong>${esc(c.code)}</strong> ${esc(c.title)} <span class="fine">${c.hours ? `${c.hours} cr` : "hours not set"}${extra}</span></li>`;
    v.innerHTML = `
      <div class="page-head"><div><h1>Requirements</h1><div class="muted">One student's degree audit, built from the degree plan and their record. It never guesses: anything it can't work out is listed for your review.</div></div></div>
      <div class="tabs"><a href="#/requirements/lower44">Lower 44 not complete</a><a href="#/requirements/core">Core (Gen Ed) not complete</a><a href="#/degree-audit">Degree audit</a><a href="#/student-audit" class="active">Student audit</a><a href="#/degree-plan">Degree plan</a></div>
      <div class="filters" style="align-items:center">
        <label class="inline fine" style="align-items:center">Student<input id="auPick" list="auList" placeholder="Start typing a name or CWID…" value="${s ? esc(`${s.last}, ${s.first} — ${s.cwid}`) : ""}" style="min-width:320px"></label>
        <datalist id="auList">${all.map((x) => `<option value="${esc(`${x.last}, ${x.first} — ${x.cwid}`)}">`).join("")}</datalist>
        ${s ? `<a class="btn sm" href="#/student/${encodeURIComponent(s.cwid)}">Open record</a><button class="btn sm primary" id="auMsg" title="Opens Campaign 4 (personalized degree progress) for this student">Create message</button>` : ""}
      </div>
      ${!s ? `<p class="empty">Choose a student to see their audit.</p>` : `
      <div class="otiles au-tiles">
        <div class="panel otile"><div class="fine">Completed</div><div class="obig">${a.completedKnown ? a.completedHours : `${a.completedHours}+`} cr</div><div class="fine">${a.total ? `of ${a.total} required` : "total not set"}${a.completedKnown ? "" : " · some hours unknown"}</div></div>
        <div class="panel otile"><div class="fine">In progress / registered</div><div class="obig">${a.inProgressHours} cr</div><div class="fine">${a.inProgress.length + a.registered.length} course${a.inProgress.length + a.registered.length === 1 ? "" : "s"}</div></div>
        <div class="panel otile"><div class="fine">Credits remaining</div><div class="obig">${h(a.remainingHours)}</div><div class="fine">${a.remainingHours === null ? "can't total yet (see review list)" : "including in-progress courses"}</div></div>
        <div class="panel otile"><div class="fine">Estimated graduation</div><div class="obig">${a.estimate ? esc(a.estimate.term || "Complete") : "—"}</div><div class="fine">Estimate${a.estimate?.basis ? `: ${esc(a.estimate.basis)}` : ""}</div></div>
      </div>
      ${a.flags.length ? `<div class="panel au-flags" id="auFlags"><h2>Needs your review <span class="pill bad">${a.flags.length}</span></h2><ul class="au-list">${a.flags.map((f) => `<li><span class="pill ${f.kind === "plan" ? "none" : "bad"}">${f.kind === "plan" ? "Degree plan" : f.kind === "student" ? "Student" : "Record"}</span> ${esc(f.text)}</li>`).join("")}</ul>${a.estimate?.note ? `<p class="fine">${esc(a.estimate.note)}</p>` : ""}</div>` : a.estimate?.note ? `<p class="fine">${esc(a.estimate.note)}</p>` : ""}
      <div class="grid two">
        <div class="panel" id="auDone"><h2>Completed</h2>
          ${a.groups.filter((g) => g.mode === "credits").map((g) => `<p><strong>${esc(g.name)}</strong>: ${g.completedHours === null ? "not recorded" : `${g.completedHours} of ${h(g.required)} hours`}${g.remainingHours > 0 ? ` <span class="fine">(${g.remainingHours} remaining)</span>` : ""}</p>`).join("")}
          ${list(a.completed, (c) => cl(c, c.grade ? ` · grade ${esc(c.grade)}` : ""))}</div>
        <div class="panel" id="auIp"><h2>In progress and registered</h2>${list([...a.inProgress, ...a.registered], (c) => cl(c, ` · ${esc(c.session)}${a.inProgress.includes(c) ? " · in progress" : ""}`))}</div>
      </div>
      <div class="grid two">
        <div class="panel" id="auRem"><h2>Remaining, by requirement group</h2>
          ${a.groups.map((g) => `<h3>${esc(g.name)} <span class="fine">${g.remainingHours === null ? "hours unknown" : `${g.remainingHours} hours remaining`}</span></h3>${g.mode === "courses" ? list(g.remaining, (c) => cl(c, c.why ? ` · ${esc(c.why)}` : "")) : ""}`).join("")}</div>
        <div class="panel" id="auNext"><h2>Eligible next</h2>
          ${a.eligibleBySession.length ? a.eligibleBySession.map((x) => `<h3>${esc(x.label)}</h3>${list(x.courses, (c) => cl(c))}`).join("") : `<p class="muted">Nothing new to schedule${a.remaining.length ? "" : ": everything is complete or scheduled"}.</p>`}
          ${a.notYet.length ? `<h3>Not yet eligible</h3>${list(a.notYet, (c) => cl(c, ` · ${esc(c.reason)}`))}` : ""}</div>
      </div>`}`;
    const pick = $("#auPick");
    pick.addEventListener("change", () => { const m = pick.value.match(/—\s*(\S+)\s*$/); const id = m ? m[1] : pick.value.trim(); if (C.state.db.students[id]) location.hash = `#/student-audit/${encodeURIComponent(id)}`; });
    $("#auMsg")?.addEventListener("click", () => { if (C.routes.outreach) location.hash = `#/outreach/c4/${encodeURIComponent(s.cwid)}`; else C.toast("Campaign 4 (personalized degree progress) is built in step D of the outreach module.", true); });
  };
})();
