/* BASCOM Student CRM — Semester audits.
   Each audit opens the day after that semester's final grades post (Emails → Outreach settings → Term setup →
   "Final grades posted"); without that date it opens Feb 1 (Fall), Jun 1 (Spring) or Sep 1 (Summer).
   The checklist is built from live data and stays until an administrator marks the audit complete.
   Same rule as the server copy in netlify/lib/audits.mjs (used by the morning email). */
(function () {
  "use strict";
  const C = window.CRM;
  const { esc, $, $$ } = C;

  const SCHEDULE = [
    { month: 2, label: (y) => `Fall ${y - 1}`, terms: (y) => [`F1 ${String(y - 1).slice(-2)}`, `F2 ${String(y - 1).slice(-2)}`] },
    { month: 6, label: (y) => `Spring ${y}`, terms: (y) => [`S1 ${String(y).slice(-2)}`, `S2 ${String(y).slice(-2)}`] },
    { month: 9, label: (y) => `Summer ${y}`, terms: (y) => [`Sm ${String(y).slice(-2)}`] },
  ];
  const MONTH = { 2: "February", 6: "June", 9: "September" };

  const nextDay = (iso) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
  const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
  // when an audit opens, and why (the day after final grades post, or the fallback date)
  function auditDate(a, yr) {
    const posted = C.state.db.outreach?.terms?.[a.label(yr)]?.gradesPosted;
    return /^\d{4}-\d{2}-\d{2}$/.test(posted || "") ? { date: nextDay(posted), posted } : { date: `${yr}-${String(a.month).padStart(2, "0")}-01`, posted: "" };
  }
  function recentAudits() {
    const todayIso = C.today(), y = Number(todayIso.slice(0, 4));
    const out = [];
    for (const yr of [y + 1, y, y - 1]) for (const a of SCHEDULE) {
      const key = `${yr}-${String(a.month).padStart(2, "0")}`, { date, posted } = auditDate(a, yr);
      if (date <= todayIso && daysBetween(date, todayIso) < 365) out.push({ key, date, posted, label: a.label(yr), terms: a.terms(yr), month: a.month });
    }
    return out.sort((a, b) => b.date.localeCompare(a.date));
  }
  function nextAudit() {
    const todayIso = C.today(), y = Number(todayIso.slice(0, 4)), list = [];
    for (const yr of [y, y + 1, y + 2]) for (const a of SCHEDULE) { const { date, posted } = auditDate(a, yr); if (date > todayIso) list.push({ date, posted, label: a.label(yr) }); }
    return list.sort((p, q) => p.date.localeCompare(q.date))[0];
  }
  const whenText = (x) => (x.posted ? `the day after final grades post (${C.fmtDate(x.posted)})` : `${C.fmtDate(x.date)} (no final-grades date entered for ${x.label})`);

  // Live checklist numbers for one audit
  function stats(a) {
    const active = C.students().filter((s) => s.status === "Active");
    const pendingByTerm = Object.fromEntries(a.terms.map((t) => [t, 0]));
    const pendingStudents = new Set();
    for (const s of active) for (const v of Object.values(s.courses || {})) if (v in pendingByTerm) { pendingByTerm[v]++; pendingStudents.add(s.cwid); }
    const cur = C.currentTermOrder();
    return {
      pendingByTerm,
      pending: Object.values(pendingByTerm).reduce((x, y) => x + y, 0),
      pendingStudents: pendingStudents.size,
      late: active.filter((s) => C.metrics(s).late > 0).length,
      unscheduled: active.filter((s) => C.metrics(s).unplanned > 0).length,
      noUpcoming: active.filter((s) => C.nothingAhead(s)).length, // same rule as Students → "Nothing scheduled ahead"
    };
  }
  const done = (a) => C.state.db.audits?.[a.key]?.completedAt ? C.state.db.audits[a.key] : null;
  // Due: the latest audit until it's completed, plus older ones that still have enrollments to close out.
  function dueAudits() {
    const list = recentAudits();
    return list.filter((a, i) => !done(a) && (i === 0 || stats(a).pending > 0));
  }

  const goRollover = (term) => { C.ssSet("bascom.rollTerm", term); location.hash = "#/admin/rollover"; };
  const goRecords = (item) => { C.ssSet("bascom.records", { status: "Active", item, q: "" }); location.hash = "#/records"; };

  // ---------- dashboard notice ----------
  function dashboard(box) {
    if (!box) return;
    const due = dueAudits();
    if (!due.length) { box.innerHTML = ""; return; }
    box.innerHTML = `<div class="panel audit-due" style="margin-bottom:16px">
      ${due.map((a) => { const st = stats(a); return `<div class="audit-row">
        <div><strong>📋 Semester audit due: ${esc(a.label)}</strong> <span class="fine">since ${esc(C.fmtDate(a.date))}</span>
          <div class="fine">Review last semester's students and update course loads: ${st.pending ? `${st.pending} ${esc(a.label)} enrollment${st.pending === 1 ? "" : "s"} still to close out · ` : ""}${st.noUpcoming} active student${st.noUpcoming === 1 ? "" : "s"} with nothing scheduled ahead</div></div>
        <a class="btn primary sm" href="#/audit/${a.key}">Open checklist</a></div>`; }).join("")}
    </div>`;
  }

  // ---------- checklist page ----------
  C.routes.audit = (v, key) => {
    const all = recentAudits();
    const a = all.find((x) => x.key === key) || dueAudits()[0] || all[0];
    if (!a) { v.innerHTML = `<p class="empty">No semester audits yet.</p>`; return; }
    const st = stats(a), d = done(a), admin = C.isAdmin();
    const step = (ok, title, body) => `<li class="audit-step ${ok ? "ok" : ""}"><span class="audit-check">${ok ? "✓" : ""}</span><div><strong>${title}</strong><div class="fine">${body}</div></div></li>`;
    const nxt = nextAudit();
    v.innerHTML = `
      <p><a href="#/">← Dashboard</a>${admin ? ` · <a href="#/admin/audits">All semester audits</a>` : ""}</p>
      <div class="page-head"><div><h1>Semester audit: ${esc(a.label)}</h1>
        <div class="muted">Due ${esc(C.fmtDate(a.date))} · ${d ? `<span class="pill ok">Completed ${esc(C.fmtDate(d.completedAt))} by ${esc(d.by)}</span>` : `<span class="pill plan">Open</span>`}</div></div></div>
      <div class="panel" style="margin-bottom:16px">
        <p class="muted" style="margin-top:0">After each semester's final grades post, the CRM asks for a review of that semester. Work down the list; the numbers update as records change.</p>
        <ol class="audit-steps">
          ${step(st.pending === 0, `1. Close out ${esc(a.label)} courses`,
            st.pending ? `${st.pending} enrollment${st.pending === 1 ? "" : "s"} across ${st.pendingStudents} student${st.pendingStudents === 1 ? "" : "s"} are still scheduled in ${esc(a.label)} and not marked Complete. Mark them complete, or send them back for rescheduling if the student withdrew or didn't pass.
              <div class="inline" style="margin-top:6px">${a.terms.map((t) => `<button class="btn sm" data-roll="${t}" ${admin ? "" : "disabled title='Administrators run term rollovers'"}>${esc(C.termLabel(t))}: ${st.pendingByTerm[t]} to close out</button>`).join("")}</div>`
              : `All ${esc(a.label)} enrollments have been closed out.`)}
          ${step(st.late === 0, "2. Check other past-term courses",
            st.late ? `${st.late} active student${st.late === 1 ? " has" : "s have"} courses in an earlier term that ended without being marked Complete. <a href="javascript:void 0" data-go-rec="verify">Review them</a>` : "No other past-term courses are waiting.")}
          ${step(st.noUpcoming === 0, "3. Update course loads",
            st.noUpcoming ? `${st.noUpcoming} active student${st.noUpcoming === 1 ? " has" : "s have"} courses left but nothing scheduled from this term on. <a href="javascript:void 0" id="goNoUp">See who</a>, then schedule their next courses or check whether they're still enrolled (mark them Inactive if not).` : "Every active student with courses left has something scheduled.")}
          ${step(st.unscheduled === 0, "4. Check study plans",
            st.unscheduled ? `${st.unscheduled} active student${st.unscheduled === 1 ? " has" : "s have"} MHSM courses that aren't scheduled or on their study plan. <a href="javascript:void 0" data-go-rec="unscheduled">See who</a>, then update each student's study plan.` : "Every remaining MHSM course is scheduled or on a study plan.")}
        </ol>
      </div>
      <div class="panel">
        <h2>${d ? "Completed" : "Finish the audit"}</h2>
        ${d ? `<p>Marked complete on ${esc(C.fmtDateTime(d.completedAt))} by ${esc(d.by)}.</p>${d.note ? `<p class="txt" style="white-space:pre-wrap">${esc(d.note)}</p>` : ""}
          ${admin ? `<button class="btn sm" id="reopen">Reopen this audit</button>` : ""}`
        : admin ? `<label>Notes for the record (optional)<textarea id="auditNote" rows="3" placeholder="e.g. 4 withdrawals sent back for rescheduling; emailed 12 students with nothing scheduled"></textarea></label>
          <p style="margin-top:10px"><button class="btn primary" id="complete">Mark ${esc(a.label)} audit complete</button>
          ${st.pending ? `<span class="fine err"> ${st.pending} enrollment${st.pending === 1 ? " is" : "s are"} still open. You can still mark it complete.</span>` : ""}</p>`
        : `<p class="muted">An administrator marks the audit complete once the steps are done.</p>`}
        ${nxt ? `<p class="fine" style="margin-top:12px">Next audit: ${esc(nxt.label)}, opens ${esc(whenText(nxt))}.</p>` : ""}
      </div>`;

    $$("[data-roll]", v).forEach((b) => b.addEventListener("click", () => goRollover(b.dataset.roll)));
    $$("[data-go-rec]", v).forEach((b) => b.addEventListener("click", () => goRecords(b.dataset.goRec)));
    $("#goNoUp")?.addEventListener("click", () => C.goStudents({ status: "Active", req: "noupcoming" }));
    const setDone = async (completed) => {
      try {
        await C.api(`audits/${a.key}`, { method: "PUT", body: JSON.stringify({ completed, note: $("#auditNote")?.value || "", label: a.label }) });
        await C.loadData();
        C.toast(completed ? `${a.label} audit marked complete` : `${a.label} audit reopened`);
        C.routes.audit(v, a.key);
      } catch (e) { C.toast(e.message, true); }
    };
    $("#complete")?.addEventListener("click", () => setDone(true));
    $("#reopen")?.addEventListener("click", () => confirm(`Reopen the ${a.label} audit?`) && setDone(false));
  };

  // ---------- Admin → Semester audits ----------
  function page(box) {
    const all = recentAudits(), nxt = nextAudit();
    box.innerHTML = `<p class="muted">Each audit opens <strong>the day after that semester's final grades post</strong>, using the "Final grades posted" date in <a href="#/outreach-settings">Emails → Outreach settings</a>. If that date isn't entered, it opens on February 1 (Fall), June 1 (Spring) or September 1 (Summer). Each shows on the dashboard until an administrator marks it complete${C.state.emailConfigured ? ", and is included in administrators' morning email" : ""}.</p>
      <div class="panel" style="padding:0"><div class="table-wrap"><table class="small-table">
        <thead><tr><th>Audit</th><th>Due</th><th>Status</th><th class="num">Still to close out</th><th>Notes</th><th></th></tr></thead>
        <tbody>${all.map((a) => { const d = done(a), st = stats(a); return `<tr>
          <td><strong>${esc(a.label)}</strong></td><td>${esc(C.fmtDate(a.date))}</td>
          <td>${d ? `<span class="pill ok">Done ${esc(C.fmtDate(d.completedAt))}</span> <span class="fine">${esc(d.by)}</span>` : `<span class="pill plan">Open</span>`}</td>
          <td class="num">${st.pending}</td><td class="fine">${esc(d?.note || "")}</td>
          <td><a class="btn sm" href="#/audit/${a.key}">Open</a></td></tr>`; }).join("") || `<tr><td colspan="6" class="empty">No audits in the last 12 months.</td></tr>`}</tbody>
      </table></div></div>
      ${nxt ? `<p class="fine" style="margin-top:8px">Next: ${esc(nxt.label)} audit opens ${esc(whenText(nxt))}.</p>` : ""}`;
  }

  C.audits = { dashboard, page, dueAudits };
})();
