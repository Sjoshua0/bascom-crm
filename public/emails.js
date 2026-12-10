/* BASCOM Student CRM — Emails: copy personal or @collin.edu addresses. */
(function () {
  "use strict";
  const C = window.CRM;
  const { esc, $, $$ } = C;
  const isCollin = (e) => /@collin\.edu$/i.test(e);
  const personal = (s) => (s.emails || []).filter((e) => !isCollin(e));
  const TABS = {
    collin: { label: "Collin email (@collin.edu)", short: "Collin", pick: (s) => (s.emails || []).filter(isCollin), alumni: false },
    personal: { label: "Personal email", short: "personal", pick: personal, alumni: false },
    alumni: { label: "Alumni personal email", short: "alumni personal", pick: personal, alumni: true },
  };
  const STATUS_OPTS = [["Active", "Active students"], ["Admitted", "Admitted, not started"], ["Inactive", "Inactive"], ["Prospect", "Prospects"], ["Unverified", "Unverified"], ["any", "All current (not alumni)"]];

  // ---------- Instructors tab: addresses from the instructor records (db.faculty) ----------
  const nextSem = (o) => { const y = Math.floor(o / 10), s = o % 10; return s === 1 ? y * 10 + 3 : s === 3 ? y * 10 + 4 : (y + 1) * 10 + 1; };
  const semChoices = () => { const out = [C.planning.semesterOf(C.currentTermOrder())]; while (out.length < 3) out.push(nextSem(out[out.length - 1])); return out; };
  const instLast = (x) => { const p = String(x.name || "").trim().split(/\s+/); return (p[p.length - 1] + " " + p.join(" ")).toLowerCase(); };
  const instEmails = (x) => (x.emails || []).map((e) => String(e || "").trim()).filter(Boolean);
  const instCount = () => (C.instructorsApi ? new Set(C.instructorsApi.list().flatMap((x) => instEmails(x).map((e) => e.toLowerCase()))).size : 0);

  function renderInstructors(v) {
    const f = C.ssGet("bascom.emailFilter.inst", { sem: "", q: "", sep: "; " });
    const sems = semChoices();
    if (f.sem && !sems.includes(Number(f.sem))) f.sem = "";
    const semLabel = f.sem ? C.planning.semesterLabel(Number(f.sem)) : "";
    const rows = C.instructorsApi.list()
      .map((x) => ({ x, list: instEmails(x), courses: f.sem ? [...new Set(C.instructorsApi.teachingIn(x, Number(f.sem)).map((r) => r.course))] : [] }))
      .filter((r) => !f.sem || r.courses.length)
      .filter((r) => !f.q || [r.x.name, r.x.cwid, ...r.list].join(" ").toLowerCase().includes(f.q.toLowerCase()))
      .sort((a, b) => instLast(a.x).localeCompare(instLast(b.x)));
    const withEmail = rows.filter((r) => r.list.length), without = rows.filter((r) => !r.list.length);
    const all = [...new Set(withEmail.flatMap((r) => r.list.map((e) => e.toLowerCase())))];
    const cols = f.sem ? 4 : 3;
    v.innerHTML = `
      <div class="page-head"><div><h1>Emails</h1><div class="muted">Copy instructor email addresses to paste into the <strong>Bcc</strong> line in Outlook (never To or Cc, so nobody sees anyone else's address). Addresses come from each instructor's record on the Instructors page.</div></div></div>
      ${C.emailTabBar("instructors")}
      <div class="filters" style="align-items:center">
        <select id="eiSem"><option value="">All instructors</option>${sems.map((o) => `<option value="${o}" ${Number(f.sem) === o ? "selected" : ""}>Teaching in ${esc(C.planning.semesterLabel(o))}</option>`).join("")}</select>
        <input type="search" id="eiQ" placeholder="Search name or email…" value="${esc(f.q)}">
        <select id="eiSep" title="Separator between addresses"><option value="; " ${f.sep === "; " ? "selected" : ""}>Separate with ; (Outlook)</option><option value=", " ${f.sep === ", " ? "selected" : ""}>Separate with , (Gmail)</option><option value="\n" ${f.sep === "\n" ? "selected" : ""}>One per line</option></select>
      </div>
      <div class="panel" style="margin-bottom:16px">
        <div class="page-head" style="margin:0 0 10px">
          <h2 style="margin:0">${all.length} address${all.length === 1 ? "" : "es"} for ${withEmail.length} instructor${withEmail.length === 1 ? "" : "s"}${semLabel ? ` teaching in ${esc(semLabel)}` : ""}</h2>
          <div class="inline"><button class="btn primary" id="eiCopy" ${all.length ? "" : "disabled"}>Copy all ${all.length}</button><button class="btn" id="eiCsv" ${all.length ? "" : "disabled"}>Export CSV</button></div>
        </div>
        <textarea id="eiBox" rows="4" readonly style="font-size:12.5px">${esc(all.join(f.sep))}</textarea>
        <p class="fine">If the Copy button doesn't work in your browser, click in the box, press Ctrl+A, then Ctrl+C. Paste into <strong>Bcc</strong>. To write the email in the CRM first, use <a href="#/mass-email/instructors">Mass email → Instructors</a>.</p>
        ${without.length ? `<p class="fine err">${without.length} instructor${without.length === 1 ? " has" : "s have"} no email on file: ${without.map((r) => `<a href="#/instructors/${encodeURIComponent(r.x.id)}">${esc(r.x.name || "(no name)")}</a>`).join(", ")}</p>` : ""}
      </div>
      <div class="panel" style="padding:0"><div class="table-wrap"><table class="small-table" id="eiTable">
        <thead><tr><th>Instructor</th><th>Email</th>${f.sem ? `<th>Teaching in ${esc(semLabel)}</th>` : ""}<th></th></tr></thead>
        <tbody>${withEmail.map((r) => `<tr>
          <td><a href="#/instructors/${encodeURIComponent(r.x.id)}"><strong>${esc(r.x.name || "(no name)")}</strong></a></td>
          <td>${r.list.map((e) => `<a href="mailto:${esc(e)}">${esc(e)}</a>`).join("<br>")}</td>
          ${f.sem ? `<td class="fine">${esc(r.courses.join(", "))}</td>` : ""}
          <td><button class="btn sm" data-copy="${esc(r.list.join(f.sep))}">Copy</button></td></tr>`).join("") || `<tr><td colspan="${cols}" class="empty">No instructor emails${semLabel ? ` for ${esc(semLabel)}` : ""}.</td></tr>`}</tbody>
      </table></div></div>`;
    const upd = (k, val) => { f[k] = val; C.ssSet("bascom.emailFilter.inst", f); renderInstructors(v); };
    $("#eiSem").addEventListener("change", (e) => upd("sem", e.target.value));
    $("#eiQ").addEventListener("change", (e) => upd("q", e.target.value));
    $("#eiSep").addEventListener("change", (e) => upd("sep", e.target.value));
    const copy = (text, n) => {
      const done = () => C.toast(`${n} address${n === 1 ? "" : "es"} copied. Paste into Bcc.`);
      const fallback = () => { const box = $("#eiBox"); box.value = text; box.select(); try { document.execCommand("copy") ? done() : C.toast("Press Ctrl+C to copy the selected addresses.", true); } catch { C.toast("Press Ctrl+C to copy the selected addresses.", true); } };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
    };
    $("#eiCopy").addEventListener("click", () => { copy(all.join(f.sep), all.length); C.logExport(`Copied ${all.length} instructor email addresses`); });
    $$("[data-copy]", v).forEach((b) => b.addEventListener("click", () => copy(b.dataset.copy, b.dataset.copy.split(/;\s|,\s|\n/).length)));
    $("#eiCsv").addEventListener("click", () => {
      C.logExport(`CSV of ${all.length} instructor email addresses`);
      const q = (x) => `"${String(x ?? "").replace(/"/g, '""')}"`;
      const out = withEmail.flatMap((r) => r.list.map((e) => [r.x.name || "", e, r.courses.join("; ")]));
      const head = ["Instructor", "Email", ...(f.sem ? [`Teaching in ${semLabel}`] : [])];
      C.download(new Blob([[head, ...out.map((r) => (f.sem ? r : r.slice(0, 2)))].map((r) => r.map(q).join(",")).join("\r\n")], { type: "text/csv" }), `bascom-instructor-emails-${C.today()}.csv`);
    });
  }
  C.emailTabBar = (active, counts = {}) => {
    const t = (href, key, label) => `<a href="${href}" class="${active === key ? "active" : ""}">${label}</a>`;
    const n = (k) => (counts[k] !== undefined ? ` (${counts[k]})` : "");
    return `<div class="tabs">${t("#/emails/collin", "collin", `Collin email${n("collin")}`)}${t("#/emails/personal", "personal", `Personal email${n("personal")}`)}${t("#/emails/alumni", "alumni", `Alumni personal email${n("alumni")}`)}${t("#/emails/instructors", "instructors", `Instructors (${instCount()})`)}${t("#/outreach", "", "Campaigns")}${t("#/mass-email", "", "Mass email")}${t("#/outreach-settings", "", "Outreach settings")}</div>`;
  };

  C.routes.emails = (v, tab) => {
    if (tab === "instructors") return renderInstructors(v);
    tab = TABS[tab] ? tab : "collin";
    const T = TABS[tab];
    const f = C.ssGet("bascom.emailFilter", { status: "Active", conc: "", q: "", sep: "; ", gradTerm: "" });
    if (!STATUS_OPTS.some(([k]) => k === f.status)) f.status = "Active";
    const alumniAll = C.students().filter((s) => s.status === "Graduated");
    const gradTerms = [...new Set(alumniAll.map((s) => s.gradTerm || "Not recorded"))].sort((a, b) => C.gradTermSort(b) - C.gradTermSort(a));
    const inScope = (s) => (T.alumni
      ? s.status === "Graduated" && (!f.gradTerm || (s.gradTerm || "Not recorded") === f.gradTerm)
      : s.status !== "Graduated" && (f.status === "any" || s.status === f.status));
    const concs = [...new Set(C.students().map((s) => s.concentration).filter(Boolean))].sort();
    const base = C.students()
      .filter(inScope)
      .filter((s) => !f.conc || s.concentration === f.conc)
      .filter((s) => !f.q || [C.fullName(s), s.cwid, ...(s.emails || [])].join(" ").toLowerCase().includes(f.q.toLowerCase()))
      .sort((a, b) => C.sortName(a).localeCompare(C.sortName(b)));
    const withEmail = base.map((s) => ({ s, list: T.pick(s) })).filter((x) => x.list.length);
    const without = base.filter((s) => !T.pick(s).length);
    const all = [...new Set(withEmail.flatMap((x) => x.list.map((e) => e.toLowerCase())))];
    const count = (key) => new Set(C.students().filter((s) => (TABS[key].alumni ? s.status === "Graduated" : s.status !== "Graduated" && (f.status === "any" || s.status === f.status)))
      .filter((s) => !f.conc || s.concentration === f.conc).flatMap((s) => TABS[key].pick(s).map((e) => e.toLowerCase()))).size;

    v.innerHTML = `
      <div class="page-head"><div><h1>Emails</h1><div class="muted">Copy email addresses to paste into the <strong>Bcc</strong> line in Outlook (never To or Cc, so nobody sees anyone else\'s address). Graduates appear only on the Alumni tab.</div></div></div>
      ${C.emailTabBar(tab, { collin: count("collin"), personal: count("personal"), alumni: count("alumni") })}
      <div class="filters" style="align-items:center">
        ${T.alumni
          ? `<select id="emGrad"><option value="">All graduation semesters</option>${gradTerms.map((t) => `<option ${f.gradTerm === t ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`
          : `<select id="emStatus">${STATUS_OPTS.map(([k, l]) => `<option value="${k}" ${f.status === k ? "selected" : ""}>${l}</option>`).join("")}</select>`}
        <select id="emConc"><option value="">All concentrations</option>${concs.map((c) => `<option ${f.conc === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>
        <input type="search" id="emQ" placeholder="Search name or email…" value="${esc(f.q)}">
        <select id="emSep" title="Separator between addresses"><option value="; " ${f.sep === "; " ? "selected" : ""}>Separate with ; (Outlook)</option><option value=", " ${f.sep === ", " ? "selected" : ""}>Separate with , (Gmail)</option><option value="\n" ${f.sep === "\n" ? "selected" : ""}>One per line</option></select>
      </div>
      <div class="panel" style="margin-bottom:16px">
        <div class="page-head" style="margin:0 0 10px">
          <h2 style="margin:0">${all.length} ${esc(T.short)} address${all.length === 1 ? "" : "es"} for ${withEmail.length} student${withEmail.length === 1 ? "" : "s"}</h2>
          <div class="inline"><button class="btn primary" id="emCopy" ${all.length ? "" : "disabled"}>Copy all ${all.length}</button><button class="btn" id="emCsv" ${all.length ? "" : "disabled"}>Export CSV</button></div>
        </div>
        <textarea id="emBox" rows="4" readonly style="font-size:12.5px">${esc(all.join(f.sep))}</textarea>
        <p class="fine">If the Copy button doesn't work in your browser, click in the box, press Ctrl+A, then Ctrl+C. To email students privately, paste into <strong>Bcc</strong> so they can't see each other's addresses.</p>
        ${without.length ? `<p class="fine err">${without.length} student${without.length === 1 ? " has" : "s have"} no ${esc(T.short)} email on file: <a href="javascript:void 0" id="emMissing">show</a></p>
          <div id="emMissingList" class="fine hidden">${without.map((s) => `<a href="#/student/${encodeURIComponent(s.cwid)}">${esc(C.fullName(s))}</a>`).join(", ")}</div>` : ""}
      </div>
      <div class="panel" style="padding:0"><div class="table-wrap"><table class="small-table">
        <thead><tr><th>${T.alumni ? "Graduate" : "Student"}</th><th>CWID</th><th>${esc(T.label)}</th><th>${T.alumni ? "Graduated" : "Status"}</th><th></th></tr></thead>
        <tbody>${withEmail.map(({ s, list }) => `<tr>
          <td><a href="#/student/${encodeURIComponent(s.cwid)}"><strong>${esc(s.last)}</strong>, ${esc(s.first)}</a><div class="fine">${esc(s.concentration || "")}</div></td>
          <td class="muted">${esc(s.cwid)}</td>
          <td>${list.map((e) => `<a href="mailto:${esc(e)}">${esc(e)}</a>`).join("<br>")}</td>
          <td>${T.alumni ? esc(s.gradTerm || "—") : `<span class="pill ${esc(s.status)}">${esc(C.statusLabel(s.status))}</span>`}</td>
          <td><button class="btn sm" data-copy="${esc(list.join(f.sep))}">Copy</button></td></tr>`).join("") || `<tr><td colspan="5" class="empty">No ${esc(T.short)} emails for these students.</td></tr>`}</tbody>
      </table></div></div>`;

    const upd = (k, val) => { f[k] = val; C.ssSet("bascom.emailFilter", f); C.routes.emails(v, tab); };
    $("#emStatus")?.addEventListener("change", (e) => upd("status", e.target.value));
    $("#emGrad")?.addEventListener("change", (e) => upd("gradTerm", e.target.value));
    $("#emConc").addEventListener("change", (e) => upd("conc", e.target.value));
    $("#emQ").addEventListener("change", (e) => upd("q", e.target.value));
    $("#emSep").addEventListener("change", (e) => upd("sep", e.target.value));
    $("#emMissing")?.addEventListener("click", () => $("#emMissingList").classList.toggle("hidden"));
    const copy = (text, n) => {
      const done = () => C.toast(`${n} address${n === 1 ? "" : "es"} copied`);
      if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, fallback);
      else fallback();
      function fallback() { const box = $("#emBox"); box.value = text; box.select(); try { document.execCommand("copy") ? done() : C.toast("Press Ctrl+C to copy the selected addresses.", true); } catch { C.toast("Press Ctrl+C to copy the selected addresses.", true); } }
    };
    $("#emCopy").addEventListener("click", () => { copy(all.join(f.sep), all.length); C.logExport(`Copied ${all.length} ${T.short} email addresses`); });
    $$("[data-copy]", v).forEach((b) => b.addEventListener("click", () => copy(b.dataset.copy, b.dataset.copy.split(/;\s|,\s|\n/).length)));
    $("#emCsv").addEventListener("click", () => {
      C.logExport(`CSV of ${all.length} ${T.short} email addresses`);
      const q = (x) => `"${String(x ?? "").replace(/"/g, '""')}"`;
      const rows = withEmail.flatMap(({ s, list }) => list.map((e) => [s.cwid, s.last, s.first, s.status, s.concentration || "", e]));
      C.download(new Blob([[["CWID", "Last Name", "First Name", "Status", "Concentration", "Email"], ...rows].map((r) => r.map(q).join(",")).join("\r\n")], { type: "text/csv" }), `bascom-${tab}-emails-${C.today()}.csv`);
    });
  };
})();
