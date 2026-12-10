/* BASCOM Student CRM — front end (no build step). */
(function () {
  "use strict";

  const { COURSES, parseWorkbook } = window.BascomImporter;
  window.CRM = window.CRM || { routes: {}, hooks: {} };
  window.CRM.GRAD_STAGES = ["Candidate", "Application submitted", "Degree audit", "Core complete", "Cleared to graduate"];
  const CRM = window.CRM;
  // Admitted = accepted but no course has started yet; becomes Active automatically when the first course starts
  const STATUSES = ["Active", "Admitted", "Prospect", "Inactive", "Graduated", "Unverified"];
  const inProgram = (s) => s.status === "Active" || s.status === "Admitted"; // counts toward course demand and registration lists
  // lifecycle stages: each change is its own dated record in s.stages; Status follows the stage
  const STAGES = ["Inquiry", "Applied", "Transcript Evaluated", "Admitted", "Enrolled", "Persisting", "Graduated", "Placed/Promoted", "Stopped Out", "Withdrawn"];
  const STAGE_STATUS = { Inquiry: "Prospect", Applied: "Prospect", "Transcript Evaluated": "Prospect", Admitted: "Admitted", Enrolled: "Active", Persisting: "Active", Graduated: "Graduated", "Placed/Promoted": "Graduated", "Stopped Out": "Inactive", Withdrawn: "Inactive" };
  const currentStage = (s) => ((s.stages || []).at(-1) || {}).to || null;
  const stageForStatus = (status, cur) => (cur && STAGE_STATUS[cur] === status ? cur : { Prospect: "Inquiry", Admitted: "Admitted", Active: "Enrolled", Inactive: "Stopped Out", Graduated: "Graduated" }[status] || null);
  function addStage(s, to, source, note = "") {
    const from = currentStage(s);
    if (!to || to === from) return;
    const o = currentTermOrder(), term = ["Enrolled", "Persisting"].includes(to) ? `${o % 10 <= 2 ? "Spring" : o % 10 === 3 ? "Summer" : "Fall"} ${Math.floor(o / 10)}` : undefined;
    s.stages = [...(s.stages || []), { id: uid(), from, to, date: new Date().toISOString(), by: state.user, note, source, ...(term ? { term } : {}) }];
  }
  const statusLabel = (st) => (st === "Graduated" ? "Alumni" : st);
  const REQ_OPTIONS = ["", "Complete", "In progress", "Sent", "Needed"];
  // Transcripts: receipt and evaluation are separate. Only "Evaluated" means evaluation is complete.
  // "Complete" is a legacy value (it never said whether the transcript was evaluated) and shows as "Evaluation not confirmed".
  const TRANSCRIPT_STATUSES = [["", "Not recorded"], ["Needed", "Needed – not received"], ["Sent", "Sent – not yet received"], ["Received – evaluation pending", "Received – evaluation pending"], ["In progress", "Evaluation in progress"], ["Evaluated", "Evaluated"]];
  const transcriptLabel = (v) => (v === "Complete" ? "Evaluation not confirmed" : (TRANSCRIPT_STATUSES.find(([k]) => k === (v || "")) || [v, v])[1]);
  const transcriptEvaluated = (s) => s.transcripts === "Evaluated";
  const transcriptNeedsReview = (s) => s.transcripts === "Complete"; // legacy value: evaluation never confirmed
  // same rule as the server: a spreadsheet value that is the same or earlier never replaces the CRM's without a choice
  const T_RANK = { "": 0, Needed: 1, Sent: 2, "Received – evaluation pending": 3, Complete: 3, "In progress": 4, Evaluated: 5 };
  const transcriptConflict = (crm, sheet) => (crm || "") !== (sheet || "") && (crm || "") !== "" && (T_RANK[crm || ""] ?? 1) >= (T_RANK[sheet || ""] ?? 1);
  const transcriptOptionsHtml = (v) => `${TRANSCRIPT_STATUSES.map(([k, l]) => `<option value="${esc(k)}" ${(v || "") === k ? "selected" : ""}>${esc(l)}</option>`).join("")}${v === "Complete" ? `<option value="Complete" selected>Evaluation not confirmed (old “Complete”)</option>` : v && !TRANSCRIPT_STATUSES.some(([k]) => k === v) ? `<option selected>${esc(v)}</option>` : ""}`;
  function transcriptPill(v) {
    if (!v) return `<span class="pill none">—</span>`;
    return `<span class="pill ${v === "Evaluated" ? "ok" : v === "Needed" ? "bad" : "plan"}">${esc(transcriptLabel(v))}</span>`;
  }
  const ACTIVITY_TYPES = ["Note", "Email", "Call", "Meeting", "Advising", "Degree audit", "Registration"];
  const SEASON_ORDER = { S1: 1, S: 1, S2: 2, Sm: 3, F1: 4, F: 4, F2: 5 };
  const SEASON_NAME = { S1: "Spring 1", S2: "Spring 2", S: "Spring", Sm: "Summer", F1: "Fall 1", F2: "Fall 2", F: "Fall" };

  const state = {
    token: lsGet("bascom.token"),
    user: null,          // display name of the signed-in staff member
    me: null,            // { id, name, email, role }
    directory: [],       // [{ id, name }] active staff, for assigning follow-ups
    emailConfigured: false,
    db: { students: {} },
    pendingImport: null,
  };

  // ---------- utilities ----------
  function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
  function lsSet(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* ignore */ } }
  function ssGet(k, d) { try { return JSON.parse(sessionStorage.getItem(k)) ?? d; } catch { return d; } }
  function ssSet(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } }
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  // local calendar date (not UTC): after 6 PM Central the UTC date is already tomorrow
  const localIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const today = () => localIso(new Date());
  const fmtDate = (iso) => { if (!iso) return ""; const d = new Date(iso.length === 10 ? iso + "T12:00:00" : iso); return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }); };
  const fullName = (s) => `${s.first || ""} ${s.last || ""}`.trim() || "(no name)";
  const sortName = (s) => `${s.last || ""}, ${s.first || ""}`.toLowerCase();

  function toast(msg, isError) {
    const t = $("#toast");
    t.textContent = msg;
    t.className = "toast show" + (isError ? " error" : "");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (t.className = "toast"), isError ? 4500 : 2200);
  }

  // ---------- terms ----------
  function parseTerm(code) {
    const m = String(code || "").match(/^(S1|S2|S|Sm|F1|F2|F)\s+(\d{2})$/);
    return m ? { season: m[1], year: 2000 + Number(m[2]), order: (2000 + Number(m[2])) * 10 + SEASON_ORDER[m[1]] } : null;
  }
  function termLabel(code) { const t = parseTerm(code); return t ? `${SEASON_NAME[t.season]} ${t.year}` : code; }
  function currentTermOrder(d = new Date()) {
    const m = d.getMonth(), day = d.getDate(), y = d.getFullYear();
    let s;
    if (m < 2 || (m === 2 && day < 10)) s = "S1";
    else if (m < 5) s = "S2";
    else if (m < 7) s = "Sm";
    else if (m < 9 || (m === 9 && day < 15)) s = "F1";
    else s = "F2";
    return y * 10 + SEASON_ORDER[s];
  }
  function termOptions() {
    const y0 = new Date().getFullYear() - 1, out = [];
    for (let y = y0; y <= y0 + 3; y++) for (const s of ["S1", "S2", "Sm", "F1", "F2"]) out.push(`${s} ${String(y).slice(-2)}`);
    return out;
  }

  // ---------- student metrics ----------
  // First and last 8-week term a scheduled value covers (a full Fall/Spring semester spans two).
  function termSpan(v) {
    const t = parseTerm(v);
    if (!t) return null;
    if (t.season === "F") return [t.year * 10 + 4, t.year * 10 + 5];
    if (t.season === "S") return [t.year * 10 + 1, t.year * 10 + 2];
    return [t.order, t.order];
  }
  function courseState(v) {
    if (!v) return "";
    if (v === "COMPLETE") return "c";
    const sp = termSpan(v);
    if (sp && sp[1] < currentTermOrder()) return "late"; // term passed but not marked complete
    return "p";
  }
  const inProgress = (v) => { const sp = termSpan(v), cur = currentTermOrder(); return !!sp && sp[0] <= cur && cur <= sp[1]; };
  // MHSM 3335 is a full-semester course: Complete, Not complete, Fall YYYY or Spring YYYY only.
  const FULL_SEMESTER_COURSES = ["MHSM 3335"];
  function fullSemesterOptions() {
    const y0 = new Date().getFullYear() - 1, out = [];
    for (let y = y0; y <= y0 + 4; y++) out.push(`S ${String(y).slice(-2)}`, `F ${String(y).slice(-2)}`);
    return out;
  }
  // Older 8-week codes on a full-semester course show as that semester.
  const asFullSemester = (v) => { const t = parseTerm(v); return t && /^(F1|F2)$/.test(t.season) ? `F ${String(t.year).slice(-2)}` : t && /^(S1|S2)$/.test(t.season) ? `S ${String(t.year).slice(-2)}` : v; };
  // ---------- study plan → terms: a course on the student's study plan counts as planned for that term ----------
  const PLAN_SPAN = { "Spring 1": [1, 1], Spring: [1, 2], "Spring 2": [2, 2], Summer: [3, 3], "Fall 1": [4, 4], Fall: [4, 5], "Fall 2": [5, 5] };
  function planTerms(s) {
    const out = {};
    for (const r of s.studyPlan?.rows || []) {
      const code = r.rubric !== undefined ? `${String(r.rubric || "").trim().toUpperCase()} ${String(r.number || "").trim()}` : String(r.code || "").trim().toUpperCase();
      const sp = PLAN_SPAN[r.season];
      if (!sp || !r.year) continue;
      const y = Number(r.year);
      const t = { label: `${r.season} ${y}`, start: y * 10 + sp[0], end: y * 10 + sp[1] };
      if (!out[code] || t.start < out[code].start) out[code] = t;
    }
    return out;
  }
  function metrics(s) {
    let done = 0, planned = 0, late = 0, unplanned = 0, lastTerm = 0, fromPlan = 0;
    const pt = planTerms(s), cur = currentTermOrder();
    for (const c of COURSES) {
      const v = s.courses?.[c.code];
      const st = courseState(v);
      if (st === "c") done++;
      else if (st === "p") { planned++; lastTerm = Math.max(lastTerm, termSpan(v)?.[1] || 0); }
      else if (st === "late") late++;
      else if (pt[c.code] && pt[c.code].end >= cur) { planned++; fromPlan++; lastTerm = Math.max(lastTerm, pt[c.code].end); }
      else unplanned++;
    }
    const reqsMet = s.genEd === "Complete" && s.lower44 === "Complete";
    const ready = done === COURSES.length && reqsMet;
    let projected = "";
    if (ready) projected = "Ready";
    else if (unplanned === 0 && late === 0 && lastTerm) {
      const y = Math.floor(lastTerm / 10), so = lastTerm % 10;
      projected = `${so <= 2 ? "Spring" : so === 3 ? "Summer" : "Fall"} ${y}`;
    }
    const openTasks = (s.tasks || []).filter((t) => !t.done);
    const nextTask = openTasks.filter((t) => t.due).sort((a, b) => a.due.localeCompare(b.due))[0] || openTasks[0];
    const lastContact = (s.activity || []).map((a) => a.date).sort().pop() || "";
    return { done, planned, fromPlan, late, unplanned, pct: Math.round((done / COURSES.length) * 100), ready, reqsMet, projected, openTasks, nextTask, lastContact };
  }
  const students = () => Object.values(state.db.students || {});

  // ---------- API ----------
  async function api(path, opts = {}) {
    const res = await fetch("/api/" + path, {
      ...opts,
      headers: { "content-type": "application/json", ...(state.token ? { authorization: "Bearer " + state.token } : {}), ...(opts.headers || {}) },
    });
    const isJson = (res.headers.get("content-type") || "").includes("application/json");
    const body = await res.json().catch(() => ({}));
    if (res.status === 401 && !["login", "setup", "me/password"].includes(path)) {
      if (!isJson) throw new Error("Your Netlify login for this site expired. Reload the page (you'll stay signed in to the CRM) and try again.");
      logout(); throw new Error("Session expired — please sign in again.");
    }
    if (res.ok && state.token) markActive(); // saving or loading counts as activity
    if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
    // A "200" that isn't the CRM's own JSON (e.g. a Netlify sign-in page after that login expired) means nothing was saved
    if (!isJson) throw new Error("The CRM's server didn't answer, so nothing was saved. Your Netlify login for this site may have expired: reload the page and try again.");
    return body;
  }
  async function loadData() {
    state.db = await api("data");
    if (!state.db.students) state.db.students = {};
    state.base = structuredClone(state.db.students); // copies each record started from, for merging saves
  }
  const saveTimers = {};
  function saveStudent(s, { immediate = false, oldCwid } = {}) {
    state.db.students[s.cwid] = s;
    const key = oldCwid || s.cwid;
    clearTimeout(saveTimers[key]);
    const run = async () => {
      setSaveStatus("Saving…");
      try {
        state.base = state.base || {};
        const sent = structuredClone(s);
        const saved = await api("students/" + encodeURIComponent(key), { method: "PUT", body: JSON.stringify({ ...s, _base: state.base[key] || null }) });
        delete state.base[key]; state.base[saved.cwid] = sent; // next save sends only changes made after this one
        state.db.students[saved.cwid] = saved;
        setSaveStatus("All changes saved");
        updateBadge();
      } catch (e) { setSaveStatus("Not saved"); toast(e.message, true); }
    };
    if (immediate) return run();
    saveTimers[key] = setTimeout(run, 600);
  }
  function setSaveStatus(t) { const el = $("#saveStatus"); if (el) el.textContent = t; }

  // ---------- auth ----------
  const isAdmin = () => state.me?.role === "admin";
  function showPanel(id) {
    $("#app").classList.add("hidden");
    $("#login").classList.remove("hidden");
    ["loginForm", "setupForm", "pwForm"].forEach((f) => $("#" + f).classList.toggle("hidden", f !== id));
    $$(".err", $("#login")).forEach((e) => (e.textContent = ""));
  }
  async function showLogin() {
    try { const st = await api("status"); showPanel(st.setupNeeded ? "setupForm" : "loginForm"); }
    catch (e) { showPanel("loginForm"); $("#loginErr").textContent = e.message; }
  }
  function logout() { state.token = null; state.me = null; lsSet("bascom.token", null); lsSet("bascom.lastActive", null); state.db = { students: {} }; showLogin(); }
  function signedIn({ token, user, mustChangePassword }) {
    state.token = token; lsSet("bascom.token", token);
    state.me = user; state.user = user.name;
    if (mustChangePassword) { showPanel("pwForm"); $("#pwIntro").textContent = "Please choose your own password before continuing."; return; }
    boot();
  }
  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try { signedIn(await api("login", { method: "POST", body: JSON.stringify({ email: $("#loginEmail").value, password: $("#loginPw").value }) })); $("#loginPw").value = ""; }
    catch (err) { $("#loginErr").textContent = err.message; }
  });
  $("#setupForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if ($("#setupPw").value !== $("#setupPw2").value) { $("#setupErr").textContent = "Passwords don't match."; return; }
    try { signedIn(await api("setup", { method: "POST", body: JSON.stringify({ setupKey: $("#setupKey").value, name: $("#setupName").value, email: $("#setupEmail").value, password: $("#setupPw").value }) })); }
    catch (err) { $("#setupErr").textContent = err.message; }
  });
  $("#pwForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if ($("#pwNew").value !== $("#pwNew2").value) { $("#pwErr").textContent = "New passwords don't match."; return; }
    try {
      await api("me/password", { method: "POST", body: JSON.stringify({ current: $("#pwCur").value, next: $("#pwNew").value }) });
      $$("#pwForm input").forEach((i) => (i.value = ""));
      toast("Password updated"); boot();
    } catch (err) { $("#pwErr").textContent = err.message; }
  });
  $("#logout").addEventListener("click", logout);
  // Phone menu: the ☰ button opens and closes the tab list; picking a tab closes it.
  const topbar = document.querySelector(".topbar");
  $("#menuBtn").addEventListener("click", () => {
    const open = topbar.classList.toggle("menu-open");
    $("#menuBtn").setAttribute("aria-expanded", String(open));
  });
  window.addEventListener("hashchange", () => { topbar.classList.remove("menu-open"); $("#menuBtn").setAttribute("aria-expanded", "false"); });

  // ---------- automatic sign-out after 30 minutes without activity (shared office computers) ----------
  const IDLE_MS = 30 * 60 * 1000;
  let lastMark = 0, idleWarned = false;
  const markActive = () => { const now = Date.now(); if (now - lastMark > 15000) { lastMark = now; lsSet("bascom.lastActive", String(now)); } idleWarned = false; };
  // any activity on the page restarts the 30 minutes: clicks, typing, field changes, mouse, and scrolling inside any table or panel
  ["pointerdown", "keydown", "input", "change", "focusin", "wheel", "touchstart", "mousemove"].forEach((ev) => window.addEventListener(ev, () => { if (state.token) markActive(); }, { passive: true, capture: true }));
  document.addEventListener("scroll", () => { if (state.token) markActive(); }, { passive: true, capture: true });
  const idleFor = () => Date.now() - (Number(lsGet("bascom.lastActive")) || Date.now());
  function idleSignOut() {
    logout();
    setTimeout(() => { const e = $("#loginErr"); if (e) e.textContent = "You were signed out after 30 minutes without activity."; }, 400);
  }
  setInterval(() => {
    if (!state.token) return;
    const idle = idleFor();
    if (idle >= IDLE_MS) idleSignOut();
    else if (idle >= IDLE_MS - 60000 && !idleWarned) { idleWarned = true; toast("You'll be signed out in 1 minute because of inactivity. Move the mouse or press a key to stay signed in.", true); }
  }, 10000);

  async function boot() {
    if (!state.token) return showLogin();
    if (lsGet("bascom.lastActive") && idleFor() >= IDLE_MS) return idleSignOut();
    lastMark = 0; markActive();
    try {
      const me = await api("me");
      if (me.mustChangePassword) { state.me = me.user; showPanel("pwForm"); $("#pwIntro").textContent = "Please choose your own password before continuing."; return; }
      state.me = me.user; state.user = me.user.name; state.emailConfigured = me.emailConfigured;
      [state.directory] = await Promise.all([api("directory"), loadData()]);
    } catch (e) { if (state.token) toast(e.message, true); return; }
    $("#login").classList.add("hidden");
    $("#app").classList.remove("hidden");
    $("#whoName").textContent = state.user || "";
    $$("[data-admin]").forEach((el) => el.classList.toggle("hidden", !isAdmin()));
    updateBadge();
    render();
    checkReminders();
  }

  function updateBadge() {
    const n = students().reduce((acc, s) => acc + (s.tasks || []).filter((t) => (!t.done && t.due && t.due <= today()) || reminderDue(t)).length, 0);
    const b = $("#taskBadge");
    b.textContent = n; b.classList.toggle("hidden", !n);
    b.title = `${n} follow-up(s) due, overdue, or with a reminder due`;
  }

  // ---------- router ----------
  window.addEventListener("hashchange", render);
  function render() {
    const h = location.hash.replace(/^#\/?/, "");
    const [route, arg, sub] = h.split("/");
    const map = { "": "dash", students: "students", student: "students", courses: "planning", planning: "planning", graduation: "graduation", alumni: "alumni", instructors: "instructors", review: "reports", metrics: "reports", outcomes: "reports", "degree-audit": "requirements", "degree-plan": "requirements", "student-audit": "requirements", "outreach-settings": "emails", "mass-email": "emails", outreach: "emails", audit: "admin", requirements: "requirements", records: "students", emails: "emails", reports: "reports", tasks: "tasks", import: "import", admin: "admin", account: "account" };
    $$("#nav a").forEach((a) => a.classList.toggle("active", a.dataset.nav === map[route || ""]));
    const v = $("#view");
    window.scrollTo(0, 0);
    if (!route) return renderDashboard(v);
    if (route === "students") return renderStudents(v, arg ? decodeURIComponent(arg) : "");
    if (route === "student") return renderStudent(v, decodeURIComponent(arg || ""), sub || "");
    if (route === "courses") return renderCourses(v);
    if (route === "tasks") { if (arg === "alerts") { ssSet("bascom.fuFilter", { ...ssGet("bascom.fuFilter", { view: "open", q: "", mine: false }), view: "alerts" }); history.replaceState(null, "", "#/tasks"); } renderTasks(v); return checkReminders(); }
    if (route === "import") return renderImport(v);
    if (route === "alumni") return renderAlumniPage(v);
    if (CRM.routes[route]) return CRM.routes[route](v, arg ? decodeURIComponent(arg) : "");
    v.innerHTML = `<p class="empty">Page not found.</p>`;
  }

  // Shared helpers for list filters set from other pages
  function goStudents(filters) { ssSet("bascom.filters", { status: "Active", q: "", conc: "", req: "", course: "", list: null, ...filters }); location.hash = "#/students"; }
  window.__go = goStudents;

  // ---------- dashboard ----------
  function renderDashboard(v) {
    const all = students();
    const active = all.filter((s) => s.status === "Active");
    const M = new Map(active.map((s) => [s, metrics(s)]));
    const ready = active.filter((s) => M.get(s).ready);
    const nearly = active.filter((s) => { const m = M.get(s); return !m.ready && m.done >= 8; });
    const late = active.filter((s) => M.get(s).late > 0);
    const missingReq = active.filter((s) => s.genEd !== "Complete" || s.lower44 !== "Complete");
    const noTranscripts = active.filter((s) => !transcriptEvaluated(s));
    const unplanned = active.filter((s) => M.get(s).unplanned > 0);
    const gradTerms = {};
    all.filter((s) => s.gradTerm && s.status !== "Graduated" && s.status !== "Inactive").forEach((s) => (gradTerms[s.gradTerm] = (gradTerms[s.gradTerm] || 0) + 1));
    const graduated = all.filter((s) => s.status === "Graduated");

    const due = [];
    all.forEach((s) => (s.tasks || []).forEach((t) => { if (!t.done && t.due && t.due <= addDays(7)) due.push({ s, t }); }));
    due.sort((a, b) => a.t.due.localeCompare(b.t.due));

    const kpi = (val, label, f) => `<div class="panel kpi"><a href="javascript:void 0" data-go='${esc(JSON.stringify(f))}'><div class="v">${val}</div><div class="l">${label}</div></a></div>`;

    // course demand chart
    const demand = COURSES.map((c) => {
      let done = 0, planned = 0, need = 0;
      active.forEach((s) => { const st = courseState(s.courses?.[c.code]); if (st === "c") done++; else if (st === "p") planned++; else need++; });
      return { c, done, planned, need };
    });
    const maxN = active.length || 1;

    v.innerHTML = `
      <div class="page-head"><div><h1>Dashboard</h1><div class="muted">${active.length} active students · current term: ${esc(termLabel(currentTermCode()))}</div></div>
        <a class="btn primary" href="#/student/new">+ Add student</a></div>
      <div id="auditBox"></div>
      ${(() => {
        if (!isAdmin() || !all.length) return "";
        const last = state.db.lastBackup?.at;
        const days = last ? Math.floor((Date.now() - Date.parse(last)) / 86400000) : null;
        if (days !== null && days < 30) return "";
        return `<div class="panel backup-due" style="margin-bottom:16px"><div class="audit-row">
          <div><strong>💾 Time for a backup</strong> <div class="fine">${days === null ? "No full backup has been downloaded yet." : `The last full backup was downloaded ${days} days ago${state.db.lastBackup.by ? ` by ${esc(state.db.lastBackup.by)}` : ""}.`} Download an Excel copy once a month and keep it somewhere safe outside the CRM.</div></div>
          <div class="inline"><button class="btn primary sm" id="backupNow">Download backup (.xlsx)</button><button class="btn sm" id="backupSyl">Syllabus files (.zip)</button></div></div></div>`;
      })()}
      <div class="grid kpis">
        ${(() => { const d = CRM.metricDefs?.def("active"), r = CRM.metricDefs?.value("active"); return d ? kpi(r.value, `${esc(d.name)} students`, { status: (d.params.statuses || []).length === 1 ? d.params.statuses[0] : "" }) : kpi(active.length, "Active students", { status: "Active" }); })()}
        ${kpi(all.filter((s) => s.status === "Admitted").length, "Admitted, not started", { status: "Admitted" })}
        ${kpi(ready.length, "Ready to graduate (all 11 courses + Gen Ed + Lower 44)", { status: "Active", req: "ready" })}
        ${kpi(nearly.length, "Nearly done (8+ courses complete)", { status: "Active", req: "nearly" })}
        ${kpi(late.length, "Need course verification (past term not marked complete)", { status: "Active", req: "late" })}
        <div class="panel kpi"><a href="#/records"><div class="v">${active.filter((s) => (CRM.recordGaps?.(s) || []).length).length}</div><div class="l">Active records missing information →</div></a></div>
        <div class="panel kpi"><a href="#/degree-audit/entered"><div class="v">${active.filter((s) => s.degreeAudit?.stage === "entered").length}</div><div class="l">Degree audits ready for my review →</div></a></div>
        <div class="panel kpi"><a href="#/requirements/lower44"><div class="v">${active.filter((s) => s.lower44 !== "Complete").length}</div><div class="l">Lower 44 not complete →</div></a></div>
        <div class="panel kpi"><a href="#/requirements/core"><div class="v">${active.filter((s) => s.genEd !== "Complete").length}</div><div class="l">Core (Gen Ed) not complete →</div></a></div>
        ${kpi(noTranscripts.length, "Transcript evaluation not complete", { status: "Active", req: "transcripts" })}
        ${kpi(active.filter(transcriptNeedsReview).length, "Transcript reviews: evaluation not confirmed (old “Complete”) →", { status: "Active", req: "tlegacy" })}
        <div class="panel kpi"><a href="#/alumni"><div class="v">${graduated.length}</div><div class="l">Alumni →</div></a></div>
      </div>
      <div class="grid two">
        <div class="panel">
          <h2>Course progress — active students</h2>
          ${demand.map((d) => `<div class="hbar"><a href="javascript:void 0" data-go='${esc(JSON.stringify({ status: "Active", course: d.c.code }))}' title="${esc(d.c.title)} — show students who still need it">${d.c.code}</a>
            <div class="track" title="${d.done} complete · ${d.planned} scheduled · ${d.need} not yet scheduled">
              <span style="width:${(d.done / maxN) * 100}%;background:var(--ok)"></span>
              <span style="width:${(d.planned / maxN) * 100}%;background:#e3a21a"></span>
            </div><small class="muted num">${d.need} left</small></div>`).join("")}
          <div class="legend"><span><i style="background:var(--ok)"></i>Complete</span><span><i style="background:#e3a21a"></i>Scheduled</span><span><i style="background:#eef1f5"></i>Not yet scheduled (count at right)</span></div>
          <p class="fine">${unplanned.length} active students have at least one course with no term assigned.</p>
        </div>
        <div class="stack">
          <div class="panel">
            <h2>Follow-ups due this week</h2>
            ${(() => { const al = allTasks().filter(({ t }) => t.auto === "alert" && !t.done); if (!al.length) return ""; const by = {}; al.forEach(({ t }) => (by[t.alert] = (by[t.alert] || 0) + 1));
              return `<p id="dashAlerts"><a href="#/tasks/alerts" class="chip bad">⚑ ${al.length} open early alert${al.length > 1 ? "s" : ""}</a> <span class="fine">${Object.entries(by).map(([k, n]) => `${esc(ALERT_LABELS[k] || k)} ${n}`).join(" · ")}</span></p>`; })()}
            ${(() => { const r = allTasks().filter(({ t }) => reminderDue(t)); return r.length ? `<p><a href="#/tasks" class="chip bad">🔔 ${r.length} reminder${r.length > 1 ? "s" : ""} due now</a></p>` : ""; })()}
            ${due.length ? `<ul class="alert-list">${due.slice(0, 10).map(({ s, t }) => `<li><span><a href="#/student/${encodeURIComponent(s.cwid)}">${esc(fullName(s))}</a> — ${esc(t.text)}</span><span class="due ${t.due < today() ? "overdue" : ""}">${fmtDate(t.due)}</span></li>`).join("")}</ul>` : `<p class="muted">Nothing due. Create follow-ups on the <a href="#/tasks">Follow-ups</a> page or a student's page.</p>`}
            ${due.length > 10 ? `<p><a href="#/tasks">See all ${due.length} →</a></p>` : ""}
          </div>
          ${CRM.outreach?.dashboardHtml() || ""}
          <div class="panel" id="upGrads">${upcomingGradsHtml(all)}</div>
        </div>
      </div>
      <div class="grid two" id="dashCharts" style="margin-top:16px"></div>
      ${state.db.importRetired ? `<p class="fine">The spreadsheet was retired on ${fmtDate(state.db.importRetired.at)}. The CRM is the master copy.</p>` : state.db.lastImport ? `<p class="fine">Last import: ${fmtDate(state.db.lastImport.at)} by ${esc(state.db.lastImport.by)} (${state.db.lastImport.added} added, ${state.db.lastImport.updated} updated).</p>` : !all.length ? `<div class="panel"><h2>No students yet</h2><p>${state.db.importRetired ? `Add students with <a href="#/student/new">+ Add student</a>.` : `Go to <a href="#/import">Import / Export</a> and upload the BASCOM course-load workbook to load your roster.`}</p></div>` : ""}
    `;
    bindGo(v);
    bindUpcomingGrads(v);
    $("#backupNow", v)?.addEventListener("click", () => { exportXlsx(); toast("Backup downloaded. Also download the syllabus files, then keep both somewhere safe."); });
    $("#backupSyl", v)?.addEventListener("click", () => CRM.syllabusZip?.());
    CRM.audits?.dashboard($("#auditBox", v));
    CRM.reports?.dashboard($("#dashCharts", v));
    if (state.db.autoGraduated) { toast(`${state.db.autoGraduated} student(s) whose graduation semester ended were moved to Alumni`); delete state.db.autoGraduated; }
  }

  // ---------- Alumni (dashboard) ----------
  const isCollinEmail = (e) => /@collin\.edu$/i.test(e);
  const personalEmails = (s) => (s.emails || []).filter((e) => !isCollinEmail(e));
  function alumniHtml(all) {
    const alumni = all.filter((s) => s.status === "Graduated");
    const terms = [...new Set(alumni.map((s) => s.gradTerm || "Not recorded"))].sort((a, b) => gradTermSort(b) - gradTermSort(a));
    const f = ssGet("bascom.alumniTerm", "");
    const term = terms.includes(f) ? f : "";
    const q = (ssGet("bascom.alumniQ", "") || "").toLowerCase();
    const list = alumni.filter((s) => !term || (s.gradTerm || "Not recorded") === term)
      .filter((s) => !q || [fullName(s), s.cwid, s.concentration, ...(s.emails || [])].join(" ").toLowerCase().includes(q))
      .sort((a, b) => gradTermSort(b.gradTerm) - gradTermSort(a.gradTerm) || sortName(a).localeCompare(sortName(b)));
    const withPersonal = list.filter((s) => personalEmails(s).length).length;
    return `
      <div class="page-head" style="margin-bottom:10px"><div><h2 style="margin:0">Alumni</h2>
        <div class="fine">${alumni.length} graduates. Students move here automatically once their graduation semester ends.</div></div>
        <div class="inline">
          <select id="alTerm" style="width:auto"><option value="">All graduation semesters</option>${terms.map((t) => `<option ${term === t ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>
          <input type="search" id="alQ" placeholder="Search alumni…" value="${esc(ssGet("bascom.alumniQ", ""))}" style="width:200px">
          <a class="btn" href="#/emails/alumni">Alumni emails →</a>
        </div></div>
      <p class="fine">${list.length} shown · ${withPersonal} with a personal email on file</p>
      <div class="table-wrap" style="max-height:420px;overflow-y:auto"><table class="small-table">
        <thead><tr><th>Name</th><th>Graduated</th><th>Concentration</th><th>Personal email</th><th>Employer &amp; role</th></tr></thead>
        <tbody>${list.map((s) => `<tr><td><a href="#/student/${encodeURIComponent(s.cwid)}"><strong>${esc(s.last)}</strong>, ${esc(s.first)}</a></td>
          <td>${esc(s.gradTerm || "—")}</td><td>${esc(s.concentration || "")}</td>
          <td>${personalEmails(s).map((e) => `<a href="mailto:${esc(e)}">${esc(e)}</a>`).join("<br>") || `<span class="muted">none on file</span>`}</td>
          <td class="fine">${s.outcomes?.updatedAt ? `${esc([s.outcomes.jobTitle, s.outcomes.employer].filter(Boolean).join(", ") || "Updated")}<br><span class="muted">as of ${esc(fmtDate(s.outcomes.updatedAt))}</span>` : `<a href="#/student/${encodeURIComponent(s.cwid)}">Add outcome</a>`}</td></tr>`).join("") || `<tr><td colspan="5" class="empty">No alumni match.</td></tr>`}</tbody>
      </table></div>`;
  }
  function renderAlumniPage(v) {
    v.innerHTML = `<div class="page-head"><div><h1>Alumni</h1></div></div>
      <div class="panel" id="alumniBox">${alumniHtml(students())}</div>`;
    bindAlumni(v);
  }
  function bindAlumni(v) {
    const box = $("#alumniBox", v);
    if (!box) return;
    const redraw = () => { box.innerHTML = alumniHtml(students()); bindAlumni(v); };
    $("#alTerm", box).addEventListener("change", (e) => { ssSet("bascom.alumniTerm", e.target.value); redraw(); });
    $("#alQ", box).addEventListener("change", (e) => { ssSet("bascom.alumniQ", e.target.value); redraw(); });
  }

  // ---------- Upcoming Graduates (dashboard) ----------
  const COMPLETION = ["Not submitted", "Submitted", "Accepted"];
  const completionClass = (v) => (v === "Accepted" ? "sel-ok" : v === "Submitted" ? "sel-sub" : "sel-pending");
  const completion = (s) => s.completionSubmitted || (/submit/i.test(s.gradNote || "") ? "Submitted" : "Not submitted");
  // ---------- linked fields: change one, the other follows ----------
  // Program Completion ↔ Graduation stage; degree-audit hours → Lower 44; Core credits remaining ↔ Gen Ed/Core.
  const STAGE_COMPLETION = { "": "Not submitted", Candidate: "Not submitted", "Application submitted": "Submitted", "Degree audit": "Submitted", "Core complete": "Submitted", "Cleared to graduate": "Accepted" };
  function setCompletionDates(s) {
    const c = s.completionSubmitted;
    if (c === "Not submitted") { s.completionDate = ""; s.completionAcceptedDate = ""; }
    else if (c === "Submitted") { s.completionDate = s.completionDate || today(); s.completionAcceptedDate = ""; }
    else if (c === "Accepted") { s.completionDate = s.completionDate || today(); s.completionAcceptedDate = s.completionAcceptedDate || today(); }
  }
  function linkFields(s, key) {
    if (key === "completionSubmitted") {
      const c = s.completionSubmitted, st = s.gradStage || "";
      if (c === "Accepted") s.gradStage = "Cleared to graduate";
      else if (c === "Submitted" && ["", "Candidate", "Cleared to graduate"].includes(st)) s.gradStage = "Application submitted";
      else if (c === "Not submitted" && st && st !== "Candidate") s.gradStage = "Candidate";
      setCompletionDates(s);
    }
    if (key === "gradStage") { s.completionSubmitted = STAGE_COMPLETION[s.gradStage || ""] || completion(s); setCompletionDates(s); }
    // hours awarded = what was accepted at admission; it never changes the current "technical credits remaining" once that's entered
    if (key === "hoursAwarded") { const n = s.degreeAudit?.hoursAwarded; if (n !== "" && n != null && !techEntered(s)) s.lower44 = Number(n) >= 44 ? "Complete" : "In progress"; }
    if (key === "coreRemaining") { const v = s.capstone?.coreRemaining; if (v !== "" && v != null) { if (Number(v) === 0) s.genEd = "Complete"; else if (!s.genEd || s.genEd === "Complete") s.genEd = "In progress"; } }
    if (key === "techRemaining") {
      // the current number, updated as the student finishes courses; it never changes the hours awarded at admission
      const v = s.capstone?.techRemaining;
      if (v !== "" && v != null) { if (Number(v) === 0) s.lower44 = "Complete"; else if (!s.lower44 || s.lower44 === "Complete") s.lower44 = "In progress"; }
    }
    if (key === "lower44") { s.capstone = s.capstone || {}; if (s.lower44 === "Complete") s.capstone.techRemaining = "0"; else if (String(s.capstone.techRemaining) === "0") s.capstone.techRemaining = ""; }
    if (key === "genEd") { s.capstone = s.capstone || {}; if (s.genEd === "Complete") s.capstone.coreRemaining = "0"; else if (String(s.capstone.coreRemaining) === "0") s.capstone.coreRemaining = ""; }
  }
  // technical (Lower 44) credits remaining: from degree-audit hours when awarded, otherwise from Lower 44 status / what staff entered
  const hoursKnown = (s) => { const h = s.degreeAudit?.hoursAwarded; return h !== undefined && h !== null && h !== ""; };
  // current technical credits remaining: what staff last entered; until then 44 − hours awarded at admission; else from Lower 44 status
  const techEntered = (s) => s.capstone?.techRemaining !== undefined && s.capstone?.techRemaining !== null && s.capstone?.techRemaining !== "";
  const techRemaining = (s) => (techEntered(s) ? Number(s.capstone.techRemaining)
    : hoursKnown(s) ? Math.max(0, 44 - Number(s.degreeAudit.hoursAwarded)) : s.lower44 === "Complete" ? 0 : null);
  // "nothing scheduled ahead": one rule for the Students filter and the semester-audit banner (study plans count as scheduled)
  function nothingAhead(s) {
    const cur = currentTermOrder();
    return metrics(s).done < COURSES.length && !Object.values(s.courses || {}).some((v) => (termSpan(v)?.[1] || 0) >= cur) && !Object.values(planTerms(s)).some((t) => t.end >= cur);
  }
  const gradTermSort = (t) => { const m = String(t).match(/(Spring|Summer|Fall)\s+(\d{4})/i); return m ? Number(m[2]) * 10 + { spring: 1, summer: 2, fall: 3 }[m[1].toLowerCase()] : 99999; };
  // one definition everywhere: an expected graduate is an Active student with that graduation term
  const upcomingGrads = (all) => all.filter((s) => s.status === "Active" && s.gradTerm);
  const GRAD_YEARS = Array.from({ length: 11 }, (_, i) => 2026 + i); // 2026–2036
  const GRAD_SEASONS = ["Fall", "Spring"];
  const GRAD_TERM_OPTIONS = GRAD_YEARS.flatMap((y) => [`Spring ${y}`, `Fall ${y}`]);
  function defaultGradPick() {
    const d = new Date();
    const y = Math.min(2036, Math.max(2026, d.getFullYear()));
    return { season: d.getMonth() <= 4 ? "Spring" : "Fall", year: y };
  }
  function gradPick() {
    const f = ssGet("bascom.upGrads2", null) || { ...defaultGradPick(), pending: false };
    if (!GRAD_SEASONS.includes(f.season)) f.season = defaultGradPick().season;
    if (!GRAD_YEARS.includes(Number(f.year))) f.year = defaultGradPick().year;
    return f;
  }
  function upcomingGradsHtml(all) {
    const f = gradPick();
    const term = `${f.season} ${f.year}`;
    const group = upcomingGrads(all).filter((s) => s.gradTerm === term).sort((a, b) => sortName(a).localeCompare(sortName(b)));
    const done = group.filter((s) => completion(s) !== "Not submitted").length;
    const accepted = group.filter((s) => completion(s) === "Accepted").length;
    const rows = group.filter((s) => !f.pending || completion(s) === "Not submitted");
    return `
      <div class="page-head" style="margin-bottom:10px"><h2 style="margin:0">Upcoming Graduates</h2>
        <div class="inline">
          <select id="ugSeason" style="width:auto" aria-label="Semester">${GRAD_SEASONS.map((x) => `<option ${f.season === x ? "selected" : ""}>${x}</option>`).join("")}</select>
          <select id="ugYear" style="width:auto" aria-label="Year">${GRAD_YEARS.map((y) => `<option ${Number(f.year) === y ? "selected" : ""}>${y}</option>`).join("")}</select>
        </div></div>
      ${group.length ? `
        <label class="inline" style="align-items:center;font-weight:400;margin-bottom:8px"><input type="checkbox" id="ugPending" style="width:auto" ${f.pending ? "checked" : ""}> Only show students not yet submitted for Program Completion</label>
        <h3 style="margin-top:8px;display:flex;justify-content:space-between"><span>${esc(term)} · ${group.length} graduating</span><span class="${accepted === group.length ? "gap-ok" : ""}">${done} of ${group.length} submitted · ${accepted} accepted</span></h3>
        <div style="max-height:520px;overflow-y:auto">
          <ul class="alert-list">${rows.map((s) => `<li style="align-items:center"><a href="#/student/${encodeURIComponent(s.cwid)}">${esc(s.last)}, ${esc(s.first)}</a>
            <select data-completion="${esc(s.cwid)}" style="width:auto;padding:4px 8px;font-size:12.5px" class="${completionClass(completion(s))}" title="Program Completion">${COMPLETION.map((o) => `<option ${completion(s) === o ? "selected" : ""}>${o}</option>`).join("")}</select></li>`).join("") || `<li class="muted">Everyone graduating in ${esc(term)} has been submitted.</li>`}</ul>
        </div>` : `<p class="muted">No students are expected to graduate in ${esc(term)}.</p>`}
      <p class="fine" style="margin-top:8px">Students appear here once their <em>Expected grad term</em> is set on their page.</p>`;
  }
  function bindUpcomingGrads(v) {
    const box = $("#upGrads", v);
    if (!box) return;
    const redraw = () => { box.innerHTML = upcomingGradsHtml(students()); bindUpcomingGrads(v); };
    const f = gradPick();
    const save = () => { ssSet("bascom.upGrads2", f); redraw(); };
    $("#ugSeason", box)?.addEventListener("change", (e) => { f.season = e.target.value; save(); });
    $("#ugYear", box)?.addEventListener("change", (e) => { f.year = Number(e.target.value); save(); });
    $("#ugPending", box)?.addEventListener("change", (e) => { f.pending = e.target.checked; save(); });
    $$("[data-completion]", box).forEach((sel) => sel.addEventListener("change", async () => {
      const s = structuredClone(state.db.students[sel.dataset.completion]);
      s.completionSubmitted = sel.value; linkFields(s, "completionSubmitted");
      await saveStudent(s, { immediate: true });
      toast(`${fullName(s)}: Program Completion ${sel.value.toLowerCase()}`);
      redraw();
    }));
  }
  function bindGo(v) { $$("[data-go]", v).forEach((a) => a.addEventListener("click", () => goStudents(JSON.parse(a.dataset.go)))); }
  function addDays(n) { const d = new Date(); d.setDate(d.getDate() + n); return localIso(d); }
  function currentTermCode() { const o = currentTermOrder(); const s = { 1: "S1", 2: "S2", 3: "Sm", 4: "F1", 5: "F2" }[o % 10]; return `${s} ${String(Math.floor(o / 10)).slice(-2)}`; }

  // ---------- students list ----------
  const REQ_FILTERS = {
    "": "Any progress",
    ready: "Ready to graduate",
    nearly: "Nearly done (8+ courses)",
    late: "Needs course verification",
    unplanned: "Has unscheduled courses",
    reqs: "Missing Gen Ed / Lower 44",
    gened: "Missing Gen Ed",
    lower44: "Missing Lower 44",
    transcripts: "Transcript evaluation not complete",
    tlegacy: "Transcript review: evaluation not confirmed",
    tasks: "Has open follow-ups",
    nocontact: "No contact logged",
    noemail: "No email on file",
    noupcoming: "Nothing scheduled ahead",
  };
  function matchReq(s, m, req) {
    if (!req) return true;
    if (req.startsWith("grad:")) return s.gradTerm === req.slice(5);
    if (req.startsWith("done:")) { const [lo, hi] = req.slice(5).split("-").map(Number); return m.done >= lo && m.done <= hi; }
    switch (req) {
      case "ready": return m.ready;
      case "nearly": return !m.ready && m.done >= 8;
      case "late": return m.late > 0;
      case "unplanned": return m.unplanned > 0;
      case "reqs": return s.genEd !== "Complete" || s.lower44 !== "Complete";
      case "gened": return s.genEd !== "Complete";
      case "lower44": return s.lower44 !== "Complete";
      case "transcripts": return !transcriptEvaluated(s);
      case "tlegacy": return transcriptNeedsReview(s);
      case "tasks": return m.openTasks.length > 0;
      case "nocontact": return !m.lastContact;
      case "noemail": return !(s.emails || []).length;
      case "noupcoming": return nothingAhead(s);
    }
    return true;
  }
  function filteredStudents(f) {
    const q = (f.q || "").toLowerCase().trim();
    return students().map((s) => ({ s, m: metrics(s) })).filter(({ s, m }) => {
      if (f.status && s.status !== f.status) return false;
      if (f.conc && (s.concentration || "") !== f.conc) return false;
      if (f.course && s.courses?.[f.course] === "COMPLETE") return false;
      if (!matchReq(s, m, f.req)) return false;
      if (q && ![s.first, s.last, fullName(s), s.cwid, ...(s.emails || []), s.concentration, s.notes].join(" ").toLowerCase().includes(q)) return false;
      return true;
    });
  }
  function renderStudents(v) {
    const f = ssGet("bascom.filters", { status: "Active", q: "", conc: "", req: "", course: "" });
    const sort = ssGet("bascom.sort", { key: "name", dir: 1 });
    const concs = [...new Set(students().map((s) => s.concentration).filter(Boolean))].sort();
    // filters that duplicate other screens stay usable from links but aren't offered in the dropdown
    const HIDDEN_FILTERS = ["unplanned", "noupcoming", "reqs"];
    const reqOpts = Object.fromEntries(Object.entries(REQ_FILTERS).filter(([k]) => !HIDDEN_FILTERS.includes(k) || k === f.req));
    if (f.req && f.req.startsWith("grad:")) reqOpts[f.req] = "Graduating " + f.req.slice(5);
    if (f.req && f.req.startsWith("done:")) { const [lo, hi] = f.req.slice(5).split("-"); reqOpts[f.req] = lo === hi ? `${lo} of 11 courses done` : `${lo}–${hi} of 11 courses done`; }

    v.innerHTML = `
      <div class="page-head"><div><h1>Students</h1><div class="muted" id="countLine"></div></div>
        <div class="inline"><a class="btn" href="#/records">Complete the records</a><button class="btn" id="exportCsv">Export CSV</button><a class="btn primary" href="#/student/new">+ Add student</a></div></div>
      <div class="saved-lists" role="group" aria-label="Saved lists">${CRM.progress.LISTS.map((l) => { const term = f.list?.id === l.id ? f.list.term : CRM.progress.defaultTerm(l); const n = l.members(term).length;
        return `<button class="sl ${f.list?.id === l.id ? "on" : ""}" data-list="${l.id}" aria-pressed="${f.list?.id === l.id}"><span class="sl-name">${esc(l.name)}</span><span class="sl-term">${esc(CRM.progress.semLabel(term))}</span><span class="sl-n">${n}</span></button>`; }).join("")}</div>
      ${(() => { const l = f.list && CRM.progress.LISTS.find((x) => x.id === f.list.id); if (!l) return ""; return `<div class="panel sl-banner">
        <div class="page-head" style="margin:0"><div><h2 style="margin:0">${esc(l.name)}</h2></div>
          <div class="inline"><label class="fine">Term <select id="slTerm">${CRM.progress.termChoices(l).map((k) => `<option value="${k}" ${k === f.list.term ? "selected" : ""}>${esc(CRM.progress.semLabel(k))}</option>`).join("")}</select></label>
          <button class="btn sm" id="slClear">Show all students</button></div></div>
        <p class="fine" style="margin:6px 0 0">Who is included:</p><ul class="sl-criteria">${l.criteria(f.list.term).map((c) => `<li>${esc(c)}</li>`).join("")}${f.q ? `<li>Search: “${esc(f.q)}”</li>` : ""}</ul></div>`; })()}
      <div class="filters">
        <input type="search" id="fq" placeholder="Search name, CWID, email, notes…" value="${esc(f.q)}">
        <select id="fstatus" ${f.list ? "hidden" : ""}><option value="">All statuses</option>${STATUSES.map((s) => `<option value="${s}" ${f.status === s ? "selected" : ""}>${statusLabel(s)}</option>`).join("")}</select>
        <select id="fconc" ${f.list ? "hidden" : ""}><option value="">All concentrations</option>${concs.map((c) => `<option ${f.conc === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>
        <select id="freq" ${f.list ? "hidden" : ""}>${Object.entries(reqOpts).map(([k, l]) => `<option value="${esc(k)}" ${f.req === k ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>
        <select id="fcourse" ${f.list ? "hidden" : ""}><option value="">Any course</option>${COURSES.map((c) => `<option value="${c.code}" ${f.course === c.code ? "selected" : ""}>Still needs ${c.code}</option>`).join("")}</select>
      </div>
      ${f.req === "tlegacy" && !f.list ? `<div class="panel tr-review"><h2 style="margin:0 0 4px">Transcript review</h2>
        <p style="margin:0">These records say “Complete” from before the CRM separated receipt from evaluation, so nobody has confirmed the evaluation. Open each student, check the transcript evaluation, and under <strong>Degree requirements</strong> enter where you confirmed it in <strong>Transcript source</strong>, then choose <strong>Confirm evaluated</strong>. The student leaves this list.</p></div>` : ""}
      <div class="panel" style="padding:0"><div class="table-wrap"><table class="stu-table${f.list ? "" : " stu-full"}">
        <thead><tr>${f.list ? `<th class="sort" data-k="name">Student</th><th class="sort" data-k="cwid">CWID</th><th class="sort" data-k="status">Status</th>
          <th class="sort" data-k="start">Start term</th><th class="sort" data-k="proj">Grad term</th><th>Why included</th><th class="sort" data-k="next">Next follow-up</th>` : `
          <th class="sort" data-k="name">Student</th><th class="sort" data-k="cwid">CWID</th><th class="sort" data-k="status">Status</th>
          <th class="sort" data-k="conc">Concentration</th><th class="sort" data-k="pct">Courses</th><th>Course map</th>
          <th class="sort" data-k="genEd">Gen Ed</th><th class="sort" data-k="lower44">Lower 44</th><th class="sort" data-k="tr">Transcript status</th>
          <th class="sort" data-k="proj">Grad / projected</th><th class="sort" data-k="next">Next follow-up</th>`}
        </tr></thead><tbody id="rows"></tbody></table></div></div>`;

    const listDef = f.list && CRM.progress.LISTS.find((x) => x.id === f.list.id);
    const draw = () => {
      let list;
      if (listDef) {
        const q = (f.q || "").toLowerCase().trim();
        list = listDef.members(f.list.term).filter(({ s }) => !q || [fullName(s), s.cwid, ...(s.emails || [])].join(" ").toLowerCase().includes(q)).map((x) => ({ ...x, m: metrics(x.s) }));
      } else list = filteredStudents(f);
      const key = {
        name: ({ s }) => sortName(s), cwid: ({ s }) => s.cwid, status: ({ s }) => s.status, conc: ({ s }) => s.concentration || "~",
        pct: ({ m }) => m.done, genEd: ({ s }) => s.genEd || "~", lower44: ({ s }) => s.lower44 || "~", tr: ({ s }) => s.transcripts || "~",
        proj: ({ s, m }) => s.gradTerm || m.projected || "~", start: ({ s }) => s.startTerm || "~", next: ({ m }) => m.nextTask?.due || "9999",
      }[sort.key];
      list.sort((a, b) => { const x = key(a), y = key(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
      $("#countLine").textContent = listDef ? `${list.length} student${list.length === 1 ? "" : "s"} on “${listDef.name}” for ${CRM.progress.semLabel(f.list.term)}` : `${list.length} of ${students().length} students`;
      if (listDef) {
        $("#rows").innerHTML = list.length ? list.map(({ s, m, why, flag, link }) => `
        <tr class="click" data-cwid="${esc(s.cwid)}" data-sub="${link || ""}">
          <td><a href="#/student/${encodeURIComponent(s.cwid)}${link ? "/" + link : ""}"><strong>${esc(s.last)}</strong>, ${esc(s.first)}</a></td>
          <td class="muted">${esc(s.cwid)}</td>
          <td><span class="pill ${esc(s.status)}">${esc(statusLabel(s.status))}</span></td>
          <td>${esc(s.startTerm || "")}</td><td>${esc(s.gradTerm || "")}</td>
          <td class="${flag ? "why flag" : "why"}">${esc(why)}</td>
          <td class="nf">${m.nextTask ? `<span class="due ${m.nextTask.due && m.nextTask.due < today() ? "overdue" : ""}">${m.nextTask.due ? fmtDate(m.nextTask.due) : ""}</span> <span class="nf-t" title="${esc(m.nextTask.text)}">${esc(m.nextTask.text.slice(0, 40))}</span>` : ""}</td>
        </tr>`).join("") : `<tr><td colspan="7" class="empty">No students are on this list for ${esc(CRM.progress.semLabel(f.list.term))}.</td></tr>`;
        v._list = list; return;
      }
      $$("th.sort", v).forEach((th) => (th.textContent = th.textContent.replace(/ [▲▼]$/, "") + (th.dataset.k === sort.key ? (sort.dir > 0 ? " ▲" : " ▼") : "")));
      $("#rows").innerHTML = list.length ? list.map(({ s, m }) => `
        <tr class="click" data-cwid="${esc(s.cwid)}">
          <td><a href="#/student/${encodeURIComponent(s.cwid)}"><strong>${esc(s.last)}</strong>, ${esc(s.first)}</a></td>
          <td class="muted">${esc(s.cwid)}</td>
          <td><span class="pill ${esc(s.status)}">${esc(statusLabel(s.status))}</span></td>
          <td>${esc(s.concentration)}</td>
          <td><div class="prog"><div class="bar"><span style="width:${m.pct}%"></span></div><small>${m.done}/${COURSES.length}</small></div></td>
          <td><div class="dots">${COURSES.map((c) => { const st = courseState(s.courses?.[c.code]); return `<span class="dot ${st}" title="${c.code}: ${esc(s.courses?.[c.code] ? (st === "c" ? "Complete" : termLabel(s.courses[c.code]) + (st === "late" ? " — verify" : "")) : "Not scheduled")}"></span>`; }).join("")}</div></td>
          <td>${reqPill(s.genEd)}</td><td>${reqPill(s.lower44)}</td><td>${transcriptPill(s.transcripts)}</td>
          <td>${s.gradTerm ? esc(s.gradTerm) : m.projected ? `<span class="muted">${esc(m.projected)}</span>` : ""}</td>
          <td class="nf">${m.nextTask ? `<span class="due ${m.nextTask.due && m.nextTask.due < today() ? "overdue" : ""}">${m.nextTask.due ? fmtDate(m.nextTask.due) : ""}</span> <span class="nf-t" title="${esc(m.nextTask.text)}">${esc(m.nextTask.text.slice(0, 40))}</span>` : ""}</td>
        </tr>`).join("") : `<tr><td colspan="11" class="empty">No students match these filters.</td></tr>`;
      v._list = list;
    };
    draw();

    const upd = (k, val) => { f[k] = val; ssSet("bascom.filters", f); draw(); };
    $("#fq").addEventListener("input", (e) => upd("q", e.target.value));
    const setList = (val) => { f.list = val; ssSet("bascom.filters", f); renderStudents(v); };
    $$("[data-list]", v).forEach((b) => b.addEventListener("click", () => { const l = CRM.progress.LISTS.find((x) => x.id === b.dataset.list); setList(f.list?.id === l.id ? null : { id: l.id, term: CRM.progress.defaultTerm(l) }); }));
    $("#slTerm", v)?.addEventListener("change", (e) => setList({ ...f.list, term: Number(e.target.value) }));
    $("#slClear", v)?.addEventListener("click", () => setList(null));
    $("#fstatus").addEventListener("change", (e) => upd("status", e.target.value));
    $("#fconc").addEventListener("change", (e) => upd("conc", e.target.value));
    $("#freq").addEventListener("change", (e) => upd("req", e.target.value));
    $("#fcourse").addEventListener("change", (e) => upd("course", e.target.value));
    $$("th.sort", v).forEach((th) => th.addEventListener("click", () => { sort.dir = sort.key === th.dataset.k ? -sort.dir : 1; sort.key = th.dataset.k; ssSet("bascom.sort", sort); draw(); }));
    $("#rows").addEventListener("click", (e) => { const tr = e.target.closest("tr[data-cwid]"); if (tr && !e.target.closest("a")) location.hash = "#/student/" + encodeURIComponent(tr.dataset.cwid) + (tr.dataset.sub ? "/" + tr.dataset.sub : ""); });
    $("#exportCsv").addEventListener("click", () => exportCsv(v._list.map((x) => x.s)));
  }
  function reqPill(v) {
    if (!v) return `<span class="pill none">—</span>`;
    const cls = v === "Complete" ? "ok" : v === "Needed" ? "bad" : "plan";
    return `<span class="pill ${cls}">${esc(v)}</span>`;
  }

  // ---------- outstanding requirements (top of the student record) ----------
  // Rows come from three places: requirements saved on the record (s.reqs), the existing Transcripts
  // field (s.transcripts, so there is only one transcripts value), and unsaved "Not recorded" placeholders
  // for applicants and new students. Opening a record never saves anything.
  const REQ_CONFERRAL = "Associate degree conferral", REQ_CREDENTIAL = "Healthcare credential verification", REQ_TRANSCRIPT = "Transcript evaluation";
  const REQ_PRESETS = [REQ_CONFERRAL, REQ_CREDENTIAL];
  const REQ_STATUSES = ["Pending", "Verified", "Not needed"];
  const REQ_SOURCES = ["Registrar / degree audit", "Official transcript", "National Student Clearinghouse", "State licensing board lookup", "Credential evaluation service", "Student-provided copy"];
  const isNewStudent = (s) => s.status === "Prospect" || s.status === "Admitted" || (s.status === "Active" && !COURSES.some((c) => s.courses?.[c.code] === "COMPLETE"));
  const transcriptMeta = (s) => (s.reqs || []).find((r) => r.key === "transcripts");
  function ensureTranscriptMeta(s) { s.reqs = s.reqs || []; let m = transcriptMeta(s); if (!m) s.reqs.push((m = { id: uid(), key: "transcripts", name: REQ_TRANSCRIPT, verified: "", source: "" })); return m; }
  function reqRows(s) {
    const rows = (s.reqs || []).filter((r) => r.key !== "transcripts").map((r) => ({ ...r, kind: "saved" }));
    // transcripts are handled in Degree requirements further down the page, not repeated here
    if (isNewStudent(s)) for (const name of REQ_PRESETS) if (!rows.some((r) => r.name === name)) rows.push({ id: "ph:" + name, name, kind: "placeholder", status: "Not recorded", verified: "", source: "" });
    const order = { Pending: 0, "Not recorded": 1, Verified: 2, "Not needed": 3 };
    return rows.sort((a, b) => order[a.status] - order[b.status]);
  }
  const pendingReqs = (s) => reqRows(s).filter((r) => r.status === "Pending");
  const openTaskFor = (s, key) => (s.tasks || []).filter((t) => !t.done && t.reqId === key).sort((a, b) => (a.due || "9").localeCompare(b.due || "9"))[0];
  const taskLine = (t) => `${esc(t.text)} · ${esc(ownerName(t) || "unassigned")}${t.due ? ` · <span class="due ${t.due < today() ? "overdue" : ""}">due ${esc(fmtDate(t.due))}</span>` : ""}`;
  function reqsHtml(s, formFor) {
    const list = reqRows(s);
    const nP = list.filter((r) => r.status === "Pending").length, nU = list.filter((r) => r.status === "Not recorded").length;
    const next = metrics(s).nextTask;
    const cap = (x) => `<span class="rq-cap" aria-hidden="true">${x}</span>`;
    return `<div class="reqs" id="reqs">
      <div class="reqs-top">
        <span><span class="fine">Program status</span> <span class="pill ${esc(s.status)}">${esc(statusLabel(s.status))}</span></span>
        <span><span class="fine">Stage</span> <strong>${esc(currentStage(s) || "Not set")}</strong></span>
        <span><span class="fine">Intended start term</span> <strong>${esc(s.startTerm || "—")}</strong></span>
        <span id="reqSummary"><span class="fine">Outstanding requirements</span> ${nP ? `<span class="pill bad">${nP} pending</span>` : ""}${nU ? ` <span class="pill none">${nU} not recorded</span>` : ""}${!nP && !nU ? (list.length ? `<span class="pill ok">None pending</span>` : `<span class="muted">None recorded</span>`) : ""}</span>
        ${openAlerts(s).length ? `<span id="reqAlerts"><span class="fine">Early alerts</span> ${openAlerts(s).map((t) => `<span class="pill bad" title="${esc(t.text)}">⚑ ${esc(ALERT_LABELS[t.alert] || "Alert")}</span>`).join(" ")}</span>` : ""}
        <span><a href="#/student-audit/${encodeURIComponent(s.cwid)}" class="fine" id="openAudit">Open degree audit →</a></span>
        <span id="reqNext"><span class="fine">Next action</span> ${next ? taskLine(next) : `<span class="muted">none</span>`}</span>
      </div>
      ${list.length ? `<div class="rq-rows" role="table" aria-label="Outstanding requirements">
        <div class="rq-row rq-headrow" role="row"><span role="columnheader">Requirement</span><span role="columnheader">Status</span><span role="columnheader">Last verified</span><span role="columnheader">Source</span><span role="columnheader">Next action</span><span></span></div>
        ${list.map((r) => { const t = r.status === "Pending" ? openTaskFor(s, r.id) : null;
          const opts = [...(r.status === "Not recorded" ? ["Not recorded"] : []), ...(r.kind === "transcripts" ? ["Pending", "Verified"] : REQ_STATUSES)];
          return `<div class="rq-row ${r.status === "Pending" ? "is-pending" : r.status === "Not recorded" ? "is-unrecorded" : ""}" role="row" data-req="${esc(r.id)}" data-kind="${r.kind}" data-name="${esc(r.name)}">
          <strong role="cell">${esc(r.name)}${r.kind === "transcripts" ? ` <span class="fine">(Transcript status)</span>` : ""}</strong>
          <label role="cell">${cap("Status")}<span class="sr-only">Status of ${esc(r.name)}</span>${r.kind === "transcripts"
            ? `<select data-rk="tstatus">${transcriptOptionsHtml(s.transcripts)}</select><span class="fine">${r.status === "Verified" ? "Evaluation complete" : r.status === "Pending" ? "Evaluation pending" : ""}</span>${transcriptNeedsReview(s) ? `<span class="fine tr-hint">Needs review: confirm the source, then</span><button class="btn sm primary" data-rk="confirmEval">Confirm evaluated</button>` : ""}`
            : `<select data-rk="status">${opts.map((x) => `<option ${r.status === x ? "selected" : ""}>${x}</option>`).join("")}</select>`}</label>
          <label role="cell">${cap("Last verified")}<span class="sr-only">Last verified, ${esc(r.name)}</span>${r.kind === "placeholder" ? `<span class="muted fine">—</span>` : `<input type="date" data-rk="verified" value="${esc(r.verified || "")}">${!r.verified && r.status !== "Not recorded" ? `<span class="fine muted">date not recorded</span>` : ""}`}</label>
          <label role="cell">${cap("Source")}<span class="sr-only">Source, ${esc(r.name)}</span>${r.kind === "placeholder" ? `<span class="muted fine">—</span>` : `<input data-rk="source" list="reqSources" placeholder="Where was this checked?" value="${esc(r.source || "")}">`}</label>
          <span role="cell" class="rq-next">${cap("Next action")}${r.status !== "Pending" ? `<span class="muted fine">—</span>` : t ? `<span class="fine">Next: ${taskLine(t)}</span>` : `<a href="javascript:void 0" data-rk="next">+ Next step</a>`}</span>
          ${r.kind === "saved" ? `<a href="javascript:void 0" class="fine" data-rk="remove" aria-label="Remove ${esc(r.name)}">remove</a>` : `<span></span>`}
        </div>`; }).join("")}</div>` : ""}
      ${formFor ? `<div class="panel rq-form" id="rqForm"><h3 style="margin:0 0 8px">Next step for ${esc(formFor.name)}</h3>${newTaskFormHtml("rq", false)}<button class="btn sm" id="rqCancel">Cancel</button></div>` : ""}
      <div class="inline" style="margin-top:8px">
        <label class="grow"><span class="sr-only">New requirement</span><input id="reqName" list="reqPresets" placeholder="Add another requirement, e.g. Immunization records"></label>
        <button class="btn sm" id="reqAdd">+ Add requirement</button>
      </div>
      <datalist id="reqPresets">${REQ_PRESETS.filter((x) => !(s.reqs || []).some((r) => r.name === x)).map((x) => `<option value="${esc(x)}">`).join("")}</datalist>
      <datalist id="reqSources">${REQ_SOURCES.map((x) => `<option value="${esc(x)}">`).join("")}</datalist>
    </div>`;
  }
  function bindReqs(v, s, change, redraw) {
    const add = () => {
      const name = $("#reqName", v).value.trim();
      if (!name) return toast("Type or pick a requirement first.", true);
      if (/transcript/i.test(name)) return toast("Transcripts already have a row. Set its status there.", true);
      if (reqRows(s).some((r) => r.kind !== "placeholder" && r.name.toLowerCase() === name.toLowerCase())) return toast(`${name} is already listed.`, true);
      (s.reqs = s.reqs || []).push({ id: uid(), name, status: "Pending", verified: today(), source: "" });
      change(true, true);
    };
    $("#reqAdd", v)?.addEventListener("click", add);
    $("#reqName", v)?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } });
    // the saved entry behind a row (created on first edit for placeholders and the transcripts row)
    const entry = (row) => {
      s.reqs = s.reqs || [];
      if (row.dataset.kind === "saved") return s.reqs.find((x) => x.id === row.dataset.req);
      if (row.dataset.kind === "transcripts") return ensureTranscriptMeta(s);
      const r = { id: uid(), name: row.dataset.name, status: "Pending", verified: "", source: "" }; s.reqs.push(r); return r;
    };
    $$("[data-req]", v).forEach((row) => {
      $$("[data-rk]", row).forEach((el) => {
        const k = el.dataset.rk;
        if (k === "remove") return el.addEventListener("click", () => { if (!confirm(`Remove "${row.dataset.name}" from this student's requirements?`)) return; s.reqs = s.reqs.filter((x) => x.id !== row.dataset.req); change(true, true); });
        if (k === "confirmEval") return el.addEventListener("click", (e) => {
          e.preventDefault();
          const src = $("[data-rk=source]", row);
          if (!src.value.trim()) { toast("Enter where you confirmed the evaluation under Source first.", true); src.focus(); return; }
          const m = ensureTranscriptMeta(s); m.source = src.value.trim(); m.verified = today();
          s.transcripts = "Evaluated"; change(true, true); toast("Transcript evaluation confirmed");
        });
        if (k === "next") return el.addEventListener("click", () => {
          const key = row.dataset.kind === "saved" ? row.dataset.req : row.dataset.req; // "transcripts" for the transcripts row
          v._rqFormFor = { key, name: row.dataset.name }; redraw();
          const f = $("#rqForm", v); if (!f) return;
          $("#rqText", v).value = `Check: ${row.dataset.name}`; f.scrollIntoView({ block: "nearest" }); $("#rqText", v).focus();
        });
        el.addEventListener(k === "source" ? "input" : "change", () => {
          if (k === "status" && el.value === "Not recorded") return;
          const r = entry(row);
          if (k === "tstatus") { s.transcripts = el.value; r.verified = today(); }
          else if (k === "status") { r.status = el.value; r.verified = today(); } // changing the status counts as checking it today
          else r[k] = el.value;
          change(k !== "source", k !== "source");
        });
      });
    });
    $("#rqAdd", v)?.addEventListener("click", () => {
      const task = readNewTaskForm("rq"); if (!task) return;
      task.reqId = v._rqFormFor.key; (s.tasks = s.tasks || []).push(task); v._rqFormFor = null;
      change(true, true); toast("Next step saved as a follow-up");
    });
    $("#rqCancel", v)?.addEventListener("click", () => { v._rqFormFor = null; redraw(); });
  }

  const semFinal = (s) => { const m = String(s.gradTerm || "").match(/(Spring|Summer|Fall)\s+(\d{4})/i); if (!m) return false; const k = Number(m[2]) * 10 + { spring: 1, summer: 3, fall: 4 }[m[1].toLowerCase()]; return k <= CRM.progress.registrationSem(); };
  // ---------- student background: input variables (each optional, each with where the value came from) ----------
  const KIV_FIELDS = [
    { k: "degreeType", label: "Degree they came in with", type: "select", options: ["", "AAS", "AS", "AA", "AAT", "Bachelor's", "Master's", "Other"] },
    { k: "aasProgram", label: "AAS feeder program", type: "text", list: "kivAas", placeholder: "e.g. AAS Respiratory Care" },
    { k: "aasYear", label: "AAS conferred (year)", type: "number", placeholder: "e.g. 2019" },
    { k: "employment", label: "Employment status", type: "select", options: ["", "Full-time", "Part-time", "Not working"] },
    { k: "employer", label: "Current healthcare employer", type: "text" },
    { k: "role", label: "Current role", type: "text", placeholder: "e.g. Respiratory therapist" },
  ];
  const KIV_SOURCES = ["Student (intake form)", "Student (conversation)", "Transcript", "Degree audit", "Advisor", "Spreadsheet import"];
  const kivVal = (s, k) => s.kiv?.[k]?.value ?? "";
  // years since the AAS when the student entered BASCOM (start term year − AAS year)
  const yearsSinceAas = (s) => { const y = Number(kivVal(s, "aasYear")); const m = String(s.startTerm || "").match(/(\d{4})/); return y && m ? Math.max(0, Number(m[1]) - y) : null; };
  function kivHtml(s) {
    const aasOptions = [...new Set(students().map((x) => kivVal(x, "aasProgram")).filter(Boolean))].sort();
    const ys = yearsSinceAas(s);
    return `<h2>Student background</h2>
      <p class="fine" style="margin-top:0">Input variables for outcomes reporting. Every field is optional; note where each value came from.</p>
      <div class="kiv-rows">${KIV_FIELDS.map((f) => { const e = s.kiv?.[f.k] || {}; return `<div class="kiv-row" data-kiv="${f.k}">
        <label>${esc(f.label)}${f.type === "select" ? `<select data-kv>${f.options.map((o) => `<option value="${o}" ${(e.value || "") === o ? "selected" : ""}>${o || "—"}</option>`).join("")}</select>`
          : `<input data-kv type="${f.type}" ${f.type === "number" ? 'min="0"' : ""} ${f.list ? `list="${f.list}"` : ""} value="${esc(e.value ?? "")}" placeholder="${esc(f.placeholder || "")}">`}</label>
        <label class="fine">Source<input data-ks list="kivSources" value="${esc(e.source || "")}" placeholder="Where did this come from?"></label>
        <span class="fine muted">${e.at ? `${esc(fmtDate(e.at))}${e.by ? ` · ${esc(e.by)}` : ""}` : ""}${f.k === "aasYear" && ys !== null ? `<br><strong>${ys} year${ys === 1 ? "" : "s"} since AAS at entry</strong>` : ""}${f.k === "transferCredits" && s.degreeAudit?.hoursAwarded !== undefined && s.degreeAudit?.hoursAwarded !== "" ? `<br>Degree audit: ${esc(s.degreeAudit.hoursAwarded)} hours toward Lower 44` : ""}</span>
      </div>`; }).join("")}</div>
      <datalist id="kivSources">${KIV_SOURCES.map((x) => `<option value="${esc(x)}">`).join("")}</datalist>
      <datalist id="kivAas">${aasOptions.map((x) => `<option value="${esc(x)}">`).join("")}</datalist>`;
  }
  function bindKiv(v, s, change) {
    $$("[data-kiv]", v).forEach((row) => {
      const k = row.dataset.kiv, f = KIV_FIELDS.find((x) => x.k === k);
      const entry = () => (s.kiv = s.kiv || {}, s.kiv[k] = s.kiv[k] || {});
      $("[data-kv]", row).addEventListener("change", (e) => {
        const val = f.type === "number" ? (e.target.value === "" ? "" : Math.max(0, Number(e.target.value))) : e.target.value.trim();
        const en = entry(); en.value = val; en.at = today(); en.by = state.user;
        if (val === "" && !en.source) delete s.kiv[k];
        change(true, true);
      });
      $("[data-ks]", row).addEventListener("change", (e) => {
        const en = entry(); en.source = e.target.value.trim(); en.at = today(); en.by = state.user;
        if (!en.source && (en.value === "" || en.value == null)) delete s.kiv[k]; // both emptied: remove the field
        change(true, false);
      });
    });
  }

  // ---------- student detail ----------
  function renderStudent(v, cwid, tab = "") {
    if (v._rqCwid !== cwid) { v._rqFormFor = null; v._rqCwid = cwid; }
    const isNew = cwid === "new";
    const orig = state.db.students[cwid];
    if (!isNew && !orig) { v.innerHTML = `<p class="empty">Student not found. <a href="#/students">Back to students</a></p>`; return; }
    const s = isNew ? { cwid: "", first: "", last: "", emails: [], status: "Admitted", courses: {}, core: [], activity: [], tasks: [], createdAt: new Date().toISOString() } : structuredClone(orig);
    let savedCwid = isNew ? null : s.cwid;
    const terms = termOptions();

    const draw = () => {
      const m = metrics(s);
      v.innerHTML = `
        <p><a href="#/students">← Students</a></p>
        <div class="panel" style="margin-bottom:16px">
          <div class="student-head">
            <div class="ring" style="--p:${m.pct}"><div>${m.done}/${COURSES.length}</div></div>
            <div style="flex:1;min-width:220px">
              <h1>${isNew && !savedCwid ? "New student" : esc(fullName(s))}</h1>
              <div class="meta">
                <span>CWID ${esc(s.cwid || "—")}</span>
                <span class="pill ${esc(s.status)}">${esc(statusLabel(s.status))}</span>
                ${s.concentration ? `<span>${esc(s.concentration)}</span>` : ""}
                ${m.ready ? `<span class="pill ok">Ready to graduate</span>` : m.projected ? `<span>Projected finish: ${esc(m.projected)}</span>` : m.unplanned ? `<span>${m.unplanned} course(s) not scheduled</span>` : ""}
                ${m.late ? `<span class="pill bad">${m.late} course(s) need verification</span>` : ""}
              </div>
            </div>
            <div class="inline"><span class="fine" id="saveStatus">${savedCwid ? "All changes saved" : "Enter a CWID to save"}</span>
              ${savedCwid && isAdmin() && tab !== "progress" ? `<button class="btn sm danger" id="delStudent">Delete</button>` : ""}</div>
          </div>
          ${reqsHtml(s, v._rqFormFor)}
        </div>
        ${savedCwid ? `<div class="tabs" role="tablist">
          <a role="tab" href="#/student/${encodeURIComponent(s.cwid)}" class="${tab !== "progress" ? "active" : ""}" aria-selected="${tab !== "progress"}">Record</a>
          <a role="tab" href="#/student/${encodeURIComponent(s.cwid)}/progress" class="${tab === "progress" ? "active" : ""}" aria-selected="${tab === "progress"}">Progress${(() => { const r = CRM.progress.readiness(s); return !r.complete && r.open && (semFinal(s)) ? ` <span class="pill bad">${r.open}</span>` : ""; })()}</a>
        </div>` : ""}
        ${tab === "progress" && savedCwid ? CRM.progress.html(s) : `
        <div class="grid detail">
          <div class="stack">
            <div class="panel">
              <h2>Program courses</h2>
              <div class="course-grid">
                ${COURSES.map((c) => {
                  const full = FULL_SEMESTER_COURSES.includes(c.code);
                  const raw = s.courses?.[c.code] || "";
                  const val = full ? asFullSemester(raw) : raw;
                  const st = courseState(raw);
                  const opts = full ? fullSemesterOptions() : terms;
                  const known = val === "" || val === "COMPLETE" || opts.includes(val);
                  const status = st === "c" ? `<span class="cstat ok">✓ Complete</span>`
                    : st === "late" ? `<span class="cstat bad">Needs verification</span>`
                    : st === "p" && inProgress(raw) ? `<span class="cstat ip">In progress · ${esc(termLabel(val))}${CRM.progress.isRegVerified(s, c.code) ? " · registration verified" : ""}</span>`
                    : st === "p" && CRM.progress.isRegVerified(s, c.code) ? `<span class="cstat ok">Registration verified · ${esc(termLabel(val))}</span>`
                    : st === "p" ? `<span class="cstat sched">Scheduled · ${esc(termLabel(val))}</span>`
                    : planTerms(s)[c.code] ? `<span class="cstat sched">Planned · ${esc(planTerms(s)[c.code].label)} (study plan)</span>`
                    : `<span class="cstat none">Not complete</span>`;
                  return `<div class="course ${st} ${st === "p" && inProgress(raw) ? "ip" : ""}"><div class="code">${c.code}</div><div class="title">${esc(c.title)}</div>${status}
                    <select data-course="${c.code}" aria-label="${c.code} status">
                      <option value="">Not complete</option>
                      <option value="COMPLETE" ${val === "COMPLETE" ? "selected" : ""}>✓ Complete</option>
                      ${!known ? `<option value="${esc(raw)}" selected>${esc(termLabel(val))}</option>` : ""}
                      ${opts.map((t) => `<option value="${t}" ${val === t ? "selected" : ""}>${termLabel(t)}${(termSpan(t)[1] < currentTermOrder()) ? " (past)" : ""}</option>`).join("")}
                    </select>${st === "late" ? `<small class="err">Term has passed. Confirm the grade and mark it complete.</small>` : ""}
                    ${st === "c" ? (() => { const g = s.grades?.[c.code] || "", min = CRM.degreePlan?.plan().minGrade || "C", ok = CRM.degreePlan ? CRM.degreePlan.passes(g, min) : true;
                      return `<label class="inline fine cgrade">Grade <select data-grade="${c.code}" aria-label="${c.code} grade" style="width:auto;padding:2px 6px"><option value="">Not recorded</option>${(CRM.degreePlan?.GRADES || []).map((x) => `<option ${g === x ? "selected" : ""}>${x}</option>`).join("")}</select></label>${ok ? "" : `<small class="err">Below the minimum passing grade (${esc(min)}): doesn't count toward the degree.</small>`}`; })() : ""}</div>`; }).join("")}
              </div>
              ${(() => { const extra = (CRM.degreePlan?.plan().courses || []).filter((c) => !c.builtIn); if (!extra.length) return "";
                return `<h3 style="margin-top:14px">Other courses in the degree plan</h3><div class="course-grid" id="extraCourses">${extra.map((c) => { const raw = s.courses?.[c.code] || "", st = courseState(raw), g = s.grades?.[c.code] || "";
                  return `<div class="course ${st}"><div class="code">${esc(c.code)}</div><div class="title">${esc(c.title)}</div>
                    <select data-course="${esc(c.code)}" aria-label="${esc(c.code)} status"><option value="">Not complete</option><option value="COMPLETE" ${raw === "COMPLETE" ? "selected" : ""}>✓ Complete</option>
                    ${raw && raw !== "COMPLETE" && !terms.includes(raw) ? `<option value="${esc(raw)}" selected>${esc(termLabel(raw))}</option>` : ""}${terms.map((t) => `<option value="${t}" ${raw === t ? "selected" : ""}>${termLabel(t)}</option>`).join("")}</select>
                    ${st === "c" ? `<label class="inline fine cgrade">Grade <select data-grade="${esc(c.code)}" style="width:auto;padding:2px 6px"><option value="">Not recorded</option>${CRM.degreePlan.GRADES.map((x) => `<option ${g === x ? "selected" : ""}>${x}</option>`).join("")}</select></label>` : ""}</div>`; }).join("")}</div>`; })()}
            </div>

            <div class="panel">
              <h2>Degree requirements</h2>
              <div class="req-row">
                ${[["genEd", "Gen Ed / Core"], ["lower44", "Lower-division 44 hrs"], ["transcripts", "Transcript status"]].map(([k, l]) => k === "transcripts" ? `
                  <label>${l}<select data-field="transcripts">${transcriptOptionsHtml(s.transcripts)}</select><span class="fine">${transcriptEvaluated(s) ? "Evaluation complete" : s.transcripts ? "Evaluation pending" : ""}</span></label>` : `
                  <label>${l}<select data-field="${k}">${REQ_OPTIONS.map((o) => `<option value="${o}" ${s[k] === o ? "selected" : ""}>${o || "—"}</option>`).join("")}${s[k] && !REQ_OPTIONS.includes(s[k]) ? `<option selected>${esc(s[k])}</option>` : ""}</select></label>`).join("")}
              </div>
              ${(() => { const tr = techRemaining(s); return `<div class="req-row" style="margin-top:8px">
                <label>Core credits remaining<input type="number" min="0" max="60" id="coreRem" value="${esc(s.capstone?.coreRemaining ?? "")}" placeholder="${s.genEd === "Complete" ? "0" : ""}"><span class="fine">0 marks Gen Ed / Core Complete</span></label>
                <label>Technical credits remaining<input type="number" min="0" max="44" id="techRem" value="${tr === null ? "" : tr}" placeholder="${hoursKnown(s) ? esc(Math.max(0, 44 - Number(s.degreeAudit.hoursAwarded))) : ""}"><span class="fine">${hoursKnown(s) ? `${esc(s.degreeAudit.hoursAwarded)} of 44 hours awarded at admission (kept as recorded). Update this as they finish courses${techEntered(s) ? "" : `; until you do, it's 44 − ${esc(s.degreeAudit.hoursAwarded)}`}. 0 marks Lower 44 Complete.` : "0 marks Lower 44 Complete"}</span></label>
                <div></div>
              </div>`; })()}
              ${(() => { const m = transcriptMeta(s) || {}; return `<div class="req-row tr-detail" style="margin-top:8px">
                <label>Transcript last verified<input type="date" data-tm="verified" value="${esc(m.verified || "")}"></label>
                <label>Transcript source<input data-tm="source" list="reqSources" placeholder="Where was this checked?" value="${esc(m.source || "")}"></label>
                ${transcriptNeedsReview(s) ? `<div class="tr-confirm"><span class="fine">Old “Complete”: evaluation not confirmed. Enter the source, then</span><button class="btn sm primary" data-tm="confirmEval">Confirm evaluated</button></div>` : "<div></div>"}
              </div>`; })()}
              ${(() => { const da = s.degreeAudit || {}, st = da.stage || "", open = (s.tasks || []).find((t) => t.auto === "degreeAudit" && !t.done); return `
              <div class="req-row da-row" style="margin-top:12px">
                <label>Degree audit<select id="daStage">${DA_STAGES.map(([k, l]) => `<option value="${k}" ${st === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
                <label>Form submitted on<input type="date" id="daDate" value="${esc(da.submittedAt || "")}" ${st ? "" : "disabled"}></label>
                <label>Hours awarded toward Lower 44<input type="number" min="0" max="44" id="daHours" value="${esc(da.hoursAwarded ?? "")}" ${st === "reviewed" ? "" : "disabled title='Available once the audit is Reviewed'"}></label>
              </div>
              <p class="fine" style="margin-top:6px">${st === "submitted" ? `With the degree planners ${daysSince(da.submittedAt)} day${daysSince(da.submittedAt) === 1 ? "" : "s"}${open ? ` · weekly check next on <strong>${esc(fmtDate(open.due))}</strong>${open.checks ? ` (checked ${open.checks} time${open.checks === 1 ? "" : "s"} so far)` : ""}` : ""}`
                : st === "entered" ? `Auditors finished ${esc(fmtDate(da.enteredAt))}. Ready for you to review and award Lower 44 credit.`
                : st === "reviewed" ? `Reviewed ${esc(fmtDate(da.reviewedAt))}${da.hoursAwarded !== undefined && da.hoursAwarded !== "" ? ` · ${esc(da.hoursAwarded)} hours awarded` : ""}.`
                : "When the student submits the degree audit form, set it here. The CRM will remind you weekly to check whether the auditors finished."}</p>`; })()}
            </div>

            <div class="panel" id="xPlan"></div>

            <div class="panel">
              <div class="page-head" style="margin:0 0 10px"><h2 style="margin:0">Activity log</h2>${(s.activity || []).length ? `<button class="btn sm" id="actPdf">Download PDF</button>` : ""}</div>
              <div class="inline" style="margin-bottom:8px">
                <select id="actType">${ACTIVITY_TYPES.map((t) => `<option>${t}</option>`).join("")}</select>
                <input type="date" id="actDate" value="${today()}">
              </div>
              <textarea id="actText" placeholder="What happened? e.g. Emailed about transcript credit evaluation; advised to register for MHSM 4440 in Spring 2."></textarea>
              <p><button class="btn primary sm" id="addAct">Log activity</button></p>
              ${(s.activity || []).length ? `<ul class="timeline">${[...s.activity].sort((a, b) => (b.date || "").localeCompare(a.date || "")).map((a) => `
                <li><div><span class="type">${esc(a.type)}</span> <span class="when">· ${fmtDate(a.date)} · ${esc(a.by || "")}</span> <a href="javascript:void 0" class="fine" data-delact="${esc(a.id)}">remove</a></div><div class="txt">${esc(a.text)}</div></li>`).join("")}</ul>` : `<p class="muted">No activity logged yet.</p>`}
            </div>
          </div>

          <div class="stack">
            <div class="panel">
              <h2>Profile</h2>
              <div class="form-grid">
                <label>First name<input data-field="first" value="${esc(s.first)}"></label>
                <label>Last name<input data-field="last" value="${esc(s.last)}"></label>
                <label>CWID<input data-field="cwid" value="${esc(s.cwid)}" ${savedCwid ? "" : "autofocus"}></label>
                <label>Status<select data-field="status">${STATUSES.map((x) => `<option value="${x}" ${s.status === x ? "selected" : ""}>${statusLabel(x)}</option>`).join("")}</select></label>
                <label>Stage<select data-stage>${currentStage(s) ? "" : `<option value="" selected>— Not set</option>`}${STAGES.map((x) => `<option ${currentStage(s) === x ? "selected" : ""}>${x}</option>`).join("")}</select><span class="fine">Each change is logged with the date · <a href="#/student/${encodeURIComponent(s.cwid)}/progress">Stage history</a></span></label>
                <label>Concentration<input data-field="concentration" value="${esc(s.concentration)}" list="concList"></label>
                <label>Prior college<select data-field="priorCollege">${["", "Collin alumni", "Other institution"].map((x) => `<option value="${x}" ${s.priorCollege === x ? "selected" : ""}>${x || "—"}</option>`).join("")}</select></label>
                <label>Expected / actual grad term<select data-field="gradTerm"><option value="">—</option>${s.gradTerm && !GRAD_TERM_OPTIONS.includes(s.gradTerm) ? `<option selected>${esc(s.gradTerm)}</option>` : ""}${GRAD_TERM_OPTIONS.map((t) => `<option ${s.gradTerm === t ? "selected" : ""}>${t}</option>`).join("")}</select></label>
                <label>Graduation stage<select data-field="gradStage">${["", ...CRM.GRAD_STAGES].map((x) => `<option value="${x}" ${(s.gradStage || "") === x ? "selected" : ""}>${x || "—"}</option>`).join("")}</select></label>
                <label>Start term in BASCOM<select data-field="startTerm"><option value="">—</option>${s.startTerm && !(CRM.START_TERMS || []).includes(s.startTerm) ? `<option selected>${esc(s.startTerm)}</option>` : ""}${(CRM.START_TERMS || []).map((t) => `<option ${s.startTerm === t ? "selected" : ""}>${t}</option>`).join("")}</select></label>
                ${s.status === "Inactive" ? `<label>Reason inactive<select data-field="inactiveReason"><option value="">—</option>${(CRM.INACTIVE_REASONS || []).map((r) => `<option ${s.inactiveReason === r ? "selected" : ""}>${r}</option>`).join("")}</select></label>
                <label>Inactive since<input type="date" data-field="inactiveDate" value="${esc(s.inactiveDate || "")}"></label>` : ""}
                <label>Program Completion (graduation application)<select data-field="completionSubmitted">${COMPLETION.map((x) => `<option ${completion(s) === x ? "selected" : ""}>${x}</option>`).join("")}</select></label>
                ${completion(s) !== "Not submitted" ? `<label>Graduation application submitted on<input type="date" data-field="completionDate" value="${esc(s.completionDate || "")}"></label>` : ""}
                <label>Typical load (courses per 8-week term)<input type="number" min="1" max="4" data-field="typicalLoad" value="${esc(s.typicalLoad || "")}" placeholder="Program default: ${esc((CRM.planning?.settings?.().maxPerTerm) || 2)}"></label>
                <label>Phone<input data-field="phone" value="${esc(s.phone)}"></label>
              </div>
              <datalist id="concList">${[...new Set(students().map((x) => x.concentration).filter(Boolean))].sort().map((c) => `<option value="${esc(c)}">`).join("")}</datalist>
              <label style="margin-top:12px">Emails (one per line)<textarea data-field="emails" rows="2">${esc((s.emails || []).join("\n"))}</textarea></label>
              ${(() => { const cl = (s.emails || []).filter((e) => /@collin\.edu$/i.test(e)); return cl.length > 1 ? `<label>Collin email for outreach<select data-field="primaryEmail">${cl.map((e) => `<option ${(s.primaryEmail || cl[0]) === e ? "selected" : ""}>${esc(e)}</option>`).join("")}</select>${s.primaryEmail && cl.includes(s.primaryEmail) ? "" : `<span class="fine err">Two Collin addresses: choose the one outreach emails go to.</span>`}</label>` : ""; })()}
              <label class="inline" style="align-items:center;font-weight:400;margin-top:8px"><input type="checkbox" id="optOut" style="width:auto" ${s.outreachOptOut ? "checked" : ""}> Opted out of outreach emails${s.outreachOptOut ? ` <span class="fine">· ${esc(fmtDate(s.outreachOptOut.at))}, ${esc(s.outreachOptOut.by || "")}</span>` : ""}</label>
              ${(s.emails || []).length ? `<p><a class="btn sm" href="mailto:${esc(s.emails.join(","))}">Email student</a></p>` : ""}
              ${CRM.progress.dropNoteHtml(s)}
              <p class="fine">${s.updatedAt ? `Last updated ${fmtDate(s.updatedAt)}${s.updatedBy ? " by " + esc(s.updatedBy) : ""}` : ""}</p>
            </div>

            <div class="panel" id="xKiv">${kivHtml(s)}</div>
            ${savedCwid && CRM.campaigns ? CRM.campaigns.studentLogHtml(s) : ""}
            <div class="panel" id="xOutcomes"></div>
            <div class="panel">
              <h2>Follow-ups &amp; reminders</h2>
              <details ${(s.tasks || []).length ? "" : "open"}><summary class="btn sm" style="display:inline-block">+ New follow-up</summary><div style="margin-top:10px">${newTaskFormHtml("sf", false)}</div></details>
              <ul class="tasks" id="sfList" style="margin-top:10px">
                ${(s.tasks || []).sort((a, b) => (a.done - b.done) || (a.due || "9").localeCompare(b.due || "9")).map((t) => taskItemHtml(s, t, false)).join("") || `<li class="muted" style="border:0">No follow-ups.</li>`}
              </ul>
            </div>

            <div class="panel" id="xHistory"></div>
          </div>
        </div>`}`;
      bindReqs(v, s, change, () => { const y = window.scrollY; draw(); window.scrollTo(0, y); });
      if (tab !== "progress") { bindKiv(v, s, change); CRM.campaigns?.bindStudentLog(v, s, change); }
      if (tab === "progress" && savedCwid) return CRM.progress.bind(v, s, change);
      bind();
      CRM.hooks.studentPage?.(v, s, (immediate, redraw) => change(immediate, redraw), () => savedCwid);
      CRM.docs?.studyPlanPanel($("#xPlan", v), s, (immediate, redraw) => change(immediate, redraw));
      CRM.review?.outcomesPanel($("#xOutcomes", v), s, (immediate, redraw) => change(immediate, redraw));
    };

    const persist = (immediate) => {
      if (!s.cwid) { setSaveStatus("Enter a CWID to save"); return; }
      if (s.cwid !== savedCwid && state.db.students[s.cwid]) { setSaveStatus("Not saved"); toast(`CWID ${s.cwid} already belongs to ${fullName(state.db.students[s.cwid])}.`, true); return; }
      const oldCwid = savedCwid && savedCwid !== s.cwid ? savedCwid : undefined;
      if (oldCwid) delete state.db.students[oldCwid];
      const firstSave = !savedCwid;
      if (firstSave && isNew && inProgram(s)) addOnboardingTask(s);
      savedCwid = s.cwid;
      saveStudent(structuredClone(s), { immediate: immediate || firstSave || !!oldCwid, oldCwid });
      if (firstSave || oldCwid) history.replaceState(null, "", "#/student/" + encodeURIComponent(s.cwid));
    };
    const change = (immediate, redraw) => { persist(immediate); if (redraw) { const y = window.scrollY; draw(); window.scrollTo(0, y); } };

    // status change with its side effects (drop/return, new-student check-in); false if the drop was cancelled
    function changeStatus(to) {
      const prev = s.status;
      if (to === prev) return true;
      if (to === "Inactive" && prev !== "Inactive") { if (!CRM.progress.dropStudent(s)) return false; s.inactiveDate = today(); }
      if (prev === "Inactive" && to !== "Inactive") CRM.progress.markReturn(s);
      // becoming Admitted (or Active) from Prospect/Unverified starts the new-student check-in
      if (["Prospect", "Unverified"].includes(prev) && (to === "Admitted" || to === "Active") && savedCwid) { s.status = to; addOnboardingTask(s); }
      s.status = to;
      return true;
    }
    function bind() {
      $("[data-stage]", v)?.addEventListener("change", (e) => {
        const to = e.target.value; if (!to) return;
        const st = STAGE_STATUS[to];
        if (st !== s.status && !changeStatus(st)) { e.target.value = currentStage(s) || ""; return; }
        addStage(s, to, "staff");
        change(true, true); toast(`Stage: ${to}${st !== "Graduated" ? "" : ""} · logged`);
      });
      $$("[data-field]", v).forEach((el) => el.addEventListener(el.tagName === "SELECT" ? "change" : "input", () => {
        const k = el.dataset.field;
        if (k === "emails") s.emails = el.value.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
        else if (k === "cwid") { s.cwid = el.value.trim().toUpperCase(); return; }
        else if (k === "status") {
          const prev = s.status;
          if (!changeStatus(el.value)) { el.value = prev; return; }
          if (savedCwid) addStage(s, stageForStatus(s.status, currentStage(s)), "auto", `Status changed to ${statusLabel(s.status)}`);
        }
        else s[k] = el.value;
        if (k === "transcripts") ensureTranscriptMeta(s).verified = today(); // changing the status counts as checking it today
        if (["completionSubmitted", "gradStage", "genEd", "lower44"].includes(k)) linkFields(s, k);
        if (k === "inactiveReason") CRM.progress.setDropReason(s, el.value);
        change(false, el.tagName === "SELECT");
      }));
      $$("[data-grade]", v).forEach((el) => el.addEventListener("change", () => { s.grades = { ...(s.grades || {}) }; if (el.value) s.grades[el.dataset.grade] = el.value; else delete s.grades[el.dataset.grade]; change(false, true); }));
      $("#optOut", v)?.addEventListener("change", (e) => { if (e.target.checked) s.outreachOptOut = { at: today(), by: state.user }; else delete s.outreachOptOut; change(false, true); });
      $("#techRem", v)?.addEventListener("change", (e) => {
        s.capstone = s.capstone || {}; // blank goes back to 44 − hours awarded (when hours are on file)
        s.capstone.techRemaining = e.target.value === "" ? "" : String(Math.max(0, Math.min(44, Number(e.target.value))));
        linkFields(s, "techRemaining"); change(true, true);
      });
      $("#coreRem", v)?.addEventListener("change", (e) => {
        s.capstone = s.capstone || {};
        s.capstone.coreRemaining = e.target.value === "" ? "" : String(Math.max(0, Number(e.target.value)));
        linkFields(s, "coreRemaining"); change(true, true);
      });
      $$("[data-tm]", v).forEach((el) => {
        const k = el.dataset.tm;
        if (k === "confirmEval") return el.addEventListener("click", (e) => {
          e.preventDefault();
          const src = $("[data-tm=source]", v);
          if (!src.value.trim()) { toast("Enter where you confirmed the evaluation under Transcript source first.", true); src.focus(); return; }
          const m = ensureTranscriptMeta(s); m.source = src.value.trim(); m.verified = today();
          s.transcripts = "Evaluated"; change(true, true); toast("Transcript evaluation confirmed");
        });
        el.addEventListener(k === "source" ? "input" : "change", () => { ensureTranscriptMeta(s)[k] = el.value; change(k !== "source", false); });
      });
      const cw = $('[data-field="cwid"]', v);
      cw.addEventListener("change", () => change(true, true));
      $$("[data-course]", v).forEach((el) => el.addEventListener("change", () => {
        s.courses = s.courses || {};
        if (el.value) s.courses[el.dataset.course] = el.value; else delete s.courses[el.dataset.course];
        // once the course is on the card (scheduled or complete), its study-plan row is no longer needed
        if (el.value && s.studyPlan?.rows?.length) {
          const code = el.dataset.course, n0 = s.studyPlan.rows.length;
          s.studyPlan.rows = s.studyPlan.rows.filter((r) => (r.rubric !== undefined ? `${String(r.rubric || "").trim().toUpperCase()} ${String(r.number || "").trim()}` : String(r.code || "").trim().toUpperCase()) !== code);
          if (s.studyPlan.rows.length !== n0) toast(`${code} is on the course card now, so it was taken off the study plan`);
        }
        change(false, true);
      }));
      $("#daStage", v).addEventListener("change", (e) => {
        setDegreeAudit(s, e.target.value);
        if (e.target.value === "submitted") toast(`Weekly check scheduled for ${fmtDate((s.tasks || []).find((t) => t.auto === "degreeAudit" && !t.done)?.due)}`);
        change(true, true);
      });
      $("#daDate", v).addEventListener("change", (e) => {
        if (!e.target.value) return;
        s.degreeAudit.submittedAt = e.target.value;
        const open = (s.tasks || []).find((t) => t.auto === "degreeAudit" && !t.done);
        if (open && !open.checks) { open.due = [addDaysFrom(e.target.value, 7), today()].sort()[1]; open.reminder = { at: `${open.due}T09:00`, dismissed: false }; }
        change(true, true);
      });
      $("#daHours", v).addEventListener("change", (e) => {
        const n = e.target.value === "" ? "" : Math.max(0, Math.min(44, Number(e.target.value)));
        s.degreeAudit.hoursAwarded = n;
        linkFields(s, "hoursAwarded");
        if (n !== "") toast(techEntered(s) ? `${n} hours awarded at admission. Technical credits remaining stays at ${s.capstone.techRemaining} (update it separately).` : n >= 44 ? "44 hours awarded: Lower 44 marked Complete" : `${n} hours awarded: Lower 44 In progress, ${44 - n} technical credits remaining`);
        change(true, true);
      });
      $("#actPdf", v)?.addEventListener("click", () => CRM.docs.activityPdf(s));
      $("#addAct", v).addEventListener("click", () => {
        const text = $("#actText").value.trim();
        if (!text) return toast("Write something to log first.", true);
        (s.activity = s.activity || []).push({ id: uid(), type: $("#actType").value, date: $("#actDate").value || today(), text, by: state.user });
        change(true, true); toast("Activity logged");
      });
      $$("[data-delact]", v).forEach((el) => el.addEventListener("click", () => { if (!confirm("Remove this activity entry?")) return; s.activity = s.activity.filter((a) => a.id !== el.dataset.delact); change(true, true); }));
      $("#sfAdd", v).addEventListener("click", () => {
        if (!s.cwid) return toast("Enter a CWID first.", true);
        const task = readNewTaskForm("sf");
        if (!task) return;
        (s.tasks = s.tasks || []).push(task);
        change(true, true); toast("Follow-up created");
      });
      bindTaskItems($("#sfList", v), () => s, (changed) => change(!!changed, true));
      const del = $("#delStudent", v);
      if (del) del.addEventListener("click", async () => {
        if (!confirm(`Permanently delete ${fullName(s)} (${savedCwid}) and all their activity? Consider setting status to Inactive instead.`)) return;
        try { await api("students/" + encodeURIComponent(savedCwid), { method: "DELETE" }); delete state.db.students[savedCwid]; toast("Student deleted"); location.hash = "#/students"; }
        catch (e) { toast(e.message, true); }
      });
    }
    draw();
  }

  // ---------- courses ----------
  function renderCourses(v) {
    const active = students().filter(inProgram);
    const cur = currentTermOrder();
    const used = new Set();
    active.forEach((s) => Object.values(s.courses || {}).forEach((x) => { const t = parseTerm(x); if (t && t.order >= cur) used.add(x); }));
    const terms = [...used].sort((a, b) => parseTerm(a).order - parseTerm(b).order);
    const rows = COURSES.map((c) => {
      const r = { c, done: 0, late: 0, need: 0, by: {} };
      active.forEach((s) => {
        const val = s.courses?.[c.code], st = courseState(val);
        if (st === "c") r.done++; else if (st === "late") r.late++; else if (st === "p") r.by[val] = (r.by[val] || 0) + 1; else r.need++;
      });
      return r;
    });
    v.innerHTML = `
      <div class="page-head"><div><h1>Courses</h1><div class="muted">Seat demand from ${active.length} active and admitted students. Click a number to see the students.</div></div></div>
      <div class="panel" style="padding:0"><div class="table-wrap"><table>
        <thead><tr><th>Course</th><th class="num">Complete</th>${terms.map((t) => `<th class="num">${esc(termLabel(t))}</th>`).join("")}<th class="num">Verify</th><th class="num">Not scheduled</th></tr></thead>
        <tbody>${rows.map((r) => `<tr><td><strong>${r.c.code}</strong><div class="fine">${esc(r.c.title)}</div></td>
          <td class="num">${r.done}</td>
          ${terms.map((t) => `<td class="num">${r.by[t] ? `<a href="javascript:void 0" data-term="${t}" data-course="${r.c.code}">${r.by[t]}</a>` : `<span class="muted">0</span>`}</td>`).join("")}
          <td class="num">${r.late ? `<a href="javascript:void 0" data-go='${esc(JSON.stringify({ status: "Active", course: r.c.code, req: "late" }))}' class="err">${r.late}</a>` : "0"}</td>
          <td class="num"><a href="javascript:void 0" data-go='${esc(JSON.stringify({ status: "Active", course: r.c.code, req: "unplanned" }))}'>${r.need}</a></td></tr>`).join("")}</tbody>
      </table></div></div>
      <div class="panel" id="termList" style="margin-top:16px;display:none"></div>`;
    bindGo(v);
    $$("[data-term]", v).forEach((a) => a.addEventListener("click", () => {
      const list = active.filter((s) => s.courses?.[a.dataset.course] === a.dataset.term).sort((x, y) => sortName(x).localeCompare(sortName(y)));
      const box = $("#termList");
      box.style.display = "";
      box.innerHTML = `<h2>${a.dataset.course} — ${esc(termLabel(a.dataset.term))} (${list.length})</h2>
        <p><button class="btn sm" id="copyEmails">Copy emails</button></p>
        <ul class="alert-list">${list.map((s) => `<li><a href="#/student/${encodeURIComponent(s.cwid)}">${esc(s.last)}, ${esc(s.first)}</a><span class="muted">${esc((s.emails || [])[0] || "")}</span></li>`).join("")}</ul>`;
      $("#copyEmails").addEventListener("click", () => { navigator.clipboard.writeText(list.flatMap((s) => s.emails || []).join("; ")).then(() => toast("Emails copied")); });
      box.scrollIntoView({ behavior: "smooth" });
    }));
  }

  // ---------- degree audit tracking with a weekly check until the auditors finish ----------
  const DA_STAGES = [
    ["", "Form not submitted"],
    ["submitted", "Submitted to degree planners"],
    ["entered", "Completed by auditors: ready for my review"],
    ["reviewed", "Reviewed: Lower 44 credit awarded"],
  ];
  const daLabel = (st) => (DA_STAGES.find(([k]) => k === (st || "")) || DA_STAGES[0])[1];
  const addDaysFrom = (iso, n) => { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  const daysSince = (iso) => iso ? Math.max(0, Math.round((new Date(today() + "T12:00:00") - new Date(iso + "T12:00:00")) / 86400000)) : null;
  function tickOnboardingAudit(s) {
    for (const t of s.tasks || []) if (t.auto === "onboarding") for (const c of t.checklist || []) if (/degree audit/i.test(c.text) && !c.done) { c.done = true; c.by = state.user; c.at = new Date().toISOString(); }
  }
  function setDegreeAudit(s, stage, { date } = {}) {
    const da = (s.degreeAudit = s.degreeAudit || {});
    da.stage = stage;
    const d = date || today();
    if (stage === "submitted" && !da.submittedAt) da.submittedAt = d;
    if (stage === "entered" || stage === "reviewed") { da.submittedAt = da.submittedAt || ""; da.enteredAt = da.enteredAt || d; }
    if (stage === "reviewed") da.reviewedAt = da.reviewedAt || d;
    if (stage === "" || stage === "submitted") { delete da.enteredAt; delete da.reviewedAt; }
    const open = (s.tasks || []).find((t) => t.auto === "degreeAudit" && !t.done);
    if (stage === "submitted") {
      tickOnboardingAudit(s);
      if (!open) {
        const due = [addDaysFrom(da.submittedAt, 7), today()].sort()[1]; // a week after submission, or today if that's already past
        (s.tasks = s.tasks || []).push({
          id: uid(), auto: "degreeAudit", text: "Check whether the degree planners finished the degree audit", due, done: false, checks: 0,
          by: state.user, byId: state.me?.id, assignee: state.me?.id, createdAt: new Date().toISOString(),
          reminder: { at: `${due}T09:00`, dismissed: false },
          notes: [{ id: uid(), at: new Date().toISOString(), by: "CRM (automatic)", text: `Degree audit form submitted to degree planners on ${fmtDate(da.submittedAt)}. This check repeats weekly until the audit is marked completed.` }],
        });
      }
    } else {
      if (stage) tickOnboardingAudit(s);
      if (open) {
        open.done = true; open.doneAt = new Date().toISOString(); open.doneBy = state.user;
        (open.notes = open.notes || []).push({ id: uid(), at: new Date().toISOString(), by: state.user, text: stage ? "Auditors completed the degree audit. Weekly check stopped." : "Degree audit marked as not submitted. Weekly check stopped." });
      }
    }
    return s;
  }

  // ---------- new-student follow-up (created automatically when a student is added) ----------
  const ONBOARDING_DEFAULT = {
    enabled: true, days: 7, time: "09:00",
    title: "New student check-in",
    items: ["Degree audit form submitted to degree planners", "Acceptance letter emailed", "Transcripts received", "Registered for courses"],
  };
  const onboarding = () => ({ ...ONBOARDING_DEFAULT, ...(state.db.onboarding || {}) });
  function addOnboardingTask(s) {
    const o = onboarding();
    if (!o.enabled || (s.tasks || []).some((t) => t.auto === "onboarding")) return;
    const due = addDays(Number(o.days) || 7);
    (s.tasks = s.tasks || []).push({
      id: uid(), auto: "onboarding", text: o.title, due, done: false,
      by: state.user, byId: state.me?.id, assignee: state.me?.id, createdAt: new Date().toISOString(),
      reminder: { at: `${due}T${o.time || "09:00"}`, dismissed: false },
      checklist: (o.items || []).filter(Boolean).map((text) => ({ id: uid(), text, done: false })),
      notes: [{ id: uid(), at: new Date().toISOString(), by: "CRM (automatic)", text: `Created automatically when this student was added. Follow up in the CRM about: ${(o.items || []).join("; ")}.` }],
    });
    toast(`Added a "${o.title}" follow-up for ${fmtDate(due)}`);
  }

  // ---------- follow-ups: shared pieces ----------
  // A follow-up: { id, text, due, done, notes:[{id,text,at,by}], reminder:{at:"YYYY-MM-DDTHH:MM", dismissed} }
  const openTaskIds = new Set();
  const nowLocal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  const fmtDateTime = (v) => v ? new Date(v).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "";
  const reminderDue = (t) => !t.done && t.reminder?.at && !t.reminder.dismissed && t.reminder.at <= nowLocal();
  function allTasks() { const out = []; students().forEach((s) => (s.tasks || []).forEach((t) => out.push({ s, t }))); return out; }
  const taskOwner = (t) => t.assignee || t.byId || (state.directory.find((u) => u.name === t.by) || {}).id || null;
  const ownerName = (t) => (state.directory.find((u) => u.id === taskOwner(t)) || {}).name || (t.auto === "alert" ? "Unassigned" : t.by || "");
  const ALERT_LABELS = { earlyDrop: "Early drop", noReg: "Not registered", transcript: "Transcript waiting", noContact: "No contact" };
  const openAlerts = (s) => (s.tasks || []).filter((t) => t.auto === "alert" && !t.done);
  function defaultReminder(due) { return due ? `${due}T09:00` : ""; }

  function newTaskFormHtml(prefix, withStudent) {
    return `<div class="form-grid fu-form">
      ${withStudent ? `<label style="grid-column:1/-1">Student<input id="${prefix}Student" list="${prefix}StudentList" placeholder="Start typing a name or CWID…" autocomplete="off">
        <datalist id="${prefix}StudentList">${students().sort((a, b) => sortName(a).localeCompare(sortName(b))).map((s) => `<option value="${esc(`${s.last}, ${s.first} — ${s.cwid}`)}">`).join("")}</datalist></label>` : ""}
      <label style="grid-column:1/-1">Follow-up<input id="${prefix}Text" placeholder="e.g. Check Spring 2 registration for MHSM 4440"></label>
      <label>Due date<input type="date" id="${prefix}Due" value="${addDays(7)}"></label>
      <label>Reminder (optional)<input type="datetime-local" id="${prefix}Rem"></label>
      <label>Assigned to<select id="${prefix}Assignee">${state.directory.map((u) => `<option value="${esc(u.id)}" ${u.id === state.me?.id ? "selected" : ""}>${esc(u.name)}${u.id === state.me?.id ? " (me)" : ""}</option>`).join("")}</select></label>
      <label style="grid-column:1/-1">Note (optional)<textarea id="${prefix}Note" rows="2" placeholder="Context, what was discussed, what to check…"></textarea></label>
    </div>
    <p class="inline" style="align-items:center"><button class="btn primary sm" id="${prefix}Add">Create follow-up</button>
      <label class="inline" style="align-items:center;font-weight:400"><input type="checkbox" id="${prefix}RemDefault" style="width:auto"> Remind me at 9:00 AM on the due date</label></p>`;
  }
  function readNewTaskForm(prefix) {
    const text = $(`#${prefix}Text`).value.trim();
    if (!text) { toast("Describe the follow-up first.", true); return null; }
    const due = $(`#${prefix}Due`).value;
    let rem = $(`#${prefix}Rem`).value;
    if (!rem && $(`#${prefix}RemDefault`).checked) rem = defaultReminder(due);
    const note = $(`#${prefix}Note`).value.trim();
    return {
      id: uid(), text, due, done: false, by: state.user, byId: state.me?.id, assignee: $(`#${prefix}Assignee`)?.value || state.me?.id, createdAt: new Date().toISOString(),
      notes: note ? [{ id: uid(), text: note, at: new Date().toISOString(), by: state.user }] : [],
      reminder: rem ? { at: rem, dismissed: false } : null,
    };
  }

  function taskItemHtml(s, t, showStudent) {
    const open = openTaskIds.has(t.id);
    const notes = t.notes || [];
    const rd = reminderDue(t);
    const remChip = t.reminder?.at && !t.done
      ? `<span class="chip ${rd ? "bad" : t.reminder.dismissed ? "none" : "plan"}" title="Reminder">🔔 ${esc(fmtDateTime(t.reminder.at))}${t.reminder.dismissed ? " (dismissed)" : ""}</span>` : "";
    return `<li class="fu ${t.done ? "done" : ""} ${open ? "open" : ""}" data-cwid="${esc(s.cwid)}" data-id="${esc(t.id)}">
      <div class="fu-row">
        <input type="checkbox" data-act="done" ${t.done ? "checked" : ""} title="Mark done">
        ${t.auto === "alert" ? `<span class="chip bad" title="Created by an early-alert rule">⚑ ${esc(ALERT_LABELS[t.alert] || "Alert")}</span>` : ""}
        <span class="t">${esc(t.text)}${showStudent ? ` — <a href="#/student/${encodeURIComponent(s.cwid)}">${esc(fullName(s))}</a>` : ""}${ownerName(t) && taskOwner(t) !== state.me?.id ? ` <span class="fine">→ ${esc(ownerName(t))}</span>` : ""}</span>
        ${remChip}
        <span class="due ${!t.done && t.due && t.due < today() ? "overdue" : ""}">${t.due ? "Due " + fmtDate(t.due) : "No due date"}</span>
        ${t.checklist?.length ? `<span class="chip ${t.checklist.every((c) => c.done) ? "" : "plan"}" title="Checklist">☑ ${t.checklist.filter((c) => c.done).length}/${t.checklist.length}</span>` : ""}
        <button class="btn sm" data-act="toggle">${open ? "Close" : `Notes${notes.length ? ` (${notes.length})` : ""} & reminder`}</button>
      </div>
      ${t.resolution ? `<div class="fu-check fine"><strong>Resolution:</strong> ${esc(t.resolution.text)} <span class="muted">· ${esc(t.resolution.by || "")}, ${esc(fmtDate(t.resolution.at))}</span></div>` : ""}
      ${t.auto === "degreeAudit" && !t.done ? `<div class="fu-check"><button class="btn sm primary" data-act="da-done">✓ Auditors completed it</button><button class="btn sm" data-act="da-later">Not yet: check again next week</button>${t.checks ? `<span class="fine">Checked ${t.checks} time${t.checks === 1 ? "" : "s"}</span>` : ""}</div>` : ""}
      ${t.checklist?.length ? `<div class="fu-check">${t.checklist.map((c, ci) => `<label class="${c.done ? "done" : ""}"><input type="checkbox" data-act="check" data-ci="${ci}" ${c.done ? "checked" : ""}> ${esc(c.text)}${c.done && c.by ? ` <span class="fine">· ${esc(c.by)}, ${esc(fmtDate(c.at))}</span>` : ""}</label>`).join("")}</div>` : ""}
      ${open ? `<div class="fu-body">
        <div class="fu-cols">
          <div>
            <h3>Notes</h3>
            ${notes.length ? `<ul class="timeline">${[...notes].sort((a, b) => b.at.localeCompare(a.at)).map((n) => `<li><div class="when">${esc(fmtDateTime(n.at))} · ${esc(n.by || "")} <a href="javascript:void 0" class="fine" data-act="delnote" data-note="${esc(n.id)}">remove</a></div><div class="txt">${esc(n.text)}</div></li>`).join("")}</ul>` : `<p class="muted">No notes yet.</p>`}
            <textarea data-role="note" rows="2" placeholder="Add a note to this follow-up…"></textarea>
            <p><button class="btn primary sm" data-act="addnote">Add note</button></p>
          </div>
          <div>
            <h3>Reminder</h3>
            <div class="inline"><input type="datetime-local" data-role="rem" value="${esc(t.reminder?.at || "")}"><button class="btn sm" data-act="setrem">${t.reminder?.at ? "Update" : "Set reminder"}</button></div>
            <div class="inline" style="margin-top:8px">
              <button class="btn sm" data-act="quick" data-days="1">Tomorrow 9 AM</button>
              <button class="btn sm" data-act="quick" data-days="7">In 1 week</button>
              ${t.due ? `<button class="btn sm" data-act="quick" data-due="1">On due date</button>` : ""}
            </div>
            ${t.reminder?.at ? `<div class="inline" style="margin-top:8px"><button class="btn sm" data-act="ics">📅 Add to Outlook / calendar</button><button class="btn sm danger" data-act="clearrem">Remove reminder</button></div>` : ""}
            <h3 style="margin-top:14px">Details</h3>
            <div class="inline"><input data-role="text" class="grow" value="${esc(t.text)}"><input type="date" data-role="due" value="${esc(t.due || "")}"><button class="btn sm" data-act="save">Save</button></div>
            <label style="max-width:260px">Assigned to<select data-role="assignee">${state.directory.map((u) => `<option value="${esc(u.id)}" ${u.id === taskOwner(t) ? "selected" : ""}>${esc(u.name)}</option>`).join("")}${taskOwner(t) && !state.directory.some((u) => u.id === taskOwner(t)) ? `<option selected value="${esc(taskOwner(t))}">${esc(t.by || "former user")}</option>` : ""}</select></label>
            <p class="fine">Created ${esc(fmtDate(t.createdAt))}${t.by ? " by " + esc(t.by) : ""}${t.doneAt ? ` · done ${esc(fmtDate(t.doneAt))}` : ""} · <a href="javascript:void 0" class="err" data-act="delete">Delete follow-up</a></p>
          </div>
        </div>
      </div>` : ""}
    </li>`;
  }

  // Event handling for follow-up items. getStudent(cwid) returns the object to mutate;
  // commit(student) persists it and re-renders.
  function bindTaskItems(container, getStudent, commit) {
    container.addEventListener("click", onAct);
    container.addEventListener("change", (e) => { if (e.target.dataset.act === "done" || e.target.dataset.act === "check") onAct(e); });
    function onAct(e) {
      const el = e.target.closest("[data-act]");
      if (!el || ((el.dataset.act === "done" || el.dataset.act === "check") && e.type === "click")) return;
      const li = el.closest("li.fu");
      if (!li) return;
      const s = getStudent(li.dataset.cwid);
      const t = (s.tasks || []).find((x) => x.id === li.dataset.id);
      if (!t) return;
      const val = (role) => $(`[data-role="${role}"]`, li)?.value ?? "";
      switch (el.dataset.act) {
        case "toggle": openTaskIds.has(t.id) ? openTaskIds.delete(t.id) : openTaskIds.add(t.id); return commit(null);
        case "da-done": setDegreeAudit(s, "entered"); toast(`${fullName(s)}: degree audit ready for your review`); break;
        case "da-later": {
          const next = addDays(7);
          t.due = next; t.reminder = { at: `${next}T09:00`, dismissed: false }; t.checks = (t.checks || 0) + 1;
          (t.notes = t.notes || []).push({ id: uid(), at: new Date().toISOString(), by: state.user, text: `Checked ${fmtDate(today())}: degree audit not completed yet. Next check ${fmtDate(next)}.` });
          toast(`Next check: ${fmtDate(next)}`);
          break;
        }
        case "check": {
          const c = t.checklist[+el.dataset.ci];
          if (el.checked && /degree audit/i.test(c.text) && !s.degreeAudit?.stage) { setDegreeAudit(s, "submitted"); toast("Degree audit marked submitted. Weekly check scheduled."); }
          c.done = el.checked; c.by = el.checked ? state.user : null; c.at = el.checked ? new Date().toISOString() : null;
          if (el.checked && /transcripts? received/i.test(c.text) && ["", "Needed", "Sent"].includes(s.transcripts || "")) {
            s.transcripts = "Received – evaluation pending";
            const m = ensureTranscriptMeta(s); m.verified = today(); m.source = m.source || "New student check-in";
            toast("Transcript status set to “Received – evaluation pending”");
          }
          if (t.checklist.every((x) => x.done) && !t.done) { t.done = true; t.doneAt = new Date().toISOString(); t.doneBy = state.user; toast(`All items checked: "${t.text}" completed`); }
          else if (!el.checked && t.done) { t.done = false; t.doneAt = null; t.doneBy = null; }
          break;
        }
        case "done": if (t.auto === "degreeAudit" && el.checked) { setDegreeAudit(s, "entered"); break; }
          if (t.auto === "alert") {
            if (el.checked) {
              const note = (prompt(`Resolution note for "${t.text}" (${fullName(s)}): what was done or found?`) || "").trim();
              if (!note) { el.checked = false; return toast("A resolution note is required to close an early alert.", true); }
              t.resolution = { text: note, by: state.user, at: new Date().toISOString() };
              (t.notes = t.notes || []).push({ id: uid(), at: t.resolution.at, by: state.user, text: `Resolved: ${note}` });
            } else { (t.notes = t.notes || []).push({ id: uid(), at: new Date().toISOString(), by: state.user, text: "Reopened" }); delete t.resolution; }
          }
          t.done = el.checked; t.doneAt = el.checked ? new Date().toISOString() : null; t.doneBy = el.checked ? state.user : null; break;
        case "addnote": { const txt = val("note").trim(); if (!txt) return toast("Write a note first.", true); (t.notes = t.notes || []).push({ id: uid(), text: txt, at: new Date().toISOString(), by: state.user }); toast("Note added"); break; }
        case "delnote": if (!confirm("Remove this note?")) return; t.notes = (t.notes || []).filter((n) => n.id !== el.dataset.note); break;
        case "setrem": { const at = val("rem"); if (!at) return toast("Pick a date and time.", true); t.reminder = { at, dismissed: false }; toast("Reminder set for " + fmtDateTime(at)); break; }
        case "quick": {
          const at = el.dataset.due ? defaultReminder(t.due) : `${addDays(+el.dataset.days)}T09:00`;
          t.reminder = { at, dismissed: false }; toast("Reminder set for " + fmtDateTime(at)); break;
        }
        case "clearrem": t.reminder = null; break;
        case "ics": return downloadIcs(s, t);
        case "save": { const txt = val("text").trim(); if (!txt) return toast("Follow-up text can't be empty.", true); t.text = txt; t.due = val("due"); if (val("assignee")) t.assignee = val("assignee"); toast("Saved"); break; }
        case "delete": if (t.auto === "alert") return toast("Early alerts can't be deleted. Close it with a resolution note instead.", true);
          if (!confirm("Delete this follow-up and its notes?")) return; s.tasks = s.tasks.filter((x) => x.id !== t.id); openTaskIds.delete(t.id); break;
        case "snooze": t.reminder = { at: `${addDays(1)}T09:00`, dismissed: false }; toast("Snoozed until tomorrow 9 AM"); break;
        case "dismiss": t.reminder = { ...t.reminder, dismissed: true }; break;
        default: return;
      }
      commit(s);
    }
  }

  function downloadIcs(s, t) {
    const at = t.reminder?.at;
    if (!at) return;
    const stamp = (d) => d.replace(/[-:]/g, "").slice(0, 13) + "00";
    const icsEsc = (x) => String(x || "").replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
    const notes = (t.notes || []).map((n) => `- ${n.text}`).join("\n");
    const desc = `BASCOM follow-up for ${fullName(s)} (CWID ${s.cwid})\n${t.text}${t.due ? `\nDue: ${t.due}` : ""}${notes ? `\n\nNotes:\n${notes}` : ""}\n\n${location.origin}/#/student/${encodeURIComponent(s.cwid)}`;
    const lines = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//BASCOM CRM//EN", "BEGIN:VEVENT",
      `UID:${t.id}@bascom-crm`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`,
      `DTSTART:${stamp(at)}`, "DURATION:PT15M",
      `SUMMARY:${icsEsc(`Follow up: ${fullName(s)} — ${t.text}`)}`,
      `DESCRIPTION:${icsEsc(desc)}`,
      "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:PT0M", `DESCRIPTION:${icsEsc("Follow up: " + fullName(s))}`, "END:VALARM",
      "END:VEVENT", "END:VCALENDAR",
    ];
    download(new Blob([lines.join("\r\n")], { type: "text/calendar" }), `follow-up-${s.last || s.cwid}-${at.slice(0, 10)}.ics`);
  }

  // ---------- reminder checks (in-app banner + optional desktop notifications) ----------
  const notifiedKey = "bascom.notified";
  function checkReminders() {
    if (!state.token) return;
    const due = allTasks().filter(({ t }) => reminderDue(t));
    const banner = $("#remBanner");
    if (banner) {
      banner.classList.toggle("hidden", !due.length || location.hash.startsWith("#/tasks"));
      banner.innerHTML = due.length ? `🔔 ${due.length} follow-up reminder${due.length > 1 ? "s" : ""} due: ${due.slice(0, 2).map(({ s, t }) => `<strong>${esc(fullName(s))}</strong> — ${esc(t.text)}`).join("; ")}${due.length > 2 ? "…" : ""} <a href="#/tasks">View reminders →</a>` : "";
    }
    const seen = new Set(ssGet(notifiedKey, []));
    const fresh = due.filter(({ t }) => !seen.has(t.id + t.reminder.at));
    if (fresh.length && "Notification" in window && Notification.permission === "granted") {
      fresh.forEach(({ s, t }) => { try { new Notification(`Follow up: ${fullName(s)}`, { body: t.text, tag: t.id }); } catch { /* ignore */ } });
    }
    fresh.forEach(({ t }) => seen.add(t.id + t.reminder.at));
    ssSet(notifiedKey, [...seen]);
    updateBadge();
  }
  setInterval(async () => {
    // pick up teammates' changes every 5 minutes (not while editing a student)
    checkReminders._n = (checkReminders._n || 0) + 1;
    if (checkReminders._n % 5 === 0 && state.token && !location.hash.startsWith("#/student/")) {
      try { await loadData(); if (location.hash.startsWith("#/tasks") || location.hash.startsWith("#/reports") || !location.hash.replace(/^#\/?/, "")) render(); } catch { /* ignore */ }
    }
    checkReminders();
  }, 60 * 1000);

  // ---------- follow-ups page ----------
  function renderTasks(v) {
    const f = ssGet("bascom.fuFilter", { view: "open", q: "", mine: false });
    const now = nowLocal();
    const all = allTasks();
    const dueRem = all.filter(({ t }) => reminderDue(t)).sort((a, b) => a.t.reminder.at.localeCompare(b.t.reminder.at));
    const upcoming = all.filter(({ t }) => !t.done && t.reminder?.at && !t.reminder.dismissed && t.reminder.at > now && t.reminder.at <= addDays(14) + "T23:59")
      .sort((a, b) => a.t.reminder.at.localeCompare(b.t.reminder.at));
    const q = f.q.toLowerCase().trim();
    const list = all.filter(({ s, t }) => {
      if (f.view === "open" && t.done) return false;
      if (f.view === "overdue" && (t.done || !t.due || t.due >= today())) return false;
      if (f.view === "week" && (t.done || !t.due || t.due > addDays(7))) return false;
      if (f.view === "reminders" && (t.done || !t.reminder?.at || t.reminder.dismissed)) return false;
      if (f.view === "done" && !t.done) return false;
      if (f.view === "alerts" && (t.done || t.auto !== "alert")) return false;
      if (f.view === "alertsAll" && t.auto !== "alert") return false;
      if (f.mine && taskOwner(t) !== state.me?.id) return false;
      if (q && ![t.text, fullName(s), s.cwid, ...(t.notes || []).map((n) => n.text)].join(" ").toLowerCase().includes(q)) return false;
      return true;
    }).sort((a, b) => (a.t.done - b.t.done) || (a.t.due || "9999").localeCompare(b.t.due || "9999"));
    const canNotify = "Notification" in window;
    const remRow = ({ s, t }, dueNow) => `<li class="fu" data-cwid="${esc(s.cwid)}" data-id="${esc(t.id)}"><div class="fu-row">
        <span class="t"><a href="#/student/${encodeURIComponent(s.cwid)}">${esc(fullName(s))}</a> — ${esc(t.text)}</span>
        <span class="chip ${dueNow ? "bad" : "plan"}">🔔 ${esc(fmtDateTime(t.reminder.at))}</span>
        ${dueNow ? `<button class="btn sm" data-act="snooze">Snooze to tomorrow</button><button class="btn sm" data-act="dismiss">Dismiss</button>` : `<button class="btn sm" data-act="ics" title="Add to Outlook / calendar">📅</button>`}
      </div></li>`;

    v.innerHTML = `
      <div class="page-head"><div><h1>Follow-ups</h1><div class="muted">${all.filter((x) => !x.t.done).length} open · ${dueRem.length} reminder${dueRem.length === 1 ? "" : "s"} due</div></div></div>
      <div class="grid two" style="margin-bottom:16px">
        <div class="panel">
          <h2>New follow-up</h2>
          ${newTaskFormHtml("nf", true)}
        </div>
        <div class="panel" id="remPanel">
          <h2>Reminders</h2>
          ${dueRem.length ? `<h3>Due now</h3><ul class="tasks">${dueRem.map((x) => remRow(x, true)).join("")}</ul>` : `<p class="muted">No reminders due right now.</p>`}
          <h3 style="margin-top:14px">Coming up (next 14 days)</h3>
          ${upcoming.length ? `<ul class="tasks">${upcoming.map((x) => remRow(x, false)).join("")}</ul>` : `<p class="muted">Nothing scheduled.</p>`}
          <p class="fine" style="margin-top:12px">Reminders show here and in a banner while the CRM is open.
            ${canNotify ? (Notification.permission === "granted" ? "Desktop notifications are on for this browser." : Notification.permission === "denied" ? "Desktop notifications are blocked in this browser's settings." : `<a href="javascript:void 0" id="enableNotif">Turn on desktop notifications</a>.`) : ""}
            To get a reminder when the CRM is closed, use 📅 to add it to your Outlook calendar.</p>
        </div>
      </div>
      <div class="filters">
        <input type="search" id="fuQ" placeholder="Search follow-ups, notes, students…" value="${esc(f.q)}">
        <select id="fuView">${[["open", "All open"], ["alerts", "Early alerts (open)"], ["alertsAll", "Early alerts (all, with resolutions)"], ["overdue", "Overdue"], ["week", "Due within 7 days"], ["reminders", "With a reminder"], ["done", "Completed"], ["all", "Everything"]].map(([k, l]) => `<option value="${k}" ${f.view === k ? "selected" : ""}>${l}</option>`).join("")}</select>
        <label class="inline" style="align-items:center;font-weight:400"><input type="checkbox" id="fuMine" ${f.mine ? "checked" : ""} style="width:auto"> Assigned to me</label>
      </div>
      <div class="panel">${list.length ? `<ul class="tasks" id="fuList">${list.map(({ s, t }) => taskItemHtml(s, t, true)).join("")}</ul>` : `<p class="empty">No follow-ups match.</p>`}</div>`;

    const rerender = () => { const y = window.scrollY; renderTasks(v); window.scrollTo(0, y); };
    const commit = (s) => { if (!s) return rerender(); saveStudent(s, { immediate: true }).then(() => { rerender(); checkReminders(); }); state.db.students[s.cwid] = s; rerender(); };
    const getS = (cwid) => structuredClone(state.db.students[cwid]);
    if ($("#fuList")) bindTaskItems($("#fuList"), getS, commit);
    bindTaskItems($("#remPanel"), getS, commit);

    const updF = (k, val) => { f[k] = val; ssSet("bascom.fuFilter", f); rerender(); };
    $("#fuQ").addEventListener("change", (e) => updF("q", e.target.value));
    $("#fuView").addEventListener("change", (e) => updF("view", e.target.value));
    $("#fuMine").addEventListener("change", (e) => updF("mine", e.target.checked));
    $("#enableNotif")?.addEventListener("click", async () => { await Notification.requestPermission(); rerender(); checkReminders(); });
    $("#nfAdd").addEventListener("click", () => {
      const pick = $("#nfStudent").value;
      const cwid = (pick.match(/—\s*(\S+)\s*$/) || [])[1] || pick.trim().toUpperCase();
      const s0 = state.db.students[cwid];
      if (!s0) return toast("Pick a student from the list.", true);
      const task = readNewTaskForm("nf");
      if (!task) return;
      const s = structuredClone(s0);
      (s.tasks = s.tasks || []).push(task);
      toast(`Follow-up created for ${fullName(s)}`);
      commit(s);
    });
  }

  // ---------- import / export ----------
  function renderImport(v) {
    const retired = state.db.importRetired;
    const p = retired ? null : state.pendingImport;
    v.innerHTML = `
      <div class="page-head"><div><h1>${retired ? "Export" : "Import / Export"}</h1></div></div>
      <div class="grid two">
        ${retired ? `<div class="panel">
          <h2>The spreadsheet has been retired</h2>
          <p>The CRM is the master copy of student records. Workbook imports were turned off on <strong>${fmtDate(retired.at)}</strong> by <strong>${esc(retired.by)}</strong>, so the old spreadsheet can't overwrite changes made here.</p>
          <p class="muted">Make all updates in the CRM. Use <strong>Download .xlsx</strong> whenever you need a spreadsheet copy, for example as a monthly backup.</p>
          ${isAdmin() ? `<p><button class="btn" id="unretire">Turn spreadsheet imports back on</button></p>` : `<p class="fine">Only an administrator can turn imports back on.</p>`}
        </div>` : `<div class="panel">
          <h2>Import the course-load workbook</h2>
          <p class="muted">Upload the BASCOM Student Course Load .xlsx. It reads the <em>Students</em>, <em>Inactive</em>, <em>completers</em>, <em>Emails</em>, <em>Concentrations</em> and <em>Almost There!</em> sheets and combines them by CWID. The file is read in your browser; only the parsed records are sent to the CRM.</p>
          <div class="dropzone" id="drop"><p><strong>Drop the .xlsx here</strong> or</p><input type="file" id="file" accept=".xlsx,.xls" style="width:auto"></div>
          ${p ? `
            <h3 style="margin-top:18px">Preview — ${esc(p.fileName)}</h3>
            <p>${p.students.length} students found: ${Object.entries(countBy(p.students, "status")).map(([k, n]) => `${n} ${k}`).join(", ")}.
               ${p.students.filter((s) => state.db.students[s.cwid]).length} already exist in the CRM.</p>
            ${p.warnings.length ? `<details><summary>${p.warnings.length} note(s)</summary><ul class="fine">${p.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul></details>` : ""}
            <p class="fine">Spreadsheet values replace course, requirement and profile fields for matching CWIDs. Activity logs and follow-ups entered in the CRM are always kept.</p>
            ${(() => {
              const conflicts = p.students.filter((x) => state.db.students[x.cwid] && transcriptConflict(state.db.students[x.cwid].transcripts, x.transcripts));
              const st = p.students.map((x) => ({ x, cur: state.db.students[x.cwid] })).filter(({ x, cur }) => cur && cur.status !== x.status && (cur.status === "Inactive" || x.status === "Inactive"));
              const nowO = currentTermOrder();
              const ignored = p.students.filter((x) => { const cur = state.db.students[x.cwid]; return cur && x.status === "Inactive" && Object.values(x.courses || {}).some((v) => (termSpan(v)?.[1] || 0) >= nowO); });
              return `${conflicts.length ? `<div class="imp-box" id="impConflicts"><h4>Transcript status: ${conflicts.length} conflict${conflicts.length === 1 ? "" : "s"}</h4>
                <p class="fine">The CRM already has the same or a later transcript status for these students. The CRM value is kept unless you choose the spreadsheet value.</p>
                <div class="table-wrap"><table class="small-table"><thead><tr><th>Student</th><th>In the CRM</th><th>In the spreadsheet</th><th>Keep</th></tr></thead><tbody>
                ${conflicts.map((x) => { const cur = state.db.students[x.cwid]; return `<tr data-cwid="${esc(x.cwid)}"><td>${esc(fullName(cur))} <span class="fine">${esc(x.cwid)}</span></td><td>${esc(transcriptLabel(cur.transcripts))}</td><td>${esc(x.transcripts ? transcriptLabel(x.transcripts) : "(blank)")}</td>
                  <td><select data-resolve="${esc(x.cwid)}" aria-label="Transcript status to keep for ${esc(fullName(cur))}"><option value="crm" ${p.resolve?.[x.cwid] !== "sheet" ? "selected" : ""}>CRM value</option><option value="sheet" ${p.resolve?.[x.cwid] === "sheet" ? "selected" : ""}>Spreadsheet value</option></select></td></tr>`; }).join("")}</tbody></table></div></div>` : ""}
              ${ignored.length ? `<div class="imp-box" id="impIgnored"><h4>Scheduled courses that won't be imported: ${ignored.length}</h4><p class="fine">These students are inactive, so their current and future course terms in the spreadsheet are left off the schedule: ${ignored.map((x) => esc(fullName(state.db.students[x.cwid]))).join(", ")}.</p></div>` : ""}
              ${st.length ? `<div class="imp-box" id="impStatus"><h4>Status changes: ${st.length}</h4><ul class="fine">${st.map(({ x, cur }) => `<li>${esc(fullName(cur))}: ${esc(statusLabel(cur.status))} → ${esc(statusLabel(x.status))}${x.status === "Inactive" ? " (recorded as a drop; current and future courses come off the schedule)" : cur.status === "Inactive" ? " (recorded as a return; registration must be verified again)" : ""}</li>`).join("")}</ul></div>` : ""}`;
            })()}
            ${p.sections?.length ? `<label class="inline" style="align-items:center;font-weight:400;margin-bottom:10px"><input type="checkbox" id="impSections" style="width:auto" ${(state.db.sections || []).length ? "" : "checked"}> Also replace the section plan with the ${p.sections.length} sections from the <em>Semester schedules</em> sheet${(state.db.sections || []).length ? ` (you currently have ${state.db.sections.length} sections in the CRM)` : ""}</label>` : ""}
            <p class="fine">A restore point is saved automatically before every import.</p>
            <div class="inline"><button class="btn primary" id="doMerge">Import (merge)</button>
              ${isAdmin() ? `<button class="btn danger" id="doReplace">Replace everything</button>` : ""}<button class="btn" id="cancelImp">Cancel</button></div>` : ""}
          ${isAdmin() && !p ? `<div style="margin-top:20px;padding-top:14px;border-top:1px solid var(--line)">
            <h3>Done with the spreadsheet?</h3>
            <p class="fine">Once your last import is in, retire the spreadsheet. Imports are turned off so nobody can accidentally overwrite the CRM with the old workbook. You can turn them back on later.</p>
            <button class="btn" id="retire">Retire the spreadsheet</button></div>` : ""}
        </div>`}
        ${state.lastImportResult ? (() => { const r = state.lastImportResult, nm = (c) => esc(state.db.students[c] ? fullName(state.db.students[c]) : c); return `<div class="panel" id="impResult"><h2>Import finished</h2>
          <p>${r.added} added, ${r.updated} updated.</p>
          <ul class="fine"><li>Transcript status kept from the CRM: ${r.transcriptsKept.length ? r.transcriptsKept.map(nm).join(", ") : "none"}</li>
          <li>Transcript status taken from the spreadsheet: ${r.transcriptsFromSheet.length ? r.transcriptsFromSheet.map(nm).join(", ") : "none"}</li>
          <li>Drops recorded: ${r.drops.length ? r.drops.map(nm).join(", ") : "none"} · Returns recorded: ${r.returns.length ? r.returns.map(nm).join(", ") : "none"}</li>
          <li>Scheduled courses left off for inactive students: ${(r.scheduleIgnored || []).length ? r.scheduleIgnored.map(nm).join(", ") : "none"}</li></ul></div>`; })() : ""}
        <div class="panel">
          <h2>Export</h2>
          <p class="muted">Download everything as an Excel workbook in the same Students layout, plus Activity and Follow-ups sheets. Useful for backups and reporting.</p>
          <p><button class="btn primary" id="exportXlsx">Download .xlsx</button> <button class="btn" id="exportJson">Download JSON backup</button></p>
          <p><button class="btn" id="exportSyl">Download syllabus files (.zip)</button><br><span class="fine">Uploaded syllabi aren't inside the .xlsx or JSON backup. Download them here as part of the monthly backup.</span></p>
          <p class="fine">${students().length} students in the CRM.</p>
        </div>
      </div>`;
    const handle = async (file) => {
      if (!file) return;
      try {
        const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
        const { students: list, warnings, sections, faculty } = parseWorkbook(wb, XLSX);
        if (!list.length) throw new Error("No students found — is this the BASCOM course-load workbook?");
        state.pendingImport = { students: list, warnings, sections, faculty, fileName: file.name }; state.lastImportResult = null;
        renderImport(v);
      } catch (e) { toast(e.message, true); }
    };
    const setRetired = async (retired) => {
      try { await api("import-settings", { method: "PUT", body: JSON.stringify({ retired }) }); await loadData(); toast(retired ? "Spreadsheet retired: the CRM is now the master copy" : "Spreadsheet imports turned back on"); renderImport(v); }
      catch (e) { toast(e.message, true); }
    };
    $("#unretire")?.addEventListener("click", () => confirm("Turn workbook imports back on? Importing would overwrite course, requirement and profile changes made in the CRM for matching students.") && setRetired(false));
    $("#retire")?.addEventListener("click", () => confirm("Retire the spreadsheet?\n\nWorkbook imports will be turned off and the CRM becomes the master copy. Make sure your final import is done first.") && setRetired(true));
    if (!retired) {
      $("#file").addEventListener("change", (e) => handle(e.target.files[0]));
      const drop = $("#drop");
      drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("drag"); });
      drop.addEventListener("dragleave", () => drop.classList.remove("drag"));
      drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("drag"); handle(e.dataTransfer.files[0]); });
    }
    const run = async (mode) => {
      if (mode === "replace" && !confirm("Replace ALL students in the CRM with this file? Students not in the file will be removed (their activity and follow-ups too).")) return;
      try {
        const resolveTranscripts = Object.fromEntries($$("[data-resolve]").filter((s) => s.value === "sheet").map((s) => [s.dataset.resolve, "sheet"]));
        const r = await api("import", { method: "POST", body: JSON.stringify({ mode, students: p.students, sections: p.sections, faculty: p.faculty, replaceSections: !!$("#impSections")?.checked, resolveTranscripts }) });
        state.pendingImport = null; state.lastImportResult = r;
        await loadData(); updateBadge();
        toast(`Imported: ${r.added} added, ${r.updated} updated`);
        renderImport(v);
      } catch (e) { toast(e.message, true); }
    };
    if (p) {
      $("#doMerge").addEventListener("click", () => run("merge"));
      $("#doReplace")?.addEventListener("click", () => run("replace"));
      $("#cancelImp").addEventListener("click", () => { state.pendingImport = null; renderImport(v); });
      $$("[data-resolve]").forEach((sel) => sel.addEventListener("change", () => { p.resolve = { ...(p.resolve || {}), [sel.dataset.resolve]: sel.value }; }));
    }
    $("#exportXlsx").addEventListener("click", exportXlsx);
    $("#exportSyl").addEventListener("click", () => CRM.syllabusZip?.());
    $("#exportJson").addEventListener("click", () => logExport("JSON backup of all records", "export.backup") || noteBackup() || download(new Blob([JSON.stringify(state.db, null, 2)], { type: "application/json" }), `bascom-crm-backup-${today()}.json`));
  }
  function countBy(arr, k) { return arr.reduce((a, x) => ((a[x[k]] = (a[x[k]] || 0) + 1), a), {}); }

  function studentRow(s) {
    const m = metrics(s);
    const row = { CWID: s.cwid, "Last Name": s.last, "First Name": s.first, Status: s.status, Concentration: s.concentration || "", "Prior College": s.priorCollege || "" };
    COURSES.forEach((c) => (row[c.code] = s.courses?.[c.code] || ""));
    Object.assign(row, { "Gen Ed": s.genEd || "", "Lower 44": s.lower44 || "", "Transcript status": s.transcripts ? transcriptLabel(s.transcripts) : "", "Courses Complete": m.done, "Grad Term": s.gradTerm || "", "Program Completion": completion(s), "Start Term": s.startTerm || "", "Inactive Reason": s.inactiveReason || "", "Inactive Since": s.inactiveDate || "", "Employer": s.outcomes?.employer || "", "Job Title": s.outcomes?.jobTitle || "", "Degree Audit": daLabel(s.degreeAudit?.stage), "Degree Audit Submitted": s.degreeAudit?.submittedAt || "", "Lower 44 Hours Awarded": s.degreeAudit?.hoursAwarded ?? "", "Projected Finish": m.projected, Emails: (s.emails || []).join("; ") });
    const kv = (k) => s.kiv?.[k]?.value ?? "", ksrc = (k) => s.kiv?.[k]?.source || "";
    Object.assign(row, { "Degree they came in with": kv("degreeType"), "AAS feeder program": kv("aasProgram"),
      "AAS year": kv("aasYear"), "Years since AAS at entry": yearsSinceAas(s) ?? "", "Employment status": kv("employment"), "Current employer": kv("employer"), "Current role": kv("role"), Stage: currentStage(s) || "" });
    return row;
  }
  function logExport(what, action = "export.data") { api("audit", { method: "POST", body: JSON.stringify({ action, summary: what }) }).catch(() => {}); }
  function noteBackup() { state.db.lastBackup = { at: new Date().toISOString(), by: state.user }; }
  function exportXlsx() {
    logExport("Excel workbook of all records (backup)", "export.backup"); noteBackup();
    const list = students().sort((a, b) => sortName(a).localeCompare(sortName(b)));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(list.map(studentRow)), "Students");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(list.flatMap((s) => (s.activity || []).map((a) => ({ CWID: s.cwid, Student: fullName(s), Date: a.date, Type: a.type, By: a.by, Text: a.text })))), "Activity");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(list.flatMap((s) => (s.tasks || []).map((t) => ({ CWID: s.cwid, Student: fullName(s), Due: t.due, "Follow-up": t.text, Reminder: t.reminder?.at ? t.reminder.at.replace("T", " ") : "", Done: t.done ? "Yes" : "No", "Created By": t.by || "", Notes: (t.notes || []).map((n) => `[${n.at.slice(0, 10)} ${n.by || ""}] ${n.text}`).join("\n") })))), "Follow-ups");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(list.flatMap((s) => (s.reqs || []).map((r) => ({ CWID: s.cwid, Student: fullName(s), Requirement: r.name, Status: r.key === "transcripts" ? transcriptLabel(s.transcripts) : r.status, "Last verified": r.verified || "", Source: r.source || "" })))), "Requirements");
    XLSX.writeFile(wb, `BASCOM-CRM-${today()}.xlsx`);
  }
  function exportCsv(list) {
    logExport(`CSV of ${list.length} students`);
    const rows = list.map(studentRow);
    if (!rows.length) return toast("Nothing to export", true);
    const cols = Object.keys(rows[0]);
    const q = (x) => `"${String(x ?? "").replace(/"/g, '""')}"`;
    const csv = [cols.map(q).join(","), ...rows.map((r) => cols.map((c) => q(r[c])).join(","))].join("\r\n");
    download(new Blob([csv], { type: "text/csv" }), `bascom-students-${today()}.csv`);
  }
  function download(blob, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // Large bulk changes go in batches so each request stays small and well inside the server's time limit.
  // The first batch saves the restore point; the rest skip it. Students' records are grouped so a
  // student's changes never straddle two batches.
  async function bulkCourses(updates, reason, onProgress) {
    let students = 0, snapshot = null;
    for (let i = 0; i < updates.length; i += 50) {
      const r = await api("bulk-courses", { method: "POST", body: JSON.stringify({ updates: updates.slice(i, i + 50), reason, snapshot: i === 0 }) });
      students += r.students; snapshot = snapshot || r.snapshot;
      onProgress?.(Math.min(updates.length, i + 50), updates.length);
    }
    return { students, snapshot };
  }
  async function rolloverBatched(term, items, onProgress) {
    const byStudent = {};
    items.forEach((it) => (byStudent[it.cwid] = byStudent[it.cwid] || []).push(it));
    const groups = Object.values(byStudent);
    let completed = 0, cleared = 0, studentsN = 0, snapshot = null;
    for (let i = 0; i < groups.length; i += 50) {
      const r = await api("rollover", { method: "POST", body: JSON.stringify({ term, items: groups.slice(i, i + 50).flat(), snapshot: i === 0 }) });
      completed += r.completed; cleared += r.cleared; studentsN += r.students; snapshot = snapshot || r.snapshot;
      onProgress?.(Math.min(groups.length, i + 50), groups.length);
    }
    return { completed, cleared, students: studentsN, snapshot };
  }

  // Expose helpers for features.js (planning, graduation, admin, history).
  Object.assign(CRM, {
    state, api, loadData, saveStudent, toast, esc, $, $$, uid, today, fmtDate, fmtDateTime, fullName, sortName,
    parseTerm, termLabel, currentTermOrder, currentTermCode, termOptions, courseState, metrics, students, COURSES,
    ssGet, ssSet, addDays, download, completion, STAGES, STAGE_STATUS, currentStage, inProgram, STATUSES, linkFields, techRemaining, hoursKnown, nothingAhead, transcriptLabel, transcriptEvaluated, transcriptOptionsHtml, TRANSCRIPT_STATUSES, ownerName, FULL_SEMESTER_COURSES, reqRows, pendingReqs, ALERT_LABELS, openAlerts, planTerms, termSpan, inProgress, setDegreeAudit, DA_STAGES, daLabel, daysSince, onboarding, ONBOARDING_DEFAULT, GRAD_TERM_OPTIONS, bulkCourses, rolloverBatched, statusLabel, gradTermSort, render, updateBadge, goStudents, bindGo, isAdmin, renderCourses, logExport, reqPill,
  });
  window.addEventListener("DOMContentLoaded", boot);
})();
