/* BASCOM Student CRM — the student's suggested study plan (typed in by hand, with PDF / Excel download)
   and the activity-log PDF. Documents are generated in the browser; no student data is sent anywhere to make them. */
(function () {
  "use strict";
  const C = window.CRM;
  const { esc, $, $$ } = C;
  const BRAND = [31, 78, 121];

  // Term choices, and their calendar order within a year.
  const TERMS = ["Fall", "Spring", "Summer", "Fall 1", "Fall 2", "Spring 1", "Spring 2"];
  const TERM_ORDER = { "Spring 1": 1, Spring: 1.5, "Spring 2": 2, Summer: 3, "Fall 1": 4, Fall: 4.5, "Fall 2": 5 };
  const YEARS = () => { const y = new Date().getFullYear(); return Array.from({ length: 11 }, (_, i) => y + i); }; // this year + next 10
  const rowKey = (r) => (r.year && r.season ? Number(r.year) * 10 + (TERM_ORDER[r.season] || 0) : 99999);
  const rowLabel = (r) => (r.year && r.season ? `${r.season} ${r.year}` : "Term not chosen");
  const courseOf = (r) => [r.rubric, r.number].filter(Boolean).join(" ");
  const fileName = (kind, s, ext) => `${kind} - ${(s.last || "").trim()}, ${(s.first || "").trim()} (${s.cwid}).${ext}`.replace(/[\\/:*?"<>|]/g, "");
  const blankRow = () => ({ id: C.uid(), rubric: "", number: "", credits: "", season: "", year: "" });
  const isBlank = (r) => !r.rubric && !r.number && r.credits === "" && !r.season && !r.year;

  // Rows: { rubric, number, credits, season, year }. Earlier layouts are converted the first time a plan is opened.
  function planOf(s) {
    const p = (s.studyPlan = s.studyPlan || { rows: [] });
    if (!p.rows) {
      p.rows = [];
      for (const sem of p.semesters || []) {
        const m = String(sem.name || "").match(/(Spring|Summer|Fall)(?:\s+([12]))?\s+(\d{4})/i);
        const season = m ? `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()}${m[2] ? " " + m[2] : ""}` : "";
        for (const c of sem.courses || []) p.rows.push({ code: c.code, units: c.hours, season, year: m ? Number(m[3]) : "" });
      }
      delete p.semesters;
    }
    p.rows = p.rows.map((r) => {
      if ("rubric" in r) return r;
      const m = String(r.code || "").trim().match(/^([A-Za-z]+)\s*(.*)$/);
      return { id: r.id || C.uid(), rubric: m ? m[1].toUpperCase() : "", number: m ? m[2] : String(r.code || ""), credits: r.units ?? "", season: r.season || "", year: r.year || "" };
    });
    return p;
  }
  function grouped(rows) {
    const groups = new Map();
    [...rows].filter((r) => !isBlank(r)).sort((a, b) => rowKey(a) - rowKey(b)).forEach((r) => { const k = rowLabel(r); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); });
    return [...groups.entries()];
  }
  const sumCredits = (rows) => rows.reduce((a, r) => a + (Number(r.credits) || 0), 0);

  // ---------- Suggested study plan panel (student page) ----------
  function studyPlanPanel(box, s, change) {
    if (!box) return;
    const total = C.COURSES.length;
    const done = C.COURSES.filter((c) => s.courses?.[c.code] === "COMPLETE").length;
    if (done === total) {
      box.innerHTML = `<h2>Suggested study plan</h2><p class="study-complete">✓ Complete. All ${total} MHSM courses are complete.</p>`;
      return;
    }
    const plan = planOf(s);
    if (!plan.rows.length) plan.rows.push(blankRow()); // always one row ready to type into
    const rows = plan.rows;
    const filled = rows.filter((r) => !isBlank(r));
    const touch = () => { plan.updatedAt = new Date().toISOString(); plan.updatedBy = C.state.user; };

    box.innerHTML = `
      <div class="page-head" style="margin:0 0 4px"><h2 style="margin:0">Suggested study plan</h2>
      </div>
      <p class="muted" style="margin:0 0 12px">Enter each course, then choose the term and year you plan to take it.</p>
      <div class="table-wrap"><table class="sp-grid">
        <thead><tr><th>Course rubric</th><th>Course number</th><th>Credits</th><th>Term</th><th>Year</th><th><span class="sr-only">Remove</span></th></tr></thead>
        <tbody>${rows.map((r, i) => `<tr data-row="${i}">
          <td><input data-f="rubric" value="${esc(r.rubric)}" placeholder="MHSM" aria-label="Course rubric"></td>
          <td><input data-f="number" value="${esc(r.number)}" placeholder="4315" aria-label="Course number"></td>
          <td><input data-f="credits" type="number" min="0" max="12" value="${esc(r.credits)}" placeholder="3" aria-label="Credits"></td>
          <td><select data-f="season" aria-label="Term"><option value="">Select</option>${TERMS.map((x) => `<option ${r.season === x ? "selected" : ""}>${x}</option>`).join("")}</select></td>
          <td><select data-f="year" aria-label="Year"><option value="">Select</option>${r.year && !YEARS().includes(Number(r.year)) ? `<option selected>${esc(r.year)}</option>` : ""}${YEARS().map((y) => `<option ${Number(r.year) === y ? "selected" : ""}>${y}</option>`).join("")}</select></td>
          <td><button class="btn sp-del" data-del title="Remove this course" aria-label="Remove this course">✕</button></td></tr>`).join("")}</tbody>
      </table></div>
      <div class="sp-foot">
        <div class="inline"><button class="btn" id="spAdd">+ Add course</button>${filled.length > 1 ? `<button class="btn sm" id="spSort">Sort by term</button>` : ""}
          <button class="btn" id="spPdf" title="Download this study plan as a PDF">⬇ Download PDF</button><button class="btn" id="spXlsx" title="Download this study plan as an Excel file">⬇ Download Excel</button></div>
        <div class="sp-total"><span class="muted">Total credits</span> <strong id="spTotal">${sumCredits(rows)}</strong></div>
      </div>
      ${plan.updatedAt ? `<p class="fine" style="margin:8px 0 0">Updated ${esc(C.fmtDate(plan.updatedAt))} by ${esc(plan.updatedBy || "")}</p>` : ""}`;

    const rowOf = (el) => rows[+el.closest("[data-row]").dataset.row];
    $$("[data-f]", box).forEach((el) => {
      const f = el.dataset.f;
      if (el.tagName === "SELECT") {
        el.addEventListener("change", () => { rowOf(el)[f] = f === "year" ? (el.value ? Number(el.value) : "") : el.value; touch(); change(true, false); });
        return;
      }
      el.addEventListener("input", () => {
        rowOf(el)[f] = f === "credits" ? (el.value === "" ? "" : Number(el.value)) : el.value;
        if (f === "credits") $("#spTotal", box).textContent = sumCredits(rows);
        touch(); change(false, false);
      });
    });
    $$("[data-del]", box).forEach((b) => b.addEventListener("click", () => { rows.splice(+b.closest("[data-row]").dataset.row, 1); touch(); change(true, true); }));
    $("#spAdd", box).addEventListener("click", () => { rows.push(blankRow()); touch(); change(true, true); $$('[data-f="rubric"]', box).at(-1)?.focus(); });
    $("#spSort", box)?.addEventListener("click", () => { rows.sort((a, b) => rowKey(a) - rowKey(b)); touch(); change(true, true); });
    const needRows = (fn) => () => (rows.some((r) => !isBlank(r)) ? fn(s) : C.toast("Add at least one course to the plan first.", true));
    $("#spPdf", box).addEventListener("click", needRows(studyPlanPdf));
    $("#spXlsx", box).addEventListener("click", needRows(studyPlanXlsx));
  }

  // ---------- PDF building blocks ----------
  function newDoc(title, s) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: "pt", format: "letter" });
    const W = doc.internal.pageSize.getWidth();
    doc.setFillColor(...BRAND); doc.rect(0, 0, W, 62, "F");
    doc.setTextColor(255, 255, 255); doc.setFont("helvetica", "bold"); doc.setFontSize(18); doc.text(title, 40, 38);
    doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.text("BASCOM: Healthcare Management", W - 40, 38, { align: "right" });
    doc.setTextColor(24, 33, 46);
    const lines = [
      ["Student", C.fullName(s)], ["CWID", s.cwid], ["Concentration", s.concentration || "—"],
      ["Expected graduation", s.gradTerm || "—"], ["Prepared", `${C.fmtDate(C.today())} by ${C.state.user || ""}`],
    ];
    let y = 86;
    doc.setFontSize(10);
    for (const [k, val] of lines) { doc.setFont("helvetica", "bold"); doc.text(`${k}:`, 40, y); doc.setFont("helvetica", "normal"); doc.text(String(val), 160, y); y += 15; }
    return { doc, y: y + 6, W };
  }
  function finish(doc, note) {
    const n = doc.getNumberOfPages(), W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
    for (let i = 1; i <= n; i++) {
      doc.setPage(i); doc.setFontSize(8); doc.setTextColor(110, 120, 135);
      if (note) doc.text(note, 40, H - 24, { maxWidth: W - 140 });
      doc.text(`Page ${i} of ${n}`, W - 40, H - 24, { align: "right" });
    }
  }
  const tableStyle = { styles: { fontSize: 10, cellPadding: 5, textColor: [24, 33, 46] }, headStyles: { fillColor: BRAND, textColor: 255, fontStyle: "bold" }, alternateRowStyles: { fillColor: [246, 248, 251] }, margin: { left: 40, right: 40 } };

  function studyPlanPdf(s) {
    const plan = planOf(s);
    const { doc, y } = newDoc("Suggested Study Plan", s);
    const completed = C.COURSES.filter((c) => s.courses?.[c.code] === "COMPLETE");
    doc.setFontSize(10); doc.text(`MHSM courses complete: ${completed.length} of ${C.COURSES.length}`, 40, y);
    let cy = y + 12;
    for (const [label, rows] of grouped(plan.rows)) {
      doc.autoTable({
        ...tableStyle, startY: cy + 6,
        head: [[label, "Course rubric", "Course number", "Credits"]],
        body: rows.map((r) => ["", r.rubric, r.number, r.credits === "" ? "" : String(r.credits)]),
        foot: [["", "", "Total", String(sumCredits(rows))]],
        footStyles: { fillColor: [233, 238, 245], textColor: [24, 33, 46], fontStyle: "bold" },
        columnStyles: { 0: { cellWidth: 140 }, 3: { cellWidth: 60, halign: "right" } },
      });
      cy = doc.lastAutoTable.finalY + 8;
    }
    doc.setFontSize(10); doc.setFont("helvetica", "bold"); doc.text(`Total credits: ${sumCredits(plan.rows)}`, 40, cy + 14); doc.setFont("helvetica", "normal");
    if (completed.length) {
      doc.autoTable({ ...tableStyle, startY: cy + 28, head: [["Completed MHSM courses", "Title"]], body: completed.map((c) => [c.code, c.title]), headStyles: { fillColor: [29, 122, 74], textColor: 255 }, columnStyles: { 0: { cellWidth: 150 } } });
    }
    // Signature lines for an advising session
    let sy = (doc.lastAutoTable?.finalY || cy) + 46;
    const H = doc.internal.pageSize.getHeight();
    if (sy + 70 > H - 40) { doc.addPage(); sy = 70; }
    doc.setDrawColor(150, 160, 175); doc.setTextColor(24, 33, 46); doc.setFontSize(10);
    for (const who of ["Advisor", "Student"]) {
      doc.line(40, sy, 330, sy); doc.line(360, sy, 520, sy);
      doc.text(`${who} signature`, 40, sy + 13); doc.text("Date", 360, sy + 13);
      sy += 46;
    }
    finish(doc, "This plan is advisory and may change with course availability. Official requirements are confirmed by your degree audit.");
    doc.save(fileName("Study plan", s, "pdf"));
    C.logExport(`Study plan PDF for ${C.fullName(s)} (${s.cwid})`);
  }

  function studyPlanXlsx(s) {
    const plan = planOf(s);
    const rows = [
      ["BASCOM Suggested Study Plan"], [],
      ["Student", C.fullName(s)], ["CWID", s.cwid], ["Concentration", s.concentration || ""], ["Expected graduation", s.gradTerm || ""],
      ["Prepared", `${C.today()} by ${C.state.user || ""}`],
      ["MHSM courses complete", `${C.COURSES.filter((c) => s.courses?.[c.code] === "COMPLETE").length} of ${C.COURSES.length}`],
      [], ["Term", "Year", "Course rubric", "Course number", "Credits"],
    ];
    for (const [label, group] of grouped(plan.rows)) {
      for (const r of group) rows.push([r.season || "", r.year || "", r.rubric, r.number, r.credits === "" ? "" : Number(r.credits)]);
      rows.push(["", "", "", `${label} total`, sumCredits(group)]);
    }
    rows.push([], ["", "", "", "Total credits", sumCredits(plan.rows)]);
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws["!cols"] = [{ wch: 22 }, { wch: 8 }, { wch: 14 }, { wch: 22 }, { wch: 9 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Study plan");
    XLSX.writeFile(wb, fileName("Study plan", s, "xlsx"));
    C.logExport(`Study plan Excel for ${C.fullName(s)} (${s.cwid})`);
  }

  function activityPdf(s) {
    const items = [...(s.activity || [])].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    if (!items.length) return C.toast("No activity logged yet.", true);
    const { doc, y } = newDoc("Activity Log", s);
    doc.autoTable({
      ...tableStyle, startY: y + 4,
      head: [["Date", "Type", "By", "Details"]],
      body: items.map((a) => [C.fmtDate(a.date), a.type || "", a.by || "", a.text || ""]),
      columnStyles: { 0: { cellWidth: 78 }, 1: { cellWidth: 70 }, 2: { cellWidth: 92 } },
    });
    finish(doc, `${items.length} entr${items.length === 1 ? "y" : "ies"}. Contains FERPA-protected student information.`);
    doc.save(fileName("Activity log", s, "pdf"));
    C.logExport(`Activity log PDF for ${C.fullName(s)} (${s.cwid})`);
  }

  C.docs = { studyPlanPanel, studyPlanPdf, studyPlanXlsx, activityPdf };
})();
