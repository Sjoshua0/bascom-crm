// Alumni survey: first survey at the start of the semester after graduation, then yearly follow-ups, plus the tracker.
// LOCAL test server with made-up data only (run tests/seed.mjs first).
const { chromium } = require("playwright");
const fs = require("fs");
const BASE = "http://localhost:8888";
const SURVEY = "https://www.surveymonkey.com/r/KWKTMQ8";
const results = [];
const check = (name, ok, detail = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail !== "" ? `  →  ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`); };
const api = async (p, { method = "GET", body, token } = {}) => { const r = await fetch(`${BASE}/api/${p}`, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined }); return r.json(); };
const addYear = (iso) => `${Number(iso.slice(0, 4)) + 1}${iso.slice(4)}`;

(async () => {
  const T = (await api("login", { method: "POST", body: { email: "coach@example.edu", password: "CoachPass1234" } })).token;
  const db = await api("data", { token: T });
  const set = async (cwid, patch) => { const s = db.students[cwid]; const r = await api(`students/${cwid}`, { method: "PUT", token: T, body: { ...s, ...patch, _base: s } }); if (r.error) throw new Error(r.error); };
  // made-up graduates
  await set("T0000006", { emails: ["finley.personal@example.com", "t0000006.sample@collin.edu"] });               // Spring 2026: first survey due (Fall 2026 started)
  await set("T0000007", { status: "Graduated", gradTerm: "Fall 2026", emails: ["gray.home@example.com"] });      // Fall 2026: first survey not due until Spring 2027
  await set("T0000005", { status: "Graduated", gradTerm: "Fall 2023", emails: ["emery.home@example.com"] });     // never sent, graduated 2+ years ago
  await set("T0000004", { status: "Graduated", gradTerm: "Spring 2026", emails: ["devon.home@example.com"], outreachOptOut: { at: "2026-11-01", by: "Casey Coach" } });
  await set("T0000002", { status: "Graduated", gradTerm: "Spring 2025", emails: ["blake.home@example.com"] });   // surveyed 2025-11-01: follow-up due
  await set("T0000008", { status: "Graduated", gradTerm: "Spring 2025", emails: [] });                         // surveyed 2026-06-01: next 2027-06-01, no email now
  const mark = (cwid, date) => api("outreach/sent", { method: "POST", token: T, body: { campaign: "survey", name: "Alumni survey", version: 1, date, cwids: [cwid], terms: { [cwid]: "x" } } });
  await mark("T0000002", "2025-11-01"); await mark("T0000008", "2026-06-01");
  // Term setup: Fall 2026 1st 8-week start (the first survey for Spring 2026 graduates is due that day)
  const cal = (await api("data", { token: T })).termCalendar || {};
  await api("meta/termCalendar", { method: "PUT", token: T, body: { value: { ...cal, "F1 26": "2026-08-24" } } });

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, timezoneId: "America/Chicago", acceptDownloads: true });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("dialog", (d) => d.accept());
  await page.goto(BASE);
  await page.fill("#loginEmail", "coach@example.edu"); await page.fill("#loginPw", "CoachPass1234");
  await page.click("#loginForm button");
  await page.waitForSelector("#app:not(.hidden)");
  await page.evaluate(() => { try { localStorage.removeItem("bascom.mass.draft.survey"); } catch {} sessionStorage.clear(); });
  const today = await page.evaluate(() => CRM.today());

  // dashboard
  await page.goto(BASE + "/#/"); await page.waitForSelector("#dashOutreach");
  const dash = await page.textContent("#dashOutreach");
  check("Dashboard: 1 first survey and 1 yearly follow-up due", dash.includes("Alumni survey due: 1 first survey and 1 yearly follow-up"), dash);
  await page.click('#dashOutreach a[href="#/mass-email/survey"]'); await page.waitForSelector("#meSurveyInfo");

  // due list
  let list = await page.textContent("#meList");
  check("Due list: Finley (first) and Blake (follow-up) only", list.includes("Finley Dummy") && list.includes("Blake Example") && !/Gray|Emery|Devon|Harper/.test(list), list);
  check("First survey due on the Fall 2026 start from Term setup", /Graduated Spring 2026; first survey due Aug 24, 2026/.test(list), list);
  check("Follow-up shows last sent and due date", /Yearly follow-up due Nov 1, 2026 \(sent 1 time, last Nov 1, 2025\)/.test(list), list);
  check("Template is prefilled with {SurveyLink}", (await page.inputValue("#meBody")).includes("{SurveyLink}") && (await page.textContent("#mePreview")).includes(SURVEY));
  await page.selectOption("#meKind", "first"); await page.waitForFunction(() => !document.querySelector("#meList").textContent.includes("Blake"));
  check("First survey only", (await page.textContent("#meList")).includes("Finley"));
  check("Older graduates checkbox offered for first surveys", await page.isVisible("#meOld"));
  await page.selectOption("#meKind", "followup"); await page.waitForFunction(() => !document.querySelector("#meList").textContent.includes("Finley"));
  check("Yearly follow-ups only", (await page.textContent("#meList")).includes("Blake") && !(await page.isVisible("#meOld")));
  await page.selectOption("#meKind", "all"); await page.waitForFunction(() => document.querySelector("#meList").textContent.includes("Finley"));

  // tracker
  const row = async (cwid) => (await page.$$eval(`#meTrkTable tr[data-cwid="${cwid}"] td`, (td) => td.map((x) => x.textContent.trim()).join(" "))).replace(/\s+/g, " ");
  check("Tracker summary", /6 graduates · 2 sent the survey at least once · 4 never sent/.test(await page.textContent("#meTrkSummary")), await page.textContent("#meTrkSummary"));
  check("Tracker: Finley first survey due, never sent", /First survey due 0 — Aug 24, 2026/.test(await row("T0000006")), await row("T0000006"));
  check("Tracker: Blake follow-up due", /Follow-up due 1 Nov 1, 2025 Nov 1, 2026/.test(await row("T0000002")), await row("T0000002"));
  check("Tracker: Harper sent, next due a year later, no email", /Sent \(no email on file\) 1 Jun 1, 2026 Jun 1, 2027/.test(await row("T0000008")), await row("T0000008"));
  check("Tracker: Gray not due yet", /Not due yet 0 —/.test(await row("T0000007")), await row("T0000007"));
  check("Tracker: Devon opted out", /Opted out/.test(await row("T0000004")));
  check("Tracker: Emery never sent (2+ years), no next date", /Never sent \(graduated 2\+ years ago\) 0 — —/.test(await row("T0000005")), await row("T0000005"));
  await page.selectOption("#meTrk", "notsent"); await page.waitForTimeout(300);
  let cw = await page.$$eval("#meTrkTable tr[data-cwid]", (r) => r.map((x) => x.dataset.cwid).sort());
  check("Tracker filter: never sent", JSON.stringify(cw) === JSON.stringify(["T0000004", "T0000005", "T0000006", "T0000007"]), cw);
  await page.selectOption("#meTrk", "sent"); await page.waitForTimeout(300);
  cw = await page.$$eval("#meTrkTable tr[data-cwid]", (r) => r.map((x) => x.dataset.cwid).sort());
  check("Tracker filter: sent at least once", JSON.stringify(cw) === JSON.stringify(["T0000002", "T0000008"]), cw);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#meTrkCsv")]);
  const csv = fs.readFileSync(await dl.path(), "utf8");
  check("Tracker CSV", csv.startsWith('"CWID","Last Name","First Name","Graduated","Status","Surveys sent","Last sent","Next due"') && csv.includes('"T0000008","Madeup","Harper","Spring 2025"') && csv.split("\r\n").length === 3, csv);
  await page.selectOption("#meTrk", "all"); await page.waitForTimeout(300);

  // send to both, mark sent → both move to "Sent", next due a year later
  await page.click('[data-copybcc="0"]'); await page.waitForSelector("#meMarkSent");
  check("Bcc has both addresses", (await page.inputValue(".me-batch textarea")) === "finley.personal@example.com; blake.home@example.com", await page.inputValue(".me-batch textarea"));
  await page.fill("#meSentDate", today);
  await page.click("#meMarkSent"); await page.waitForTimeout(1500); await page.waitForSelector("#meTrkTable");
  check("Finley now Sent, next due in a year", (await row("T0000006")).includes(`Sent 1`) && (await row("T0000006")).includes(await page.evaluate((d) => CRM.fmtDate(d), addYear(today))), await row("T0000006"));
  check("Blake now sent twice", (await row("T0000002")).includes("Sent 2"), await row("T0000002"));
  check("Due list now empty", !(await page.textContent("#meWho")).includes("finley.personal"));
  await page.goto(BASE + "/#/"); await page.waitForSelector("#app:not(.hidden)"); await page.waitForTimeout(500);
  check("Dashboard reminder gone", !(await page.textContent("body")).includes("Alumni survey due"));

  // a year later the follow-up comes due (checked with a future date)
  const later = await page.evaluate((d) => CRM.outreach.surveyStatus(CRM.state.db.students.T0000006, d).state, addYear(today));
  check("Follow-up due again 12 months after sending", later === "followup", later);

  // settings: Summer counts / no follow-ups
  await page.goto(BASE + "/#/outreach-settings"); await page.waitForSelector("#osSvFirst");
  const fake = { status: "Graduated", gradTerm: "Spring 2027", outreachLog: [] };
  const before = await page.evaluate((s) => CRM.outreach.surveyStatus(s, "2027-06-15"), fake);
  check("Default: Spring graduate waits for Fall", before.sem === "Fall 2027" && before.state === "later", before);
  await page.selectOption("#osSvFirst", "summer"); await page.selectOption("#osSvFollow", "none");
  await page.click("#osSave"); await page.waitForTimeout(1200);
  const saved = (await api("data", { token: T })).outreach;
  check("Survey settings saved, other settings kept", saved.survey?.summer === true && saved.survey?.followUp === false && saved.links?.alumniSurvey === SURVEY, saved.survey);
  const after = await page.evaluate((s) => CRM.outreach.surveyStatus(s, "2027-06-15"), fake);
  check("Summer counts: Spring graduate due in Summer", after.sem === "Summer 2027" && after.state === "due", after);
  check("No follow-ups: sent graduates are done", (await page.evaluate(() => CRM.outreach.surveyStatus(CRM.state.db.students.T0000002, "2030-01-01").state)) === "done");
  await page.selectOption("#osSvFirst", ""); await page.selectOption("#osSvFollow", "yearly");
  await page.click("#osSave"); await page.waitForTimeout(1200);

  // log + audit
  check("Student record shows ALUMNI SURVEY", await (async () => { await page.goto(BASE + "/#/student/T0000002"); await page.waitForSelector("#xOutreach"); return (await page.textContent("#xOutreach")).includes("ALUMNI SURVEY"); })());
  check("Audit log says alumni survey", JSON.stringify(await api("audit", { token: T })).includes("Marked alumni survey"));

  await page.goto(BASE + "/#/mass-email/survey"); await page.waitForSelector("#meTracker");
  await page.screenshot({ path: process.env.SHOT || "/tmp/alumni-survey.png", fullPage: true });
  check("No page errors", errors.length === 0, errors);
  await browser.close();
  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
