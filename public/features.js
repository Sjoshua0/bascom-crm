/* BASCOM Student CRM — planning, graduation pipeline, admin, account and change history. */
(function () {
  "use strict";
  const C = window.CRM;
  const { esc, $, $$ } = C;
  const SORD = { S1: 1, S2: 2, Sm: 3, F1: 4, F2: 5 };
  const SEASONS = ["S1", "S2", "Sm", "F1", "F2"];
  const SEASON_LABEL = { S1: "Spring 1", S2: "Spring 2", Sm: "Summer", F1: "Fall 1", F2: "Fall 2" };
  const COURSES = () => C.COURSES;

  // ====================================================================
  // Settings: course rotation and plan rules
  // ====================================================================
  const DEFAULT_SETTINGS = {
    rotation: {
      "MHSM 3305": ["F1", "S1"], "MHSM 3311": ["F1", "S1"], "MHSM 3313": ["F1", "S1"], "MHSM 3315": ["F1", "S1"], "MHSM 3320": ["F1", "S1"],
      "MHSM 3335": ["F1", "S1", "Sm"],
      "MHSM 3310": ["F2", "S2"], "MHSM 4302": ["F2", "S2", "Sm"], "MHSM 4312": ["F2", "S2"], "MHSM 4315": ["F2", "S2"], "MHSM 4440": ["F2", "S2"],
    },
    maxPerTerm: 2, maxSummer: 2, capstone: "MHSM 4440", defaultCap: 25,
  };
  function settings() {
    const s = C.state.db.settings || {};
    return { ...DEFAULT_SETTINGS, ...s, rotation: { ...DEFAULT_SETTINGS.rotation, ...(s.rotation || {}) } };
  }

  // ====================================================================
  // Terms
  // ====================================================================
  const codeOf = (order) => `${SEASONS.find((k) => SORD[k] === order % 10)} ${String(Math.floor(order / 10)).slice(-2)}`;
  const orderOf = (code) => C.parseTerm(code)?.order || 0;
  function nextOrder(o) { const y = Math.floor(o / 10), s = o % 10; return s === 5 ? (y + 1) * 10 + 1 : y * 10 + s + 1; }
  function upcomingTerms(n, from = nextOrder(C.currentTermOrder())) { const out = []; let o = from; for (let i = 0; i < n; i++) { out.push(o); o = nextOrder(o); } return out; }
  function gradLabel(order) { if (!order) return ""; const y = Math.floor(order / 10), s = order % 10; return `${s <= 2 ? "Spring" : s === 3 ? "Summer" : "Fall"} ${y}`; }
  const seasonOf = (order) => SEASONS.find((k) => SORD[k] === order % 10);


  // ====================================================================
  // Student page: plan panel + change history panel
  // ====================================================================
  const historyCache = {};
  const historyOpen = new Set();
  C.hooks.studentPage = (v, s, change, savedCwid) => {
    const hb = $("#xHistory", v);
    const cwid = savedCwid();
    if (!hb || !cwid) { if (hb) hb.innerHTML = ""; return; }
    const open = historyOpen.has(cwid);
    const list = historyCache[cwid];
    hb.innerHTML = `<div class="page-head" style="margin:0"><h2 style="margin:0">Change history</h2>
        <button class="btn sm" id="histToggle">${open ? "Hide" : "Show"}</button></div>
      ${open ? (list ? (list.length ? `<p class="fine" style="margin-top:8px">Restoring brings back the record's fields as they were <em>before</em> that change. Activity and follow-ups are not affected.</p>
        <ul class="hist" style="margin-top:10px">${list.map((h) => `<li>
          <div><strong>${esc(h.by)}</strong> <span class="fine">· ${esc(C.fmtDateTime(h.at))} · ${esc({ edit: "edited", create: "created", rollover: "term rollover", plan: "study plan applied", delete: "deleted", graduated: "moved to Alumni (graduation semester ended)" }[h.action] || h.action)}</span>
          ${h.before && h.action !== "create" ? `<a href="javascript:void 0" class="fine" data-restore="${esc(h.id)}" style="margin-left:6px">Restore to before this</a>` : ""}</div>
          <div class="chg">${(h.changes || []).slice(0, 12).map((c) => `<div><b>${esc(c.field)}</b>: ${esc(c.from || "—")} → ${esc(c.to || "—")}</div>`).join("")}${(h.changes || []).length > 12 ? `<div>…and ${h.changes.length - 12} more</div>` : ""}</div>
        </li>`).join("")}</ul>` : `<p class="muted" style="margin-top:8px">No changes recorded yet.</p>`) : `<p class="muted" style="margin-top:8px">Loading…</p>`) : ""}`;
    $("#histToggle", hb).addEventListener("click", () => {
      if (open) { historyOpen.delete(cwid); C.hooks.studentPage(v, s, change, savedCwid); return; }
      historyOpen.add(cwid); delete historyCache[cwid]; C.hooks.studentPage(v, s, change, savedCwid);
    });
    if (open && !list) {
      C.api("history/" + encodeURIComponent(cwid)).then((data) => { historyCache[cwid] = data; if (location.hash.includes(encodeURIComponent(cwid))) C.hooks.studentPage(v, s, change, savedCwid); })
        .catch((e) => C.toast(e.message, true));
    }
    $$("[data-restore]", hb).forEach((a) => a.addEventListener("click", () => {
      const h = (list || []).find((x) => x.id === a.dataset.restore);
      if (!h?.before || !confirm(`Restore ${C.fullName(s)}'s record to how it was before ${h.by}'s change on ${C.fmtDateTime(h.at)}?`)) return;
      const keep = { activity: s.activity, tasks: s.tasks, cwid: s.cwid };
      Object.keys(s).forEach((k) => delete s[k]);
      Object.assign(s, structuredClone(h.before), keep);
      delete historyCache[cwid];
      change(true, true);
      C.toast("Record restored");
    }));
  };

  // ====================================================================
  // Planning page: demand | sections | plans | rotation
  // ====================================================================
  function tabs(base, items, active) {
    return `<div class="tabs">${items.filter((i) => !i.admin || C.isAdmin()).map((i) => `<a href="#/${base}/${i.key}" class="${i.key === active ? "active" : ""}">${esc(i.label)}</a>`).join("")}</div>`;
  }
  C.routes.courses = (v) => { location.replace("#/planning/demand"); };
  C.routes.planning = (v, tab) => {
    tab = tab || "demand";
    v.innerHTML = `<div class="page-head"><div><h1>Planning</h1><div class="muted">Course demand and section planning</div></div></div>
      ${tabs("planning", [{ key: "demand", label: "Course demand" }, { key: "sections", label: "Sections" }, { key: "rules", label: "Rotation & rules" }], tab)}
      <div id="tabBody"></div>`;
    const body = $("#tabBody", v);
    if (tab === "demand") { C.renderCourses(body); $(".page-head", body)?.remove(); }
    else if (tab === "sections") renderSections(body);
    else if (tab === "rules") renderRules(body);
  };

  // ---------- Sections ----------
  // Shared with the Instructors page so both show the same terms, the same selected term and the same people.
  const normName = (s) => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
  const sameInstructor = (a, b) => !!normName(a) && normName(a) === normName(b);
  function planningTerms() {
    const cur = C.currentTermOrder(), picked = C.ssGet("bascom.secTerm", null);
    return [...new Set([...(C.state.db.sections || []).map((x) => orderOf(x.term)), ...upcomingTerms(5, cur), ...(picked ? [picked] : [])])].filter(Boolean).sort((a, b) => a - b);
  }
  function planningSelected(terms = planningTerms()) {
    const cur = C.currentTermOrder(); const sel = C.ssGet("bascom.secTerm", null);
    return terms.includes(sel) ? sel : terms.find((o) => o >= cur) || terms[0];
  }
  // Academic semester (Spring = Spring 1 + Spring 2, Summer, Fall = Fall 1 + Fall 2) that an 8-week term belongs to.
  const semesterOf = (order) => Math.floor(order / 10) * 10 + ({ 1: 1, 2: 1, 3: 3, 4: 4, 5: 4 }[order % 10]);
  const semesterLabel = (order) => `${{ 1: "Spring", 3: "Summer", 4: "Fall" }[semesterOf(order) % 10]} ${Math.floor(order / 10)}`;
  const sectionsInSemester = (order) => (C.state.db.sections || []).filter((x) => orderOf(x.term) && semesterOf(orderOf(x.term)) === semesterOf(order));
  const blockLabel = (x) => (x.full ? "full semester" : { S1: "Spring 1", S2: "Spring 2", Sm: "Summer", F1: "Fall 1", F2: "Fall 2", F: "full semester", S: "full semester" }[C.parseTerm(x.term)?.season] || "");
  // the sections Planning shows for a term (same rule as the Sections table)
  const sectionsIn = (order) => (C.state.db.sections || []).filter((x) => orderOf(x.term) === order);
  C.planning = { settings, terms: planningTerms, selected: planningSelected, sectionsIn, sectionsInSemester, semesterOf, semesterLabel, sameInstructor, normName, codeOf, orderOf };

  // seats remaining = seat cap − students entered as enrolled
  const remText = (seats, enrolled) => (seats - enrolled < 0 ? `${enrolled - seats} over` : `${seats - enrolled} remaining`);
  const remClass = (seats, enrolled) => (seats - enrolled < 0 ? "gap-bad" : "gap-ok");
  const remCell = (seats, enrolled, attr) => `<td class="num ${remClass(seats, enrolled)}" ${attr}>${remText(seats, enrolled)}</td>`;
  // Students enrolled: numbers typed on sections win; if none are typed, the count comes from students' course cards.
  function courseStats(cs, cards) {
    const typed = cs.filter((x) => x.enrolled != null && x.enrolled !== "");
    const seats = cs.reduce((a, x) => a + (Number(x.cap) || 0), 0);
    const auto = !typed.length;
    const enrolled = auto ? cards : typed.reduce((a, x) => a + (Number(x.enrolled) || 0), 0);
    return { seats, enrolled, auto, cards, differs: !auto && enrolled !== cards };
  }
  const enrNote = () => "";
  // a section's own remaining seats: typed number, or (single section, nothing typed) the course-card count
  function secRem(x, cs, cards) {
    if (x.enrolled != null && x.enrolled !== "") return { n: Number(x.enrolled) || 0, auto: false };
    if (cs.length === 1) return { n: cards, auto: true };
    return null;
  }
  const secRemHtml = (x, cs, cards) => { const r = secRem(x, cs, cards); const cap = Number(x.cap) || 0;
    return r ? `<span class="${remClass(cap, r.n)}">${remText(cap, r.n)}</span>` : `<span class="fine muted">enter students to see</span>`; };

  function renderSections(v) {
    const cfg = settings();
    const secs = structuredClone(C.state.db.sections || []);
    const active = C.students().filter(C.inProgram); // active and admitted students' course cards
    const cur = C.currentTermOrder();
    const terms = planningTerms();
    const sel = planningSelected(terms);
    const code = codeOf(sel);
    const season = seasonOf(sel);

    const demand = {};
    active.forEach((s) => {
      for (const c of COURSES()) { const v0 = (s.courses?.[c.code] || "").replace(/^F (\d\d)$/, "F1 $1").replace(/^S (\d\d)$/, "S1 $1"); if (v0 === code) demand[c.code] = (demand[c.code] || 0) + 1; }
    });
    const termSecs = secs.filter((x) => x.term === code);
    const semSecs = secs.filter((x) => orderOf(x.term) && semesterOf(orderOf(x.term)) === semesterOf(sel));
    const courses = COURSES().filter((c) => (cfg.rotation[c.code] || []).includes(season) || termSecs.some((x) => x.course === c.code));
    // students whose course card puts a course in a term it isn't offered (likely a data-entry slip)
    const offRotation = COURSES().filter((c) => demand[c.code] && !courses.includes(c));
    const offWho = (code) => active.filter((s) => (s.courses?.[code] || "").replace(/^F (\d\d)$/, "F1 $1").replace(/^S (\d\d)$/, "S1 $1") === codeOf(sel));
    const fac = C.state.db.faculty || [];

    v.innerHTML = `
      <div class="filters" style="align-items:center">
        <select id="secTerm">${terms.map((o) => `<option value="${o}" ${o === sel ? "selected" : ""}>${esc(C.termLabel(codeOf(o)))}${o < cur ? " (past)" : o === cur ? " (current)" : ""}</option>`).join("")}</select>
        <span class="inline" style="align-items:center">
          <span class="fine">Another term:</span>
          <select id="secOtherSeason" style="width:auto" aria-label="Term">${SEASONS.map((x) => `<option value="${x}">${SEASON_LABEL[x]}</option>`).join("")}</select>
          <select id="secOtherYear" style="width:auto" aria-label="Year">${Array.from({ length: 11 }, (_, i) => new Date().getFullYear() + i).map((yy) => `<option>${yy}</option>`).join("")}</select>
          <button class="btn sm" id="secOtherGo">Go</button>
        </span>
        <span class="fine" id="secDirty"></span>
      </div>
      <div class="panel" style="padding:0"><div class="table-wrap"><table class="small-table">
        <thead><tr><th>Course</th><th class="num">Sections</th><th class="num">Seats</th><th class="num">Students enrolled</th><th class="num">Seats remaining</th><th></th></tr></thead>
        <tbody>${courses.map((c) => {
          const cs = termSecs.filter((x) => x.course === c.code);
          const st = courseStats(cs, demand[c.code] || 0);
          return `<tr data-crow="${c.code}"><td><strong>${c.code}</strong><div class="fine">${esc(c.title)}</div></td>
            <td class="num">${cs.length}</td><td class="num" data-tseats>${st.seats}</td><td class="num" data-tenr><span data-tenrn>${st.enrolled}</span><div class="fine ${st.differs ? "err" : "muted"}" data-tenrnote>${enrNote(st)}</div></td>
            ${remCell(st.seats, st.enrolled, "data-trem")}
            <td><button class="btn sm" data-add="${c.code}">+ Section</button></td></tr>
            ${cs.map((x) => `<tr data-sec="${esc(x.id)}"><td style="padding-left:24px" colspan="1"><span class="fine">Section</span> <input data-k="section" value="${esc(x.section)}" style="width:80px" placeholder="01W">${x.full ? ` <span class="chip">full semester</span>` : ""}</td>
              <td><input data-k="instructor" list="facList-${c.code.replace(" ", "")}" value="${esc(x.instructor)}" placeholder="Instructor"></td>
              <td class="num"><input data-k="cap" type="number" min="0" value="${esc(x.cap)}" style="width:70px" title="Seat cap"></td>
              <td class="num" colspan="1"><input data-k="enrolled" type="number" min="0" value="${esc(x.enrolled ?? "")}" style="width:70px" title="Students enrolled (leave blank to use course cards)" placeholder="${cs.length === 1 ? demand[c.code] || 0 : ""}"></td>
              <td><div data-rem style="text-align:right;margin-bottom:4px">${secRemHtml(x, cs, demand[c.code] || 0)}</div><input data-k="status" value="${esc(x.status)}" placeholder="Status"> <input data-k="note" value="${esc(x.note)}" placeholder="Note" style="margin-top:4px"></td>
              <td><button class="btn sm danger" data-del="${esc(x.id)}">✕</button></td></tr>`).join("")}
            <datalist id="facList-${c.code.replace(" ", "")}">${fac.filter((f) => !f.courses?.length || f.courses.includes(c.code)).map((f) => `<option value="${esc(f.name)}">`).join("")}</datalist>`;
        }).join("")}</tbody></table></div></div>
      ${offRotation.length ? `<div class="panel off-rot" role="status"><strong>Not offered in ${esc(C.termLabel(codeOf(sel)))} (per Rotation &amp; rules), but on students' course cards for this term:</strong>
        <ul>${offRotation.map((c) => `<li>${esc(c.code)}: ${offWho(c.code).map((s) => `<a href="#/student/${encodeURIComponent(s.cwid)}">${esc(C.fullName(s))}</a>`).join(", ")} <button class="btn sm" data-add="${c.code}">+ Section</button></li>`).join("")}</ul>
        <p class="fine" style="margin:0">Open the student and correct the term on the course card, or add a section here if the course really runs this term.</p></div>` : ""}
      <p class="inline" style="margin-top:12px"><button class="btn primary" id="secSave">Save sections</button><span class="fine">Seat cap defaults to ${cfg.defaultCap}. "Students enrolled" uses the numbers you enter for each section; when none are entered, it counts active students with the course on their card for this term. "Seats remaining" is seats minus students enrolled.</span></p>
      <p class="fine" style="margin-top:12px">Instructor details, approved courses and teaching history are on the <a href="#/instructors">Instructors</a> page.</p>`;

    let dirty = false;
    const markDirty = () => { dirty = true; $("#secDirty").textContent = "Unsaved changes"; };
    $("#secTerm").addEventListener("change", (e) => { if (dirty && !confirm("Discard unsaved section changes?")) return; C.ssSet("bascom.secTerm", Number(e.target.value)); renderSections(v); });
    $("#secOtherGo").addEventListener("click", () => {
      if (dirty && !confirm("Discard unsaved section changes?")) return;
      C.ssSet("bascom.secTerm", Number($("#secOtherYear").value) * 10 + SORD[$("#secOtherSeason").value]);
      renderSections(v);
    });
    $$("[data-sec] input", v).forEach((el) => el.addEventListener("input", () => {
      const x = secs.find((y) => y.id === el.closest("[data-sec]").dataset.sec);
      x[el.dataset.k] = el.type === "number" ? (el.value === "" ? null : Number(el.value)) : el.value;
      if (el.dataset.k === "cap" || el.dataset.k === "enrolled") {
        // update this course's sections and totals as you type
        const cs = secs.filter((y) => y.term === x.term && y.course === x.course), cards = demand[x.course] || 0;
        for (const y of cs) { const r = $(`[data-sec="${CSS.escape(y.id)}"] [data-rem]`, v); if (r) r.innerHTML = secRemHtml(y, cs, cards); }
        const st = courseStats(cs, cards), row = $(`[data-crow="${x.course}"]`, v);
        $("[data-tseats]", row).textContent = st.seats; $("[data-tenrn]", row).textContent = st.enrolled;
        const nt = $("[data-tenrnote]", row); nt.textContent = enrNote(st); nt.className = `fine ${st.differs ? "err" : "muted"}`;
        const tr = $("[data-trem]", row); tr.textContent = remText(st.seats, st.enrolled); tr.className = `num ${remClass(st.seats, st.enrolled)}`;
      }
      markDirty();
    }));
    const save = async () => {
      try { await C.api("meta/sections", { method: "PUT", body: JSON.stringify({ value: secs }) }); C.state.db.sections = secs; C.toast("Sections saved"); renderSections(v); }
      catch (e) { C.toast(e.message, true); }
    };
    $$("[data-add]", v).forEach((b) => b.addEventListener("click", async () => {
      secs.push({ id: C.uid(), term: code, full: false, course: b.dataset.add, section: "", enrolled: null, cap: cfg.defaultCap, instructor: "", status: "", note: "" });
      await save();
    }));
    $$("[data-del]", v).forEach((b) => b.addEventListener("click", async () => {
      if (!confirm("Remove this section?")) return;
      secs.splice(secs.findIndex((y) => y.id === b.dataset.del), 1);
      await save();
    }));
    $("#secSave").addEventListener("click", save);
  }

  // ---------- Rotation & rules ----------
  function renderRules(v) {
    const cfg = settings();
    const canEdit = C.isAdmin();
    v.innerHTML = `<div class="panel">
      <h2>Course rotation</h2>
      <p class="muted">Which 8-week terms each course is normally offered in. Used for section planning.${canEdit ? "" : " Only administrators can change these."}</p>
      <div class="table-wrap"><table class="small-table"><thead><tr><th>Course</th>${SEASONS.map((x) => `<th style="text-align:center">${SEASON_LABEL[x]}</th>`).join("")}</tr></thead>
      <tbody>${COURSES().map((c) => `<tr><td><strong>${c.code}</strong> <span class="fine">${esc(c.title)}</span></td>${SEASONS.map((x) => `<td style="text-align:center"><input type="checkbox" style="width:auto" data-rot="${c.code}" data-season="${x}" ${(cfg.rotation[c.code] || []).includes(x) ? "checked" : ""} ${canEdit ? "" : "disabled"}></td>`).join("")}</tr>`).join("")}</tbody></table></div>
      <h2 style="margin-top:18px">Sections</h2>
      <div class="form-grid">
        <label>Default seats per section<input type="number" id="rSeats" min="1" value="${cfg.defaultCap}" ${canEdit ? "" : "disabled"}></label>
      </div>
      ${canEdit ? `<p style="margin-top:12px"><button class="btn primary" id="rSave">Save</button> <button class="btn" id="rReset">Reset to defaults</button></p>` : ""}
    </div>`;
    // term calendar: start date of each 8-week term (used for "week of term" and registration deadlines)
    const cal = C.state.db.termCalendar || {};
    const y0 = new Date().getFullYear() - 1;
    const calTerms = []; for (let y = y0; y <= y0 + 3; y++) for (const sn of SEASONS) calTerms.push(`${sn} ${String(y).slice(-2)}`);
    v.insertAdjacentHTML("beforeend", `<div class="panel" style="margin-top:16px" id="termCal">
      <h2>Term calendar</h2>
      <p class="muted">The first day of each 8-week term. Used to tell which week of a term something happened in (for example, drops in weeks 1–4) and for registration deadlines.${canEdit ? "" : " Only administrators can change these."}</p>
      <div class="cal-grid">${calTerms.map((code) => `<label>${esc(C.termLabel(code))}<input type="date" data-cal="${code}" value="${esc(cal[code] || "")}" ${canEdit ? "" : "disabled"}></label>`).join("")}</div>
      ${canEdit ? `<p style="margin-top:12px"><button class="btn primary" id="calSave">Save term calendar</button></p>` : ""}</div>`);
    $("#calSave", v)?.addEventListener("click", async () => {
      const value = { ...cal };
      $$("[data-cal]", v).forEach((el) => { if (el.value) value[el.dataset.cal] = el.value; else delete value[el.dataset.cal]; });
      try { await C.api("meta/termCalendar", { method: "PUT", body: JSON.stringify({ value }) }); C.state.db.termCalendar = value; C.toast("Term calendar saved"); renderRules(v); }
      catch (e) { C.toast(e.message, true); }
    });
    if (!canEdit) return;
    const save = async (value) => {
      try { await C.api("meta/settings", { method: "PUT", body: JSON.stringify({ value }) }); C.state.db.settings = value; C.toast("Rules saved"); renderRules(v); }
      catch (e) { C.toast(e.message, true); }
    };
    $("#rSave").addEventListener("click", () => {
      const rotation = {};
      COURSES().forEach((c) => (rotation[c.code] = $$(`[data-rot="${c.code}"]:checked`, v).map((x) => x.dataset.season)));
      save({ rotation, defaultCap: Number($("#rSeats").value) || 25 });
    });
    $("#rReset").addEventListener("click", () => confirm("Reset the rotation and seat default?") && save({}));
  }

  // ====================================================================
  // Graduation pipeline
  // ====================================================================
  C.routes.graduation = (v) => {
    const stages = C.GRAD_STAGES;
    const termF = C.ssGet("bascom.gradTerm", "");
    const all = C.students().filter((s) => s.status === "Active");
    const cands = all.filter((s) => s.gradTerm || s.gradStage || C.metrics(s).ready);
    const terms = [...new Set(cands.map((s) => s.gradTerm).filter(Boolean))].sort((a, b) => gradSort(a) - gradSort(b));
    const shown = cands.filter((s) => !termF || s.gradTerm === termF);
    const nextGrad = gradLabel(upcomingTerms(3).find((o) => o % 10 === 2 || o % 10 === 5) || 0);
    const suggest = all.filter((s) => !s.gradStage && !C.metrics(s).ready && C.metrics(s).projected === (termF || nextGrad)).map((s) => ({ s }));

    const card = (s) => {
      const m = C.metrics(s);
      const issues = [];
      if (m.done < 11) issues.push(`${11 - m.done} course(s) left`);
      if (m.late) issues.push(`${m.late} course(s) to verify`);
      if (s.genEd !== "Complete") issues.push("Gen Ed not complete");
      if (s.lower44 !== "Complete") issues.push("Lower 44 not complete");
      if (s.transcripts !== "Evaluated") issues.push("Transcript evaluation not complete");
      return `<div class="card" draggable="true" data-cwid="${esc(s.cwid)}">
        <a href="#/student/${encodeURIComponent(s.cwid)}"><strong>${esc(s.last)}, ${esc(s.first)}</strong></a>
        <span class="fine">${esc(s.gradTerm || "No grad term")} · ${m.done}/11 courses</span>
        ${issues.length ? `<span class="warn">${issues.map(esc).join(" · ")}</span>` : `<span class="okline">✓ All requirements met</span>`}
        <span class="fine">Program Completion: <strong class="${C.completion(s) === "Accepted" ? "gap-ok" : ""}">${esc(C.completion(s))}</strong></span>
        <select data-move="${esc(s.cwid)}">${[...stages, "Graduated"].map((x) => `<option ${(s.gradStage || "Candidate") === x ? "selected" : ""}>${x}</option>`).join("")}</select>
      </div>`;
    };
    v.innerHTML = `
      <div class="page-head"><div><h1>Graduation</h1><div class="muted">${shown.length} candidate${shown.length === 1 ? "" : "s"}. Drag cards between stages, or use each card's menu.</div></div>
        <select id="gTerm" style="width:auto"><option value="">All graduation terms</option>${terms.map((t) => `<option ${termF === t ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></div>
      ${suggest.length ? `<div class="panel" style="margin-bottom:14px"><strong>${suggest.length} student(s)</strong> are on track to finish in ${esc(termF || nextGrad)} but aren't on the board yet.
        <button class="btn sm primary" id="gAdd">Add them as candidates</button> <a href="javascript:void 0" id="gShow" class="fine">show names</a><div id="gNames" class="fine hidden" style="margin-top:6px">${suggest.map(({ s }) => `<a href="#/student/${encodeURIComponent(s.cwid)}">${esc(C.fullName(s))}</a>`).join(", ")}</div></div>` : ""}
      <div class="board">${[...stages, "Graduated"].map((st) => {
        const list = st === "Graduated" ? [] : shown.filter((s) => (s.gradStage || "Candidate") === st).sort((a, b) => C.sortName(a).localeCompare(C.sortName(b)));
        return `<div class="col" data-stage="${esc(st)}"><h3><span>${esc(st)}</span><span>${st === "Graduated" ? "" : list.length}</span></h3>
          ${st === "Graduated" ? `<p class="fine">Drop a student here to mark them graduated. They'll move to the Graduated status.</p>` : list.map(card).join("")}</div>`;
      }).join("")}</div>`;

    const move = async (cwid, stage) => {
      const s = structuredClone(C.state.db.students[cwid]);
      if (stage === "Graduated") {
        if (!confirm(`Mark ${C.fullName(s)} as graduated${s.gradTerm ? ` (${s.gradTerm})` : ""}?`)) return C.routes.graduation(v);
        s.status = "Graduated";
      } else { s.gradStage = stage; C.linkFields(s, "gradStage"); }
      await C.saveStudent(s, { immediate: true });
      C.routes.graduation(v);
    };
    $("#gTerm").addEventListener("change", (e) => { C.ssSet("bascom.gradTerm", e.target.value); C.routes.graduation(v); });
    $("#gShow")?.addEventListener("click", () => $("#gNames").classList.toggle("hidden"));
    $("#gAdd")?.addEventListener("click", async () => {
      const updates = suggest.map(({ s }) => ({ ...structuredClone(s), gradStage: "Candidate", gradTerm: s.gradTerm || C.metrics(s).projected }));
      for (const s of updates) await C.saveStudent(s, { immediate: true });
      C.toast(`${updates.length} candidate(s) added`); C.routes.graduation(v);
    });
    $$("[data-move]", v).forEach((sel) => sel.addEventListener("change", () => move(sel.dataset.move, sel.value)));
    $$(".card", v).forEach((c) => c.addEventListener("dragstart", (e) => e.dataTransfer.setData("text/plain", c.dataset.cwid)));
    $$(".col", v).forEach((col) => {
      col.addEventListener("dragover", (e) => { e.preventDefault(); col.classList.add("drag"); });
      col.addEventListener("dragleave", () => col.classList.remove("drag"));
      col.addEventListener("drop", (e) => { e.preventDefault(); col.classList.remove("drag"); const cwid = e.dataTransfer.getData("text/plain"); if (cwid) move(cwid, col.dataset.stage); });
    });
  };
  function gradSort(t) { const m = String(t).match(/(Spring|Summer|Fall)\s+(\d{4})/); return m ? Number(m[2]) * 10 + { Spring: 1, Summer: 2, Fall: 3 }[m[1]] : 99999; }

  // ====================================================================
  // Admin: users | rollover | audit | restore points
  // ====================================================================
  C.routes.admin = (v, tab) => {
    if (!C.isAdmin()) { v.innerHTML = `<p class="empty">Administrators only.</p>`; return; }
    tab = tab || "users";
    v.innerHTML = `<div class="page-head"><div><h1>Admin</h1></div></div>
      ${tabs("admin", [{ key: "users", label: "Staff accounts" }, { key: "audits", label: "Semester audits" }, { key: "onboarding", label: "New-student follow-up" }, { key: "alerts", label: "Early alerts" }, { key: "rollover", label: "Term rollover" }, { key: "audit", label: "Audit log" }, { key: "restore", label: "Restore points" }, { key: "email", label: "Email reminders" }], tab)}
      <div id="tabBody"></div>`;
    const body = $("#tabBody", v);
    ({ users: renderUsers, audits: (b) => C.audits.page(b), onboarding: renderOnboarding, alerts: renderAlertRules, rollover: renderRollover, audit: renderAudit, restore: renderRestore, email: renderEmailAdmin }[tab] || renderUsers)(body);
  };
  const genPassword = () => { const a = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789"; const b = new Uint32Array(14); crypto.getRandomValues(b); return [...b].map((x) => a[x % a.length]).join(""); };

  async function renderUsers(v) {
    v.innerHTML = `<p class="muted">Loading…</p>`;
    let users;
    try { users = await C.api("users"); } catch (e) { v.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    const tmp = genPassword();
    v.innerHTML = `
      <div class="panel" style="margin-bottom:16px">
        <h2>Add a staff member</h2>
        <div class="form-grid">
          <label>Name<input id="nuName"></label><label>Email<input id="nuEmail" type="email"></label>
          <label>Role<select id="nuRole"><option value="advisor">Advisor</option><option value="admin">Administrator</option></select></label>
          <label>Temporary password<input id="nuPw" value="${tmp}"></label>
        </div>
        <p style="margin-top:10px"><button class="btn primary" id="nuAdd">Create account</button> <span class="fine">Give them the temporary password in person or by phone. They'll be asked to choose their own the first time they sign in.</span></p>
      </div>
      <div class="panel" style="padding:0"><div class="table-wrap"><table class="small-table">
        <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Active</th>${C.state.emailConfigured ? "<th>Email digest</th>" : ""}<th>Last sign-in</th><th></th></tr></thead>
        <tbody>${users.map((u) => `<tr data-u="${esc(u.id)}">
          <td><input data-k="name" value="${esc(u.name)}"></td><td><input data-k="email" value="${esc(u.email)}"></td>
          <td><select data-k="role"><option value="advisor" ${u.role === "advisor" ? "selected" : ""}>Advisor</option><option value="admin" ${u.role === "admin" ? "selected" : ""}>Administrator</option></select></td>
          <td><input type="checkbox" data-k="active" style="width:auto" ${u.active ? "checked" : ""}></td>
          ${C.state.emailConfigured ? `<td><input type="checkbox" data-k="digest" style="width:auto" ${u.digest ? "checked" : ""}></td>` : ""}
          <td class="fine">${u.lastLogin ? esc(C.fmtDateTime(u.lastLogin)) : "never"}</td>
          <td><button class="btn sm" data-reset="${esc(u.id)}">Reset password</button></td></tr>`).join("")}</tbody></table></div></div>
      <p class="fine" style="margin-top:8px">Advisors can view and edit students, follow-ups, plans and sections. Administrators can also manage accounts, run term rollovers, delete students, replace the whole roster on import, see the audit log, and restore earlier versions. Turning someone off (unchecking Active) signs them out right away.</p>`;
    $("#nuAdd").addEventListener("click", async () => {
      try {
        await C.api("users", { method: "POST", body: JSON.stringify({ name: $("#nuName").value, email: $("#nuEmail").value, role: $("#nuRole").value, password: $("#nuPw").value }) });
        C.toast("Account created"); C.state.directory = await C.api("directory"); renderUsers(v);
      } catch (e) { C.toast(e.message, true); }
    });
    $$("[data-u] [data-k]", v).forEach((el) => el.addEventListener("change", async () => {
      const id = el.closest("[data-u]").dataset.u;
      const val = el.type === "checkbox" ? el.checked : el.value;
      try { await C.api("users/" + id, { method: "PUT", body: JSON.stringify({ [el.dataset.k]: val }) }); C.toast("Saved"); C.state.directory = await C.api("directory"); }
      catch (e) { C.toast(e.message, true); renderUsers(v); }
    }));
    $$("[data-reset]", v).forEach((b) => b.addEventListener("click", async () => {
      const pw = prompt("New temporary password (10+ characters). They'll be asked to change it at next sign-in:", genPassword());
      if (!pw) return;
      try { await C.api("users/" + b.dataset.reset, { method: "PUT", body: JSON.stringify({ password: pw }) }); C.toast("Password reset"); }
      catch (e) { C.toast(e.message, true); }
    }));
  }

  // ---------- Early-alert rules ----------
  const CONTACT_TYPES = ["Email", "Call", "Meeting", "Advising", "Note", "Degree audit", "Registration"];
  const ALERT_DEFAULT = {
    earlyDrop: { on: true, hours: 48, owner: "" },
    noReg: { on: true, owner: "", checkDates: {} },
    transcript: { on: true, owner: "" },
    noContact: { on: true, days: 30, owner: "", types: ["Email", "Call", "Meeting", "Advising"] },
  };
  function renderAlertRules(v) {
    const saved = C.state.db.alertRules, r = structuredClone(saved || ALERT_DEFAULT);
    for (const k of Object.keys(ALERT_DEFAULT)) r[k] = { ...ALERT_DEFAULT[k], ...(r[k] || {}) };
    const M = C.metricDefs, weeks = M.def("earlyDrop").params.weeks, flagDays = M.def("transcriptTurnaround").params.flagDays;
    const cur = C.currentTermOrder(), y = Math.floor(cur / 10), sem = cur % 10 <= 2 ? 1 : cur % 10 === 3 ? 3 : 4;
    const nextSems = []; { let yy = y, s = sem; for (let i = 0; i < 3; i++) { s = s === 1 ? 3 : s === 3 ? 4 : 1; if (s === 1) yy++; nextSems.push(`${{ 1: "Spring", 3: "Summer", 4: "Fall" }[s]} ${yy}`); } }
    const ownerSel = (k) => `<label>Owner<select data-owner="${k}"><option value="">Student's last advisor</option>${C.state.directory.map((u) => `<option value="${esc(u.id)}" ${r[k].owner === u.id ? "selected" : ""}>${esc(u.name)}</option>`).join("")}</select></label>`;
    const rule = (k, title, x, y2, z, body) => `<div class="panel alert-rule" data-rule="${k}">
      <h2 class="inline" style="align-items:center;justify-content:space-between"><span>${title}</span>
        <label class="inline fine" style="align-items:center;font-weight:400"><input type="checkbox" data-on="${k}" ${r[k].on ? "checked" : ""} style="width:auto"> On</label></h2>
      <div class="xyz"><div><strong class="fine">X · What we watch</strong><p class="fine">${x}</p></div><div><strong class="fine">Y · What it tells us</strong><p class="fine">${y2}</p></div><div><strong class="fine">Z · Action</strong><p class="fine">${z}</p></div></div>
      <div class="form-grid" style="margin-top:10px">${body}${ownerSel(k)}</div></div>`;
    const counts = {}; C.students().forEach((s) => (s.tasks || []).forEach((t) => { if (t.auto === "alert" && !t.done) counts[t.alert] = (counts[t.alert] || 0) + 1; }));
    v.innerHTML = `<div class="panel"><h2>Early alerts</h2>
        <p class="muted">Each rule creates a follow-up on the student's record with an owner and a due date. Closing one asks for a resolution note. Alerts for registration, transcripts and contact close themselves when the situation clears; early-drop outreach is always closed by a person.</p>
        <p class="fine">${saved ? `Rules are running. Open alerts: ${Object.keys(ALERT_DEFAULT).map((k) => `${C.ALERT_LABELS[k]} ${counts[k] || 0}`).join(" · ")} · <a href="#/tasks/alerts">See them on Follow-ups</a>` : `<strong>Rules aren't running yet.</strong> Review the settings below and press Save to start them.`}
        ${saved?.savedBy ? ` · Last changed ${esc(C.fmtDate(saved.savedAt))} by ${esc(saved.savedBy)}` : ""}</p>
        <p class="fine">Owner: the person chosen for each rule; if none is chosen, the staff member who last logged activity with the student; if there's no activity, the alert is marked Unassigned.</p></div>
      ${rule("earlyDrop", "Drop in weeks 1–" + esc(weeks), `A drop recorded in the first ${esc(weeks)} weeks of an 8-week term (term start dates from Planning → Rotation & rules → Term calendar).`, "The student is leaving before they've settled in.", "An outreach follow-up due within the hours set here.",
        `<label>Reach out within (hours)<input type="number" min="1" data-k="hours" value="${esc(r.earlyDrop.hours)}"></label><label>Early = first (weeks)<input type="number" min="1" max="8" data-metric="earlyDrop.weeks" value="${esc(weeks)}"></label>`)}
      ${rule("noReg", "Enrolled but not registered for next semester", "An Active student with courses still to take who has no course on their card for the semester by its check date.", "The student may be stopping out.", "An outreach follow-up due 2 days after the check date passes; closes itself when a course for that semester is added.",
        nextSems.map((l) => `<label>Check date for ${esc(l)}<input type="date" data-check="${esc(l)}" value="${esc(r.noReg.checkDates[l] || "")}"></label>`).join(""))}
      ${rule("transcript", "Transcript evaluation open too long", `A transcript at "Received – evaluation pending" for more than the days set here.`, "Evaluations are holding up admission.", "A follow-up due today; closes itself when the transcript status changes.",
        `<label>Flag after (days)<input type="number" min="1" data-metric="transcriptTurnaround.flagDays" value="${esc(flagDays)}"></label>`)}
      ${rule("noContact", "No advising contact", "An Active or Admitted student with no contact of the chosen kinds in the activity log for the days set here (counted from the later of: last contact, when the student was added, when this rule was turned on).", "The student may be drifting without support.", "A follow-up due in 3 days; closes itself when contact is logged.",
        `<label>No contact in (days)<input type="number" min="1" data-k="days" value="${esc(r.noContact.days)}"></label><div class="fine" style="grid-column:1/-1">Counts as contact: ${CONTACT_TYPES.map((t) => `<label class="inline" style="display:inline-flex;align-items:center;margin-right:10px;font-weight:400"><input type="checkbox" data-ct="${t}" ${r.noContact.types.includes(t) ? "checked" : ""} style="width:auto"> ${t}</label>`).join("")}</div>`)}
      <p class="inline"><button class="btn primary" id="alSave">Save${saved ? "" : " and start the rules"}</button></p>
      <p class="fine">The early-drop weeks and transcript days are the same numbers as in Reports → Metric definitions, so the report and the alert always agree.</p>`;
    $("#alSave").addEventListener("click", async () => {
      const value = structuredClone(r), at = new Date().toISOString();
      for (const k of Object.keys(ALERT_DEFAULT)) {
        const box = v.querySelector(`[data-rule="${k}"]`);
        const on = box.querySelector(`[data-on="${k}"]`).checked;
        if (on && !(saved?.[k]?.on)) value[k].since = at; // a rule only looks at what happens after it's turned on
        value[k].on = on; value[k].owner = box.querySelector(`[data-owner="${k}"]`).value;
        box.querySelectorAll("[data-k]").forEach((i) => (value[k][i.dataset.k] = Math.max(1, Number(i.value) || ALERT_DEFAULT[k][i.dataset.k])));
      }
      value.noReg.checkDates = { ...(r.noReg.checkDates || {}) }; v.querySelectorAll("[data-check]").forEach((i) => { if (i.value) value.noReg.checkDates[i.dataset.check] = i.value; else delete value.noReg.checkDates[i.dataset.check]; });
      value.noContact.types = [...v.querySelectorAll("[data-ct]:checked")].map((i) => i.dataset.ct);
      if (!value.noContact.types.length) return C.toast("Choose at least one kind of activity that counts as contact.", true);
      value.savedAt = at; value.savedBy = C.state.user;
      try {
        // shared numbers go to the metric definitions
        const md = structuredClone(C.state.db.metricDefs || {}); let mdChanged = false;
        v.querySelectorAll("[data-metric]").forEach((i) => { const [id, p] = i.dataset.metric.split("."), n = Math.max(1, Number(i.value) || 0); if (n && n !== Number(M.def(id).params[p])) { md[id] = { ...(md[id] || {}), params: { ...(md[id]?.params || {}), [p]: n }, updatedAt: C.today(), updatedBy: C.state.user }; mdChanged = true; } });
        if (mdChanged) { await C.api("meta/metricDefs", { method: "PUT", body: JSON.stringify({ value: md }) }); C.state.db.metricDefs = md; }
        await C.api("meta/alertRules", { method: "PUT", body: JSON.stringify({ value }) }); C.state.db.alertRules = value;
        await C.loadData(); C.toast("Early-alert rules saved"); renderAlertRules(v);
      } catch (e) { C.toast(e.message, true); }
    });
    if (!C.isAdmin()) { v.querySelectorAll("input, select, button#alSave").forEach((e) => (e.disabled = true)); v.insertAdjacentHTML("afterbegin", `<p class="fine">Only administrators can change these rules.</p>`); }
  }

  // ---------- New-student follow-up settings ----------
  function renderOnboarding(v) {
    const o = C.onboarding();
    v.innerHTML = `<div class="panel">
      <h2>Automatic follow-up for new students</h2>
      <p class="muted">When someone adds a student with <strong>+ Add student</strong>, the CRM creates this follow-up on the student's record, assigned to that person, with a reminder. Each item gets its own checkbox, and the follow-up completes itself when every item is checked.</p>
      <label class="inline" style="align-items:center;font-weight:400;margin:6px 0 12px"><input type="checkbox" id="obOn" style="width:auto" ${o.enabled ? "checked" : ""}> Create this follow-up for every new student</label>
      <div class="form-grid">
        <label>Follow-up title<input id="obTitle" value="${esc(o.title)}"></label>
        <label>Due this many days after the student is added<input id="obDays" type="number" min="1" max="90" value="${esc(o.days)}"></label>
        <label>Reminder time on the due date<input id="obTime" type="time" value="${esc(o.time)}"></label>
      </div>
      <label style="margin-top:12px">Checklist items (one per line)<textarea id="obItems" rows="6">${esc((o.items || []).join("\n"))}</textarea></label>
      <p class="inline" style="margin-top:10px"><button class="btn primary" id="obSave">Save</button><button class="btn" id="obReset">Reset to default</button></p>
      <p class="fine">Changes apply to students added from now on. Existing follow-ups aren't changed.</p>
    </div>`;
    const save = async (value) => {
      try { await C.api("meta/onboarding", { method: "PUT", body: JSON.stringify({ value }) }); C.state.db.onboarding = value; C.toast("Saved"); renderOnboarding(v); }
      catch (e) { C.toast(e.message, true); }
    };
    $("#obSave").addEventListener("click", () => {
      const items = $("#obItems").value.split("\n").map((x) => x.trim()).filter(Boolean);
      if (!items.length) return C.toast("Add at least one checklist item.", true);
      save({ enabled: $("#obOn").checked, title: $("#obTitle").value.trim() || "New student check-in", days: Math.max(1, Number($("#obDays").value) || 7), time: $("#obTime").value || "09:00", items });
    });
    $("#obReset").addEventListener("click", () => confirm("Reset the new-student follow-up to the default?") && save({ ...C.ONBOARDING_DEFAULT }));
  }

  // ---------- Term rollover ----------
  function renderRollover(v) {
    const cur = C.currentTermOrder();
    const active = C.students().filter((s) => s.status === "Active");
    const counts = {};
    active.forEach((s) => Object.values(s.courses || {}).forEach((val) => { const o = orderOf(val); if (o && o <= cur) counts[val] = (counts[val] || 0) + 1; }));
    const terms = Object.keys(counts).sort((a, b) => orderOf(a) - orderOf(b));
    let term = C.ssGet("bascom.rollTerm", "");
    if (!terms.includes(term)) term = terms.filter((t) => orderOf(t) < cur).pop() || terms[0] || "";
    const items = [];
    active.forEach((s) => C.COURSES.forEach((c) => { if (s.courses?.[c.code] === term) items.push({ s, course: c.code }); }));
    items.sort((a, b) => a.course.localeCompare(b.course) || C.sortName(a.s).localeCompare(C.sortName(b.s)));
    const byCourse = {};
    items.forEach((it) => (byCourse[it.course] = byCourse[it.course] || []).push(it));

    v.innerHTML = !terms.length ? `<p class="empty">No past or current terms have scheduled courses waiting to be closed out.</p>` : `
      <div class="panel" style="margin-bottom:14px">
        <p>After grades post, close out a term in one step. Everyone in the list is set to <strong>Complete</strong> unless you change them.
          Choose <strong>Didn't complete</strong> for withdrawals or failing grades: the course goes back to <em>not scheduled</em> so it shows up in study plans again.
          A restore point is saved first, so you can undo this from <a href="#/admin/restore">Restore points</a>.</p>
        <div class="filters" style="margin:0;align-items:center">
          <select id="rTerm">${terms.map((t) => `<option value="${t}" ${t === term ? "selected" : ""}>${esc(C.termLabel(t))} — ${counts[t]} enrollments${orderOf(t) === cur ? " (current term)" : ""}</option>`).join("")}</select>
          <input type="search" id="rFind" placeholder="Find a student…">
          <button class="btn primary" id="rApply">Close out ${esc(C.termLabel(term))}</button>
        </div>
        ${orderOf(term) === cur ? `<p class="err fine">This is the current term. Only close it out once final grades are posted.</p>` : ""}
      </div>
      ${Object.entries(byCourse).map(([course, list]) => `<div class="panel" style="margin-bottom:12px">
        <h2>${esc(course)} <span class="fine">${list.length} student(s)</span> <button class="btn sm" data-allc="${course}">All complete</button></h2>
        <div class="table-wrap"><table class="small-table"><tbody>${list.map((it) => `<tr data-row="${esc(it.s.cwid)}|${course}" data-name="${esc(C.fullName(it.s).toLowerCase())}">
          <td><a href="#/student/${encodeURIComponent(it.s.cwid)}">${esc(it.s.last)}, ${esc(it.s.first)}</a> <span class="fine">${esc(it.s.cwid)}</span></td>
          <td style="width:260px"><select data-res><option value="complete">✓ Complete</option><option value="clear">✗ Didn't complete — reschedule</option><option value="keep">Leave as is</option></select></td></tr>`).join("")}</tbody></table></div></div>`).join("")}`;
    if (!terms.length) return;
    $("#rTerm").addEventListener("change", (e) => { C.ssSet("bascom.rollTerm", e.target.value); renderRollover(v); });
    $("#rFind").addEventListener("input", (e) => { const q = e.target.value.toLowerCase(); $$("[data-row]", v).forEach((r) => (r.style.display = !q || r.dataset.name.includes(q) || r.dataset.row.toLowerCase().includes(q) ? "" : "none")); });
    $$("[data-allc]", v).forEach((b) => b.addEventListener("click", () => $$(`[data-row$="|${b.dataset.allc}"] select`, v).forEach((s) => (s.value = "complete"))));
    $("#rApply").addEventListener("click", async () => {
      const rows = $$("[data-row]", v).map((r) => { const [cwid, course] = r.dataset.row.split("|"); return { cwid, course, result: $("select", r).value }; });
      const n = (k) => rows.filter((r) => r.result === k).length;
      if (!confirm(`Close out ${C.termLabel(term)}?\n\n${n("complete")} marked Complete\n${n("clear")} sent back for rescheduling\n${n("keep")} left as is`)) return;
      try {
        const r = await C.rolloverBatched(term, rows.filter((x) => x.result !== "keep"), (d, n) => C.toast(`Closing out… ${d} of ${n} students`));
        await C.loadData();
        C.toast(`${C.termLabel(term)} closed out: ${r.completed} complete, ${r.cleared} to reschedule`);
        renderRollover(v);
      } catch (e) { C.toast(e.message, true); }
    });
  }

  // ---------- Audit log ----------
  async function renderAudit(v) {
    const month = C.ssGet("bascom.auditMonth", new Date().toISOString().slice(0, 7));
    v.innerHTML = `<p class="muted">Loading…</p>`;
    let data;
    try { data = await C.api("audit?month=" + month); } catch (e) { v.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    const label = { login: "Signed in", "login.failed": "Failed sign-in", "student.update": "Edited student", "student.create": "Added student", "student.delete": "Deleted student", import: "Import", rollover: "Term rollover", "bulk.courses": "Bulk course update", "snapshot.restore": "Restored data", "export.data": "Exported data", "user.create": "Added account", "user.update": "Changed account", "user.password": "Changed password", "user.setup": "Initial setup", "meta.sections": "Edited sections", "meta.settings": "Edited plan rules", "meta.faculty": "Edited faculty", "auto.graduate": "Moved to Alumni", "import.retired": "Retired spreadsheet", "import.enabled": "Re-enabled imports", "semester.audit": "Semester audit completed", "semester.audit.reopen": "Semester audit reopened", "notes.migrated": "Moved notes to activity log", "export.backup": "Downloaded backup", "data.cleanup": "Cleaned up removed fields" };
    v.innerHTML = `
      <div class="filters" style="align-items:center">
        <input type="month" id="aMonth" value="${month}" style="width:auto">
        <input type="search" id="aQ" placeholder="Filter by person, student, action…">
        <button class="btn" id="aCsv">Download CSV</button>
        <span class="fine">${data.entries.length} entries</span>
      </div>
      <div class="panel" style="padding:0"><div class="table-wrap"><table class="small-table">
        <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Student</th><th>Details</th></tr></thead>
        <tbody>${data.entries.map((e) => `<tr data-text="${esc([e.by, e.action, label[e.action], e.student, e.cwid, e.summary].join(" ").toLowerCase())}">
          <td class="fine" style="white-space:nowrap">${esc(C.fmtDateTime(e.at))}</td><td>${esc(e.by)}</td>
          <td>${e.action === "login.failed" ? `<span class="pill bad">${esc(label[e.action])}</span>` : esc(label[e.action] || e.action)}</td>
          <td>${e.cwid ? `<a href="#/student/${encodeURIComponent(e.cwid)}">${esc(e.student || e.cwid)}</a>` : ""}</td>
          <td class="fine">${esc(e.summary || "")}</td></tr>`).join("") || `<tr><td colspan="5" class="empty">No activity this month.</td></tr>`}</tbody>
      </table></div></div>`;
    $("#aMonth").addEventListener("change", (e) => { C.ssSet("bascom.auditMonth", e.target.value); renderAudit(v); });
    $("#aQ").addEventListener("input", (e) => { const q = e.target.value.toLowerCase(); $$("[data-text]", v).forEach((r) => (r.style.display = r.dataset.text.includes(q) ? "" : "none")); });
    $("#aCsv").addEventListener("click", () => {
      const q = (x) => `"${String(x ?? "").replace(/"/g, '""')}"`;
      const csv = [["When", "Who", "Action", "CWID", "Student", "Details"].map(q).join(","), ...data.entries.map((e) => [e.at, e.by, label[e.action] || e.action, e.cwid, e.student, e.summary].map(q).join(","))].join("\r\n");
      C.download(new Blob([csv], { type: "text/csv" }), `bascom-audit-${month}.csv`);
    });
  }

  // ---------- Restore points ----------
  async function renderRestore(v) {
    v.innerHTML = `<p class="muted">Loading…</p>`;
    let list;
    try { list = await C.api("snapshots"); } catch (e) { v.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    v.innerHTML = `<p class="muted">A restore point is saved automatically before every import, term rollover, bulk plan update and restore. The last 30 are kept.
      Restoring replaces <strong>all</strong> CRM data with that copy. A safety copy of the current data is saved first.</p>
      <div class="panel" style="padding:0"><div class="table-wrap"><table class="small-table">
        <thead><tr><th>Saved</th><th>By</th><th>Reason</th><th class="num">Students</th><th></th></tr></thead>
        <tbody>${list.map((x) => `<tr><td>${esc(C.fmtDateTime(x.at))}</td><td>${esc(x.by)}</td><td>${esc(x.reason)}</td><td class="num">${x.students}</td>
          <td><button class="btn sm danger" data-snap="${esc(x.id)}">Restore</button></td></tr>`).join("") || `<tr><td colspan="5" class="empty">No restore points yet.</td></tr>`}</tbody>
      </table></div></div>`;
    $$("[data-snap]", v).forEach((b) => b.addEventListener("click", async () => {
      const x = list.find((y) => y.id === b.dataset.snap);
      if (!confirm(`Restore ALL data to ${C.fmtDateTime(x.at)} (${x.reason})?\n\nAny changes made since then, including notes and follow-ups, will be undone.`)) return;
      try { await C.api(`snapshots/${encodeURIComponent(x.id)}/restore`, { method: "POST" }); await C.loadData(); C.toast("Data restored"); renderRestore(v); }
      catch (e) { C.toast(e.message, true); }
    }));
  }

  // ---------- Email reminders (admin view) ----------
  async function renderEmailAdmin(v) {
    let users = [];
    try { users = await C.api("users"); } catch { /* ignore */ }
    const on = users.filter((u) => u.active && u.digest);
    v.innerHTML = `<div class="panel">
      <h2>Morning email digest</h2>
      <p>Status: ${C.state.emailConfigured ? `<span class="pill ok">Email sending is set up</span>` : `<span class="pill plan">Not set up yet</span>`}</p>
      <p>Each weekday at about 8 AM Central, everyone who has turned it on gets an email listing how many of <em>their</em> follow-ups are overdue, due today, or have a reminder due, with a link to the CRM.
        By default the email contains <strong>no student names</strong>, only counts and a link. Each person can opt in to names on their account page.</p>
      <p><strong>${on.length}</strong> staff member(s) have it turned on${on.length ? `: ${on.map((u) => esc(u.name)).join(", ")}` : ""}.</p>
      ${C.state.emailConfigured ? "" : `<h3 style="margin-top:16px">How to turn on email sending</h3>
        <ol>
          <li>Create a free account at <strong>resend.com</strong> and verify a sending domain or address (your IT department may need to approve this).</li>
          <li>In Netlify → bascom-crm → Site configuration → Environment variables, add <code>RESEND_API_KEY</code> (from Resend) and <code>DIGEST_FROM</code> (e.g. <code>BASCOM CRM &lt;crm@yourdomain.edu&gt;</code>).</li>
          <li>Redeploy the site. Then use <em>Send me a test email</em> on your account page.</li>
        </ol>
        <p class="fine">This doesn't connect to OneDrive or any college system. It only sends outgoing email.</p>`}
    </div>`;
  }

  // ====================================================================
  // My account
  // ====================================================================
  C.routes.account = async (v) => {
    const me = await C.api("me").catch(() => null);
    if (!me) return;
    const u = me.user;
    v.innerHTML = `<div class="page-head"><div><h1>My account</h1><div class="muted">${esc(u.name)} · ${esc(u.email)} · ${u.role === "admin" ? "Administrator" : "Advisor"}</div></div></div>
      <div class="grid two">
        <div class="panel">
          <h2>Change password</h2>
          <div class="stack-sm">
            <label>Current password<input type="password" id="aCur" autocomplete="current-password"></label>
            <label>New password (10+ characters)<input type="password" id="aNew" autocomplete="new-password"></label>
            <label>Confirm new password<input type="password" id="aNew2" autocomplete="new-password"></label>
            <p><button class="btn primary" id="aPw">Update password</button></p>
          </div>
        </div>
        ${me.emailConfigured ? `<div class="panel">
          <h2>Email reminders</h2>
          ${me.emailConfigured ? "" : `<p class="fine err">Email sending hasn't been set up by an administrator yet. Your choice is saved and will start working once it is.</p>`}
          <label class="inline" style="align-items:center;font-weight:400"><input type="checkbox" id="aDigest" style="width:auto" ${u.digest ? "checked" : ""}> Email me a weekday-morning summary of my follow-ups that are overdue, due today, or have a reminder</label>
          <label class="inline" style="align-items:center;font-weight:400;margin-top:8px"><input type="checkbox" id="aNames" style="width:auto" ${u.digestNames ? "checked" : ""}> Include student names in the email</label>
          <p class="fine">Leave names off unless your college allows student names in email. Without names, the email only shows counts and a link.</p>
          <p><button class="btn" id="aTest">Send me a test email</button></p>
        </div>` : ""}
      </div>`;
    $("#aPw").addEventListener("click", async () => {
      if ($("#aNew").value !== $("#aNew2").value) return C.toast("New passwords don't match.", true);
      try { await C.api("me/password", { method: "POST", body: JSON.stringify({ current: $("#aCur").value, next: $("#aNew").value }) }); C.toast("Password updated"); $$("input[type=password]", v).forEach((i) => (i.value = "")); }
      catch (e) { C.toast(e.message, true); }
    });
    const prefs = async () => {
      try { await C.api("me/prefs", { method: "PUT", body: JSON.stringify({ digest: $("#aDigest").checked, digestNames: $("#aNames").checked }) }); C.toast("Saved"); }
      catch (e) { C.toast(e.message, true); }
    };
    $("#aDigest")?.addEventListener("change", prefs);
    $("#aNames")?.addEventListener("change", prefs);
    $("#aTest")?.addEventListener("click", async () => {
      try { const r = await C.api("digest/test", { method: "POST" }); const x = r.results?.[0]; C.toast(x?.sent ? "Test email sent" : `Not sent: ${x?.reason || "unknown"}`, !x?.sent); }
      catch (e) { C.toast(e.message, true); }
    });
  };
})();
