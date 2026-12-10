// End-to-end check of the rebuilt server against the real pages, on a LOCAL test server with made-up data.
// Usage: node tests/server.cjs  (after: netlify dev --offline --port 8888, and node tests/seed.mjs)
const { chromium } = require("playwright");
const BASE = "http://localhost:8888";
const results = [];
const check = (name, ok, detail = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? `  →  ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`); };
const api = async (path, { method = "GET", body, token } = {}) => {
  const r = await fetch(`${BASE}/api/${path}`, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const C = ["MHSM 3305", "MHSM 3310", "MHSM 3311", "MHSM 3313", "MHSM 3315", "MHSM 3320", "MHSM 3335", "MHSM 4302", "MHSM 4312", "MHSM 4315", "MHSM 4440"];

(async () => {
  // ---------- API-level checks ----------
  const bad = await api("login", { method: "POST", body: { email: "coach@example.edu", password: "wrong-password" } });
  check("Wrong password is refused", bad.status === 401, bad);
  const login = await api("login", { method: "POST", body: { email: "coach@example.edu", password: "CoachPass1234" } });
  const T = login.body?.token;
  check("Admin signs in", login.status === 200 && !!T && login.body.user.role === "admin", login);
  check("No token → 401", (await api("data")).status === 401);
  check("Forged token → 401", (await api("data", { token: T.slice(0, -3) + "abc" })).status === 401);

  // automatic jobs: graduation, follow-up for incomplete graduates, activation
  await api("students/T0000009", { method: "PUT", token: T, body: { cwid: "T0000009", first: "Indigo", last: "Sample", status: "Active", gradTerm: "Summer 2026", courses: Object.fromEntries(C.map((c) => [c, "COMPLETE"])), emails: [], _base: null } });
  await api("students/T0000010", { method: "PUT", token: T, body: { cwid: "T0000010", first: "Jules", last: "Sample", status: "Active", gradTerm: "Summer 2026", courses: { "MHSM 3305": "COMPLETE" }, emails: [], _base: null } });
  await api("students/T0000011", { method: "PUT", token: T, body: { cwid: "T0000011", first: "Kai", last: "Sample", status: "Admitted", courses: { "MHSM 3305": "F2 26" }, emails: [], _base: null } });
  const d1 = (await api("data", { token: T })).body;
  check("Ended graduation semester + all MHSM complete → Alumni", d1.students.T0000009.status === "Graduated" && d1.autoGraduated >= 1, d1.students.T0000009.status);
  check("Ended graduation semester, courses missing → one follow-up, stays Active", d1.students.T0000010.status === "Active" && d1.students.T0000010.tasks.filter((t) => t.auto === "gradIncomplete").length === 1);
  const d1b = (await api("data", { token: T })).body;
  check("…and no duplicate follow-up on the next load", d1b.students.T0000010.tasks.filter((t) => t.auto === "gradIncomplete").length === 1);
  check("Admitted with a started course → Active, Enrolled stage", d1.students.T0000011.status === "Active" && d1.students.T0000011.stages.at(-1).to === "Enrolled" || d1.students.T0000011.stages.at(-1).to === "Persisting", d1.students.T0000011.stages);
  check("Every student has a stage starting point", Object.values(d1.students).every((s) => s.stagesStarted));
  check("Daily counts recorded", Object.keys((await api("metrics", { token: T })).body).length >= 1);

  // three-way merge: two people edit different fields of the same record
  const s2 = d1.students.T0000002;
  const a = await api("students/T0000002", { method: "PUT", token: T, body: { ...s2, gradTerm: "Spring 2028", _base: s2 } });
  const b = await api("students/T0000002", { method: "PUT", token: T, body: { ...s2, activity: [...s2.activity, { id: "x1", type: "Call", date: "2026-12-09", text: "Called (made up)", by: "Casey Coach" }], _base: s2 } });
  check("Concurrent edits of different fields both kept", a.status === 200 && b.body.gradTerm === "Spring 2028" && b.body.activity.length === 2, { g: b.body?.gradTerm, n: b.body?.activity?.length });
  // going Inactive records a drop and takes future courses off
  const s8 = (await api("data", { token: T })).body.students.T0000008;
  const drop = await api("students/T0000008", { method: "PUT", token: T, body: { ...s8, courses: { ...s8.courses, "MHSM 3315": "S1 27" }, status: "Inactive", inactiveReason: "Work schedule", _base: s8 } });
  check("Going Inactive records a drop and takes only upcoming courses off", drop.body.drops?.length === 1 && !drop.body.courses["MHSM 3315"] && drop.body.drops[0].courses["MHSM 3315"] === "S1 27" && drop.body.courses["MHSM 3311"] === "F1 26" && drop.body.courses["MHSM 3305"] === "COMPLETE" && drop.body.stages.at(-1).to === "Stopped Out", drop.body);
  const back = await api("students/T0000008", { method: "PUT", token: T, body: { ...drop.body, status: "Active", _base: drop.body } });
  check("Coming back marks the drop returned", !!back.body.drops[0].returnedAt && back.body.stages.at(-1).to === "Enrolled");
  const tr = await api("students/T0000002", { method: "PUT", token: T, body: { ...b.body, transcripts: "Evaluated", _base: b.body } });
  check("Transcript Evaluated date recorded", /^\d{4}-\d{2}-\d{2}$/.test(tr.body.transcriptDates?.evaluated || ""), tr.body.transcriptDates);
  const hist = await api("history/T0000002", { token: T });
  check("Change history kept", Array.isArray(hist.body) && hist.body.length >= 1 && hist.body[0].changes.length >= 1, hist.body);
  const ren = await api("students/T0000007", { method: "PUT", token: T, body: { ...d1.students.T0000007, cwid: "T0000001", _base: d1.students.T0000007 } });
  check("Changing a CWID to one already in use is refused", ren.status === 409, ren);

  // rollover with restore point, then restore
  const roll = await api("rollover", { method: "POST", token: T, body: { term: "F1 26", items: [], snapshot: true } });
  const snaps = (await api("snapshots", { token: T })).body;
  check("Close-out saves a restore point", roll.status === 200 && snaps.length >= 1 && snaps[0].id === roll.body.snapshot, { roll, snaps });
  const before = (await api("data", { token: T })).body;
  await api("students/T0000001", { method: "PUT", token: T, body: { ...before.students.T0000001, gradTerm: "Fall 2099", _base: before.students.T0000001 } });
  const rest = await api(`snapshots/${encodeURIComponent(snaps[0].id)}/restore`, { method: "POST", token: T });
  const after = (await api("data", { token: T })).body;
  check("Restore brings the data back (and keeps a safety copy)", rest.status === 200 && after.students.T0000001.gradTerm === "Spring 2027" && (await api("snapshots", { token: T })).body.length >= 2, after.students.T0000001.gradTerm);

  // settings, audits, outreach, files, audit log
  check("Admin saves a setting", (await api("meta/termCalendar", { method: "PUT", token: T, body: { value: { "F2 26": "2026-10-19" } } })).status === 200);
  check("Unknown setting refused", (await api("meta/students", { method: "PUT", token: T, body: { value: {} } })).status === 400);
  check("Semester audit marked complete", (await api("audits/2026-09", { method: "PUT", token: T, body: { completed: true, note: "test", label: "Summer 2026" } })).status === 200 && (await api("data", { token: T })).body.audits["2026-09"].by === "Casey Coach");
  const sent = await api("outreach/sent", { method: "POST", token: T, body: { campaign: "c6", name: "Transcripts", version: 1, date: "2026-12-10", cwids: ["T0000002"], terms: { T0000002: "Spring 2027" } } });
  check("Campaign 'mark as sent' logs one entry per student", sent.body?.count === 1 && (await api("data", { token: T })).body.students.T0000002.outreachLog.filter((e) => e.c === "c6" && e.date === "2026-12-10").length >= 1, sent);
  const up = await api("files", { method: "POST", token: T, body: { name: "syllabus.txt", type: "text/plain", data: Buffer.from("made-up syllabus").toString("base64") } });
  const dl = await fetch(`${BASE}/api/files/${up.body.id}`, { headers: { authorization: `Bearer ${T}` } });
  check("File upload and download round-trip", (await dl.text()) === "made-up syllabus" && /syllabus\.txt/.test(dl.headers.get("content-disposition") || ""));
  const log = await api(`audit?month=${new Date().toISOString().slice(0, 7)}`, { token: T });
  check("Audit log lists actions", log.body.entries.some((e) => e.action === "login") && log.body.entries.some((e) => e.action === "rollover") && log.body.entries.some((e) => e.action === "login.failed"));
  check("Test email reports email not set up", (await api("digest/test", { method: "POST", token: T })).body.results[0].sent === false);

  // advisor account: first sign-in must change password; can't do admin things
  let adv = await api("login", { method: "POST", body: { email: "advisor@example.edu", password: "TempPass12345" } });
  if (adv.status !== 200) adv = await api("login", { method: "POST", body: { email: "advisor@example.edu", password: "AdvisorPass12345" } });
  const A = adv.body.token;
  if (adv.body.mustChangePassword) {
    check("Advisor blocked until password changed", (await api("data", { token: A })).status === 403);
    check("Advisor changes password", (await api("me/password", { method: "POST", token: A, body: { current: "TempPass12345", next: "AdvisorPass12345" } })).status === 200);
  }
  check("Advisor can load data", (await api("data", { token: A })).status === 200);
  const rulesBefore = JSON.stringify((await api("data", { token: T })).body.alertRules ?? null);
  const advPut = await api("meta/alertRules", { method: "PUT", token: A, body: { value: { hacked: true } } });
  check("Advisor can't change admin settings", advPut.status >= 400 && JSON.stringify((await api("data", { token: T })).body.alertRules ?? null) === rulesBefore, advPut);
  check("Advisor can't delete a student", (await api("students/T0000011", { method: "DELETE", token: A })).status === 403);
  check("Advisor can't see accounts", (await api("users", { token: A })).status === 403);
  const users = (await api("users", { token: T })).body;
  check("Last active admin can't be demoted", (await api(`users/${users.find((u) => u.email === "coach@example.edu").id}`, { method: "PUT", token: T, body: { role: "advisor" } })).status === 400);

  // ---------- every page in the real front end ----------
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, timezoneId: "America/Chicago" });
  const errors = [], failed = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("response", (r) => { if (r.url().includes("/api/") && r.status() >= 400) failed.push(`${r.status()} ${r.request().method()} ${r.url().replace(BASE, "")}`); });
  page.on("dialog", (d) => d.accept());
  await page.goto(BASE);
  await page.fill("#loginEmail", "coach@example.edu"); await page.fill("#loginPw", "CoachPass1234");
  await page.click("#loginForm button[type=submit], #loginForm button");
  await page.waitForSelector("#app:not(.hidden)", { timeout: 15000 });
  const routes = ["", "students", "student/T0000001", "student/T0000001/progress", "tasks", "planning", "graduation", "alumni", "instructors", "reports", "review", "metrics", "outcomes",
    "requirements", "degree-plan", "degree-audit", "student-audit", "emails", "outreach", "outreach-settings", "import", "audit",
    "admin/users", "admin/audits", "admin/onboarding", "admin/rollover", "admin/audit", "admin/restore", "admin/email", "account"];
  const empty = [];
  for (const r of routes) {
    await page.evaluate((h) => (location.hash = "#/" + h), r);
    await page.waitForTimeout(700);
    const txt = (await page.textContent("#view")) || "";
    if (txt.trim().length < 20 || /Page not found/.test(txt)) empty.push(r);
  }
  check(`All ${routes.length} pages render`, !empty.length, empty);
  // edit through the page: log an activity on a student and see it after a reload
  await page.evaluate(() => (location.hash = "#/student/T0000006"));
  await page.waitForTimeout(800);
  const n0 = (await api("data", { token: T })).body.students.T0000006.activity.length;
  if (await page.$("#actText")) {
    await page.fill("#actText", "Logged from the page (made up)");
    await page.click("#addAct");
    await page.waitForTimeout(1500);
  }
  check("Activity logged on a student page is saved", (await api("data", { token: T })).body.students.T0000006.activity.length === n0 + 1);
  check("No page errors", !errors.length, errors);
  check("No failed server requests from the pages", !failed.length, failed);
  await browser.close();
  console.log(`RESULT: ${results.every(Boolean) ? "PASS" : "FAIL"} (${results.filter(Boolean).length}/${results.length})`);
})().catch((e) => { console.error(e); console.log("RESULT: FAIL"); process.exit(1); });
