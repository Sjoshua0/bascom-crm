// Parses the BASCOM course-load workbook into CRM student records.
// Works in the browser (window.BascomImporter) and in Node (module.exports) for testing.
(function (root) {
  const COURSES = [
    ["MHSM 3305", "Leadership for Healthcare Organizations"],
    ["MHSM 3310", "Legal Issues in Healthcare"],
    ["MHSM 3311", "Healthcare Technology Information"],
    ["MHSM 3313", "Data Analysis and Presentation Development"],
    ["MHSM 3315", "Population Health"],
    ["MHSM 3320", "Fundamentals of Business: Healthcare"],
    ["MHSM 3335", "Financial Management for Healthcare"],
    ["MHSM 4302", "Healthcare Quality and Risk Management"],
    ["MHSM 4312", "Talent Management in Healthcare"],
    ["MHSM 4315", "Project Management"],
    ["MHSM 4440", "Case Analysis in Healthcare Management"],
  ].map(([code, title]) => ({ code, title }));

  const SEASONS = { Spring: 0, Summer: 1, Fall: 2 };

  const str = (v) => (v === null || v === undefined ? "" : String(v)).trim();
  const cleanName = (v) => str(v).replace(/,\s*$/, "").replace(/\s*,\s*/g, " ").replace(/\s+/g, " ").trim();
  const cwidOf = (v) => {
    const s = str(v).replace(/\.0$/, "");
    return /^(\d{6,}|CC\d+)$/i.test(s) ? s.toUpperCase() : "";
  };
  const emailsIn = (...vals) =>
    vals.flatMap((v) => str(v).split(/[;,\s]+/)).map((e) => e.trim().toLowerCase()).filter((e) => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(e));
  const nameKey = (first, last) => {
    const f = cleanName(first).split(" ")[0] || "";
    return (f + "|" + cleanName(last)).toLowerCase().replace(/[^a-z|]/g, "");
  };

  function courseCode(header) {
    const m = str(header).match(/^MH[SM]{2}\s*(\d{4})/i); // tolerates the "MHMS 3315" typo
    return m ? "MHSM " + m[1] : null;
  }

  // "COMPLETE" | term code like "F1 26", "Sm 26", "S2 27" | ""
  function courseValue(v) {
    const s = str(v);
    if (!s) return "";
    if (/^compl/i.test(s)) return "COMPLETE";
    const m = s.match(/^(F1|F2|S1|S2|SM|SUM|F|S)\s*'?(\d{2,4})$/i);
    if (m) {
      let season = m[1].toUpperCase();
      if (season === "SM" || season === "SUM") season = "Sm";
      return `${season} ${m[2].slice(-2)}`;
    }
    return s;
  }

  function reqValue(v) {
    const s = str(v);
    if (!s) return "";
    // wording the CRM itself exports for transcript status
    if (/^evaluation not confirmed/i.test(s)) return "Complete";
    if (/^evaluation in progress/i.test(s)) return "In progress";
    if (/^received/i.test(s)) return "Received – evaluation pending";
    if (/^evaluated/i.test(s)) return "Evaluated";
    if (/^needed/i.test(s)) return "Needed";
    if (/^not recorded$/i.test(s)) return "";
    if (/^compl|^yes|^satisf/i.test(s)) return "Complete";
    if (/^no$|^incompl/i.test(s)) return "Needed";
    if (/^sent/i.test(s)) return "Sent";
    return s;
  }

  function semesterIndex(season, year) {
    return Number(year) * 3 + SEASONS[season];
  }

  function currentSemesterIndex(date = new Date()) {
    const m = date.getMonth(); // 0-11
    const season = m <= 4 ? "Spring" : m <= 6 ? "Summer" : "Fall";
    return semesterIndex(season, date.getFullYear());
  }

  function blank(cwid) {
    return {
      cwid, first: "", last: "", emails: [], phone: "",
      status: "Active", concentration: "", priorCollege: "",
      gradTerm: "", gradNote: "",
      courses: {}, genEd: "", lower44: "", transcripts: "",
      notes: "", core: [], activity: [], tasks: [], tags: [], gradStage: "",
      createdAt: new Date().toISOString(),
    };
  }

  function findSheet(wb, name) {
    const want = name.toLowerCase();
    const n = wb.SheetNames.find((s) => s.trim().toLowerCase() === want) ||
      wb.SheetNames.find((s) => s.trim().toLowerCase().includes(want));
    return n ? wb.Sheets[n] : null;
  }

  function parseWorkbook(wb, XLSX, now = new Date()) {
    const S = {};
    const warnings = [];
    const seen = new Set();
    const get = (cwid) => (S[cwid] = S[cwid] || blank(cwid));
    const rows = (name) => {
      const ws = findSheet(wb, name);
      if (!ws) { warnings.push(`Sheet "${name}" not found — skipped.`); return []; }
      seen.add(name);
      return XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true, blankrows: false });
    };
    const setName = (s, first, last) => {
      if (!s.first && cleanName(first)) s.first = cleanName(first);
      if (!s.last && cleanName(last)) s.last = cleanName(last);
    };

    // 1. Students (main course-load grid)
    const st = rows("Students");
    if (st.length) {
      const header = st[0].map(str);
      const idx = (re) => header.findIndex((h) => re.test(h));
      const iC = idx(/cwid/i), iL = idx(/last/i), iF = idx(/first/i);
      const iG = idx(/gen\s*ed/i), i44 = idx(/lower\s*44/i), iT = idx(/transc/i), iN = idx(/note/i);
      const courseCols = header.map((h, i) => [courseCode(h), i]).filter(([c]) => c);
      for (const r of st.slice(1)) {
        const cwid = cwidOf(r[iC]);
        if (!cwid) { if (r.some((v) => str(v))) warnings.push(`Students: row without a valid CWID skipped (${cleanName(r[iF])} ${cleanName(r[iL])}).`); continue; }
        const s = get(cwid);
        s.first = cleanName(r[iF]); s.last = cleanName(r[iL]);
        for (const [code, i] of courseCols) { const v = courseValue(r[i]); if (v) s.courses[code] = v; }
        if (iG >= 0) s.genEd = reqValue(r[iG]);
        if (i44 >= 0) s.lower44 = reqValue(r[i44]);
        if (iT >= 0) s.transcripts = reqValue(r[iT]);
        if (iN >= 0) s.notes = str(r[iN]);
      }
    }

    // 2. Inactive list (no header row)
    for (const r of rows("Inactive")) {
      const cwid = cwidOf(r[0]);
      if (!cwid) continue;
      const s = get(cwid);
      setName(s, r[2], r[1]);
      s.status = "Inactive";
    }

    // 3. Completers, grouped under "Graduates Fall 2024" style headings
    const cur = currentSemesterIndex(now);
    let section = null;
    for (const r of rows("completers")) {
      const head = str(r[0]).match(/graduat\w*\s+(spring|summer|fall)\s+(\d{4})/i);
      if (head) {
        const season = head[1][0].toUpperCase() + head[1].slice(1).toLowerCase();
        section = { label: `${season} ${head[2]}`, idx: semesterIndex(season, head[2]) };
        continue;
      }
      const cwid = cwidOf(r[0]);
      if (!cwid || !section) continue;
      const s = get(cwid);
      setName(s, r[2], r[1]);
      s.gradTerm = section.label;
      const extra = str(r[3]);
      const em = emailsIn(extra);
      if (em.length) s.emails = [...new Set([...s.emails, ...em])];
      else if (extra) s.gradNote = extra;
      if (section.idx < cur) s.status = "Graduated";
      else {
        if (s.status !== "Inactive") s.status = "Active";
        s.gradStage = /submit/i.test(s.gradNote) ? "Application submitted" : "Candidate";
      }
    }

    // 4. Emails (matched by name — the sheet has no CWID)
    const byName = {};
    for (const s of Object.values(S)) (byName[nameKey(s.first, s.last)] = byName[nameKey(s.first, s.last)] || []).push(s);
    let unmatched = 0;
    for (const r of rows("Emails").slice(1)) {
      const em = emailsIn(r[2], r[3], r[4], r[5]);
      if (!em.length) continue;
      const hits = byName[nameKey(r[0], r[1])] || [];
      if (hits.length === 1) hits[0].emails = [...new Set([...hits[0].emails, ...em])];
      else unmatched++;
    }
    if (unmatched) warnings.push(`Emails: ${unmatched} row(s) could not be matched to exactly one student by name.`);

    // 5. Concentrations
    const ignoreConc = /^(alumni|current|graduate)$/i;
    for (const r of rows("Concentrations").slice(1)) {
      const cwid = cwidOf(r[0]);
      if (!cwid) continue;
      if (!S[cwid]) { warnings.push(`Concentrations: ${cleanName(r[2])} ${cleanName(r[1])} (${cwid}) is not on any roster — added as "Unverified" — please review.`); get(cwid).status = "Unverified"; }
      const s = S[cwid];
      setName(s, r[2], r[1]);
      const c = str(r[3]);
      if (c && !ignoreConc.test(c)) s.concentration = c;
      const o = str(r[4]);
      if (/alumni/i.test(o)) s.priorCollege = "Collin alumni";
      else if (/other/i.test(o)) s.priorCollege = "Other institution";
    }

    // 6. Almost There! — remaining core components (continuation rows have no CWID)
    let curCore = null;
    for (const r of rows("Almost There").slice(1)) {
      const cwid = cwidOf(r[0]);
      if (cwid) { curCore = get(cwid); setName(curCore, r[2], r[1]); curCore.core = []; }
      if (!curCore) continue;
      const component = str(r[3]);
      if (component) curCore.core.push({ component, hours: str(r[4]), status: str(r[5]) });
      const remark = str(r[6]);
      if (remark && !curCore.gradNote) curCore.gradNote = remark;
    }

    const students = Object.values(S);
    const sched = parseSchedules(findSheet(wb, "Semester schedules"), XLSX, now);
    warnings.push(...sched.notes);
    if (sched.sections.length) warnings.push(`Semester schedules: found ${sched.faculty.length} faculty and ${sched.sections.length} sections (${[...new Set(sched.sections.map((x) => x.term))].join(", ")}).`);
    return { students, warnings, sections: sched.sections, faculty: sched.faculty };
  }

  // ---------- Semester schedules sheet: faculty list + course sections ----------
  const BLOCKS = [
    [/^summer/i, "Sm", false], [/^fall\s*full/i, "F1", true], [/^fall\s*1/i, "F1", false], [/^fall\s*2/i, "F2", false],
    [/^spring\s*full/i, "S1", true], [/^spring\s*1/i, "S1", false], [/^spring\s*2/i, "S2", false],
  ];
  const SORD = { S1: 1, S2: 2, Sm: 3, F1: 4, F2: 5 };
  function termOrderNow(d) {
    const m = d.getMonth(), day = d.getDate();
    const s = m < 2 || (m === 2 && day < 10) ? "S1" : m < 5 ? "S2" : m < 7 ? "Sm" : m < 9 || (m === 9 && day < 15) ? "F1" : "F2";
    return d.getFullYear() * 10 + SORD[s];
  }
  function fciCourses(v) {
    const t = str(v);
    if (!t || /^all$/i.test(t)) return COURSES.map((c) => c.code);
    return t.split(/[,;\s]+/).filter(Boolean).map((x) => (x.length <= 2 ? `MHSM 33${x.padStart(2, "0")}` : `MHSM ${x}`)).filter((c) => COURSES.some((k) => k.code === c));
  }
  function parseSchedules(ws, XLSX, now = new Date()) {
    const out = { sections: [], faculty: [], notes: [] };
    if (!ws) return out;
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true, blankrows: true });
    let i = 0;
    // faculty block: after the header row containing "CWID", until a blank row
    const h = rows.findIndex((r) => r && r.some((v) => /^cwid$/i.test(str(v))));
    // the sheet's used range may start at column A or B; normalise so "CWID" is column 1
    const o = h >= 0 ? rows[h].findIndex((v) => /^cwid$/i.test(str(v))) - 1 : (ws["!ref"] || "A").startsWith("B") ? -1 : 0;
    if (h >= 0) {
      for (i = h + 1; i < rows.length; i++) {
        const r = rows[i] || [];
        if (!str(r[o + 1]) && !str(r[o + 2])) break;
        out.faculty.push({ cwid: cwidOf(r[o + 1]) || str(r[o + 1]), name: cleanName(r[o + 2]), emails: emailsIn(r[o + 3], r[o + 4]), courses: fciCourses(r[o + 5]) });
      }
    }
    const cur = termOrderNow(now);
    let prevOrder = null, block = null, lastCourse = null;
    for (; i < rows.length; i++) {
      const r = rows[i] || [];
      const b = str(r[o + 1]);
      const blk = BLOCKS.find(([re]) => re.test(b));
      if (blk && !str(r[o + 2])) {
        let [, season, full] = blk;
        // A "Fall 2" block straight after "Spring 1" is almost certainly Spring 2 (copied block label).
        if (season === "F2" && block && block.term.startsWith("S1")) { season = "S2"; out.notes.push(`Semester schedules: the "${b}" block after Spring 1 was treated as Spring 2 — check the Sections page.`); }
        let order;
        if (prevOrder === null) {
          const y = Math.floor(cur / 10);
          order = [y - 1, y, y + 1].map((yy) => yy * 10 + SORD[season]).sort((a, c) => Math.abs(a - cur) - Math.abs(c - cur))[0];
        } else {
          let y = Math.floor(prevOrder / 10);
          order = y * 10 + SORD[season];
          if (order < prevOrder) order += 10;
        }
        prevOrder = order;
        block = { term: `${season} ${String(Math.floor(order / 10)).slice(-2)}`, full };
        lastCourse = null;
        continue;
      }
      if (!block || /course listing/i.test(b)) continue;
      const title = str(r[o + 2]);
      const m = b.match(/^(MH[SM]{2})\s*(\d{4})(?:-(\S+))?/i);
      let course = m ? `MHSM ${m[2]}` : null;
      if (!course && title && lastCourse && lastCourse.title === title) course = lastCourse.course;
      if (!course) continue;
      lastCourse = { course, title };
      const enrolled = typeof r[o + 3] === "number" ? r[o + 3] : null;
      out.sections.push({
        id: Math.random().toString(36).slice(2) + Date.now().toString(36),
        term: block.term, full: block.full, course, section: m && m[3] ? m[3] : "",
        enrolled, cap: 25, instructor: cleanName(r[o + 6]), status: str(r[o + 7]), note: str(r[o + 8]),
      });
    }
    return out;
  }

  const api = { COURSES, parseWorkbook, parseSchedules, courseValue, reqValue, cleanName, emailsIn };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BascomImporter = api;
})(typeof window !== "undefined" ? window : globalThis);
