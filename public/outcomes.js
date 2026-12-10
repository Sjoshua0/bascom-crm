/* BASCOM Student CRM — Reports → Outcomes: funnel, persistence, time to degree, graduates and placement,
   filtered by cohort (start term) and AAS feeder program. Every number comes from Reports → Metric definitions. */
(function () {
  "use strict";
  const C = window.CRM;
  const { esc, $ } = C;
  const M = () => C.metricDefs;
  const NR = "Not recorded";
  const aasOf = (s) => s.kiv?.aasProgram?.value || NR;
  const cohortOf = (s) => (/^(Spring|Summer|Fall) \d{4}$/.test(s.startTerm || "") ? s.startTerm : NR);
  const pctTxt = (n, d) => (d ? `${Math.round((n / d) * 100)}%` : "—");

  // ---------- drop-rate run chart: one line, an average line, hover for counts ----------
  function runChartHtml(r) {
    const pts = r.series;
    if (!pts.length) return `<p class="muted">No term census yet. The CRM records who is taking a course at the start of each 8-week term, starting with the current term; the chart fills in from there.</p>`;
    const W = 760, H = 240, L = 44, Rm = 116, T = 14, Bm = 44;
    const top = Math.max(5, Math.ceil(Math.max(...pts.map((x) => x.rate), r.avg || 0) * 1.2 / 5) * 5);
    const x = (i) => (pts.length === 1 ? L + (W - L - Rm) / 2 : L + (i * (W - L - Rm)) / (pts.length - 1));
    const y = (v) => T + (H - T - Bm) * (1 - v / top);
    const ticks = [0, top / 2, top];
    const done = pts.map((p, i) => ({ ...p, i })).filter((p) => !p.current);
    const line = (arr) => arr.map((p, j) => `${j ? "L" : "M"}${x(p.i).toFixed(1)},${y(p.rate).toFixed(1)}`).join(" ");
    const curP = pts.map((p, i) => ({ ...p, i })).find((p) => p.current);
    const avgY = r.avg === null ? null : y(r.avg);
    const lbl = (p) => `${p.label}: ${p.n} of ${p.d} dropped (${p.rate.toFixed(1)}%)${p.current ? " · term still in progress" : ""}`;
    return `<div class="runchart" id="ocRunChart">
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Drop rate by 8-week term${r.avg !== null ? `, average ${r.avg.toFixed(1)}%` : ""}" preserveAspectRatio="xMidYMid meet">
        ${ticks.map((t) => `<line x1="${L}" x2="${W - Rm}" y1="${y(t)}" y2="${y(t)}" class="rc-grid"/><text x="${L - 6}" y="${y(t) + 4}" class="rc-axis" text-anchor="end">${t % 1 ? t.toFixed(1) : t}%</text>`).join("")}
        ${avgY !== null ? `<line x1="${L}" x2="${W - Rm}" y1="${avgY}" y2="${avgY}" class="rc-avg"/><text x="${W - Rm + 10}" y="${avgY + 4}" class="rc-avglbl" text-anchor="start">Average ${r.avg.toFixed(1)}%</text>` : ""}
        ${done.length > 1 ? `<path d="${line(done)}" class="rc-line"/>` : ""}
        ${curP && done.length ? `<path d="M${x(done.at(-1).i)},${y(done.at(-1).rate)} L${x(curP.i)},${y(curP.rate)}" class="rc-line rc-dash"/>` : ""}
        ${pts.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.rate)}" r="5" class="rc-pt ${p.current ? "rc-open" : ""}"/>`).join("")}
        ${pts.map((p, i) => `<text x="${x(i)}" y="${H - Bm + 18}" class="rc-axis" text-anchor="middle">${esc(p.code)}</text>`).join("")}
        ${pts.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.rate)}" r="16" class="rc-hit" data-tip="${esc(lbl(p))}" tabindex="0"><title>${esc(lbl(p))}</title></circle>`).join("")}
      </svg>
      <div class="rc-tip" hidden></div>
    </div>`;
  }
  function bindRunChart(box) {
    const tip = box?.querySelector(".rc-tip"); if (!tip) return;
    const show = (el) => { const b = box.getBoundingClientRect(), c = el.getBoundingClientRect(); tip.textContent = el.dataset.tip; tip.hidden = false;
      tip.style.left = `${Math.min(Math.max(0, c.left - b.left + c.width / 2 - tip.offsetWidth / 2), b.width - tip.offsetWidth)}px`; tip.style.top = `${c.top - b.top - tip.offsetHeight - 4}px`; };
    box.querySelectorAll(".rc-hit").forEach((el) => { el.addEventListener("mouseenter", () => show(el)); el.addEventListener("focus", () => show(el)); el.addEventListener("mouseleave", () => (tip.hidden = true)); el.addEventListener("blur", () => (tip.hidden = true)); });
  }

  C.routes.outcomes = (v) => {
    const f = C.ssGet("bascom.outcomes", { cohort: "", aas: "" });
    const all = C.students().filter((s) => s.status !== "Unverified");
    const cohorts = [...new Set(all.map(cohortOf))].sort((a, b) => (a === NR) - (b === NR) || (M().semIdx(b) - M().semIdx(a)));
    const aases = [...new Set(all.map(aasOf))].sort((a, b) => (a === NR) - (b === NR) || a.localeCompare(b));
    if (f.cohort && !cohorts.includes(f.cohort)) f.cohort = "";
    if (f.aas && !aases.includes(f.aas)) f.aas = "";
    const list = all.filter((s) => (!f.cohort || cohortOf(s) === f.cohort) && (!f.aas || aasOf(s) === f.aas));
    const D = (id) => M().def(id), V = (id, o = {}) => M().value(id, { list, ...o });
    const defLink = (id) => `<a href="#/metrics" class="fine" title="${esc(M().describe(D(id)))}">How it's calculated: ${esc(D(id).name)}</a>`;

    // headline tiles
    const funnel = V("funnel"), grads = V("completer", { ay: "all" }), ttd = V("timeToDegree", { ay: "all" }), place = V("placement", { ay: "all" }), pers = V("persistence");
    const entered = funnel.steps[M().FUNNEL.indexOf("Enrolled")].n;
    const tile = (id, big, sub, extra = "") => `<div class="panel otile" data-tile="${id}"><div class="fine">${esc(D(id).name)}</div><div class="obig">${big}</div><div class="fine">${sub}</div>${extra}</div>`;

    // persistence, semester by semester, for this group
    const semsWithData = [...new Set(list.flatMap((s) => (s.stages || []).filter((e) => e.source !== "start" && e.date && ["Enrolled", "Persisting"].includes(e.to) && e.term).map((e) => M().semIdx(e.term))))].filter((x) => x !== null).sort((a, b) => a - b);
    const persRows = semsWithData.map((from) => V("persistence", { from })).filter((r) => r.d);

    const fmax = funnel.steps[0].n || 1;
    v.innerHTML = `
      <div class="page-head"><div><h1>Reports</h1><div class="muted">Program outcomes for the students you choose. Every number uses the definitions in Metric definitions; hover a "How it's calculated" link to read the rule.</div></div></div>
      <div class="tabs"><a href="#/reports">Charts</a><a href="#/outcomes" class="active">Outcomes</a><a href="#/review">Program review</a><a href="#/metrics">Metric definitions</a></div>
      <div class="filters" style="align-items:center">
        <label class="inline fine" style="align-items:center">Cohort (start term)<select id="ocCohort" style="width:auto"><option value="">All cohorts</option>${cohorts.map((c) => `<option ${f.cohort === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
        <label class="inline fine" style="align-items:center">AAS feeder program<select id="ocAas" style="width:auto"><option value="">All programs</option>${aases.map((c) => `<option ${f.aas === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
        <span class="fine" id="ocCount">${list.length} student${list.length === 1 ? "" : "s"} in this group</span>
      </div>
      ${list.length ? `
      <div class="otiles">
        ${tile("completer", String(grads.n), `${pctTxt(grads.n, entered)} of the ${entered} who enrolled`)}
        ${tile("timeToDegree", ttd.value === null ? "—" : `${ttd.value.toFixed(1)} yrs`, ttd.n ? `${D("timeToDegree").params.statistic}, ${ttd.n} graduate${ttd.n === 1 ? "" : "s"} with a start term` : "No graduates with a start term")}
        ${tile("persistence", pers.d ? `${pers.value}%` : "—", pers.d ? `${pers.n} of ${pers.d} · ${esc(pers.note)}` : esc(pers.note || pers.display))}
        ${tile("placement", place.d ? `${place.value}%` : "—", place.d ? `${place.n} of ${place.d} with an outcome recorded` : esc(place.note || "No outcomes recorded"), place.d ? `<div class="fine muted">${esc(place.note)}</div>` : "")}
      </div>
      <div class="panel" id="ocFunnel">
        <h2>${esc(D("funnel").name)}</h2>
        <div class="fine" style="margin-bottom:8px">${defLink("funnel")}</div>
        <div class="ofunnel" role="table" aria-label="Funnel">
          <div class="ofrow ofhead" role="row"><span role="columnheader">Stage</span><span role="columnheader" aria-hidden="true"></span><span role="columnheader">Reached</span><span role="columnheader">Of previous stage</span><span role="columnheader">Of all in group</span></div>
          ${funnel.steps.map((st, i) => `<div class="ofrow" role="row" data-stage="${esc(st.stage)}" title="${esc(st.stage)}: ${st.n} student${st.n === 1 ? "" : "s"}${i ? `, ${st.ofPrev ?? "—"}% of ${funnel.steps[i - 1].n} at ${esc(funnel.steps[i - 1].stage)}` : ""}">
            <span role="cell">${esc(st.stage)}</span>
            <span class="ofbar" aria-hidden="true"><i style="width:${(st.n / fmax) * 100}%"></i></span>
            <span role="cell" class="num"><strong>${st.n}</strong></span>
            <span role="cell" class="num">${i ? (st.ofPrev === null ? "—" : `${st.ofPrev}% <span class="fine">(${st.n} of ${funnel.steps[i - 1].n})</span>`) : ""}</span>
            <span role="cell" class="num">${st.ofFirst === null ? "—" : `${st.ofFirst}%`}</span></div>`).join("")}
        </div>
        <p class="fine">Students added to the CRM part-way through count as having passed the earlier stages. Placed/Promoted only counts graduates with an outcome recorded on their Alumni outcomes, so it is a floor, not a full count.</p>
      </div>
      ${(() => { const r = V("dropRate"); const above = r.avg === null ? 0 : (() => { let n = 0; for (const p of [...r.series].reverse()) { if (p.current) continue; if (p.rate > r.avg) n++; else break; } return n; })();
        return `<div class="panel" id="ocRun">
        <h2>${esc(D("dropRate").name)}: run chart</h2>
        <div class="fine" style="margin-bottom:8px">${defLink("dropRate")}${r.avg !== null ? ` · average of the last ${r.avgN} finished term${r.avgN === 1 ? "" : "s"}` : ""}</div>
        ${runChartHtml(r)}
        ${r.series.length ? `<div class="table-wrap"><table class="small-table" id="ocRunTable"><thead><tr><th>Term</th><th class="num">Taking a course</th><th class="num">Dropped</th><th class="num">Drop rate</th></tr></thead><tbody>
          ${r.series.map((p) => `<tr><td>${esc(p.label)}${p.current ? ' <span class="fine">(in progress)</span>' : ""}</td><td class="num">${p.d}</td><td class="num">${p.n}</td><td class="num"><strong>${p.rate.toFixed(1)}%</strong></td></tr>`).join("")}</tbody></table></div>` : ""}
        <p class="fine">${above >= 6 ? `<strong>Six or more finished terms in a row are above the average: that's a real shift, not normal variation.</strong> ` : ""}How to read it: points bounce around the average from term to term; that's normal. Look into a single point far above the line, or a run of six or more terms on the same side of it.</p>
      </div>`; })()}
      <div class="grid two">
        <div class="panel" id="ocPers">
          <h2>${esc(D("persistence").name)}, semester by semester</h2>
          <div class="fine" style="margin-bottom:8px">${defLink("persistence")}</div>
          ${persRows.length ? `<table class="small-table"><thead><tr><th>From → to</th><th class="num">Continued</th><th class="num">Rate</th></tr></thead><tbody>
            ${persRows.map((r) => `<tr><td>${esc(r.note)}</td><td class="num">${r.n} of ${r.d}</td><td class="num"><strong>${r.value}%</strong></td></tr>`).join("")}</tbody></table>`
            : `<p class="muted">Not enough stage records yet. Persistence needs students recorded as Enrolled or Persisting in two semesters in a row; the CRM records this automatically each semester.</p>`}
        </div>
        <div class="panel" id="ocGrad">
          <h2>Graduation and time to degree</h2>
          <div class="fine" style="margin-bottom:8px">${defLink("completer")} · ${defLink("timeToDegree")}</div>
          <table class="small-table"><tbody>
            <tr><td>Students in this group</td><td class="num">${list.length}</td></tr>
            <tr><td>Enrolled (took at least one course)</td><td class="num">${entered} <span class="fine">(${pctTxt(entered, list.length)})</span></td></tr>
            <tr><td>Graduated</td><td class="num">${grads.n} <span class="fine">(${pctTxt(grads.n, entered)} of enrolled)</span></td></tr>
            <tr><td>Still active</td><td class="num">${list.filter((s) => s.status === "Active").length}</td></tr>
            <tr><td>Stopped out or withdrew (status Inactive now)</td><td class="num">${list.filter((s) => s.status === "Inactive").length} <span class="fine">(${pctTxt(list.filter((s) => s.status === "Inactive").length, entered)} of enrolled)</span></td></tr>
            <tr><td>${esc(D("timeToDegree").name)} (${esc(D("timeToDegree").params.statistic)})</td><td class="num">${ttd.value === null ? "—" : `${ttd.value.toFixed(1)} yrs <span class="fine">(n=${ttd.n})</span>`}</td></tr>
            <tr><td>${esc(D("placement").name)}</td><td class="num">${place.d ? `${place.value}% <span class="fine">(${place.n} of ${place.d})</span>` : "—"}</td></tr>
          </tbody></table>
        </div>
      </div>
      <p class="inline"><button class="btn sm" id="ocXlsx">Download as Excel</button></p>` : `<p class="empty">No students match these filters.</p>`}`;

    const upd = (k, val) => { f[k] = val; C.ssSet("bascom.outcomes", f); C.routes.outcomes(v); };
    bindRunChart($("#ocRunChart"));
    $("#ocCohort").addEventListener("change", (e) => upd("cohort", e.target.value));
    $("#ocAas").addEventListener("change", (e) => upd("aas", e.target.value));
    $("#ocXlsx")?.addEventListener("click", () => {
      const wb = XLSX.utils.book_new(), filt = `Cohort: ${f.cohort || "All"}; AAS program: ${f.aas || "All"}; ${list.length} students`;
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[filt], [], ["Stage", "Reached", "% of previous", "% of all"], ...funnel.steps.map((st, i) => [st.stage, st.n, i ? st.ofPrev : "", st.ofFirst])]), "Funnel");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[filt], [], ["From → to", "Continued", "Of", "Rate %"], ...persRows.map((r) => [r.note, r.n, r.d, r.value])]), "Persistence");
      const dr = V("dropRate");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[filt], [], ["Term", "Taking a course", "Dropped", "Drop rate %", "In progress"], ...dr.series.map((p) => [p.label, p.d, p.n, Number(p.rate.toFixed(1)), p.current ? "Yes" : ""]), [], ["Average (last finished terms) %", dr.avg === null ? "" : Number(dr.avg.toFixed(1))]]), "Drop rate");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[filt], [], ["Measure", "Value", "Count", "Of"], ["Graduated", grads.n, grads.n, entered], [`${D("timeToDegree").name} (${D("timeToDegree").params.statistic}, years)`, ttd.value === null ? "" : Number(ttd.value.toFixed(2)), ttd.n, ""], [`${D("persistence").name} (${pers.note || ""})`, pers.value ?? "", pers.n ?? "", pers.d ?? ""], [D("placement").name + " %", place.value ?? "", place.n ?? "", place.d ?? ""]]), "Summary");
      C.logExport?.(`Outcomes report (${filt})`, "export.outcomes");
      XLSX.writeFile(wb, `bascom-outcomes-${C.today()}.xlsx`);
    });
  };
})();
