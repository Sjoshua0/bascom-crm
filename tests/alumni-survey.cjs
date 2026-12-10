// Alumni survey reminder (6 months after graduation), on a LOCAL test server with made-up data (run tests/seed.mjs first).
const { chromium } = require("playwright");
const BASE = "http://localhost:8888";
const SURVEY = "https://www.surveymonkey.com/r/KWKTMQ8";
const results = [];
const check = (name, ok, detail = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail !== "" ? `  →  ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`); };
const api = async (p, { method = "GET", body, token } = {}) => { const r = await fetch(`${BASE}/api/${p}`, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined }); return r.json(); };

(async () => {
  const T = (await api("login", { method: "POST", body: { email: "coach@example.edu", password: "CoachPass1234" } })).token;
  const db = await api("data", { token: T });
  const set = async (cwid, patch) => { const s = db.students[cwid]; const r = await api(`students/${cwid}`, { method: "PUT", token: T, body: { ...s, ...patch, _base: s } }); if (r.error) throw new Error(r.error); };
  // made-up graduates: Spring 2026 (due now), Fall 2026 (not due yet), Fall 2023 (older than 2 years), Spring 2026 opted out
  await set("T0000006", { emails: ["finley.personal@example.com", "t0000006.sample@collin.edu"] });
  await set("T0000007", { status: "Graduated", gradTerm: "Fall 2026", emails: ["gray.home@example.com"] });
  await set("T0000005", { status: "Graduated", gradTerm: "Fall 2023", emails: ["emery.home@example.com"] });
  await set("T0000004", { status: "Graduated", gradTerm: "Spring 2026", emails: ["devon.home@example.com"], outreachOptOut: { at: "2026-11-01", by: "Casey Coach" } });

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, timezoneId: "America/Chicago" });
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

  // dashboard reminder
  await page.goto(BASE + "/#/"); await page.waitForSelector("#dashOutreach");
  const dash = await page.textContent("#dashOutreach");
  check("Dashboard shows the survey is due for 1 graduate", /Alumni survey is due for 1 graduate \(6 months after graduation\)/.test(dash), dash);
  await page.click('#dashOutreach a[href="#/mass-email/survey"]');
  await page.waitForSelector("#meSurveyInfo");
  check("Dashboard link opens Mass email → Alumni survey due", (await page.getAttribute('#meGroups a[href="#/mass-email/survey"]', "class")).includes("active"));

  const list = await page.textContent("#meList");
  check("Due list has only the Spring 2026 graduate", list.includes("Finley Dummy") && !list.includes("Gray") && !list.includes("Emery") && !list.includes("Devon"), list);
  check("Shows graduation and due date", /Graduated Spring 2026; survey due/.test(list), list);
  check("Opted-out graduate left out with a reason", (await page.textContent("#meLeft")).includes("Opted out"));
  const info = await page.textContent("#meSurveyInfo");
  check("Counts: 0 sent, Fall 2026 graduate not due yet", /0 already sent · [1-9]\d* not due yet/.test(info), info);
  check("Template is prefilled with subject and {SurveyLink}", (await page.inputValue("#meSubject")).includes("alumni survey") && (await page.inputValue("#meBody")).includes("{SurveyLink}"));
  check("Preview shows the real survey link", (await page.textContent("#mePreview")).includes(SURVEY));
  check("Bcc box has the personal address", (await page.inputValue(".me-batch textarea")) === "finley.personal@example.com");

  // older graduates are optional
  await page.check("#meOld"); await page.waitForFunction(() => document.querySelector("#meList").textContent.includes("Emery"));
  check("Checkbox adds graduates from more than 2 years ago", true);
  await page.uncheck("#meOld"); await page.waitForFunction(() => !document.querySelector("#meList").textContent.includes("Emery"));

  // copy → mark as sent → logged as an alumni survey
  await page.click('[data-copybcc="0"]'); await page.waitForSelector("#meMarkSent");
  await page.fill("#meSentDate", "2026-12-10");
  await page.click("#meMarkSent"); await page.waitForTimeout(1500);
  const after = await api("data", { token: T });
  const log = after.students.T0000006.outreachLog || [];
  check("Logged on the record as campaign survey", log.some((e) => e.c === "survey" && e.date === "2026-12-10"), log);
  check("Nobody else logged", !Object.values(after.students).some((s) => s.cwid !== "T0000006" && (s.outreachLog || []).some((e) => e.c === "survey")));
  await page.waitForSelector("#meSurveyInfo");
  check("Sent graduate drops off the due list", /1 already sent/.test(await page.textContent("#meSurveyInfo")) && !(await page.textContent("#meWho")).includes("finley.personal"));
  await page.goto(BASE + "/#/"); await page.waitForSelector("#app:not(.hidden)"); await page.waitForTimeout(600);
  check("Dashboard reminder gone once everyone due is sent", !((await page.textContent("body")).includes("Alumni survey is due")));
  await page.goto(BASE + "/#/student/T0000006"); await page.waitForSelector("#xOutreach");
  check("Student record shows ALUMNI SURVEY in outreach emails", (await page.textContent("#xOutreach")).includes("ALUMNI SURVEY"));
  const aud = JSON.stringify(await api("audit", { token: T }));
  check("Audit log says alumni survey", aud.includes("Marked alumni survey"));

  // Term setup end date is used when filled in: Fall 2026 ending 2026-06-01 would make Gray due Dec 1
  const o = after.outreach || {};
  await api("meta/outreach", { method: "PUT", token: T, body: { value: { ...o, terms: { ...(o.terms || {}), "Fall 2026": { f2End: "2026-06-01" } } } } });
  await page.goto(BASE + "/#/mass-email/survey"); await page.reload(); await page.waitForSelector("#meSurveyInfo");
  check("Graduation date comes from Term setup when filled in", (await page.textContent("#meList")).includes("Gray Fictional"));

  // the server only accepts known campaigns
  const bad = await api("outreach/sent", { method: "POST", token: T, body: { campaign: "other", name: "x", date: "2026-12-10", cwids: ["T0000006"], terms: { T0000006: "x" } } });
  check("Server refuses unknown campaigns", !!bad.error);

  await page.goto(BASE + "/#/mass-email/survey"); await page.waitForSelector("#meSurveyInfo");
  await page.screenshot({ path: process.env.SHOT || "/tmp/alumni-survey.png", fullPage: true });
  check("No page errors", errors.length === 0, errors);
  await browser.close();
  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
