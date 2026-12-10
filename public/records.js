/* BASCOM Student CRM — Complete the records: what's missing on each student, with in-row editing. */
(function () {
  "use strict";
  const C = window.CRM;
  const { esc, $, $$ } = C;
  const isCollin = (e) => /@collin\.edu$/i.test(e);
  const current = (s) => s.status !== "Graduated";
  const REQ_OPTS = ["", "Needed", "In progress", "Sent", "Complete"];

  // Each item: what's missing, who it applies to, and how to fix it in the row.
  const ITEMS = [
    { key: "unverified", label: "Unverified record", applies: (s) => true, missing: (s) => s.status === "Unverified" },
    { key: "concentration", label: "Concentration", applies: () => true, missing: (s) => !s.concentration },
    { key: "collinEmail", label: "Collin email", applies: current, missing: (s) => !(s.emails || []).some(isCollin) },
    { key: "personalEmail", label: "Personal email", applies: () => true, missing: (s) => !(s.emails || []).some((e) => !isCollin(e)) },
    { key: "lower44", label: "Lower 44 status", applies: current, missing: (s) => !s.lower44 },
    { key: "genEd", label: "Core (Gen Ed) status", applies: current, missing: (s) => !s.genEd },
    { key: "transcripts", label: "Transcript status", applies: current, missing: (s) => !s.transcripts },
    { key: "startTerm", label: "Start term", applies: (s) => s.status !== "Prospect", missing: (s) => !s.startTerm },
    { key: "inactiveReason", label: "Reason inactive", applies: (s) => s.status === "Inactive", missing: (s) => !s.inactiveReason },
    { key: "outcomes", label: "Alumni outcome", applies: (s) => s.status === "Graduated", missing: (s) => !s.outcomes?.updatedAt },
    { key: "gradTerm", label: "Expected grad term", applies: () => true, missing: (s) => !s.gradTerm },
    { key: "unscheduled", label: "MHSM courses not planned", applies: (s) => s.status === "Active", missing: (s) => C.metrics(s).unplanned > 0 },
    { key: "verify", label: "Past-term courses to verify", applies: (s) => s.status === "Active", missing: (s) => C.metrics(s).late > 0 },
  ];
  const byKey = Object.fromEntries(ITEMS.map((i) => [i.key, i]));
  C.recordGaps = (s) => ITEMS.filter((i) => i.applies(s) && i.missing(s)).map((i) => i.key);

  const STATUS_OPTS = [["Active", "Active students"], ["Admitted", "Admitted, not started"], ["Unverified", "Unverified"], ["Prospect", "Prospects"], ["Inactive", "Inactive"], ["Graduated", "Alumni"], ["all", "Everyone"]];

  function editorHtml(item, s) {
    switch (item) {
      case "unverified":
        return `<select data-edit="status" style="width:auto"><option value="">Choose a status…</option>${[["Active", "Active"], ["Admitted", "Admitted"], ["Prospect", "Prospect"], ["Inactive", "Inactive"], ["Graduated", "Alumni"]].map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select>`;
      case "concentration":
        return `<input data-edit="concentration" list="recConcList" placeholder="Type or pick a concentration, then press Enter" style="min-width:240px">`;
      case "collinEmail":
        return `<input data-edit="collinEmail" type="email" placeholder="name@collin.edu, then press Enter" style="min-width:240px">`;
      case "personalEmail":
        return `<input data-edit="personalEmail" type="email" placeholder="Personal email, then press Enter" style="min-width:240px">`;
      case "transcripts":
        return `<select data-edit="transcripts" style="width:auto"><option value="">Choose…</option>${C.TRANSCRIPT_STATUSES.filter(([k]) => k).map(([k, l]) => `<option value="${C.esc(k)}">${C.esc(l)}</option>`).join("")}</select>`;
      case "lower44": case "genEd":
        return `<select data-edit="${item}" style="width:auto">${REQ_OPTS.map((o) => `<option value="${o}">${o || "Choose…"}</option>`).join("")}</select>`;
      case "startTerm":
        return `<select data-edit="startTerm" style="width:auto"><option value="">Choose…</option>${(C.START_TERMS || []).map((t) => `<option>${t}</option>`).join("")}</select>`;
      case "inactiveReason":
        return `<select data-edit="inactiveReason" style="width:auto"><option value="">Choose…</option>${(C.INACTIVE_REASONS || []).map((t) => `<option>${t}</option>`).join("")}</select>`;
      case "outcomes":
        return `<a class="btn sm" href="#/student/${encodeURIComponent(s.cwid)}">Add outcome</a>`;
      case "gradTerm":
        return `<select data-edit="gradTerm" style="width:auto"><option value="">Choose…</option>${(C.GRAD_TERM_OPTIONS || []).map((t) => `<option>${t}</option>`).join("")}</select>`;
      case "unscheduled": {
        const pt = C.planTerms(s), cur = C.currentTermOrder();
        const missing = C.COURSES.filter((c) => !C.courseState(s.courses?.[c.code]) && !(pt[c.code] && pt[c.code].end >= cur)).map((c) => c.code);
        return `<span class="fine">${esc(missing.join(", "))}</span> <a class="btn sm" href="#/student/${encodeURIComponent(s.cwid)}">Open study plan</a>`;
      }
      case "verify": {
        const late = C.COURSES.filter((c) => C.courseState(s.courses?.[c.code]) === "late").map((c) => `${c.code} (${C.termLabel(s.courses[c.code])})`);
        return `<span class="fine">${esc(late.join(", "))}</span> ${C.isAdmin() ? `<a class="btn sm" href="#/admin/rollover">Term rollover</a>` : ""}`;
      }
    }
    return "";
  }
  const SORD = { S1: 1, S2: 2, Sm: 3, F1: 4, F2: 5 };
  const codeOf = (o) => `${Object.keys(SORD).find((k) => SORD[k] === o % 10)} ${String(Math.floor(o / 10)).slice(-2)}`;

  C.routes.records = (v) => {
    const f = C.ssGet("bascom.records", { status: "Active", item: "", q: "" });
    if (f.item && !byKey[f.item]) f.item = "";
    const scope = C.students().filter((s) => f.status === "all" || s.status === f.status);
    const gaps = new Map(scope.map((s) => [s.cwid, C.recordGaps(s)]));
    const complete = scope.filter((s) => !gaps.get(s.cwid).length).length;
    const applicable = scope.reduce((a, s) => a + ITEMS.filter((i) => i.applies(s)).length, 0);
    const missingTotal = scope.reduce((a, s) => a + gaps.get(s.cwid).length, 0);
    const pctFields = applicable ? Math.round(((applicable - missingTotal) / applicable) * 100) : 100;
    const counts = Object.fromEntries(ITEMS.map((i) => [i.key, scope.filter((s) => gaps.get(s.cwid).includes(i.key)).length]));
    const q = f.q.toLowerCase().trim();
    const list = scope
      .filter((s) => (f.item ? gaps.get(s.cwid).includes(f.item) : gaps.get(s.cwid).length))
      .filter((s) => !q || [C.fullName(s), s.cwid, ...(s.emails || [])].join(" ").toLowerCase().includes(q))
      .sort((a, b) => C.sortName(a).localeCompare(C.sortName(b)));
    const LIMIT = 250;
    const shown = list.slice(0, LIMIT);
    const concs = [...new Set(C.students().map((s) => s.concentration).filter(Boolean))].sort();

    v.innerHTML = `
      <p><a href="#/students">← Students</a></p>
      <div class="page-head"><div><h1>Complete the records</h1><div class="muted">What's missing on each student record. Fill gaps in right here; students drop off the list as their records become complete.</div></div></div>
      <div class="panel" style="margin-bottom:14px">
        <div class="page-head" style="margin:0 0 8px"><h2 style="margin:0">${complete} of ${scope.length} records complete <span class="fine" style="font-weight:400">(${esc(STATUS_OPTS.find(([k]) => k === f.status)?.[1] || "")})</span></h2>
          <span class="fine">${pctFields}% of fields filled in · ${missingTotal} gap${missingTotal === 1 ? "" : "s"} left</span></div>
        <div class="bar" style="height:10px"><span style="width:${scope.length ? Math.round((complete / scope.length) * 100) : 100}%"></span></div>
      </div>
      <div class="filters" style="align-items:center">
        <select id="recStatus" style="width:auto">${STATUS_OPTS.map(([k, l]) => `<option value="${k}" ${f.status === k ? "selected" : ""}>${l}</option>`).join("")}</select>
        <input type="search" id="recQ" placeholder="Search name, CWID, email…" value="${esc(f.q)}">
      </div>
      <div class="inline" style="margin-bottom:12px">
        <a href="javascript:void 0" class="chip ${!f.item ? "plan" : ""}" data-item="">Anything missing ${scope.length - complete}</a>
        ${ITEMS.filter((i) => counts[i.key]).map((i) => `<a href="javascript:void 0" class="chip ${f.item === i.key ? "plan" : ""}" data-item="${i.key}">${esc(i.label)} ${counts[i.key]}</a>`).join("")}
      </div>
      ${f.item === "unscheduled" && list.length ? `<p class="fine">These MHSM courses aren't complete, aren't scheduled on the course card, and aren't on the student's study plan yet. Open each student to add them to their study plan.</p>` : ""}
      ${f.item === "verify" ? `<p class="fine">These courses are in a term that has ended but aren't marked Complete. ${C.isAdmin() ? `The fastest fix is <a href="#/admin/rollover">Admin → Term rollover</a>.` : "Ask an administrator to run the term rollover, or update each student's courses."}</p>` : ""}
      <datalist id="recConcList">${concs.map((c) => `<option value="${esc(c)}">`).join("")}</datalist>
      <div class="panel" style="padding:0"><div class="table-wrap"><table class="small-table">
        <thead><tr><th>Student</th><th>CWID</th>${f.item ? `<th>${esc(byKey[f.item].label)}</th>` : "<th>Missing</th>"}<th></th></tr></thead>
        <tbody>${shown.map((s) => `<tr data-cwid="${esc(s.cwid)}">
          <td><a href="#/student/${encodeURIComponent(s.cwid)}"><strong>${esc(s.last)}</strong>, ${esc(s.first)}</a><div class="fine">${esc(s.concentration || "")}${f.status === "all" ? ` · ${esc(C.statusLabel(s.status))}` : ""}</div></td>
          <td class="muted">${esc(s.cwid)}</td>
          <td>${f.item ? editorHtml(f.item, s) : gaps.get(s.cwid).map((k) => `<a href="javascript:void 0" class="chip bad" data-item="${k}" title="Show everyone missing this">${esc(byKey[k].label)}</a>`).join(" ")}</td>
          <td><a class="btn sm" href="#/student/${encodeURIComponent(s.cwid)}">Open</a></td></tr>`).join("") ||
          `<tr><td colspan="4" class="empty">${f.item ? `Nobody is missing ${esc(byKey[f.item].label.toLowerCase())}.` : "Every record in this group is complete. 🎉"}</td></tr>`}</tbody>
      </table></div></div>
      ${list.length > LIMIT ? `<p class="fine">Showing the first ${LIMIT} of ${list.length}. Search or pick a missing item to narrow the list.</p>` : ""}`;

    const upd = (k, val) => { f[k] = val; C.ssSet("bascom.records", f); C.routes.records(v); };
    $("#recStatus").addEventListener("change", (e) => upd("status", e.target.value));
    $("#recQ").addEventListener("change", (e) => upd("q", e.target.value));
    $$("[data-item]", v).forEach((a) => a.addEventListener("click", () => upd("item", a.dataset.item)));

    // Re-render after a save, keeping scroll position and moving focus to the next row's editor.
    const after = (rowIndex) => {
      const y = window.scrollY;
      C.routes.records(v);
      window.scrollTo(0, y);
      const eds = $$("[data-edit]", v);
      (eds[rowIndex] || eds[eds.length - 1])?.focus();
    };
    $$("[data-edit]", v).forEach((el, idx) => {
      const commit = async () => {
        const val = el.value.trim();
        if (!val) return;
        const s = structuredClone(C.state.db.students[el.closest("tr").dataset.cwid]);
        const k = el.dataset.edit;
        if (k === "collinEmail" || k === "personalEmail") {
          if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(val)) return C.toast("That doesn't look like an email address.", true);
          if (k === "collinEmail" && !isCollin(val)) return C.toast("Collin emails end in @collin.edu. Use the Personal email list for other addresses.", true);
          if (k === "personalEmail" && isCollin(val)) return C.toast("That's a Collin address. Use the Collin email list for it.", true);
          s.emails = [...new Set([...(s.emails || []), val.toLowerCase()])];
        } else if (k === "status" && val === "Inactive" && s.status !== "Inactive") {
          // same confirmation and drop record as the Student Record
          if (!C.progress.dropStudent(s, "records page")) { el.value = ""; return; }
          s.inactiveDate = C.today(); s.status = "Inactive";
        } else s[k] = val;
        await C.saveStudent(s, { immediate: true });
        C.toast(`${C.fullName(s)} updated`);
        after(idx);
      };
      if (el.tagName === "SELECT") el.addEventListener("change", commit);
      else el.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } });
    });
  };
})();
