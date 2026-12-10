/* BASCOM Student CRM — Requirements → Degree plan: the program requirements table the degree audit reads.
   Editable by administrators. Nothing here is guessed: blank values are listed under "Needs your confirmation".
   Sessions offered are the same setting as Planning → Rotation & rules (one source, so the two never disagree). */
(function () {
  "use strict";
  const C = window.CRM;
  const { esc, $, $$ } = C;
  const GRADES = ["A", "B", "C", "D", "F", "P"];            // P = pass (credit) – passes regardless of the minimum
  const GRADE_RANK = { A: 4, B: 3, C: 2, D: 1, F: 0 };
  const SOURCES = { lower44: "Lower-division hours awarded on the degree audit (Record tab)", core: "Core credits remaining (Record tab)", "": "Not linked yet" };

  // starting point: only what the CRM already holds (course numbers/titles, capstone, the 44-hour lower-division rule)
  const DEFAULT_PLAN = () => ({
    totalHours: null, minGrade: "C",
    groups: [
      { id: "transfer", name: "AAS / transfer block", mode: "credits", requiredHours: 44, source: "lower44", confirm: "44 comes from the CRM's existing Lower 44 rule. Confirm against the degree plan." },
      { id: "core", name: "General education (Core)", mode: "credits", requiredHours: null, source: "core" },
      { id: "mhsm", name: "Required MHSM upper-division courses", mode: "courses", requiredHours: null, source: "" },
      { id: "electives", name: "Electives", mode: "courses", requiredHours: null, source: "" },
    ],
    courses: C.COURSES.map((c) => ({ code: c.code, title: c.title, hours: null, group: "mhsm", prereqs: [], builtIn: true })),
  });
  const plan = () => {
    const saved = C.state.db.degreePlan;
    if (!saved) return DEFAULT_PLAN();
    const p = structuredClone(saved);
    // built-in MHSM courses are always present (the course card depends on them)
    for (const c of C.COURSES) if (!p.courses.some((x) => x.code === c.code)) p.courses.push({ code: c.code, title: c.title, hours: null, group: "mhsm", prereqs: [], builtIn: true });
    return p;
  };
  const rotation = () => (C.planning?.settings ? C.planning.settings().rotation : (C.state.db.settings || {}).rotation || {});
  const capstone = () => (C.state.db.settings || {}).capstone || "MHSM 4440";
  const isFull = (code) => (C.FULL_SEMESTER_COURSES || ["MHSM 3335"]).includes(code);
  const passes = (grade, min) => { if (!grade) return true; if (grade === "P") return true; return (GRADE_RANK[grade] ?? -1) >= (GRADE_RANK[min || "C"] ?? 2); };

  // items an administrator still needs to confirm or fill in
  function confirmations(p = plan()) {
    const out = [];
    if (!p.totalHours) out.push("Total credit hours required for the degree");
    for (const g of p.groups) {
      if (g.confirm) out.push(`${g.name}: ${g.confirm}`);
      if (!g.requiredHours) out.push(`${g.name}: credit hours required`);
    }
    const codes = new Set(p.courses.map((c) => c.code));
    for (const c of p.courses) {
      if (!c.hours) out.push(`${c.code}: credit hours`);
      if (!p.groups.some((g) => g.id === c.group)) out.push(`${c.code}: requirement group`);
      for (const q of c.prereqs || []) if (!codes.has(q)) out.push(`${c.code}: prerequisite ${q} isn't in this table`);
      if (!(rotation()[c.code] || []).length) out.push(`${c.code}: sessions offered`);
    }
    const sum = p.groups.reduce((a, g) => a + (Number(g.requiredHours) || 0), 0);
    if (p.totalHours && p.groups.every((g) => g.requiredHours) && sum !== Number(p.totalHours)) out.push(`Group hours add up to ${sum}, but the total is ${p.totalHours}`);
    for (const g of p.groups.filter((g) => g.mode === "courses" && g.requiredHours)) {
      const h = p.courses.filter((c) => c.group === g.id).reduce((a, c) => a + (Number(c.hours) || 0), 0);
      if (g.id !== "electives" && h && h < g.requiredHours) out.push(`${g.name}: its courses add up to ${h} hours, but ${g.requiredHours} are required`);
    }
    return out;
  }

  C.degreePlan = { plan, DEFAULT_PLAN, GRADES, passes, confirmations, capstone, rotation, isFull, SOURCES };

  // ---------- Requirements → Degree plan ----------
  const SESS = [["F1", "Fall 1st 8-wk"], ["F2", "Fall 2nd 8-wk"], ["S1", "Spring 1st 8-wk"], ["S2", "Spring 2nd 8-wk"], ["Sm", "Summer"]];
  let draft = null; // unsaved edits while adding rows (never shown on other screens)
  window.addEventListener("hashchange", () => { if (!location.hash.startsWith("#/degree-plan")) draft = null; });
  C.routes["degree-plan"] = (v) => {
    const canEdit = C.isAdmin(), p = draft || plan(), rot = structuredClone(rotation()), saved = C.state.db.degreePlan;
    const dis = canEdit ? "" : "disabled";
    const todo = confirmations(p);
    const sessCell = (c) => SESS.map(([k, l]) => {
      const lab = isFull(c.code) && (k === "F1" || k === "S1") ? l.replace("1st 8-wk", "16-wk") : l;
      if (isFull(c.code) && (k === "F2" || k === "S2")) return "";
      return `<label class="inline fine dp-s"><input type="checkbox" data-sess="${k}" ${(rot[c.code] || []).includes(k) ? "checked" : ""} ${dis} style="width:auto"> ${lab}</label>`;
    }).join("");
    v.innerHTML = `
      <div class="page-head"><div><h1>Requirements</h1><div class="muted">The program requirements the degree audit reads. Blank means "not confirmed yet": the audit flags it instead of guessing.</div></div></div>
      <div class="tabs"><a href="#/requirements/lower44">Lower 44 not complete</a><a href="#/requirements/core">Core (Gen Ed) not complete</a><a href="#/degree-audit">Degree audit</a><a href="#/student-audit">Student audit</a><a href="#/degree-plan" class="active">Degree plan</a></div>
      ${canEdit ? "" : `<p class="fine">Only administrators can change the degree plan.</p>`}
      <div class="panel" id="dpTodo">
        <h2>Needs your confirmation ${todo.length ? `<span class="pill bad">${todo.length}</span>` : `<span class="pill ok">None</span>`}</h2>
        ${todo.length ? `<ul class="dp-todo">${todo.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : `<p class="muted">Everything in the table is filled in.</p>`}
      </div>
      <div class="panel">
        <h2>Degree totals</h2>
        <div class="form-grid">
          <label>Total credit hours required<input type="number" min="1" id="dpTotal" value="${esc(p.totalHours ?? "")}" ${dis} placeholder="From the official degree plan"></label>
          <label>Minimum passing grade<select id="dpMin" ${dis}>${["A", "B", "C", "D"].map((g) => `<option ${p.minGrade === g ? "selected" : ""}>${g}</option>`).join("")}</select><span class="fine">A grade below this doesn't count toward the degree. P (pass) always counts.</span></label>
        </div>
      </div>
      <div class="panel">
        <h2>Requirement groups</h2>
        <div class="table-wrap"><table class="small-table" id="dpGroups"><thead><tr><th>Group</th><th>Counted by</th><th class="num">Hours required</th><th>Where completed hours come from</th><th></th></tr></thead><tbody>
          ${p.groups.map((g) => `<tr data-g="${esc(g.id)}">
            <td><input data-gf="name" value="${esc(g.name)}" ${dis}></td>
            <td><select data-gf="mode" ${dis}><option value="credits" ${g.mode === "credits" ? "selected" : ""}>Credit hours</option><option value="courses" ${g.mode === "courses" ? "selected" : ""}>Courses in this table</option></select></td>
            <td class="num"><input type="number" min="0" data-gf="requiredHours" value="${esc(g.requiredHours ?? "")}" ${dis} style="width:90px"></td>
            <td>${g.mode === "credits" ? `<select data-gf="source" ${dis}>${Object.entries(SOURCES).map(([k, l]) => `<option value="${k}" ${(g.source || "") === k ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>` : `<span class="fine">Courses marked Complete on the course card (with a passing grade)</span>`}
              ${g.confirm ? `<div class="fine">⚠ ${esc(g.confirm)} ${canEdit ? `<a href="javascript:void 0" data-gconfirm>Confirmed</a>` : ""}</div>` : ""}</td>
            <td>${canEdit && !["transfer", "core", "mhsm"].includes(g.id) ? `<a href="javascript:void 0" class="err fine" data-gdel>Remove</a>` : ""}</td></tr>`).join("")}
        </tbody></table></div>
        ${canEdit ? `<p><button class="btn sm" id="dpAddGroup">+ Add a group</button></p>` : ""}
      </div>
      <div class="panel">
        <h2>Courses</h2>
        <p class="fine">Prerequisites: course numbers separated by commas (e.g. MHSM 3305, MHSM 3313). Sessions offered are shared with Planning → Rotation &amp; rules. The capstone is set there too (currently ${esc(capstone())}).</p>
        <div class="table-wrap"><table class="small-table" id="dpCourses"><thead><tr><th>Course</th><th>Title</th><th class="num">Credit hours</th><th>Group</th><th>Prerequisites</th><th>Usually offered</th><th></th></tr></thead><tbody>
          ${p.courses.map((c) => `<tr data-c="${esc(c.code)}">
            <td>${c.builtIn ? `<strong>${esc(c.code)}</strong>${c.code === capstone() ? ` <span class="pill">Capstone</span>` : ""}` : `<input data-cf="code" value="${esc(c.code)}" ${dis} style="width:110px">`}</td>
            <td><input data-cf="title" value="${esc(c.title)}" ${dis}></td>
            <td class="num"><input type="number" min="0" max="12" data-cf="hours" value="${esc(c.hours ?? "")}" ${dis} style="width:70px"></td>
            <td><select data-cf="group" ${dis}>${p.groups.filter((g) => g.mode === "courses").map((g) => `<option value="${esc(g.id)}" ${c.group === g.id ? "selected" : ""}>${esc(g.name)}</option>`).join("")}</select></td>
            <td><input data-cf="prereqs" value="${esc((c.prereqs || []).join(", "))}" ${dis} placeholder="None" style="min-width:150px"></td>
            <td class="dp-sess">${sessCell(c)}</td>
            <td>${canEdit && !c.builtIn ? `<a href="javascript:void 0" class="err fine" data-cdel>Remove</a>` : ""}</td></tr>`).join("")}
        </tbody></table></div>
        ${canEdit ? `<p><button class="btn sm" id="dpAddCourse">+ Add a course (e.g. an elective)</button></p>` : ""}
      </div>
      ${canEdit ? `<p class="inline"><button class="btn primary" id="dpSave">Save degree plan</button><span class="fine">${saved?.updatedAt ? `Last saved ${esc(C.fmtDate(saved.updatedAt))} by ${esc(saved.updatedBy || "")}` : "Not saved yet: the table above is the starting point."}</span></p>` : ""}`;
    if (!canEdit) return;

    // read the whole form into a plan object
    const read = () => {
      const np = { totalHours: Number($("#dpTotal").value) || null, minGrade: $("#dpMin").value, groups: [], courses: [] };
      $$("#dpGroups tr[data-g]").forEach((tr) => {
        const old = p.groups.find((g) => g.id === tr.dataset.g) || {};
        const g = { id: tr.dataset.g, name: tr.querySelector("[data-gf=name]").value.trim() || old.name, mode: tr.querySelector("[data-gf=mode]").value,
          requiredHours: Number(tr.querySelector("[data-gf=requiredHours]").value) || null, source: tr.querySelector("[data-gf=source]")?.value ?? old.source ?? "" };
        if (old.confirm && !tr.dataset.confirmed) g.confirm = old.confirm;
        np.groups.push(g);
      });
      const newRot = {};
      $$("#dpCourses tr[data-c]").forEach((tr) => {
        const old = p.courses.find((c) => c.code === tr.dataset.c) || {};
        const code = old.builtIn ? old.code : tr.querySelector("[data-cf=code]").value.trim().toUpperCase().replace(/\s+/g, " ");
        if (!code) return;
        np.courses.push({ code, title: tr.querySelector("[data-cf=title]").value.trim(), hours: Number(tr.querySelector("[data-cf=hours]").value) || null, group: tr.querySelector("[data-cf=group]").value,
          prereqs: tr.querySelector("[data-cf=prereqs]").value.split(/[,;]+/).map((x) => x.trim().toUpperCase().replace(/\s+/g, " ")).filter(Boolean), ...(old.builtIn ? { builtIn: true } : {}) });
        newRot[code] = [...tr.querySelectorAll("[data-sess]:checked")].map((x) => x.dataset.sess);
      });
      return { np, newRot };
    };
    const rerender = (np) => { draft = np; const y = scrollY; C.routes["degree-plan"](v); scrollTo(0, y); };
    $("#dpAddGroup").addEventListener("click", () => { const { np } = read(); np.groups.push({ id: "g" + Date.now().toString(36), name: "New group", mode: "courses", requiredHours: null, source: "" }); rerender(np); });
    $("#dpAddCourse").addEventListener("click", () => { const { np } = read(); np.courses.push({ code: "", title: "", hours: null, group: np.groups.find((g) => g.id === "electives") ? "electives" : np.groups.find((g) => g.mode === "courses").id, prereqs: [] }); rerender(np); setTimeout(() => $$("#dpCourses [data-cf=code]").at(-1)?.focus(), 0); });
    $$("[data-gdel]").forEach((a) => a.addEventListener("click", () => { const id = a.closest("tr").dataset.g; const { np } = read(); if (np.courses.some((c) => c.group === id)) return C.toast("Move this group's courses to another group first.", true); np.groups = np.groups.filter((g) => g.id !== id); rerender(np); }));
    $$("[data-cdel]").forEach((a) => a.addEventListener("click", () => { a.closest("tr").remove(); }));
    $$("[data-gconfirm]").forEach((a) => a.addEventListener("click", () => { a.closest("tr").dataset.confirmed = "1"; a.parentElement.textContent = "✓ Confirmed (save to keep)"; }));
    $("#dpSave").addEventListener("click", async () => {
      const { np, newRot } = read();
      const codes = np.courses.map((c) => c.code);
      const dup = codes.find((c, i) => codes.indexOf(c) !== i);
      if (dup) return C.toast(`${dup} is in the table twice.`, true);
      const bad = np.courses.find((c) => !c.builtIn && !/^[A-Z]{2,5} \d{4}$/.test(c.code));
      if (bad) return C.toast(`"${bad.code}" doesn't look like a course number (e.g. HPRS 2301).`, true);
      const value = { ...np, updatedAt: C.today(), updatedBy: C.state.user };
      try {
        await C.api("meta/degreePlan", { method: "PUT", body: JSON.stringify({ value }) });
        const settings = { ...(C.state.db.settings || {}), rotation: { ...(C.state.db.settings?.rotation || {}), ...newRot } };
        if (JSON.stringify(settings.rotation) !== JSON.stringify(C.state.db.settings?.rotation || {})) { await C.api("meta/settings", { method: "PUT", body: JSON.stringify({ value: settings }) }); C.state.db.settings = settings; }
        C.state.db.degreePlan = value; draft = null; C.toast("Degree plan saved"); const y = scrollY; C.routes["degree-plan"](v); scrollTo(0, y);
      } catch (e) { C.toast(e.message, true); }
    });
  };
})();
