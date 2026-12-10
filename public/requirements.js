/* BASCOM Student CRM — Requirements: who hasn't completed Lower 44 / Core (Gen Ed). */
(function () {
  "use strict";
  const C = window.CRM;
  const { esc, $, $$ } = C;
  const REQS = {
    lower44: { field: "lower44", other: "genEd", label: "Lower 44", otherLabel: "Core" },
    core: { field: "genEd", other: "lower44", label: "Core (Gen Ed)", otherLabel: "Lower 44" },
  };
  const OPTIONS = ["", "Needed", "In progress", "Sent", "Complete"];
  const openCore = (s) => (s.core || []).filter((c) => c.component && !/satisf/i.test(c.status || ""));
  const valLabel = (k) => (k === "blank" ? "Not recorded" : k);

  C.routes.requirements = (v, tab) => {
    tab = REQS[tab] ? tab : "lower44";
    const R = REQS[tab];
    const f = C.ssGet("bascom.reqFilter." + tab, { status: "Active", q: "", only: false, val: "" });
    const base = C.students().filter((s) => (f.status === "all" ? s.status !== "Graduated" : s.status === f.status));
    const missing = (key) => base.filter((s) => s[REQS[key].field] !== "Complete");
    const all = missing(tab);
    const q = f.q.toLowerCase().trim();
    const list = all
      .filter((s) => !f.only || s[R.other] === "Complete")
      .filter((s) => !f.val || (f.val === "blank" ? !s[R.field] : s[R.field] === f.val))
      .filter((s) => !q || [C.fullName(s), s.cwid, s.concentration, s.notes, ...(s.emails || [])].join(" ").toLowerCase().includes(q))
      .sort((a, b) => C.sortName(a).localeCompare(C.sortName(b)));
    const byVal = {};
    all.forEach((s) => { const k = s[R.field] || "blank"; byVal[k] = (byVal[k] || 0) + 1; });
    const onlyCount = all.filter((s) => s[R.other] === "Complete").length;
    const isCore = tab === "core";

    v.innerHTML = `
      <div class="page-head"><div><h1>Requirements</h1><div class="muted">Students who haven't completed Lower 44 or the core curriculum. Click a name to open their record.</div></div>
        <div class="inline"><button class="btn" id="rqCopy">Copy emails</button><button class="btn" id="rqCsv">Export CSV</button></div></div>
      <div class="tabs">
        <a href="#/requirements/lower44" class="${tab === "lower44" ? "active" : ""}">Lower 44 not complete (${missing("lower44").length})</a>
        <a href="#/requirements/core" class="${isCore ? "active" : ""}">Core (Gen Ed) not complete (${missing("core").length})</a>
        <a href="#/degree-audit">Degree audit</a>
        <a href="#/student-audit">Student audit</a>
        <a href="#/degree-plan">Degree plan</a>
      </div>
      <div class="inline" style="margin-bottom:12px">
        <a href="javascript:void 0" class="chip ${!f.val ? "plan" : ""}" data-val="">All ${all.length}</a>
        ${Object.entries(byVal).sort().map(([k, n]) => `<a href="javascript:void 0" class="chip ${f.val === k ? "plan" : ""}" data-val="${esc(k)}">${esc(valLabel(k))} ${n}</a>`).join("")}
      </div>
      <div class="filters" style="align-items:center">
        <input type="search" id="rqQ" placeholder="Search name, CWID, notes…" value="${esc(f.q)}">
        <select id="rqStatus">${[["Active", "Active students"], ["Admitted", "Admitted, not started"], ["all", "All except graduated"], ["Prospect", "Prospects"], ["Inactive", "Inactive"], ["Unverified", "Unverified"]].map(([k, l]) => `<option value="${k}" ${f.status === k ? "selected" : ""}>${l}</option>`).join("")}</select>
        <label class="inline" style="align-items:center;font-weight:400"><input type="checkbox" id="rqOnly" style="width:auto" ${f.only ? "checked" : ""}> Only missing ${esc(R.label)} (${esc(R.otherLabel)} already complete): ${onlyCount}</label>
      </div>
      <p class="fine">${list.length} student${list.length === 1 ? "" : "s"} shown</p>
      <div class="panel" style="padding:0"><div class="table-wrap"><table class="small-table">
        <thead><tr><th>Student</th><th>CWID</th><th>${esc(R.label)}</th><th>${esc(R.otherLabel)}</th><th class="num">MHSM courses</th>${isCore ? "<th>Core components still open</th>" : ""}<th>Latest activity</th><th>Last contact</th></tr></thead>
        <tbody>${list.map((s) => {
          const m = C.metrics(s);
          const oc = openCore(s);
          return `<tr data-cwid="${esc(s.cwid)}">
            <td><a href="#/student/${encodeURIComponent(s.cwid)}"><strong>${esc(s.last)}</strong>, ${esc(s.first)}</a><div class="fine">${esc(s.concentration || "")}${s.status !== "Active" ? ` · ${esc(s.status)}` : ""}</div></td>
            <td class="muted">${esc(s.cwid)}</td>
            <td><select data-set="${R.field}" style="width:auto">${OPTIONS.map((o) => `<option value="${o}" ${(s[R.field] || "") === o ? "selected" : ""}>${o || "—"}</option>`).join("")}${s[R.field] && !OPTIONS.includes(s[R.field]) ? `<option selected>${esc(s[R.field])}</option>` : ""}</select></td>
            <td>${C.reqPill(s[R.other])}</td>
            <td class="num">${m.done}/11</td>
            ${isCore ? `<td class="fine">${oc.length ? oc.map((c) => `${esc(c.component)}${c.hours ? ` (${esc(c.hours)} hrs)` : ""}${c.status ? ` — ${esc(c.status)}` : ""}`).join("<br>") : "—"}</td>` : ""}
            <td class="fine" style="max-width:320px">${(() => { const a = [...(s.activity || [])].sort((x, y) => (y.date || "").localeCompare(x.date || ""))[0]; const t = a ? a.text : s.notes || ""; return esc(t.slice(0, 140)) + (t.length > 140 ? "…" : ""); })()}</td>
            <td class="fine">${m.lastContact ? esc(C.fmtDate(m.lastContact)) : "—"}</td></tr>`;
        }).join("") || `<tr><td colspan="8" class="empty">No students match.</td></tr>`}</tbody>
      </table></div></div>
      <p class="fine" style="margin-top:8px">You can change a student's ${esc(R.label)} status right here. It saves immediately, and once it's set to Complete the student drops off this list.</p>`;

    const upd = (k, val) => { f[k] = val; C.ssSet("bascom.reqFilter." + tab, f); C.routes.requirements(v, tab); };
    $("#rqQ").addEventListener("change", (e) => upd("q", e.target.value));
    $("#rqStatus").addEventListener("change", (e) => upd("status", e.target.value));
    $("#rqOnly").addEventListener("change", (e) => upd("only", e.target.checked));
    $$("[data-val]", v).forEach((a) => a.addEventListener("click", () => upd("val", a.dataset.val)));
    $$("[data-set]", v).forEach((sel) => sel.addEventListener("change", async () => {
      const s = structuredClone(C.state.db.students[sel.closest("tr").dataset.cwid]);
      s[sel.dataset.set] = sel.value;
      await C.saveStudent(s, { immediate: true });
      C.toast(`${C.fullName(s)}: ${R.label} set to ${sel.value || "—"}`);
      C.routes.requirements(v, tab);
    }));
    $("#rqCopy").addEventListener("click", () => {
      const emails = list.flatMap((s) => s.emails || []);
      if (!emails.length) return C.toast("No emails on file for these students.", true);
      navigator.clipboard.writeText(emails.join("; ")).then(() => C.toast(`${emails.length} emails copied`), () => C.toast("Couldn't copy: your browser blocked clipboard access.", true));
    });
    $("#rqCsv").addEventListener("click", () => {
      C.logExport(`CSV of ${list.length} students missing ${R.label}`);
      const qq = (x) => `"${String(x ?? "").replace(/"/g, '""')}"`;
      const head = ["CWID", "Last Name", "First Name", "Status", R.label, R.otherLabel, "MHSM Courses Complete", ...(isCore ? ["Open Core Components"] : []), "Emails", "Latest activity"];
      const rows = list.map((s) => [s.cwid, s.last, s.first, s.status, s[R.field] || "", s[R.other] || "", C.metrics(s).done, ...(isCore ? [openCore(s).map((c) => c.component).join("; ")] : []), (s.emails || []).join("; "), ([...(s.activity || [])].sort((x, y) => (y.date || "").localeCompare(x.date || ""))[0]?.text) || s.notes || ""]);
      C.download(new Blob([[head, ...rows].map((r) => r.map(qq).join(",")).join("\r\n")], { type: "text/csv" }), `bascom-missing-${tab}-${C.today()}.csv`);
    });
  };
})();
