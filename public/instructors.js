/* BASCOM Student CRM — Instructors: profile, FCI-approved courses, CV, teaching history with syllabus tracking, trainings.
   Instructors live in db.faculty (the same list the Sections page uses). Teaching history combines sections assigned
   to the instructor on Planning → Sections with records added by hand. */
(function () {
  "use strict";
  const C = window.CRM;
  const { esc, $, $$ } = C;

  const SEASONS = ["Fall", "Spring", "Summer", "Fall 1", "Fall 2", "Spring 1", "Spring 2"];
  const SEASON_ORDER = { "Spring 1": 1, Spring: 1, "Spring 2": 2, Summer: 3, "Fall 1": 4, Fall: 4, "Fall 2": 5 };
  const YESNO = ["", "Yes", "No"];
  const codes = () => C.COURSES.map((c) => c.code);

  // ---------- data ----------
  function normalize(f) {
    if (!f.id) f.id = "i-" + (String(f.cwid || "").trim().toLowerCase() || String(f.name || "instructor").toLowerCase().replace(/[^a-z0-9]+/g, "-"));
    f.emails = f.emails || [];
    if (f.phone === undefined) f.phone = "";
    if (f.fciAll === undefined) f.fciAll = codes().every((c) => (f.courses || []).includes(c));
    if (!f.fciCourses) f.fciCourses = f.fciAll ? [] : (f.courses || []).filter((c) => codes().includes(c));
    if (!f.fciOther) f.fciOther = [];
    f.cv = f.cv || { complete: "", date: "", note: "" };
    f.teaching = f.teaching || [];
    f.secStatus = f.secStatus || {};
    f.trainings = f.trainings || [];
    return f;
  }
  const list = () => (C.state.db.faculty = (C.state.db.faculty || []).map(normalize));
  const syncCourses = (f) => { f.courses = f.fciAll ? codes() : [...f.fciCourses, ...f.fciOther]; }; // the Sections page reads f.courses
  let saveTimer;
  function save(immediate) {
    clearTimeout(saveTimer);
    const run = async () => {
      try { C.state.db.faculty = list().filter((x) => String(x.name || "").trim() || String(x.cwid || "").trim()); C.state.db.faculty.forEach(syncCourses); await C.api("meta/faculty", { method: "PUT", body: JSON.stringify({ value: C.state.db.faculty }) }); const st = $("#instSave"); if (st) st.textContent = "All changes saved"; }
      catch (e) { C.toast(e.message, true); }
    };
    const st = $("#instSave"); if (st) st.textContent = "Saving…";
    if (immediate) return run();
    saveTimer = setTimeout(run, 600);
  }
  // syllabus files live in the CRM's file store; records keep { id, name, size, type, at, by }
  const toB64 = async (file) => { const bytes = new Uint8Array(await file.arrayBuffer()); let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
  const uploadFile = async (file) => C.api("files", { method: "POST", body: JSON.stringify({ name: file.name, type: file.type, data: await toB64(file) }) });
  async function downloadFile(meta) {
    try {
      const r = await fetch("/api/files/" + encodeURIComponent(meta.id), { headers: { authorization: "Bearer " + C.state.token } });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Download failed (${r.status})`);
      C.download(await r.blob(), meta.name);
    } catch (e) { C.toast(e.message, true); }
  }
  // Planning → Sections stores a term code ("F1 26") plus a full-semester flag; the form uses semester/block + year.
  const CODE_NAME = { S1: "Spring 1", S2: "Spring 2", Sm: "Summer", F1: "Fall 1", F2: "Fall 2", S: "Spring", F: "Fall" };
  function secToSY(x) {
    const p = C.parseTerm(x.term); if (!p) return { season: "", year: "" };
    const season = x.full || p.season === "F" || p.season === "S" ? (p.season[0] === "F" ? "Fall" : "Spring") : CODE_NAME[p.season];
    return { season, year: p.year };
  }
  function syToSec(season, year, orig) {
    const yy = String(year).slice(-2);
    if (season === "Fall" || season === "Spring") {
      const l = season[0];
      const op = C.parseTerm(orig.term);
      return op && (op.season === "F" || op.season === "S") ? { term: `${l} ${yy}`, full: !!orig.full } : { term: `${l}1 ${yy}`, full: true };
    }
    const code = Object.keys(CODE_NAME).find((k) => CODE_NAME[k] === season && k.length === 2);
    return { term: `${code} ${yy}`, full: false };
  }
  const SYL_OPTS = [["", "Select…"], ["Yes", "Complete"], ["No", "Incomplete"]];
  const sylSelect = (attr, val) => `<select ${attr}>${SYL_OPTS.map(([k, l]) => `<option value="${k}" ${(val || "") === k ? "selected" : ""}>${l}</option>`).join("")}</select>`;
  const safeUrl = (u) => (/^https?:\/\/\S+$/i.test(String(u || "").trim()) ? String(u).trim() : "");
  const kb = (n) => (n ? `${Math.max(1, Math.round(n / 1024))} KB` : "");
  const sylLinks = (st) => [safeUrl(st.syllabusUrl) ? `<a href="${esc(safeUrl(st.syllabusUrl))}" target="_blank" rel="noopener">Syllabus link</a>` : "", st.syllabusFile ? `<a href="javascript:void 0" data-dl="${esc(st.syllabusFile.id)}">📄 ${esc(st.syllabusFile.name)}</a> <span class="fine">${kb(st.syllabusFile.size)}</span>` : ""].filter(Boolean).join("<br>") || `<span class="muted">—</span>`;
  async function saveSections() { await C.api("meta/sections", { method: "PUT", body: JSON.stringify({ value: C.state.db.sections || [] }) }); }

  // Teaching history: sections on the Sections page assigned to this instructor (by name) plus hand-entered records.
  function teaching(f) {
    const auto = (C.state.db.sections || []).filter((x) => C.planning.sameInstructor(x.instructor, f.name)).map((x) => {
      if (!f.secStatus[x.id]) f.secStatus[x.id] = {};
      const o = C.parseTerm(x.term)?.order || 0;
      return { key: x.id, source: "Sections", label: C.termLabel(x.term) + (x.full ? " (full semester)" : ""), order: o, span: x.full ? [o, o + 1] : C.termSpan(x.term) || [o, o], course: x.course, section: x.section || "", st: f.secStatus[x.id] };
    });
    const manual = f.teaching.map((t) => { const o = Number(t.year) * 10 + (SEASON_ORDER[t.season] || 0); return { key: t.id, source: "Added", manual: true, label: `${t.season} ${t.year}`, order: o, span: t.season === "Fall" || t.season === "Spring" ? [o, o + 1] : [o, o], course: t.course, section: t.section || "", st: t }; });
    return [...auto, ...manual].sort((a, b) => b.order - a.order || a.course.localeCompare(b.course));
  }
  const sylStatus = (st) => (st.syllabus === "Yes" ? ["ok", "Complete"]
    : st.syllabus === "No" ? (st.revised === "Yes" ? ["ok", "Completed after revision"] : st.sentBack === "Yes" ? ["plan", "Sent back, waiting on revision"] : ["bad", "Not complete"])
    : ["none", "Not recorded"]);
  const outstanding = (row) => row.order <= C.currentTermOrder() + 1 && !(row.st.syllabus === "Yes" || row.st.revised === "Yes");
  const fciText = (f) => (f.fciAll ? "All courses" : [...f.fciCourses, ...f.fciOther].join(", ") || "None recorded");
  // courses an instructor teaches in a given 8-week term (full-semester courses count in both halves)
  // Planning's rule: a section counts in the term Planning lists it under. Hand-added records count in their block
  // (a full Fall/Spring record counts in Fall 1/Spring 1, the same way Planning stores full-semester sections).
  // everything an instructor teaches in the academic semester (Fall 1 + Fall 2 + full-semester, etc.), matching Planning's Faculty table
  const teachingIn = (f, o) => teaching(f).filter((r) => r.order && C.planning.semesterOf(r.order) === C.planning.semesterOf(o)).sort((a, b) => a.order - b.order || a.course.localeCompare(b.course));
  const nowTeaching = (f) => teachingIn(f, C.currentTermOrder());
  C.instructorsApi = { list, teachingIn }; // shared with Emails → Instructors
  const BLOCK = { 1: "S1", 2: "S2", 3: "Sm", 4: "F1", 5: "F2" };
  const orderCode = (o) => `${BLOCK[o % 10]} ${String(Math.floor(o / 10)).slice(-2)}`;

  // ---------- list ----------
  // ---------- syllabus files backup (.zip, no compression; built in the browser) ----------
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  function zip(files) { // files: [{ name, data: Uint8Array }]
    const enc = new TextEncoder(), parts = [], central = []; let off = 0;
    const d = new Date(), dosT = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), dosD = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    for (const f of files) {
      const nm = enc.encode(f.name), crc = crc32(f.data), h = new DataView(new ArrayBuffer(30));
      [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, dosT, 2], [12, dosD, 2], [14, crc, 4], [18, f.data.length, 4], [22, f.data.length, 4], [26, nm.length, 2], [28, 0, 2]].forEach(([o, val, n]) => (n === 4 ? h.setUint32(o, val, true) : h.setUint16(o, val, true)));
      const c = new DataView(new ArrayBuffer(46));
      [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, dosT, 2], [14, dosD, 2], [16, crc, 4], [20, f.data.length, 4], [24, f.data.length, 4], [28, nm.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, off, 4]].forEach(([o, val, n]) => (n === 4 ? c.setUint32(o, val, true) : c.setUint16(o, val, true)));
      parts.push(new Uint8Array(h.buffer), nm, f.data); central.push(new Uint8Array(c.buffer), nm);
      off += 30 + nm.length + f.data.length;
    }
    const cdSize = central.reduce((a, x) => a + x.length, 0), e = new DataView(new ArrayBuffer(22));
    [[0, 0x06054b50, 4], [4, 0, 2], [6, 0, 2], [8, files.length, 2], [10, files.length, 2], [12, cdSize, 4], [16, off, 4], [20, 0, 2]].forEach(([o, val, n]) => (n === 4 ? e.setUint32(o, val, true) : e.setUint16(o, val, true)));
    return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: "application/zip" });
  }
  const safeName = (s) => String(s || "").replace(/[\\/:*?"<>|\r\n]+/g, "_").trim().slice(0, 120);
  C.zip = zip; // shared with the outreach mail-merge package
  C.syllabusZip = async () => {
    const items = list().flatMap((f) => teaching(f).filter((r) => r.st.syllabusFile?.id).map((r) => ({ f, r })));
    if (!items.length) return C.toast("No syllabus files have been uploaded yet.", true);
    C.toast(`Gathering ${items.length} syllabus file${items.length === 1 ? "" : "s"}…`);
    const files = [], rows = [["Instructor", "Semester", "Course", "Section", "Syllabus", "File in this zip", "Syllabus link"]], missing = [];
    const used = new Set();
    for (const { f, r } of items) {
      const meta = r.st.syllabusFile;
      try {
        const res = await fetch("/api/files/" + encodeURIComponent(meta.id), { headers: { authorization: "Bearer " + C.state.token } });
        if (!res.ok) throw new Error(String(res.status));
        let path = `${safeName(f.name || "Instructor")}/${safeName(`${r.label} ${r.course}${r.section ? " " + r.section : ""} - ${meta.name}`)}`;
        for (let i = 2; used.has(path); i++) path = path.replace(/(\.[^.\/]*)?$/, ` (${i})$1`);
        used.add(path);
        files.push({ name: path, data: new Uint8Array(await res.arrayBuffer()) });
        rows.push([f.name, r.label, r.course, r.section, sylStatus(r.st)[1], path, r.st.syllabusUrl || ""]);
      } catch { missing.push(`${f.name}: ${r.course} ${r.label} (${meta.name})`); }
    }
    const csv = rows.map((row) => row.map((x) => `"${String(x ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
    files.push({ name: "index.csv", data: new TextEncoder().encode(csv) });
    C.download(zip(files), `BASCOM syllabi ${C.today()}.zip`);
    C.logExport(`Syllabus files backup (${files.length - 1} file${files.length === 2 ? "" : "s"})`, "export.backup.syllabi");
    C.toast(missing.length ? `Downloaded ${files.length - 1} file(s). ${missing.length} couldn't be fetched: ${missing.join("; ")}` : `Downloaded ${files.length - 1} syllabus file(s) with an index.`, !!missing.length);
  };

  C.routes.instructors = (v, id) => {
    if (id) return detail(v, id);
    const f = C.ssGet("bascom.inst", { q: "", show: "" });
    if (f.show === "now") f.show = ""; // the "Teaching in" filter was retired
    const cur = C.currentTermOrder();
    // the same terms and the same selected term as Planning → Sections (changing it here changes it there)
    const terms = C.planning.terms();
    const term = C.planning.selected(terms);
    const termName = (o) => C.termLabel(orderCode(o));
    const semName = (o) => C.planning.semesterLabel(o);
    // names assigned on Planning for this term that don't match any instructor record
    const unmatched = (C.state.db.sections || []).filter((x) => C.planning.orderOf(x.term) >= cur).filter((x) => String(x.instructor || "").trim() && !list().some((fx) => C.planning.sameInstructor(x.instructor, fx.name)));
    const all = list().slice().sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
    const stats = all.map((x) => { const rows = teaching(x); return { x, rows, out: rows.filter(outstanding).length, now: teachingIn(x, term) }; });
    const q = f.q.toLowerCase().trim();
    const shown = stats.filter(({ x, out, now }) =>
      (!q || [x.name, x.cwid, ...(x.emails || []), x.phone].join(" ").toLowerCase().includes(q)) &&
      (f.show !== "cv" || x.cv.complete !== "Yes") && (f.show !== "syl" || out > 0) && (f.show !== "now" || now.length > 0));
    const count = (k) => stats.filter(({ x, out, now }) => (k === "cv" ? x.cv.complete !== "Yes" : k === "syl" ? out > 0 : now.length > 0)).length;
    v.innerHTML = `
      <div class="page-head"><div><h1>Instructors</h1><div class="muted">${all.length} instructor${all.length === 1 ? "" : "s"}. Teaching history fills in from Planning → Sections.</div></div>
        <div class="inline"><button class="btn" id="instXlsx">⬇ Download Excel</button><a class="btn primary" href="#/instructors/new">+ Add instructor</a></div></div>
      <div class="filters" style="align-items:center">
        <input type="search" id="instQ" placeholder="Search name, CWID, email, phone…" value="${esc(f.q)}">
        <div class="inline">
          <a href="javascript:void 0" class="chip ${!f.show ? "plan" : ""}" data-show="">All ${all.length}</a>
          <a href="javascript:void 0" class="chip ${f.show === "cv" ? "plan" : ""}" data-show="cv">CV missing ${count("cv")}</a>
          <a href="javascript:void 0" class="chip ${f.show === "syl" ? "plan" : ""}" data-show="syl">Syllabus outstanding ${count("syl")}</a>
        </div>
      </div>
      ${unmatched.length ? `<div class="panel inst-unmatched" role="status"><strong>Assigned on Planning → Sections (current and upcoming terms) but not linked to an instructor record:</strong>
        <ul>${[...new Set(unmatched.map((x) => x.instructor.trim()))].map((n) => `<li>“${esc(n)}” — ${esc(unmatched.filter((x) => C.planning.sameInstructor(x.instructor, n)).map((x) => `${x.course}${x.section ? ` (${x.section})` : ""}, ${C.termLabel(x.term)}`).join("; "))}
          <button class="btn sm" data-addname="${esc(n)}">Add as instructor</button></li>`).join("")}</ul>
        <p class="fine" style="margin:0">If it's a misspelling of an existing instructor, fix the name on <a href="#/planning/sections">Planning → Sections</a> instead.</p></div>` : ""}
      <div class="panel" style="padding:0"><div class="table-wrap"><table class="small-table">
        <thead><tr><th>Instructor</th><th>CWID</th><th>Email</th><th>Phone</th><th>FCI approved</th><th>CV</th><th class="num">Syllabi outstanding</th><th class="num">Trainings</th></tr></thead>
        <tbody>${shown.map(({ x, out, now }) => `<tr class="click" data-id="${esc(x.id)}">
          <td><a href="#/instructors/${encodeURIComponent(x.id)}"><strong>${esc(x.name || "(no name)")}</strong></a></td>
          <td class="muted">${esc(x.cwid || "")}</td>
          <td>${(x.emails || []).map((e) => `<a href="mailto:${esc(e)}">${esc(e)}</a>`).join("<br>")}</td>
          <td>${esc(x.phone || "")}</td>
          <td class="fine" style="max-width:220px">${esc(fciText(x))}</td>
          <td>${x.cv.complete === "Yes" ? `<span class="pill ok">✓ ${x.cv.date ? esc(C.fmtDate(x.cv.date)) : "On file"}</span>` : x.cv.complete === "No" ? `<span class="pill bad">Not complete</span>` : `<span class="pill none">—</span>`}</td>
          <td class="num">${out ? `<span class="pill bad">${out}</span>` : "0"}</td>
          <td class="num">${x.trainings.length}</td>
          </tr>`).join("") || `<tr><td colspan="8" class="empty">No instructors match.</td></tr>`}</tbody>
      </table></div></div>`;
    const upd = (k, val) => { f[k] = val; C.ssSet("bascom.inst", f); C.routes.instructors(v); };
    $("#instQ").addEventListener("change", (e) => upd("q", e.target.value));
    $$("[data-addname]", v).forEach((btn) => btn.addEventListener("click", async () => {
      const name = btn.dataset.addname;
      const nf = normalize({ id: "i-" + C.uid(), name, cwid: "", emails: [], phone: "", fciAll: false, fciCourses: [], courses: [] });
      C.state.db.faculty = [...list(), nf];
      await save(true);
      C.toast(`${name} added. Their sections from Planning now show on their record.`);
      location.hash = "#/instructors/" + encodeURIComponent(nf.id);
    }));
    $$("[data-show]", v).forEach((a) => a.addEventListener("click", () => upd("show", a.dataset.show)));
    $$("tr[data-id]", v).forEach((tr) => tr.addEventListener("click", (e) => { if (!e.target.closest("a")) location.hash = "#/instructors/" + encodeURIComponent(tr.dataset.id); }));
    $("#instXlsx").addEventListener("click", () => exportXlsx(all));
  };

  // ---------- one instructor ----------
  function detail(v, id) {
    let f = list().find((x) => x.id === id);
    if (id === "new") {
      f = normalize({ id: "i-" + C.uid(), name: "", cwid: "", emails: [], phone: "", fciAll: false, fciCourses: [], courses: [] });
      C.state.db.faculty.push(f);
      history.replaceState(null, "", "#/instructors/" + encodeURIComponent(f.id));
    }
    if (!f) { v.innerHTML = `<p class="empty">Instructor not found. <a href="#/instructors">Back to instructors</a></p>`; return; }
    // Teaching history edit mode: a draft copy, saved only with "Save changes"
    let edit = null; // { teaching, secStatus, pending: { key: File }, removedFile: { key: true }, removed: { id: true }, error }
    const startEdit = () => {
      // sections assigned on Planning → Sections can be corrected here too; changes are written back to the section
      const sections = Object.fromEntries((C.state.db.sections || []).filter((x) => C.planning.sameInstructor(x.instructor, f.name)).map((x) => [x.id, { ...secToSY(x), course: x.course, section: x.section || "", unassign: false }]));
      edit = { teaching: structuredClone(f.teaching), secStatus: structuredClone(f.secStatus), sections, pending: {}, removedFile: {}, removed: {}, error: "" };
    };
    const draftSt = (r) => (r.manual ? edit.teaching.find((x) => x.id === r.key) : (edit.secStatus[r.key] = edit.secStatus[r.key] || {}));
    const draw = () => {
      const rows = teaching(f);
      const y = new Date().getFullYear();
      const trainingNames = [...new Set(list().flatMap((x) => x.trainings.map((t) => t.name)).filter(Boolean))].sort();
      v.innerHTML = `
        <p><a href="#/instructors">← Instructors</a></p>
        <div class="page-head"><div><h1>${esc(f.name || "New instructor")}</h1><div class="muted">${esc(fciText(f))} · <span id="instSave" class="fine">All changes saved</span></div></div>
          ${C.isAdmin() ? `<button class="btn sm danger" id="instDel">Delete instructor</button>` : ""}</div>
        <div class="grid inst-top">
            <div class="panel">
              <h2>Profile</h2>
              <div class="form-grid">
                <label>Name<input id="pName" value="${esc(f.name)}" placeholder="First Last"></label>
                <label>CWID<input id="pCwid" value="${esc(f.cwid || "")}"></label>
                <label>Phone<input id="pPhone" value="${esc(f.phone || "")}" placeholder="(972) 555-0100"></label>
              </div>
              <label style="margin-top:12px">Email (one per line)<textarea id="pEmails" rows="2">${esc((f.emails || []).join("\n"))}</textarea></label>
            </div>
            <div class="panel">
              <h2>FCI approved courses</h2>
              <label class="inline" style="align-items:center;font-weight:600;color:var(--ink)"><input type="checkbox" id="fciAll" style="width:auto" ${f.fciAll ? "checked" : ""}> All courses</label>
              <div class="fci-grid" style="margin-top:8px">${C.COURSES.map((c) => `<label class="inline" style="align-items:center;font-weight:400" title="${esc(c.title)}"><input type="checkbox" data-fci="${c.code}" style="width:auto" ${f.fciAll || f.fciCourses.includes(c.code) ? "checked" : ""} ${f.fciAll ? "disabled" : ""}> ${c.code}</label>`).join("")}</div>
              ${f.fciAll ? "" : `<p class="fine" style="margin:10px 0 4px">Other approved courses</p>
                <div class="inline">${f.fciOther.map((c, i) => `<span class="chip">${esc(c)} <a href="javascript:void 0" data-delother="${i}" aria-label="Remove ${esc(c)}">✕</a></span>`).join("")}</div>
                <div class="inline" style="margin-top:6px"><input id="fciOtherIn" placeholder="Course, e.g. HPRS 2301" style="width:180px"><button class="btn sm" id="fciOtherAdd">Add</button></div>`}
            </div>
            <div class="panel">
              <h2>CV</h2>
              <div class="form-grid">
                <label>CV complete?<select id="cvDone">${YESNO.map((o) => `<option value="${o}" ${(f.cv.complete || "") === o ? "selected" : ""}>${o || "—"}</option>`).join("")}</select></label>
                <label>Date received<input type="date" id="cvDate" value="${esc(f.cv.date || "")}"></label>
              </div>
              <label style="margin-top:10px">Notes<input id="cvNote" value="${esc(f.cv.note || "")}" placeholder="e.g. updated CV requested"></label>
            </div>
        </div>
        <div class="stack" style="margin-top:16px">
            <div class="panel">
              <div class="page-head" style="margin:0 0 6px"><h2 style="margin:0">Teaching history &amp; syllabi</h2>
                ${rows.length && !edit ? `<button class="btn sm" id="tEdit">Edit</button>` : ""}</div>
              <p class="fine" style="margin-top:0">Sections assigned to ${esc(f.name || "this instructor")} on Planning → Sections appear here automatically. Add older or other teaching below.</p>
              ${!rows.length ? `<p class="muted">No teaching recorded yet.</p>` : !edit ? `<div class="table-wrap"><table class="small-table inst-teach">
                <thead><tr><th>Semester</th><th>Course</th><th>Section</th><th>Syllabus</th></tr></thead>
                <tbody>${rows.map((r) => `<tr data-key="${esc(r.key)}" data-manual="${r.manual ? 1 : ""}">
                  <td style="white-space:nowrap">${esc(r.label)}<div class="fine">${r.source === "Sections" ? "From Sections" : "Added by hand"}</div></td>
                  <td><strong>${esc(r.course)}</strong></td><td>${esc(r.section || "—")}</td>
                  <td class="syl-cell"><label class="sr-only" for="syl-${esc(r.key)}">Syllabus for ${esc(r.course)} ${esc(r.label)}</label>${sylSelect(`id="syl-${esc(r.key)}" data-sylrow="${esc(r.key)}"`, r.st.syllabus)}
                    ${r.st.syllabusUrl || r.st.syllabusFile ? `<div class="syl-files">${sylLinks(r.st)}</div>` : ""}
                    <div class="err fine" role="alert" data-sylerr="${esc(r.key)}"></div></td></tr>`).join("")}</tbody></table></div>`
              : `<div class="teach-edit" id="tForm">
                ${rows.some((r) => !r.manual) ? `<p class="te-note" role="note"><strong>Rows marked From Sections are linked to Planning → Sections.</strong> Changing their semester or block, year, course or section changes that section in Planning too, and you'll be asked to confirm before it saves. Anyone who can edit instructors can also edit Planning → Sections, so no extra permission is needed.</p>` : ""}
                ${edit.error ? `<p class="err" role="alert" id="tErr">Not saved: ${esc(edit.error)} Your edits are still here. Try Save changes again.</p>` : ""}
                ${rows.map((r) => { const st = draftSt(r); const gone = r.manual && edit.removed[r.key]; const pend = edit.pending[r.key]; const fileGone = edit.removedFile[r.key];
                  return `<fieldset class="te-row ${gone ? "te-gone" : ""}" data-key="${esc(r.key)}" data-manual="${r.manual ? 1 : ""}"><legend>${esc(r.manual ? `${st.season} ${st.year} · ${st.course}` : `${r.label} · ${r.course}`)}</legend>
                  ${gone ? `<p class="fine">This course entry will be removed when you save. <a href="javascript:void 0" data-te="undoRemove">Undo</a></p>` : `
                  <div class="te-grid">
                    ${r.manual ? `<label>Semester or block<select data-te="season">${SEASONS.map((x) => `<option ${st.season === x ? "selected" : ""}>${x}</option>`).join("")}</select></label>
                    <label>Year<select data-te="year">${Array.from({ length: 19 }, (_, i) => y + 10 - i).map((yy) => `<option ${Number(st.year) === yy ? "selected" : ""}>${yy}</option>`).join("")}</select></label>
                    <label>Course<input data-te="course" list="instCourseList" value="${esc(st.course)}"></label>
                    <label>Section<input data-te="section" value="${esc(st.section || "")}"></label>`
                    : edit.sections[r.key]?.unassign ? `<p class="fine te-span">${esc(f.name)} will be taken off this section on Planning → Sections when you save. <a href="javascript:void 0" data-ts="undoUnassign">Undo</a></p>`
                    : `<label>Semester or block<select data-ts="season">${SEASONS.map((x) => `<option ${edit.sections[r.key].season === x ? "selected" : ""}>${x}</option>`).join("")}</select></label>
                    <label>Year<select data-ts="year">${[...new Set([Number(edit.sections[r.key].year), ...Array.from({ length: 19 }, (_, i) => y + 10 - i)])].filter(Boolean).map((yy) => `<option ${Number(edit.sections[r.key].year) === yy ? "selected" : ""}>${yy}</option>`).join("")}</select></label>
                    <label>Course<input data-ts="course" list="instCourseList" value="${esc(edit.sections[r.key].course)}"></label>
                    <label>Section<input data-ts="section" value="${esc(edit.sections[r.key].section)}" placeholder="e.g. 002"></label>
                    <p class="fine te-span" style="margin:0">🔗 From Planning → Sections: changes to these four fields also appear in Planning. <a href="javascript:void 0" data-ts="unassign">${esc(f.name)} didn't teach this</a></p>`}
                    <label>Syllabus${sylSelect('data-te="syllabus"', st.syllabus)}</label>
                    <label class="te-span">Syllabus link<input type="url" data-te="syllabusUrl" value="${esc(st.syllabusUrl || "")}" placeholder="https://…"></label>
                    <div class="te-span te-file"><span class="fine">Syllabus file</span>
                      ${pend ? `<div>New file selected: <strong>${esc(pend.name)}</strong> <span class="fine">${kb(pend.size)} · uploads when you save${st.syllabusFile ? `, replacing ${esc(st.syllabusFile.name)}` : ""}</span> <a href="javascript:void 0" data-te="clearPending">Don't replace</a></div>`
                        : st.syllabusFile && !fileGone ? `<div>📄 <a href="javascript:void 0" data-dl="${esc(st.syllabusFile.id)}">${esc(st.syllabusFile.name)}</a> <span class="fine">${kb(st.syllabusFile.size)} · stays attached</span>
                          <label class="btn sm te-pick">Replace file<input type="file" data-te="file" accept=".pdf,.doc,.docx,.rtf,.txt" class="sr-only"></label> <a href="javascript:void 0" data-te="removeFile">Remove file</a></div>`
                        : `${fileGone ? `<div class="fine">${esc(st.syllabusFile.name)} will be removed when you save. <a href="javascript:void 0" data-te="undoRemoveFile">Undo</a></div>` : ""}<input type="file" data-te="file" accept=".pdf,.doc,.docx,.rtf,.txt" aria-label="Upload syllabus file for ${esc(r.course)}">`}
                    </div>
                  </div>
                  ${r.manual ? `<p style="margin:6px 0 0"><a href="javascript:void 0" class="fine" data-te="remove">Remove this course entry</a></p>` : ""}`}
                  </fieldset>`; }).join("")}
                <div class="inline" style="margin-top:10px"><button class="btn primary" id="tSave">Save changes</button><button class="btn" id="tCancel">Cancel</button></div>
              </div>`}
              ${edit ? "" : `<div class="inline" style="margin-top:12px;align-items:end">
                <label>Semester<select id="tSeason" style="width:auto"><option value="">Select</option>${SEASONS.map((x) => `<option>${x}</option>`).join("")}</select></label>
                <label>Year<select id="tYear" style="width:auto"><option value="">Select</option>${Array.from({ length: 19 }, (_, i) => y + 10 - i).map((yy) => `<option>${yy}</option>`).join("")}</select></label>
                <label>Course<input id="tCourse" list="instCourseList" placeholder="MHSM 3305" style="width:130px"></label>
                <label>Section<input id="tSection" placeholder="01W" style="width:80px"></label>
                <button class="btn sm primary" id="tAdd">+ Add teaching record</button>
              </div>`}
              <datalist id="instCourseList">${codes().map((c) => `<option value="${c}">`).join("")}</datalist>
            </div>
            <div class="panel">
              <h2>Trainings completed</h2>
              ${f.trainings.length ? `<div class="table-wrap"><table class="small-table"><thead><tr><th>Training</th><th>Date completed</th><th>Notes</th><th></th></tr></thead>
                <tbody>${f.trainings.map((t, i) => `<tr data-tr="${i}"><td><input data-tk="name" value="${esc(t.name)}"></td><td><input type="date" data-tk="date" value="${esc(t.date || "")}"></td><td><input data-tk="note" value="${esc(t.note || "")}"></td><td><button class="btn sm" data-deltr title="Remove" aria-label="Remove training">✕</button></td></tr>`).join("")}</tbody></table></div>`
              : `<p class="muted">No trainings recorded yet.</p>`}
              <div class="inline" style="margin-top:12px;align-items:end">
                <label class="grow">Training<input id="trName" list="instTrainList" placeholder="e.g. Online teaching certification"></label>
                <label>Date completed<input type="date" id="trDate" value="${C.today()}"></label>
                <button class="btn sm primary" id="trAdd">+ Add training</button>
              </div>
              <datalist id="instTrainList">${trainingNames.map((n) => `<option value="${esc(n)}">`).join("")}</datalist>
            </div>
        </div>`;
      bind();
    };
    const redraw = () => { const y = window.scrollY; draw(); window.scrollTo(0, y); };
    function bind() {
      // profile
      $("#pName", v).addEventListener("change", async (e) => {
        const old = String(f.name || "").trim(), nu = e.target.value.trim();
        if (!nu) return C.toast("Name can't be empty.", true);
        if (old && old !== nu) {
          // keep the instructor's sections linked after a rename
          let n = 0;
          for (const x of C.state.db.sections || []) if (String(x.instructor || "").trim().toLowerCase() === old.toLowerCase()) { x.instructor = nu; n++; }
          if (n) { try { await saveSections(); C.toast(`Renamed on ${n} section${n === 1 ? "" : "s"} too`); } catch (err) { C.toast(err.message, true); } }
        }
        f.name = nu; save(true); redraw();
      });
      $("#pCwid", v).addEventListener("input", (e) => { f.cwid = e.target.value.trim(); save(); });
      $("#pPhone", v).addEventListener("input", (e) => { f.phone = e.target.value; save(); });
      $("#pEmails", v).addEventListener("input", (e) => { f.emails = e.target.value.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean); save(); });
      // FCI
      $("#fciAll", v).addEventListener("change", (e) => { f.fciAll = e.target.checked; save(); redraw(); });
      $$("[data-fci]", v).forEach((cb) => cb.addEventListener("change", () => { const c = cb.dataset.fci; f.fciCourses = cb.checked ? [...new Set([...f.fciCourses, c])] : f.fciCourses.filter((x) => x !== c); save(); }));
      $("#fciOtherAdd", v)?.addEventListener("click", () => { const val = $("#fciOtherIn", v).value.trim().toUpperCase(); if (!val) return; f.fciOther = [...new Set([...f.fciOther, val])]; save(); redraw(); });
      $$("[data-delother]", v).forEach((a) => a.addEventListener("click", () => { f.fciOther.splice(+a.dataset.delother, 1); save(); redraw(); }));
      // CV
      $("#cvDone", v).addEventListener("change", (e) => { f.cv.complete = e.target.value; if (e.target.value === "Yes" && !f.cv.date) f.cv.date = C.today(); save(); redraw(); });
      $("#cvDate", v).addEventListener("change", (e) => { f.cv.date = e.target.value; save(); });
      $("#cvNote", v).addEventListener("input", (e) => { f.cv.note = e.target.value; save(); });
      // teaching history & syllabi
      $$("[data-dl]", v).forEach((a) => a.addEventListener("click", () => { const id = a.dataset.dl; const meta = [...f.teaching, ...Object.values(f.secStatus), ...(edit ? [...edit.teaching, ...Object.values(edit.secStatus)] : [])].map((x) => x.syllabusFile).find((m) => m && m.id === id); if (meta) downloadFile(meta); }));
      $$("[data-sylrow]", v).forEach((sel) => sel.addEventListener("change", async () => {
        const key = sel.dataset.sylrow, manual = !!sel.closest("tr").dataset.manual, errEl = $(`[data-sylerr="${CSS.escape(key)}"]`, v);
        const prev = manual ? (f.teaching.find((x) => x.id === key) || {}).syllabus || "" : (f.secStatus[key] || {}).syllabus || "";
        errEl.textContent = ""; sel.disabled = true;
        const patch = (x) => {
          if (x.id !== f.id) return x;
          const n = { ...x, teaching: structuredClone(x.teaching), secStatus: structuredClone(x.secStatus) };
          const rec = manual ? n.teaching.find((tt) => tt.id === key) : (n.secStatus[key] = n.secStatus[key] || {});
          rec.syllabus = sel.value;
          return n;
        };
        try {
          clearTimeout(saveTimer);
          const nextFaculty = list().map(patch).filter((x) => String(x.name || "").trim() || String(x.cwid || "").trim());
          nextFaculty.forEach(syncCourses);
          await C.api("meta/faculty", { method: "PUT", body: JSON.stringify({ value: nextFaculty }) });
          const rec = manual ? f.teaching.find((tt) => tt.id === key) : (f.secStatus[key] = f.secStatus[key] || {});
          rec.syllabus = sel.value;
          C.toast(`Syllabus marked ${sel.value === "Yes" ? "Complete" : sel.value === "No" ? "Incomplete" : "not recorded"}`); redraw();
        } catch (e) {
          sel.value = prev; sel.disabled = false;
          errEl.textContent = `Not saved: ${e.message}`; C.toast(`Syllabus status not saved: ${e.message}`, true);
        }
      }));
      $("#tEdit", v)?.addEventListener("click", () => { startEdit(); redraw(); $("#tForm", v)?.scrollIntoView({ block: "nearest" }); });
      $("#tCancel", v)?.addEventListener("click", () => { edit = null; redraw(); C.toast("Edits discarded"); });
      $$("#tForm [data-te]", v).forEach((el) => {
        const fs = el.closest("[data-key]"), key = fs.dataset.key, r = teaching(f).find((x) => x.key === key), st = draftSt(r), k = el.dataset.te;
        if (el.tagName === "A") return el.addEventListener("click", () => {
          if (k === "remove") edit.removed[key] = true; else if (k === "undoRemove") delete edit.removed[key];
          else if (k === "removeFile") edit.removedFile[key] = true; else if (k === "undoRemoveFile") delete edit.removedFile[key];
          else if (k === "clearPending") delete edit.pending[key];
          redraw();
        });
        if (k === "file") return el.addEventListener("change", () => { const file = el.files[0]; if (!file) return; if (file.size > 4 * 1024 * 1024) { C.toast("Syllabus files can be up to 4 MB.", true); el.value = ""; return; } edit.pending[key] = file; delete edit.removedFile[key]; redraw(); });
        el.addEventListener(el.tagName === "SELECT" ? "change" : "input", () => {
          st[k] = k === "year" ? Number(el.value) : k === "course" ? el.value.trim().toUpperCase() : el.value;
        });
      });
      $$("#tForm [data-ts]", v).forEach((el) => {
        const key = el.closest("[data-key]").dataset.key, d = edit.sections[key], k = el.dataset.ts;
        if (el.tagName === "A") return el.addEventListener("click", () => { d.unassign = k === "unassign"; redraw(); });
        el.addEventListener(el.tagName === "SELECT" ? "change" : "input", () => { d[k] = k === "course" ? el.value.trim().toUpperCase() : k === "year" ? Number(el.value) : el.value.trim(); });
      });
      $("#tSave", v)?.addEventListener("click", async () => {
        const btn = $("#tSave", v);
        for (const tt of edit.teaching) if (!edit.removed[tt.id] && (!tt.season || !tt.year || !String(tt.course || "").trim())) { edit.error = "Each course entry needs a semester, year and course."; return redraw(); }
        for (const d of Object.values(edit.sections)) if (!d.unassign && (!d.season || !d.year || !d.course)) { edit.error = "Each linked section needs a semester or block, year and course."; return redraw(); }
        // linked Planning changes: say exactly what will change in Planning and ask first
        const secs0 = C.state.db.sections || [];
        const planned = secs0.map((x) => { const d = edit.sections[x.id]; if (!d) return null; const nt = d.unassign ? null : syToSec(d.season, d.year, x);
          const parts = d.unassign ? [`remove ${f.name} as instructor`] : [nt.term !== x.term || nt.full !== !!x.full ? `term ${C.termLabel(x.term)}${x.full ? " (full)" : ""} → ${C.termLabel(nt.term)}${nt.full ? " (full)" : ""}` : "", d.course !== x.course ? `course ${x.course} → ${d.course}` : "", d.section !== (x.section || "") ? `section ${x.section || "—"} → ${d.section || "—"}` : ""].filter(Boolean);
          return parts.length ? `• ${x.course}${x.section ? " " + x.section : ""} (${C.termLabel(x.term)}): ${parts.join("; ")}` : null; }).filter(Boolean);
        if (planned.length && !confirm(`These changes will also appear on Planning → Sections:\n\n${planned.join("\n")}\n\nSave them?`)) return;
        for (const tt of [...edit.teaching, ...Object.values(edit.secStatus)]) if (tt.syllabusUrl && !safeUrl(tt.syllabusUrl)) { edit.error = `“${tt.syllabusUrl}” isn't a web link (it should start with https://).`; return redraw(); }
        btn.disabled = true; btn.textContent = "Saving…";
        try {
          // upload newly chosen files first; a finished upload is remembered so a retry doesn't upload it again
          for (const [key, file] of Object.entries(edit.pending)) {
            const r = teaching(f).find((x) => x.key === key), st = draftSt(r);
            st.syllabusFile = await uploadFile(file);
            delete edit.pending[key];
          }
          for (const key of Object.keys(edit.removedFile)) { const r = teaching(f).find((x) => x.key === key); delete draftSt(r).syllabusFile; }
          edit.removedFile = {};
          // corrections to sections from Planning → Sections are saved first
          const secs = C.state.db.sections || [];
          const target = (x) => { const d = edit.sections[x.id]; return d.unassign ? null : syToSec(d.season, d.year, x); };
          const changed = secs.filter((x) => { const d = edit.sections[x.id]; if (!d) return false; if (d.unassign) return true; const nt = target(x); return nt.term !== x.term || nt.full !== !!x.full || d.course !== x.course || d.section !== (x.section || ""); });
          if (changed.length) {
            const nextSecs = secs.map((x) => { const d = edit.sections[x.id]; if (!d || !changed.includes(x)) return x; const nt = target(x); return d.unassign ? { ...x, instructor: "" } : { ...x, term: nt.term, full: nt.full, course: d.course, section: d.section }; });
            await C.api("meta/sections", { method: "PUT", body: JSON.stringify({ value: nextSecs }) });
            C.state.db.sections = nextSecs;
            for (const x of changed) if (edit.sections[x.id].unassign) delete edit.sections[x.id];
          }
          const nextTeaching = edit.teaching.filter((x) => !edit.removed[x.id]);
          const nextFaculty = list().map((x) => (x.id === f.id ? { ...x, teaching: structuredClone(nextTeaching), secStatus: structuredClone(edit.secStatus) } : x)).filter((x) => String(x.name || "").trim() || String(x.cwid || "").trim());
          nextFaculty.forEach(syncCourses);
          clearTimeout(saveTimer);
          await C.api("meta/faculty", { method: "PUT", body: JSON.stringify({ value: nextFaculty }) });
          f.teaching = nextTeaching; f.secStatus = edit.secStatus; edit = null;
          C.toast("Teaching history saved"); redraw();
        } catch (e) {
          edit.error = e.message; C.toast(`Not saved: ${e.message}`, true); redraw();
        }
      });
      $("#tAdd", v)?.addEventListener("click", () => {
        const season = $("#tSeason", v).value, year = $("#tYear", v).value, course = $("#tCourse", v).value.trim().toUpperCase();
        if (!season || !year || !course) return C.toast("Choose a semester and year, and enter the course.", true);
        f.teaching.push({ id: C.uid(), season, year: Number(year), course, section: $("#tSection", v).value.trim() });
        save(); redraw();
      });
      // trainings
      $$("[data-tk]", v).forEach((el) => el.addEventListener("input", () => { f.trainings[+el.closest("tr").dataset.tr][el.dataset.tk] = el.value; save(); }));
      $$("[data-deltr]", v).forEach((b) => b.addEventListener("click", () => { f.trainings.splice(+b.closest("tr").dataset.tr, 1); save(); redraw(); }));
      $("#trAdd", v).addEventListener("click", () => {
        const name = $("#trName", v).value.trim();
        if (!name) return C.toast("Enter the training name.", true);
        f.trainings.push({ id: C.uid(), name, date: $("#trDate", v).value, note: "" });
        save(); redraw();
      });
      // delete
      $("#instDel", v)?.addEventListener("click", async () => {
        if (!confirm(`Delete ${f.name || "this instructor"} and their CV, syllabus and training records? Their name stays on any sections.`)) return;
        C.state.db.faculty = list().filter((x) => x.id !== f.id);
        await save(true);
        C.toast("Instructor deleted"); location.hash = "#/instructors";
      });
    }
    draw();
  }

  // ---------- Excel export ----------
  function exportXlsx(all) {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(all.map((f) => ({
      Instructor: f.name, CWID: f.cwid || "", Email: (f.emails || []).join("; "), Phone: f.phone || "", "FCI approved": fciText(f),
      "CV complete": f.cv.complete || "", "CV received": f.cv.date || "", "CV notes": f.cv.note || "",
      "Syllabi outstanding": teaching(f).filter(outstanding).length, Trainings: f.trainings.length,
    }))), "Instructors");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(all.flatMap((f) => teaching(f).map((r) => ({
      Instructor: f.name, Semester: r.label, Course: r.course, Section: r.section, Source: r.source === "Sections" ? "Sections" : "Added by hand",
      Syllabus: sylStatus(r.st)[1],
    })))), "Teaching & syllabi");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(all.flatMap((f) => f.trainings.map((t) => ({ Instructor: f.name, Training: t.name, "Date completed": t.date || "", Notes: t.note || "" })))), "Trainings");
    XLSX.writeFile(wb, `BASCOM instructors ${C.today()}.xlsx`);
    C.logExport("Instructor records (Excel)");
  }
})();
