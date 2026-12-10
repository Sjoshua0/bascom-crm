/* BASCOM Student CRM — Progress tab (term & block plan, capstone readiness) and saved student lists. */
(function () {
  "use strict";
  const C = window.CRM;
  // a stored timestamp shown as the local calendar day (UTC is already tomorrow in the evening)
  const localDay = (iso) => { if (!iso) return ""; const d = new Date(iso); return isNaN(d) || String(iso).length <= 10 ? String(iso).slice(0, 10) : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const { esc, $, $$ } = C;
  const CAPSTONE = "MHSM 4440";
  const FULL_COURSES = ["MHSM 3335"];
  const SEM_NAME = { 1: "Spring", 3: "Summer", 4: "Fall" };
  const APPROVALS = ["Not requested", "Requested", "Approved", "Not approved"];

  // ---------- semesters ----------
  // A semester key is year*10 + 1 (Spring), 3 (Summer) or 4 (Fall).
  const semOfOrder = (o) => Math.floor(o / 10) * 10 + ({ 1: 1, 2: 1, 3: 3, 4: 4, 5: 4 }[o % 10]);
  const semLabel = (k) => `${SEM_NAME[k % 10]} ${Math.floor(k / 10)}`;
  const nextSem = (k) => { const y = Math.floor(k / 10), s = k % 10; return s === 1 ? y * 10 + 3 : s === 3 ? y * 10 + 4 : (y + 1) * 10 + 1; };
  const semFromText = (t) => { const m = String(t || "").match(/(Spring|Summer|Fall)\s+(\d{4})/i); return m ? Number(m[2]) * 10 + { spring: 1, summer: 3, fall: 4 }[m[1].toLowerCase()] : null; };
  const currentSem = () => semOfOrder(C.currentTermOrder());
  // The semester students are registering for next.
  const registrationSem = () => nextSem(currentSem());
  const semOptions = (from, n) => { const out = []; let k = from; for (let i = 0; i < n; i++) { out.push(k); k = nextSem(k); } return out; };
  // Which block of its semester a course value or plan row falls in.
  const BLOCK_OF_CODE = { S1: "I", S2: "II", S: "full", Sm: "full", F1: "I", F2: "II", F: "full" };
  const BLOCK_OF_PLAN = { "Spring 1": "I", "Spring 2": "II", Spring: "full", Summer: "full", "Fall 1": "I", "Fall 2": "II", Fall: "full" };
  const PLAN_SEM = { "Spring 1": 1, "Spring 2": 1, Spring: 1, Summer: 3, "Fall 1": 4, "Fall 2": 4, Fall: 4 };
  const blockName = (sem, b) => { const n = SEM_NAME[sem % 10]; return b === "full" ? (n === "Summer" ? "Summer" : `${n} full term`) : `${n} ${b}`; };
  const courseTitle = (code) => (C.COURSES.find((c) => c.code === code) || {}).name || "";

  // ---------- registration verification ----------
  // Verification is per term and covers the exact schedule on the course cards at that moment.
  // If the schedule for that term changes afterward, its courses go back to "Scheduled".
  const KIND = { verified: "Registration verified", scheduled: "Scheduled", planned: "Planned" };
  const semSchedule = (s, sem) => Object.fromEntries(C.COURSES.filter((c) => { const t = C.parseTerm(s.courses?.[c.code]); return t && semOfOrder(t.order) === sem; }).map((c) => [c.code, s.courses[c.code]]));
  const sameSched = (a, b) => JSON.stringify(Object.entries(a || {}).sort()) === JSON.stringify(Object.entries(b || {}).sort());
  function regState(s, sem) {
    const cur = semSchedule(s, sem), ch = s.regChecks?.[sem];
    if (!Object.keys(cur).length) return { status: "none", ch, codes: [] };
    if (!ch) return { status: "unverified", codes: Object.keys(cur) };
    return { status: sameSched(cur, ch.courses) ? "verified" : "changed", ch, codes: Object.keys(cur) };
  }
  const isRegVerified = (s, code) => { const t = C.parseTerm(s.courses?.[code]); return !!t && regState(s, semOfOrder(t.order)).status === "verified"; };

  // ---------- drops and returns ----------
  // Going inactive takes current and future courses off the schedule and voids their verification,
  // keeping both in s.drops so the history stays on the record.
  // What going inactive would change, for the confirmation (shared by the Student Record and the Records page).
  function dropPlan(s) {
    const cur = C.currentTermOrder();
    const affected = C.COURSES.filter((c) => { const sp = C.termSpan(s.courses?.[c.code]); return sp && sp[1] >= cur; }).map((c) => c.code);
    const terms = [...new Set(affected.map((c) => semOfOrder(C.parseTerm(s.courses[c]).order)))].sort();
    const voided = Object.entries(s.regChecks || {}).filter(([k]) => Number(k) >= currentSem());
    return { affected, terms, voided };
  }
  function dropMessage(s, { affected, terms, voided }) {
    return `Mark ${C.fullName(s)} inactive?\n\n` +
      `Courses that will be taken off the schedule:\n${affected.length ? affected.map((c) => `  • ${c} — ${C.termLabel(s.courses[c])}`).join("\n") : "  • None"}\n\n` +
      `Affected terms: ${terms.length ? terms.map(semLabel).join(", ") : "none"}\n\n` +
      `Registration verifications that will be voided:\n${voided.length ? voided.map(([k, ch]) => `  • ${semLabel(Number(k))} — verified ${C.fmtDate(ch.date)}${ch.by ? ` by ${ch.by}` : ""}`).join("\n") : "  • None"}\n\n` +
      `All of this stays listed under Registration history on the Progress tab.`;
  }
  function dropStudent(s, via = "record") {
    const plan = dropPlan(s);
    if ((plan.affected.length || plan.voided.length) && !confirm(dropMessage(s, plan))) return false;
    const voided = Object.fromEntries(plan.voided);
    plan.voided.forEach(([k]) => delete s.regChecks[k]);
    const courses = Object.fromEntries(plan.affected.map((c) => [c, s.courses[c]]));
    plan.affected.forEach((c) => delete s.courses[c]);
    (s.drops = s.drops || []).push({ id: C.uid(), date: C.today(), by: C.state.user, via, reason: s.inactiveReason || "", courses, voidedVerification: voided });
    return true;
  }
  const openDrop = (s) => [...(s.drops || [])].reverse().find((d) => !d.returnedAt);
  function markReturn(s) {
    let d = openDrop(s);
    if (!d) (s.drops = s.drops || []).push((d = { id: C.uid(), date: s.inactiveDate || "", by: "", reason: s.inactiveReason || "", courses: {}, voidedVerification: {}, recordedLater: true }));
    d.returnedAt = C.today(); d.returnedBy = C.state.user;
  }
  function setDropReason(s, reason) { const d = openDrop(s); if (d) d.reason = reason; }
  const dropLine = (d) => `Dropped ${d.date ? C.fmtDate(d.date) : "(date not recorded)"}${d.reason ? ` · ${d.reason}` : ""}${d.returnedAt ? ` · returned ${C.fmtDate(d.returnedAt)}` : " · not returned"}`;
  function dropNoteHtml(s) {
    const ds = s.drops || [];
    return ds.length ? `<p class="fine drop-note">Registration history: ${ds.map((d) => esc(dropLine(d))).join("; ")}. Details on the <a href="#/student/${encodeURIComponent(s.cwid)}/progress">Progress</a> tab.</p>` : "";
  }

  // ---------- term & block plan ----------
  // On a course card = scheduled (or registration verified, see regState). Planned = on the study plan only.
  function termPlan(s) {
    const sems = {};
    const slot = (sem) => (sems[sem] = sems[sem] || { I: [], II: [], full: [] });
    const onCard = new Set();
    for (const c of C.COURSES) {
      const v = s.courses?.[c.code];
      const t = C.parseTerm(v);
      if (!t) continue;
      onCard.add(c.code);
      slot(semOfOrder(t.order))[BLOCK_OF_CODE[t.season]].push({ code: c.code, credits: 3, kind: isRegVerified(s, c.code) ? "verified" : "scheduled" });
    }
    for (const r of s.studyPlan?.rows || []) {
      const code = `${String(r.rubric || "").trim().toUpperCase()} ${String(r.number || "").trim()}`.trim();
      if (!code || !PLAN_SEM[r.season] || !r.year) continue;
      if (s.courses?.[code] === "COMPLETE") continue;
      const sem = Number(r.year) * 10 + PLAN_SEM[r.season];
      if (onCard.has(code)) {
        // already on a course card: note it if the plan had it somewhere else
        const conf = Object.entries(sems).flatMap(([k, x]) => ["I", "II", "full"].flatMap((b) => x[b].filter((i) => i.code === code).map((i) => ({ i, k: Number(k), b }))))[0];
        if (conf && (conf.k !== sem || conf.b !== BLOCK_OF_PLAN[r.season])) conf.i.note = `study plan: ${r.season} ${r.year}`;
        continue;
      }
      slot(sem)[BLOCK_OF_PLAN[r.season]].push({ code, credits: Number(r.credits) || 0, kind: "planned" });
    }
    return sems;
  }
  // Courses running at the same time: a full-term course overlaps both 8-week blocks.
  function loadWarnings(sem, x) {
    const out = [];
    if (!x.full.length || sem % 10 === 3) return out;
    for (const b of ["I", "II"]) {
      if (x[b].length >= 2) {
        const k = (i) => `${i.code} (${KIND[i.kind].toLowerCase()})`;
        out.push(`${blockName(sem, b)}: ${x[b].map(k).join(" and ")} are 8-week courses, while ${x.full.map(k).join(", ")} runs the full term. That is ${x[b].length + x.full.length} courses at once.`);
      }
    }
    return out;
  }

  // ---------- capstone readiness ----------
  function where(s, code, plan = termPlan(s)) {
    for (const [k, x] of Object.entries(plan)) for (const b of ["I", "II", "full"]) { const i = x[b].find((y) => y.code === code); if (i) return { sem: Number(k), block: b, kind: KIND[i.kind].toLowerCase(), label: `${blockName(Number(k), b)} ${Math.floor(k / 10)}` }; }
    return null;
  }
  function readiness(s) {
    const plan = termPlan(s), cap = s.capstone || {};
    const finalSem = semFromText(s.gradTerm);
    const items = [];
    if (s.courses?.[CAPSTONE] === "COMPLETE") return { complete: true, items, open: 0, finalSem };
    // 1. outstanding MHSM courses
    const out = C.COURSES.filter((c) => c.code !== CAPSTONE && s.courses?.[c.code] !== "COMPLETE").map((c) => ({ code: c.code, at: where(s, c.code, plan) }));
    const bad = out.filter((o) => !o.at || (finalSem && o.at.sem > finalSem) || C.courseState(s.courses?.[o.code]) === "late");
    items.push({ key: "mhsm", label: "Outstanding MHSM courses", ok: bad.length === 0,
      detail: out.length ? out.map((o) => `${o.code}: ${o.at ? `${o.at.label} (${o.at.kind})` : "not scheduled"}${C.courseState(s.courses?.[o.code]) === "late" ? " — past term, verify" : ""}${o.at && finalSem && o.at.sem > finalSem ? " — after final semester" : ""}`).join("; ") : "All other MHSM courses complete" });
    // 2–3. remaining core / technical credits
    const credit = (k, label, status, hint) => {
      const v = cap[k];
      const known = v !== undefined && v !== "";
      const ok = known ? Number(v) === 0 : status === "Complete";
      items.push({ key: k, label, ok, input: k, value: known ? v : "", detail: known ? (Number(v) === 0 ? "None remaining" : `${v} credit(s) remaining`) : status === "Complete" ? `Marked Complete on the record` : `Not recorded${hint ? ` (${hint})` : ""}` });
    };
    credit("coreRemaining", "Core credits remaining", s.genEd, s.genEd ? `Core is "${s.genEd}"` : "");
    const hrs = s.degreeAudit?.hoursAwarded;
    if (C.hoursKnown(s)) { const left = C.techRemaining(s); items.push({ key: "techRemaining", label: "Technical credits remaining", ok: left === 0, input: "techRemaining", value: cap.techRemaining ?? "", detail: `${left === 0 ? "None remaining" : `${left} credit(s) remaining`} (${hrs} of 44 hours awarded at admission)` }); }
    else credit("techRemaining", "Technical credits remaining", s.lower44, s.lower44 ? `Lower 44 is "${s.lower44}"` : "");
    // 4. intended final semester, and whether 4440 sits in it
    const capAt = where(s, CAPSTONE, plan);
    const due = finalSem && finalSem <= registrationSem(); // time to register for the final semester
    items.push({ key: "final", label: "Intended final semester", ok: !!finalSem && (capAt ? capAt.sem === finalSem : !due),
      detail: !finalSem ? "No graduation term on the record" : `${s.gradTerm}. ${CAPSTONE}: ${capAt ? `${capAt.label} (${capAt.kind})${capAt.sem !== finalSem ? " — not in the final semester" : ""}` : due ? "not scheduled — needs to be registered" : "not scheduled yet"}` });
    // 5. director approval for 4440
    const ap = cap.approval || "Not requested";
    items.push({ key: "approval", label: `Director approval for ${CAPSTONE}`, ok: ap === "Approved", detail: `${ap}${cap.approvalDate ? ` · ${C.fmtDate(cap.approvalDate)}` : ""}` });
    const open = items.filter((i) => !i.ok).length;
    return { complete: false, items, open, finalSem, capAt };
  }

  // ---------- Progress tab ----------
  function html(s) {
    const plan = termPlan(s), cur = currentSem();
    const keys = Object.keys(plan).map(Number).filter((k) => k >= cur);
    const span = semOptions(cur, Math.max(3, keys.length ? semOptions(cur, 20).indexOf(Math.max(...keys)) + 1 : 0));
    const chip = (i) => `<li class="pc ${i.kind}"><strong>${esc(i.code)}</strong>${courseTitle(i.code) ? ` <span class="fine">${esc(courseTitle(i.code))}</span>` : ""}<span class="pc-tag">${KIND[i.kind]}${i.credits ? ` · ${i.credits} cr` : ""}</span>${i.note ? `<span class="fine">${esc(i.note)}</span>` : ""}</li>`;
    const col = (sem, b, x) => `<div class="pcol"><h4>${esc(blockName(sem, b))}${FULL_COURSES.length && b === "full" && sem % 10 !== 3 ? ` <span class="fine">16-week</span>` : b !== "full" ? ` <span class="fine">8-week</span>` : ""}</h4>
      <ul class="pclist">${x[b].map(chip).join("") || `<li class="muted fine">Nothing</li>`}</ul></div>`;
    const r = readiness(s), cap = s.capstone || {};
    return `<div class="grid progress-grid">
      <div class="panel">
        <h2 style="margin:0 0 6px">Term and block plan</h2>
        <p class="fine"><strong>Registration verified</strong> = checked against the registration system for that term's current schedule. <strong>Scheduled</strong> = on a course card, not verified. <strong>Planned</strong> = on the study plan only.</p>
        ${span.map((sem) => { const x = plan[sem] || { I: [], II: [], full: [] }; const warn = loadWarnings(sem, x); const cr = [...x.I, ...x.II, ...x.full].reduce((a, i) => a + (i.credits || 0), 0);
          const rs = regState(s, sem);
          const regHtml = rs.status === "verified" ? `<span class="pill ok">Registration verified ${esc(C.fmtDate(rs.ch.date))}${rs.ch.by ? ` · ${esc(rs.ch.by)}` : ""}</span>`
            : rs.status === "changed" ? `<span class="pill bad">Schedule changed since registration was verified ${esc(C.fmtDate(rs.ch.date))}</span> <button class="btn sm" data-verify="${sem}">Verify registration again</button>`
            : rs.status === "unverified" ? `<span class="pill plan">Registration not verified</span> <button class="btn sm" data-verify="${sem}">Verify registration for ${esc(semLabel(sem))}</button>` : "";
          return `<section class="psem" data-sem="${sem}"><h3>${esc(semLabel(sem))}${sem === cur ? ` <span class="pill">Now</span>` : ""} <span class="fine">${cr ? `${cr} credits` : ""}</span></h3>
            ${regHtml ? `<p class="preg">${regHtml}</p>` : ""}
            ${warn.map((w) => `<p class="pwarn">⚠ ${esc(w)}</p>`).join("")}
            <div class="pcols ${sem % 10 === 3 ? "one" : ""}">${sem % 10 === 3 ? col(sem, "full", x) : col(sem, "I", x) + col(sem, "II", x) + col(sem, "full", x)}</div></section>`; }).join("")}
      </div>
      <div class="stack">
      <div class="panel" id="capReview">
        <h2>Capstone readiness (${C.COURSES.find((c) => c.code === CAPSTONE) ? CAPSTONE : "capstone"})</h2>
        ${r.complete ? `<p><span class="pill ok">Capstone complete</span></p>` : `
        <p>${r.open ? `<span class="pill bad">${r.open} item${r.open === 1 ? "" : "s"} need review</span>` : `<span class="pill ok">Ready for ${CAPSTONE} registration</span>`}
          <span class="fine">${cap.reviewedAt ? `Last reviewed ${esc(C.fmtDate(cap.reviewedAt))}${cap.reviewedBy ? ` by ${esc(cap.reviewedBy)}` : ""}` : "Not reviewed yet"}</span></p>
        <ul class="caplist">${r.items.map((i) => `<li class="${i.ok ? "ok" : "todo"}" data-cap="${i.key}">
          <span class="capmark" aria-hidden="true">${i.ok ? "✓" : "!"}</span>
          <div><strong>${esc(i.label)}</strong> <span class="sr-only">${i.ok ? "done" : "needs review"}</span><div class="fine">${esc(i.detail)}</div>
          ${i.input ? `<label class="fine">Credits remaining <input type="number" min="0" max="60" step="1" data-capk="${i.input}" value="${esc(i.value)}" style="width:80px"></label>` : ""}
          ${i.key === "approval" ? `<div class="inline"><label class="fine">Approval <select data-capk="approval">${APPROVALS.map((a) => `<option ${(cap.approval || "Not requested") === a ? "selected" : ""}>${a}</option>`).join("")}</select></label>
            <label class="fine">Date <input type="date" data-capk="approvalDate" value="${esc(cap.approvalDate || "")}"></label></div>` : ""}
          ${i.key === "final" ? `<p class="fine">Change the graduation term on the <a href="#/student/${encodeURIComponent(s.cwid)}">Record</a> tab.</p>` : ""}
          </div></li>`).join("")}</ul>
        <button class="btn sm primary" id="capReviewed">Mark reviewed today</button>`}
      </div>
      <div class="panel" id="stageHistory"><h2>Stage history</h2>
        <p class="fine" style="margin-top:0">Current stage: <strong>${esc(C.currentStage(s) || "Not set")}</strong>. Every change is kept as its own dated record. Change the stage on the Record tab.</p>
        ${(s.stages || []).length ? `<ul class="stagehist">${[...s.stages].reverse().map((e) => `<li data-stg="${esc(e.id)}">
          <div><strong>${e.from ? `${esc(e.from)} → ` : ""}${esc(e.to)}</strong>${e.term ? ` <span class="fine">(${esc(e.term)})</span>` : ""}
            <span class="pill ${e.source === "staff" ? "Active" : e.source === "auto" ? "Admitted" : "none"}">${e.source === "staff" ? "Staff" : e.source === "auto" ? "Automatic" : "Starting point"}</span></div>
          <div class="inline fine">${e.source === "start" ? "Date unknown" : `<label class="sr-only" for="sd-${esc(e.id)}">Date</label><input type="date" id="sd-${esc(e.id)}" data-sd value="${esc(localDay(e.date))}" style="width:auto">`}
            <span>· ${esc(e.by || "")}${e.editedBy ? ` · edited by ${esc(e.editedBy)}` : ""}</span></div>
          <label class="fine">Note<input data-sn value="${esc(e.note || "")}" placeholder="Optional: what happened"></label>
        </li>`).join("")}</ul>` : `<p class="muted">No stage recorded yet.</p>`}
      </div>
      <div class="panel" id="regHistory"><h2>Registration history</h2>
        ${(s.drops || []).length ? `<ul class="reghist">${[...s.drops].reverse().map((d) => `<li><strong>${esc(dropLine(d))}</strong>
          <div class="fine">${d.by ? `Recorded by ${esc(d.by)}. ` : ""}${Object.keys(d.courses || {}).length ? `Taken off the schedule: ${Object.entries(d.courses).map(([c, v]) => `${esc(c)} (${esc(C.termLabel(v))})`).join(", ")}. ` : "No scheduled courses at the time. "}${Object.values(d.voidedVerification || {}).length ? `Registration that had been verified (${Object.values(d.voidedVerification).map((ch) => esc(C.fmtDate(ch.date))).join(", ")}) no longer counts.` : ""}${d.returnedAt ? ` Returned ${esc(C.fmtDate(d.returnedAt))}${d.returnedBy ? ` (${esc(d.returnedBy)})` : ""}; new registration must be verified again.` : ""}${d.recordedLater ? " Drop date taken from the earlier “Inactive since” field." : ""}</div></li>`).join("")}</ul>` : `<p class="muted">No drops recorded.</p>`}
      </div>
      </div>
    </div>`;
  }
  function bind(v, s, change) {
    const by = C.state.user;
    // stage records: date and note can be corrected; the change itself stays
    $$("[data-stg]", v).forEach((li) => {
      const e = (s.stages || []).find((x) => x.id === li.dataset.stg);
      $("[data-sd]", li)?.addEventListener("change", (ev) => { if (!ev.target.value) return; e.date = ev.target.value + "T12:00:00.000Z"; e.editedBy = by; change(true, false); });
      $("[data-sn]", li)?.addEventListener("change", (ev) => { e.note = ev.target.value; e.editedBy = by; change(true, false); });
    });
    $$("[data-verify]", v).forEach((btn) => btn.addEventListener("click", () => {
      const sem = Number(btn.dataset.verify);
      s.regChecks = { ...(s.regChecks || {}), [sem]: { date: C.today(), by, courses: semSchedule(s, sem) } };
      // verifying the start term's registration also completes the new-student check-in item
      let ticked = false;
      if (!startSem(s) || startSem(s) === sem) for (const tk of s.tasks || []) if (tk.auto === "onboarding") for (const ci of tk.checklist || []) if (/registered/i.test(ci.text) && !ci.done) {
        ci.done = true; ci.by = by; ci.at = new Date().toISOString(); ticked = true;
        if (tk.checklist.every((x) => x.done) && !tk.done) { tk.done = true; tk.doneAt = new Date().toISOString(); tk.doneBy = by; }
      }
      change(true, true); C.toast(`Registration verified for ${semLabel(sem)}${ticked ? " · “Registered for courses” checked on the new-student check-in" : ""}`);
    }));
    $$("[data-capk]", v).forEach((el) => el.addEventListener("change", () => {
      const k = el.dataset.capk; s.capstone = s.capstone || {};
      s.capstone[k] = k.endsWith("Remaining") ? (el.value === "" ? "" : String(Math.max(0, Number(el.value)))) : el.value;
      if (k === "coreRemaining" || k === "techRemaining") C.linkFields(s, k);
      if (k === "approval" && el.value !== "Not requested" && !s.capstone.approvalDate) s.capstone.approvalDate = C.today();
      change(true, true);
    }));
    $("#capReviewed", v)?.addEventListener("click", () => { s.capstone = { ...(s.capstone || {}), reviewedAt: C.today(), reviewedBy: by }; change(true, true); C.toast("Capstone review recorded"); });
  }

  // ---------- saved student lists (Students page) ----------
  const startSem = (s) => semFromText(s.startTerm);
  const doneCount = (s) => C.COURSES.filter((c) => s.courses?.[c.code] === "COMPLETE").length;
  const scheduledIn = (s, sem) => C.COURSES.filter((c) => { const t = C.parseTerm(s.courses?.[c.code]); return t && semOfOrder(t.order) === sem; }).map((c) => c.code);
  const plannedIn = (s, sem) => { const x = termPlan(s)[sem]; return x ? [...x.I, ...x.II, ...x.full].filter((i) => i.kind === "planned").map((i) => i.code) : []; };
  const regNote = (s) => { const d = (s.drops || []).at(-1); return d?.returnedAt ? `returned ${C.fmtDate(d.returnedAt)} after a drop` : ""; };
  const LISTS = [
    { id: "unreg", name: "Admitted and unregistered", termKind: "registration",
      criteria: (t) => ["Status: Admitted or Active", `Start term on or before ${semLabel(t)} (or none recorded)`, `No course scheduled on the course cards for ${semLabel(t)} (students with courses scheduled but not verified are on “Registration not verified”)`, "Not all 11 MHSM courses complete", "Not graduating before " + semLabel(t)],
      members: (t) => C.students().filter((s) => C.inProgram(s) && (!startSem(s) || startSem(s) <= t) && doneCount(s) < C.COURSES.length && !scheduledIn(s, t).length && !(semFromText(s.gradTerm) && semFromText(s.gradTerm) < t))
        .map((s) => { const p = plannedIn(s, t); return { s, why: `${s.startTerm ? `Start ${s.startTerm}` : "No start term"} · nothing scheduled for ${semLabel(t)} · ${p.length ? `study plan has ${p.join(", ")}` : `no study plan for ${semLabel(t)}`}${regNote(s) ? ` · ${regNote(s)}` : ""}`, flag: !p.length }; }) },
    { id: "unverified", name: "Registration not verified", termKind: "registration",
      criteria: (t) => ["Status: Admitted or Active", `At least one course scheduled on the course cards for ${semLabel(t)}`, `Registration for ${semLabel(t)} not verified, or the schedule changed after it was verified`],
      members: (t) => C.students().filter((s) => C.inProgram(s) && ["unverified", "changed"].includes(regState(s, t).status))
        .map((s) => { const rs = regState(s, t); const sched = semSchedule(s, t);
          return { s, why: `Scheduled: ${Object.entries(sched).map(([c, v]) => `${c} (${C.termLabel(v)})`).join(", ")} · ${rs.status === "changed" ? `schedule changed since registration was verified ${C.fmtDate(rs.ch.date)}` : "registration not verified"}`, flag: true, link: "progress" }; }) },
    { id: "deferred", name: "Deferred to a future term", termKind: "registration",
      criteria: (t) => ["Status: Admitted or Active", `Start term after ${semLabel(t)}`, "No MHSM courses complete yet"],
      members: (t) => C.students().filter((s) => C.inProgram(s) && startSem(s) && startSem(s) > t && doneCount(s) === 0)
        .map((s) => ({ s, why: `Start term ${s.startTerm} (after ${semLabel(t)})${scheduledIn(s, startSem(s)).length ? ` · scheduled for ${scheduledIn(s, startSem(s)).join(", ")}` : ""}` })) },
    { id: "grads", name: "Projected graduates", termKind: "graduation",
      criteria: (t) => { const noTerm = C.students().filter((s) => s.status === "Active" && !s.gradTerm && semFromText(C.metrics(s).projected) === t).length;
        return ["Status: Active (prospects and inactive students are left out)", `Graduation term is ${semLabel(t)}`, "Same rule as the dashboard, Graduation board, Reports and Program review",
          ...(noTerm ? [`${noTerm} more active student${noTerm === 1 ? "" : "s"} finish their courses in ${semLabel(t)} but have no graduation term set, so they aren't counted`] : [])]; },
      members: (t) => C.students().filter((s) => s.status === "Active" && semFromText(s.gradTerm) === t)
        .map((s) => { const m = C.metrics(s), r = readiness(s); const left = C.COURSES.filter((c) => s.courses?.[c.code] !== "COMPLETE" && !where(s, c.code)).map((c) => c.code);
          return { s, why: `${s.gradTerm ? `Graduation term ${s.gradTerm}` : `Projected from schedule: ${m.projected}`} · ${m.done}/11 courses · Program Completion ${C.completion(s)}${left.length ? ` · ⚠ not scheduled: ${left.join(", ")}` : ""}${!r.complete && r.open ? ` · capstone: ${r.open} to review` : ""}`, flag: left.length > 0 }; }) },
    { id: "capstone", name: "Capstone review", termKind: "registration",
      criteria: (t) => ["Status: Active", `Intended final semester is ${semLabel(t)}, or ${CAPSTONE} is scheduled or planned for ${semLabel(t)}`, `${CAPSTONE} not complete`, "Shows what still needs review before registration"],
      members: (t) => C.students().filter((s) => s.status === "Active" && s.courses?.[CAPSTONE] !== "COMPLETE" && (semFromText(s.gradTerm) === t || where(s, CAPSTONE)?.sem === t))
        .map((s) => { const r = readiness(s); return { s, why: r.open ? `${r.open} to review: ${r.items.filter((i) => !i.ok).map((i) => i.label.replace(` for ${CAPSTONE}`, "")).join(", ")}` : `Ready for ${CAPSTONE} registration${s.capstone?.reviewedAt ? ` · reviewed ${C.fmtDate(s.capstone.reviewedAt)}` : ""}`, flag: r.open > 0, link: "progress" }; }) },
  ];
  const defaultTerm = (l) => (l.termKind === "graduation" ? (currentSem() % 10 === 3 ? nextSem(currentSem()) : currentSem()) : registrationSem());
  const termChoices = (l) => semOptions(l.termKind === "graduation" ? currentSem() : currentSem(), 7).filter((k) => l.termKind !== "graduation" || k % 10 !== 3);

  C.progress = { html, bind, readiness, termPlan, loadWarnings, LISTS, defaultTerm, termChoices, semLabel, registrationSem, regState, isRegVerified, dropStudent, markReturn, setDropReason, dropNoteHtml };
})();
