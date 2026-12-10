/* BASCOM Student CRM — Program review: five academic years of program data in one place, with Excel / PDF export.
   Also: start-term / inactive-reason choices and the alumni-outcomes section on a graduate's page.
   Figures are operational (from the CRM's records); official numbers come from Collin Institutional Research. */
(function () {
  "use strict";
  const C = window.CRM;
  const { esc, $, $$ } = C;

  // ---------- choices used on student records ----------
  const thisYear = new Date().getFullYear();
  C.START_TERMS = [];
  for (let y = thisYear + 1; y >= thisYear - 10; y--) for (const s of ["Fall", "Summer", "Spring"]) C.START_TERMS.push(`${s} ${y}`);
  C.INACTIVE_REASONS = ["Personal / family", "Financial", "Work or schedule", "Health", "Military service", "Transferred to another program", "Academic", "No response", "Other"];

  // ---------- semesters and academic years (Fall Y + Spring Y+1 + Summer Y+1 = AY Y) ----------
  const SIDX = { Spring: 0, Summer: 1, Fall: 2 };
  const semIdx = (label) => { const m = String(label || "").match(/(Spring|Summer|Fall)\s+(\d{4})/i); return m ? Number(m[2]) * 3 + SIDX[m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()] : null; };
  const semLabel = (i) => `${["Spring", "Summer", "Fall"][i % 3]} ${Math.floor(i / 3)}`;
  const ayOfSem = (i) => (i % 3 === 2 ? Math.floor(i / 3) : Math.floor(i / 3) - 1);
  const ayLabel = (y) => `${y}–${String(y + 1).slice(-2)}`;
  const ayFile = (y) => `${y}-${String(y + 1).slice(-2)}`; // plain hyphen for file names
  const ayOfDate = (iso) => { if (!iso) return null; const d = new Date(String(iso).slice(0, 10) + "T12:00:00"); return d.getMonth() >= 7 ? d.getFullYear() : d.getFullYear() - 1; }; // AY starts Aug 1
  const fallIdx = (y) => y * 3 + 2;
  const codeToSem = (code) => { const t = C.parseTerm(code); if (!t) return null; const s = t.season.startsWith("F") ? 2 : t.season === "Sm" ? 1 : 0; return t.year * 3 + s; };
  const nowSem = () => { const d = new Date(); return d.getFullYear() * 3 + (d.getMonth() <= 4 ? 0 : d.getMonth() <= 6 ? 1 : 2); };
  const pct = (n, d) => (d ? `${Math.round((n / d) * 100)}%` : "—");
  const yesNo = ["", "Yes", "No", "Unknown"];

  // ---------- alumni outcomes section (student page, graduates only) ----------
  function outcomesPanel(box, s, change) {
    if (!box) return;
    if (s.status !== "Graduated") { box.style.display = "none"; box.innerHTML = ""; return; }
    box.style.display = "";
    const o = (s.outcomes = s.outcomes || {});
    const sel = (k, opts) => `<select data-out="${k}">${opts.map((x) => `<option value="${x}" ${(o[k] || "") === x ? "selected" : ""}>${x || "—"}</option>`).join("")}</select>`;
    box.innerHTML = `
      <h2>Alumni outcomes</h2>
      <p class="fine" style="margin-top:0">Record what you hear from this graduate. It feeds the Program review report.</p>
      <div class="form-grid">
        <label>Employer<input data-out="employer" value="${esc(o.employer || "")}" placeholder="e.g. Baylor Scott &amp; White"></label>
        <label>Job title<input data-out="jobTitle" value="${esc(o.jobTitle || "")}" placeholder="e.g. Practice Manager"></label>
        <label>Works in healthcare${sel("inHealthcare", yesNo)}</label>
        <label>Promoted since graduating${sel("promoted", yesNo)}</label>
        <label>Graduate school${sel("gradSchool", ["", "No", "Enrolled", "Completed"])}</label>
        <label>Graduate program / school<input data-out="gradProgram" value="${esc(o.gradProgram || "")}" placeholder="e.g. MHA, UT Dallas"></label>
      </div>
      <p class="fine" style="margin:8px 0 0">${o.updatedAt ? `Last updated ${esc(C.fmtDate(o.updatedAt))}${o.updatedBy ? ` by ${esc(o.updatedBy)}` : ""}` : "No outcome recorded yet."}</p>`;
    $$("[data-out]", box).forEach((el) => el.addEventListener(el.tagName === "SELECT" ? "change" : "input", () => {
      o[el.dataset.out] = el.value; o.updatedAt = C.today(); o.updatedBy = C.state.user;
      change(false, el.tagName === "SELECT");
    }));
  }

  // ---------- program review data ----------
  function build(detailAY) {
    const M = C.metricDefs; // rows marked below calculate from Reports → Metric definitions
    const all = C.students().filter((s) => s.status !== "Prospect" && s.status !== "Unverified");
    const cur = ayOfDate(C.today());
    const years = [cur - 4, cur - 3, cur - 2, cur - 1, cur];
    const head = (first) => [first, ...years.map((y) => ayLabel(y) + (y === cur ? " (in progress)" : ""))];
    const nSem = nowSem();
    const start = (s) => semIdx(s.startTerm);
    const grad = (s) => (s.status === "Graduated" ? semIdx(s.gradTerm) : null);
    const leftAY = (s) => (s.status === "Inactive" ? ayOfDate(s.inactiveDate) : null);
    const tables = [];

    // 1. Enrollment and completion
    const newStudents = (y) => all.filter((s) => start(s) !== null && ayOfSem(start(s)) === y).length;
    const headcount = (y) => all.filter((s) => {
      const st = start(s); if (st === null || st > (y + 1) * 3 + 1) return false;      // started by the end of the year
      const g = grad(s); if (g !== null && g < fallIdx(y)) return false;                 // graduated before the year
      if (s.status === "Inactive") { const l = leftAY(s); if (l === null || l < y) return false; } // left before the year (or date unknown)
      return true;
    }).length;
    const grads = (y) => all.filter((s) => grad(s) !== null && ayOfSem(grad(s)) === y);
    const ttd = (y) => { const g = grads(y).filter((s) => start(s) !== null).map((s) => (grad(s) - start(s) + 1) / 3); return g.length ? `${(g.reduce((a, b) => a + b, 0) / g.length).toFixed(1)} yrs (n=${g.length})` : "—"; };
    // a drop stays counted after the student returns (drop history), plus older inactive records without one
    const stopouts = (y) => all.filter((s) => (s.drops || []).some((d) => ayOfDate(d.date) === y) || (s.status === "Inactive" && !(s.drops || []).length && leftAY(s) === y)).length;
    const retention = (y) => {
      // Fall (y-1) → Fall y: of students enrolled in Fall y-1, the share still enrolled or graduated by Fall y
      if (fallIdx(y) > nSem) return "—";
      const f0 = fallIdx(y - 1), f1 = fallIdx(y);
      const base = all.filter((s) => {
        const st = start(s); if (st === null || st > f0) return false;
        const g = grad(s); if (g !== null && g < f0) return false;
        if (s.status === "Inactive") { const l = leftAY(s); if (l === null || l < y - 1) return false; }
        return true;
      });
      const kept = base.filter((s) => { const g = grad(s); if (g !== null && g < f1) return true; if (s.status === "Inactive") return leftAY(s) >= y; return true; });
      return base.length ? `${pct(kept.length, base.length)} (${kept.length}/${base.length})` : "—";
    };
    const acts = (y) => { let n = 0; const who = new Set(); for (const s of C.students()) for (const a of s.activity || []) if (ayOfDate(a.date) === y) { n++; who.add(s.cwid); } return { n, who: who.size }; };
    const done = (y) => C.students().reduce((a, s) => a + (s.tasks || []).filter((t) => t.done && ayOfDate(t.doneAt) === y).length, 0);
    const secs = (y) => (C.state.db.sections || []).filter((x) => { const i = codeToSem(x.term); return i !== null && ayOfSem(i) === y; });
    const secSum = (y) => { const l = secs(y); const cap = l.reduce((a, x) => a + (Number(x.cap) || 0), 0), en = l.reduce((a, x) => a + (Number(x.enrolled) || 0), 0); return { n: l.length, cap, en, fill: cap && l.some((x) => x.enrolled != null && x.enrolled !== "") ? pct(en, cap) : "—" }; };
    tables.push({
      id: "summary", title: "Enrollment, completion and activity by academic year",
      note: "Academic year = Fall, Spring and Summer. Headcount, new students, time to degree and retention only count students with a start term recorded. Students marked Inactive without an \"inactive since\" date are left out of headcount and retention.",
      head: head("Measure"),
      rows: [
        ["New students (start term in year)", ...years.map(newStudents)],
        ["Headcount (enrolled at any point in year)", ...years.map(headcount)],
        [`Graduates (${M.def("completer").name})`, ...years.map((y) => M.value("completer", { ay: y }).display)],
        ["Expected to graduate (not yet graduated)", ...years.map((y) => { const n = all.filter((s) => s.status === "Active" && semIdx(s.gradTerm) !== null && ayOfSem(semIdx(s.gradTerm)) === y).length; return y >= cur ? n : "—"; })],
        [`${M.def("timeToDegree").name} (${M.def("timeToDegree").params.statistic})`, ...years.map((y) => M.value("timeToDegree", { ay: y }).display)],
        ["Fall-to-fall retention (from previous fall)", ...years.map(retention)],
        [M.def("stoppedOut").name, ...years.map((y) => M.value("stoppedOut", { ay: y }).display)],
        [`${M.def("persistence").name} (fall → spring)`, ...years.map((y) => (y <= cur ? M.value("persistence", { ay: y }).display : "—"))],
        [M.def("transcriptTurnaround").name, ...years.map((y) => M.value("transcriptTurnaround", { ay: y }).display)],
        [M.def("earlyDrop").name, ...years.map((y) => M.value("earlyDrop", { ay: y }).display)],
        ["Sections offered", ...years.map((y) => secSum(y).n || "—")],
        ["Seats offered / enrolled", ...years.map((y) => { const x = secSum(y); return x.n ? `${x.cap} / ${x.en}` : "—"; })],
        ["Section fill rate", ...years.map((y) => secSum(y).fill)],
        ["Advising entries logged", ...years.map((y) => acts(y).n)],
        ["Students with advising contact", ...years.map((y) => acts(y).who)],
        ["Follow-ups completed", ...years.map(done)],
      ],
    });

    // 2. Graduates by concentration
    const concs = [...new Set(all.filter((s) => grad(s) !== null && years.includes(ayOfSem(grad(s)))).map((s) => s.concentration || "Not recorded"))].sort();
    tables.push({
      id: "gradconc", title: "Graduates by concentration",
      head: [...head("Concentration"), "Total"],
      rows: concs.map((c) => { const r = years.map((y) => grads(y).filter((s) => (s.concentration || "Not recorded") === c).length); return [c, ...r, r.reduce((a, b) => a + b, 0)]; }),
      empty: "No graduates with a graduation term in these years.",
    });

    // 3. Cohort completion
    const cohorts = [...new Set(all.map(start).filter((i) => i !== null && ayOfSem(i) >= cur - 6))].sort((a, b) => a - b);
    tables.push({
      id: "cohorts", title: "Completion by starting cohort",
      note: "Within 2 years = graduated by the end of the sixth semester (including summers) after starting; within 3 years = ninth. \"In progress\" means that window hasn't closed yet.",
      head: ["Start term", "Started", "Graduated", "Still active", "Inactive", "Graduated within 2 yrs", "Graduated within 3 yrs"],
      rows: cohorts.map((c) => {
        const g = all.filter((s) => start(s) === c);
        const within = (k) => (nSem < c + k ? "In progress" : `${pct(g.filter((s) => grad(s) !== null && grad(s) <= c + k).length, g.length)}`);
        return [semLabel(c), g.length, g.filter((s) => s.status === "Graduated").length, g.filter((s) => s.status === "Active").length, g.filter((s) => s.status === "Inactive").length, within(5), within(8)];
      }),
      empty: "Record each student's start term (Complete the records → Start term) to see cohorts.",
    });

    // 4. Course completion rates
    const outc = C.state.db.courseOutcomes || {};
    const rate = (code, y) => { let ok = 0, no = 0; for (const [term, m] of Object.entries(outc)) { const i = codeToSem(term); if (i === null || ayOfSem(i) !== y || !m[code]) continue; ok += m[code].completed; no += m[code].notCompleted; } return ok + no ? `${pct(ok, ok + no)} (${ok}/${ok + no})` : "—"; };
    tables.push({
      id: "courses", title: "Course completion rates",
      note: "Recorded at each term rollover: students marked Complete vs. \"didn't complete\" (withdrew or did not pass). Counting began when this report was added.",
      head: head("Course"),
      rows: C.COURSES.map((c) => [`${c.code} ${c.title}`, ...years.map((y) => rate(c.code, y))]),
    });

    // 5. Stop-outs by reason
    const reasons = [...C.INACTIVE_REASONS, "Not recorded"];
    tables.push({
      id: "reasons", title: "Students who stopped out, by reason",
      head: [...head("Reason"), "Total"],
      rows: reasons.map((r) => { const v = years.map((y) => all.filter((s) => s.status === "Inactive" && leftAY(s) === y && (s.inactiveReason || "Not recorded") === r).length); return [r, ...v, v.reduce((a, b) => a + b, 0)]; }).filter((r) => r.at(-1) > 0),
      empty: "No inactive students with an \"inactive since\" date in these years.",
    });

    // 6. Alumni outcomes
    const outRows = years.map((y) => {
      const g = grads(y), rep = g.filter((s) => s.outcomes?.updatedAt);
      const yes = (k, v = "Yes") => rep.filter((s) => s.outcomes[k] === v).length;
      return [ayLabel(y), g.length, `${rep.length} (${pct(rep.length, g.length)})`, pct(rep.filter((s) => s.outcomes.employer).length, rep.length), pct(yes("inHealthcare"), rep.length), pct(yes("promoted"), rep.length), pct(rep.filter((s) => ["Enrolled", "Completed"].includes(s.outcomes.gradSchool)).length, rep.length)];
    });
    tables.push({
      id: "alumni", title: "Alumni outcomes by graduation year",
      note: "Percentages are of graduates with an outcome recorded.",
      head: ["Graduation year", "Graduates", "Outcome recorded", "Employed", "Working in healthcare", "Promoted", "Graduate school"],
      rows: outRows,
    });

    // 7. Sections for the selected year
    const ys = secs(detailAY).sort((a, b) => (codeToSem(a.term) - codeToSem(b.term)) || String(a.term).localeCompare(String(b.term)) || a.course.localeCompare(b.course));
    tables.push({
      id: "sections", title: `Sections and fill rates, ${ayLabel(detailAY)}`,
      head: ["Term", "Course", "Section", "Instructor", "Seats", "Enrolled", "Fill rate"],
      rows: ys.map((x) => [C.termLabel(x.term) + (x.full ? " (full semester)" : ""), x.course, x.section || "", x.instructor || "", Number(x.cap) || 0, x.enrolled ?? "", x.enrolled != null && x.enrolled !== "" ? pct(Number(x.enrolled), Number(x.cap) || 0) : "—"]),
      empty: "No sections recorded for this year (Planning → Sections).",
    });

    // 8. Faculty for the selected year
    const fac = {};
    for (const x of ys) { const k = x.instructor || "Not assigned"; (fac[k] = fac[k] || { n: 0, c: new Set() }).n++; fac[k].c.add(x.course); }
    tables.push({
      id: "faculty", title: `Faculty teaching, ${ayLabel(detailAY)}`,
      head: ["Instructor", "Sections", "Courses"],
      rows: Object.entries(fac).sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0])).map(([k, v]) => [k, v.n, [...v.c].sort().join(", ")]),
      empty: "No sections recorded for this year.",
    });

    // Data completeness
    const nonProspect = all;
    const inactive = all.filter((s) => s.status === "Inactive");
    const alumni = all.filter((s) => s.status === "Graduated");
    const completeness = [
      { label: "Start term recorded", n: nonProspect.filter((s) => s.startTerm).length, of: nonProspect.length, item: "startTerm", status: "all" },
      { label: "Reason recorded for inactive students", n: inactive.filter((s) => s.inactiveReason).length, of: inactive.length, item: "inactiveReason", status: "Inactive" },
      { label: "\"Inactive since\" date recorded", n: inactive.filter((s) => s.inactiveDate).length, of: inactive.length, item: "", status: "Inactive" },
      { label: "Alumni with an outcome recorded", n: alumni.filter((s) => s.outcomes?.updatedAt).length, of: alumni.length, item: "outcomes", status: "Graduated" },
      { label: "Graduates with a graduation term", n: alumni.filter((s) => s.gradTerm).length, of: alumni.length, item: "gradTerm", status: "Graduated" },
    ];
    const termsRecorded = Object.keys(outc).sort((a, b) => (codeToSem(a) - codeToSem(b)) || a.localeCompare(b));
    return { tables, completeness, termsRecorded, years, cur };
  }

  // ---------- page ----------
  C.routes.review = (v) => {
    const cur = ayOfDate(C.today());
    let detail = C.ssGet("bascom.reviewAY", cur);
    const { tables, completeness, termsRecorded, years } = build(detail);
    v.innerHTML = `
      <div class="page-head"><div><h1>Reports</h1><div class="muted">Five academic years of program data for program review. Updates as records change.</div></div>
        <div class="inline"><button class="btn primary" id="rvXlsx">⬇ Download Excel</button><button class="btn" id="rvPdf">⬇ Download PDF</button></div></div>
      <div class="tabs"><a href="#/reports">Charts</a><a href="#/outcomes">Outcomes</a><a href="#/review" class="active">Program review</a><a href="#/metrics">Metric definitions</a></div>
      <div class="panel review-note" style="margin-bottom:14px">
        <strong>Operational figures from the CRM.</strong> Use them for checking and for the narrative. Official enrollment, completion and demographic figures come from Collin Institutional Research.
      </div>
      <div class="panel" style="margin-bottom:14px">
        <h2>How complete is the data?</h2>
        <div class="completeness">${completeness.map((c) => `<div><div class="bar" style="height:8px"><span style="width:${c.of ? Math.round((c.n / c.of) * 100) : 100}%"></span></div>
          <div class="fine" style="margin-top:4px"><strong>${c.n} of ${c.of}</strong> ${esc(c.label)}${c.of > c.n && c.item !== undefined ? ` · <a href="javascript:void 0" data-fix="${c.item}" data-status="${c.status}">fill in</a>` : ""}</div></div>`).join("")}</div>
        <p class="fine" style="margin-bottom:0">Course completion rates: ${termsRecorded.length ? `recorded for ${termsRecorded.map((t) => esc(C.termLabel(t))).join(", ")}` : "none yet. They're recorded each time you run a term rollover (Admin → Term rollover)"}.</p>
      </div>
      <div class="filters" style="align-items:center"><label class="inline" style="align-items:center;font-weight:400">Year for the section and faculty tables
        <select id="rvAY" style="width:auto">${years.map((y) => `<option value="${y}" ${y === detail ? "selected" : ""}>${ayLabel(y)}</option>`).join("")}</select></label></div>
      ${tables.map((t) => `<div class="panel review-table" style="margin-bottom:14px">
        <h2>${esc(t.title)}</h2>${t.note ? `<p class="fine" style="margin-top:0">${esc(t.note)}</p>` : ""}
        ${t.rows.length ? `<div class="table-wrap"><table class="small-table"><thead><tr>${t.head.map((h, i) => `<th class="${i ? "num" : ""}">${esc(h)}</th>`).join("")}</tr></thead>
          <tbody>${t.rows.map((r) => `<tr>${r.map((c, i) => `<td class="${i ? "num" : ""}">${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
        : `<p class="muted">${esc(t.empty || "No data yet.")}</p>`}</div>`).join("")}`;
    $("#rvAY").addEventListener("change", (e) => { C.ssSet("bascom.reviewAY", Number(e.target.value)); C.routes.review(v); });
    $$("[data-fix]", v).forEach((a) => a.addEventListener("click", () => {
      if (!a.dataset.fix) { C.goStudents({ status: "Inactive", q: "", conc: "", req: "", course: "" }); return; }
      C.ssSet("bascom.records", { status: a.dataset.status, item: a.dataset.fix, q: "" }); location.hash = "#/records";
    }));
    $("#rvXlsx").addEventListener("click", () => exportXlsx(tables, years));
    $("#rvPdf").addEventListener("click", () => exportPdf(tables, years));
  };

  function exportXlsx(tables, years) {
    const wb = XLSX.utils.book_new();
    const about = [["BASCOM Program Review Data"], [`Academic years ${ayLabel(years[0])} to ${ayLabel(years.at(-1))}`], [`Generated ${C.today()} by ${C.state.user || ""}`], [],
      ["Operational figures from the BASCOM CRM. Official figures come from Collin Institutional Research."]];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(about), "About");
    for (const t of tables) {
      const rows = [[t.title], ...(t.note ? [[t.note]] : []), [], t.head, ...(t.rows.length ? t.rows : [[t.empty || "No data yet."]])];
      const ws = XLSX.utils.aoa_to_sheet(rows);
      ws["!cols"] = t.head.map((_, i) => ({ wch: i ? 18 : 42 }));
      XLSX.utils.book_append_sheet(wb, ws, t.title.replace(/[\\/?*[\]:]/g, "").slice(0, 31));
    }
    XLSX.writeFile(wb, `BASCOM program review ${ayFile(years[0])} to ${ayFile(years.at(-1))}.xlsx`);
    C.logExport("Program review data (Excel)");
  }

  function exportPdf(tables, years) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: "pt", format: "letter", orientation: "landscape" });
    const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
    doc.setFillColor(31, 78, 121); doc.rect(0, 0, W, 58, "F");
    doc.setTextColor(255, 255, 255); doc.setFont("helvetica", "bold"); doc.setFontSize(17); doc.text("BASCOM Program Review Data", 40, 36);
    doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.text(`Academic years ${ayLabel(years[0])} to ${ayLabel(years.at(-1))} · generated ${C.fmtDate(C.today())}`, W - 40, 36, { align: "right" });
    doc.setTextColor(24, 33, 46); doc.setFontSize(9);
    doc.text("Operational figures from the BASCOM CRM. Official figures come from Collin Institutional Research.", 40, 78);
    let y = 92;
    for (const t of tables) {
      if (y > H - 120) { doc.addPage(); y = 50; }
      doc.setFont("helvetica", "bold"); doc.setFontSize(12); doc.text(t.title, 40, y + 12); doc.setFont("helvetica", "normal");
      let ty = y + 18;
      if (t.note) { doc.setFontSize(8.5); doc.setTextColor(93, 107, 126); const lines = doc.splitTextToSize(t.note, W - 80); doc.text(lines, 40, ty + 10); ty += lines.length * 11 + 4; doc.setTextColor(24, 33, 46); }
      doc.autoTable({
        startY: ty + 4, head: [t.head], body: t.rows.length ? t.rows.map((r) => r.map(String)) : [[t.empty || "No data yet.", ...t.head.slice(1).map(() => "")]],
        styles: { fontSize: 8.5, cellPadding: 4, textColor: [24, 33, 46] }, headStyles: { fillColor: [31, 78, 121], textColor: 255 },
        alternateRowStyles: { fillColor: [246, 248, 251] }, margin: { left: 40, right: 40 },
        columnStyles: Object.fromEntries(t.head.map((_, i) => [i, i ? { halign: "right" } : { cellWidth: 190 }])),
      });
      y = doc.lastAutoTable.finalY + 22;
    }
    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) { doc.setPage(i); doc.setFontSize(8); doc.setTextColor(110, 120, 135); doc.text(`Page ${i} of ${n}`, W - 40, H - 20, { align: "right" }); }
    doc.save(`BASCOM program review ${ayFile(years[0])} to ${ayFile(years.at(-1))}.pdf`);
    C.logExport("Program review data (PDF)");
  }

  C.review = { outcomesPanel, build };
})();
