// Outreach settings → Term setup: year dropdowns, copy-as-text, Mass email "Insert term dates".
// LOCAL test server with made-up data only (run tests/seed.mjs first).
const { chromium } = require("playwright");
const BASE = "http://localhost:8888";
const results = [];
const check = (name, ok, detail = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail !== "" ? `  →  ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`); };
const api = async (p, { method = "GET", body, token } = {}) => { const r = await fetch(`${BASE}/api/${p}`, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined }); return r.json(); };

(async () => {
  const T = (await api("login", { method: "POST", body: { email: "coach@example.edu", password: "CoachPass1234" } })).token;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, timezoneId: "America/Chicago" });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(BASE);
  await page.fill("#loginEmail", "coach@example.edu"); await page.fill("#loginPw", "CoachPass1234");
  await page.click("#loginForm button");
  await page.waitForSelector("#app:not(.hidden)");
  await page.evaluate(() => { try { localStorage.removeItem("bascom.mass.draft.alumni"); } catch {} });

  await page.goto(BASE + "/#/outreach-settings"); await page.waitForSelector(".os-term");
  const card = (i) => page.locator(".os-term").nth(i);
  const heads = await page.$$eval(".os-term", (b) => b.map((x) => `${x.querySelector("h3").firstChild.textContent.trim()} ${x.querySelector("[data-year]").value}`));
  check("Cards show season + year dropdown", JSON.stringify(heads) === JSON.stringify(["Fall 2026", "Spring 2027", "Summer 2027", "Fall 2027"]), heads);
  const years = await card(0).locator("[data-year] option").allTextContents();
  check("Year dropdown offers a range of years", years.includes("2025") && years.includes("2030"), years);

  // fill Fall 2026 (made-up dates)
  const fill = async (i, k, v) => card(i).locator(`[data-t="${k}"]`).fill(v);
  await fill(0, "f1Start", "2026-08-24"); await fill(0, "f1End", "2026-10-18"); await fill(0, "f2Start", "2026-10-19"); await fill(0, "f2End", "2026-12-13");
  await fill(0, "regOpen", "2026-04-01"); await fill(0, "gradAppDeadline", "2026-10-15");
  let tpl = await page.inputValue("#osTermText");
  check("Template text updates as you type", tpl.startsWith("Fall 2026 key dates\n• 1st 8-week session: Monday, August 24, 2026 to Sunday, October 18, 2026") && tpl.includes("• Graduation application deadline: Thursday, October 15, 2026"), tpl);
  check("Empty dates are left out of the template", !tpl.includes("Last day to register (2nd 8-week)") && !tpl.includes("Final grades posted"), tpl);

  await card(0).locator("[data-copyterm]").click(); await page.waitForTimeout(300);
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  check("Copy dates copies that semester's block", clip.startsWith("Fall 2026 key dates\n") && !clip.includes("Spring 2027"), clip);

  // edits survive switching a card's year back and forth
  await fill(1, "regOpen", "2026-11-02");
  await card(1).locator("[data-year]").selectOption("2028");
  check("Switching year loads that semester (empty)", (await card(1).locator('[data-t="regOpen"]').inputValue()) === "" && (await card(1).getAttribute("data-sem")) === "Spring 2028");
  await fill(1, "regOpen", "2027-11-01");
  await card(1).locator("[data-year]").selectOption("2027");
  check("Typed dates kept when you switch back", (await card(1).locator('[data-t="regOpen"]').inputValue()) === "2026-11-02");

  // duplicate semester is refused
  await card(3).locator("[data-year]").selectOption("2026");
  await page.click("#osSave"); await page.waitForTimeout(400);
  check("Same semester twice is refused", /Fall 2026 is shown twice/.test(await page.textContent("body")));
  await card(3).locator("[data-year]").selectOption("2028");
  await fill(3, "f1Start", "2028-08-28");
  await page.click("#osSave"); await page.waitForTimeout(1200);
  const db = await api("data", { token: T });
  const terms = db.outreach?.terms || {};
  check("Saved Fall 2026 dates", terms["Fall 2026"]?.f1End === "2026-10-18" && terms["Fall 2026"]?.gradAppDeadline === "2026-10-15", terms["Fall 2026"]);
  check("Saved Spring 2027 and the switched-away Spring 2028", terms["Spring 2027"]?.regOpen === "2026-11-02" && terms["Spring 2028"]?.regOpen === "2027-11-01", { s27: terms["Spring 2027"], s28: terms["Spring 2028"] });
  check("Fall 2028 start saved to the shared term calendar", db.termCalendar?.["F1 28"] === "2028-08-28" && db.termCalendar?.["F1 26"] === "2026-08-24", db.termCalendar);

  // bad order is refused
  await page.goto(BASE + "/#/outreach-settings"); await page.waitForSelector(".os-term");
  await card(0).locator('[data-t="f1End"]').fill("2026-08-01");
  await page.click("#osSave"); await page.waitForTimeout(400);
  check("Start after end is refused", /Fall 2026: 1st 8-week starts is after 1st 8-week ends/.test(await page.textContent("body")));

  // Mass email: insert term dates
  await page.goto(BASE + "/#/mass-email/alumni"); await page.waitForSelector("#meTerm");
  const opts = await page.$$eval("#meTerm option", (o) => o.map((x) => x.textContent));
  check("Mass email lists semesters that have dates", JSON.stringify(opts) === JSON.stringify(["Insert term dates…", "Fall 2026", "Spring 2027", "Spring 2028", "Fall 2028"]), opts);
  await page.fill("#meBody", "Hello,\n\n");
  await page.evaluate(() => { const t = document.querySelector("#meBody"); t.setSelectionRange(t.value.length, t.value.length); });
  await page.selectOption("#meTerm", "Fall 2026");
  const body = await page.inputValue("#meBody");
  check("Insert term dates adds the block at the cursor", body.startsWith("Hello,\n\nFall 2026 key dates\n• 1st 8-week session: Monday, August 24, 2026"), body);
  check("Dropdown resets after inserting", (await page.inputValue("#meTerm")) === "");
  const prev = await page.textContent("#mePreview");
  check("Preview shows the dates", prev.includes("Fall 2026 key dates"), prev);

  // alumni survey link on Outreach settings, usable as {SurveyLink} in Mass email
  const SURVEY = "https://www.surveymonkey.com/r/KWKTMQ8";
  await page.goto(BASE + "/#/outreach-settings"); await page.waitForSelector('[data-link="alumniSurvey"]');
  check("Survey link field is prefilled", (await page.inputValue('[data-link="alumniSurvey"]')) === SURVEY);
  await card(0).locator('[data-t="f1End"]').fill("2026-10-18");
  await page.click("#osSave"); await page.waitForTimeout(1200);
  check("Survey link saved", (await api("data", { token: T })).outreach?.links?.alumniSurvey === SURVEY);
  await page.goto(BASE + "/#/mass-email/alumni"); await page.waitForSelector('[data-ins="SurveyLink"]');
  await page.fill("#meSubject", "Alumni survey"); await page.fill("#meBody", "Please take our survey: ");
  await page.evaluate(() => { const t = document.querySelector("#meBody"); t.setSelectionRange(t.value.length, t.value.length); });
  await page.click('[data-ins="SurveyLink"]');
  check("{SurveyLink} button available in Bcc mode", (await page.inputValue("#meBody")) === "Please take our survey: {SurveyLink}");
  check("Preview shows the survey link", (await page.textContent("#mePreview")).includes(SURVEY));
  check("No unknown-field warning", !(await page.textContent("#meWarn")).includes("SurveyLink"));
  await page.click("#meCopyBody"); await page.waitForTimeout(300);
  check("Copied message has the real link", (await page.evaluate(() => navigator.clipboard.readText())).includes(SURVEY));
  // clearing it is respected (not refilled)
  await page.goto(BASE + "/#/outreach-settings"); await page.waitForSelector('[data-link="alumniSurvey"]');
  await page.fill('[data-link="alumniSurvey"]', ""); await page.click("#osSave"); await page.waitForTimeout(1200);
  await page.goto(BASE + "/#/outreach-settings"); await page.waitForSelector('[data-link="alumniSurvey"]');
  check("Cleared survey link stays cleared", (await page.inputValue('[data-link="alumniSurvey"]')) === "");
  await page.fill('[data-link="alumniSurvey"]', SURVEY); await page.click("#osSave"); await page.waitForTimeout(1200);

  await page.goto(BASE + "/#/outreach-settings"); await page.waitForSelector(".os-term");
  await page.screenshot({ path: process.env.SHOT || "/tmp/term-setup.png", fullPage: true });
  check("No page errors", errors.length === 0, errors);
  await browser.close();
  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
