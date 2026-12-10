/* BASCOM Student CRM — Degree audit tracker: who's waiting on the degree planners, and your review queue. */
(function () {
  "use strict";
  const C = window.CRM;
  const { esc, $, $$ } = C;
  const CHIPS = [
    ["entered", "Ready for my review"],
    ["submitted", "Waiting on degree planners"],
    ["", "Form not submitted"],
    ["reviewed", "Reviewed"],
  ];

  C.routes["degree-audit"] = (v, stage) => {
    const f = C.ssGet("bascom.da", { status: "Active", q: "" });
    const scope = C.students().filter((s) => (f.status === "all" ? s.status !== "Graduated" : s.status === f.status));
    const st = (s) => s.degreeAudit?.stage || "";
    const counts = Object.fromEntries(CHIPS.map(([k]) => [k, scope.filter((s) => st(s) === k).length]));
    if (stage === undefined || stage === "" && !location.hash.endsWith("/none")) stage = counts.entered ? "entered" : "submitted";
    if (stage === "none") stage = "";
    const q = f.q.toLowerCase().trim();
    const list = scope.filter((s) => st(s) === stage)
      .filter((s) => !q || [C.fullName(s), s.cwid, ...(s.emails || [])].join(" ").toLowerCase().includes(q))
      .sort((a, b) => (stage === "submitted" ? (a.degreeAudit.submittedAt || "").localeCompare(b.degreeAudit.submittedAt || "") : C.sortName(a).localeCompare(C.sortName(b))));
    const openCheck = (s) => (s.tasks || []).find((t) => t.auto === "degreeAudit" && !t.done);
    const waiting = scope.filter((s) => st(s) === "submitted").map((s) => C.daysSince(s.degreeAudit.submittedAt) || 0);
    const avgWait = waiting.length ? Math.round(waiting.reduce((a, b) => a + b, 0) / waiting.length) : 0;

    v.innerHTML = `
      <div class="page-head"><div><h1>Requirements</h1><div class="muted">Track each student's degree audit: submitted to the degree planners, completed by the auditors, then reviewed by you for Lower 44 credit.</div></div></div>
      <div class="tabs">
        <a href="#/requirements/lower44">Lower 44 not complete</a>
        <a href="#/requirements/core">Core (Gen Ed) not complete</a>
        <a href="#/degree-audit" class="active">Degree audit</a>
        <a href="#/student-audit">Student audit</a>
        <a href="#/degree-plan">Degree plan</a>
      </div>
      <div class="inline" style="margin-bottom:12px">
        ${CHIPS.map(([k, l]) => `<a href="#/degree-audit/${k || "none"}" class="chip ${stage === k ? "plan" : ""}">${esc(l)} ${counts[k]}</a>`).join("")}
      </div>
      <div class="filters" style="align-items:center">
        <input type="search" id="daQ" placeholder="Search name, CWID, email…" value="${esc(f.q)}">
        <select id="daStatus" style="width:auto">${[["Active", "Active students"], ["Admitted", "Admitted, not started"], ["Prospect", "Prospects"], ["Unverified", "Unverified"], ["all", "Everyone except alumni"]].map(([k, l]) => `<option value="${k}" ${f.status === k ? "selected" : ""}>${l}</option>`).join("")}</select>
        ${stage === "submitted" && waiting.length ? `<span class="fine">Average wait so far: ${avgWait} day${avgWait === 1 ? "" : "s"}. It varies with the time of year.</span>` : ""}
      </div>
      <div class="panel" style="padding:0"><div class="table-wrap"><table class="small-table">
        <thead><tr><th>Student</th><th>CWID</th><th>Degree audit</th>
          ${stage === "submitted" ? "<th>Submitted</th><th class='num'>Days waiting</th><th>Next weekly check</th>" : ""}
          ${stage === "entered" ? "<th>Auditors finished</th>" : ""}
          ${stage === "reviewed" ? "<th>Reviewed</th><th class='num'>Hours awarded</th>" : ""}
          <th>Lower 44</th></tr></thead>
        <tbody>${list.map((s) => { const da = s.degreeAudit || {}, chk = openCheck(s); return `<tr data-cwid="${esc(s.cwid)}">
          <td><a href="#/student/${encodeURIComponent(s.cwid)}"><strong>${esc(s.last)}</strong>, ${esc(s.first)}</a><div class="fine">${esc(s.concentration || "")}</div></td>
          <td class="muted">${esc(s.cwid)}</td>
          <td><select data-stage style="width:auto">${C.DA_STAGES.map(([k, l]) => `<option value="${k}" ${st(s) === k ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></td>
          ${stage === "submitted" ? `<td>${esc(C.fmtDate(da.submittedAt))}</td><td class="num">${C.daysSince(da.submittedAt) ?? ""}</td>
            <td>${chk ? `<span class="due ${chk.due < C.today() ? "overdue" : ""}">${esc(C.fmtDate(chk.due))}</span>${chk.checks ? ` <span class="fine">(${chk.checks} check${chk.checks === 1 ? "" : "s"})</span>` : ""}` : "—"}</td>` : ""}
          ${stage === "entered" ? `<td>${esc(C.fmtDate(da.enteredAt))}</td>` : ""}
          ${stage === "reviewed" ? `<td>${esc(C.fmtDate(da.reviewedAt))}</td><td class="num">${esc(da.hoursAwarded ?? "—")}</td>` : ""}
          <td>${C.reqPill(s.lower44)}</td></tr>`; }).join("") || `<tr><td colspan="8" class="empty">No students here.</td></tr>`}</tbody>
      </table></div></div>
      <p class="fine" style="margin-top:8px">${stage === "entered" ? "Open a student to record the hours you award toward Lower 44 and set the audit to Reviewed." : "Changing a student to “Submitted to degree planners” starts a weekly reminder to check on it; it stops once the audit is marked completed."}</p>`;

    const upd = (k, val) => { f[k] = val; C.ssSet("bascom.da", f); C.routes["degree-audit"](v, stage === "" ? "none" : stage); };
    $("#daQ").addEventListener("change", (e) => upd("q", e.target.value));
    $("#daStatus").addEventListener("change", (e) => upd("status", e.target.value));
    $$("[data-stage]", v).forEach((sel) => sel.addEventListener("change", async () => {
      const s = structuredClone(C.state.db.students[sel.closest("tr").dataset.cwid]);
      C.setDegreeAudit(s, sel.value);
      await C.saveStudent(s, { immediate: true });
      C.toast(`${C.fullName(s)}: ${C.daLabel(sel.value)}`);
      C.routes["degree-audit"](v, stage === "" ? "none" : stage);
    }));
  };
})();
