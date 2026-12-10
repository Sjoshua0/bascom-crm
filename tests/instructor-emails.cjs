// Emails → Instructors, on a LOCAL test server with made-up data (run tests/seed.mjs first).
const { chromium } = require("playwright");
const fs = require("fs");
const BASE = "http://localhost:8888";
const results = [];
const check = (name, ok, detail = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail !== "" ? `  →  ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`); };
const api = async (p, { method = "GET", body, token } = {}) => { const r = await fetch(`${BASE}/api/${p}`, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined }); return r.json(); };

(async () => {
  const T = (await api("login", { method: "POST", body: { email: "coach@example.edu", password: "CoachPass1234" } })).token;
  // made-up instructors: two teach in Spring 2027, one in Fall 2026 only, one has no email
  await api("meta/faculty", { method: "PUT", token: T, body: { value: [
    { id: "f1", name: "Pat Instructor", emails: ["pat.instructor@example.edu"], teaching: [{ id: "t1", season: "Spring", year: 2027, course: "TEST 1001" }] },
    { id: "f2", name: "Robin Teacher", emails: ["robin.teacher@example.edu", "rt@example.com"], teaching: [{ id: "t2", season: "Spring 2", year: 2027, course: "TEST 2002" }, { id: "t3", season: "Fall", year: 2026, course: "TEST 3003" }] },
    { id: "f3", name: "Sam Noemail", emails: [], teaching: [{ id: "t4", season: "Spring", year: 2027, course: "TEST 4004" }] },
    { id: "f4", name: "Alex Adjunct", emails: ["alex.adjunct@example.edu"], teaching: [{ id: "t5", season: "Fall 1", year: 2026, course: "TEST 5005" }] },
  ] } });

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, timezoneId: "America/Chicago", acceptDownloads: true });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(BASE);
  await page.fill("#loginEmail", "coach@example.edu"); await page.fill("#loginPw", "CoachPass1234");
  await page.click("#loginForm button");
  await page.waitForSelector("#app:not(.hidden)");
  await page.evaluate(() => sessionStorage.removeItem("bascom.emailFilter.inst"));

  await page.goto(BASE + "/#/emails/collin");
  await page.waitForSelector(".tabs");
  const tabText = await page.textContent(".tabs");
  check("Emails tab bar has an Instructors tab with a count", /Instructors \(4\)/.test(tabText), tabText);

  await page.click('.tabs a[href="#/emails/instructors"]');
  await page.waitForSelector("#eiTable");
  check("Instructors tab is active", (await page.getAttribute('.tabs a[href="#/emails/instructors"]', "class")).includes("active"));
  let box = await page.inputValue("#eiBox");
  check("All instructors: every address, deduplicated, ; separated", box === "alex.adjunct@example.edu; pat.instructor@example.edu; robin.teacher@example.edu; rt@example.com", box);
  check("Wording says Bcc", /Bcc/.test(await page.textContent(".page-head .muted")));
  const missing = await page.textContent(".panel .err");
  check("Instructor without email listed", /1 instructor has no email on file: Sam Noemail/.test(missing), missing);

  const opts = await page.$$eval("#eiSem option", (o) => o.map((x) => x.textContent));
  check("Semester choices: current + next two", JSON.stringify(opts) === JSON.stringify(["All instructors", "Teaching in Fall 2026", "Teaching in Spring 2027", "Teaching in Summer 2027"]), opts);

  await page.selectOption("#eiSem", { label: "Teaching in Spring 2027" });
  await page.waitForFunction(() => document.querySelector("#eiTable thead").textContent.includes("Spring 2027"));
  box = await page.inputValue("#eiBox");
  check("Spring 2027 filter: Pat and Robin only", box === "pat.instructor@example.edu; robin.teacher@example.edu; rt@example.com", box);
  const rowsTxt = await page.textContent("#eiTable tbody");
  check("Courses column shows the Spring 2027 courses", rowsTxt.includes("TEST 1001") && rowsTxt.includes("TEST 2002") && !rowsTxt.includes("TEST 3003"), rowsTxt);
  check("Sam (no email) flagged for Spring 2027", /Sam Noemail/.test(await page.textContent(".panel .err")));

  await page.selectOption("#eiSem", { label: "Teaching in Fall 2026" });
  await page.waitForFunction(() => document.querySelector("#eiTable thead").textContent.includes("Fall 2026"));
  box = await page.inputValue("#eiBox");
  check("Fall 2026 filter: Alex and Robin", box === "alex.adjunct@example.edu; robin.teacher@example.edu; rt@example.com", box);

  await page.selectOption("#eiSem", { label: "Teaching in Summer 2027" });
  await page.waitForFunction(() => document.querySelector("#eiTable thead").textContent.includes("Summer 2027"));
  check("Summer 2027: nobody, Copy disabled", (await page.inputValue("#eiBox")) === "" && (await page.isDisabled("#eiCopy")));

  await page.selectOption("#eiSem", { label: "All instructors" });
  await page.waitForFunction(() => !document.querySelector("#eiTable thead").textContent.includes("Teaching"));
  await page.fill("#eiQ", "robin"); await page.press("#eiQ", "Enter");
  await page.waitForFunction(() => document.querySelector("#eiBox").value === "robin.teacher@example.edu; rt@example.com");
  check("Search narrows to Robin", true);
  await page.fill("#eiQ", ""); await page.press("#eiQ", "Enter");
  await page.waitForFunction(() => document.querySelector("#eiBox").value.includes("alex"));

  await page.selectOption("#eiSep", { label: "Separate with , (Gmail)" });
  await page.waitForFunction(() => document.querySelector("#eiBox").value.includes(", "));
  await page.click("#eiCopy");
  await page.waitForTimeout(300);
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  check("Copy all puts addresses on clipboard", clip === "alex.adjunct@example.edu, pat.instructor@example.edu, robin.teacher@example.edu, rt@example.com", clip);
  await page.click('#eiTable [data-copy*="robin"]');
  await page.waitForTimeout(300);
  check("Per-row Copy", (await page.evaluate(() => navigator.clipboard.readText())) === "robin.teacher@example.edu, rt@example.com");

  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#eiCsv")]);
  const csv = fs.readFileSync(await dl.path(), "utf8");
  check("CSV has header and one row per address", csv.split("\r\n").length === 5 && csv.startsWith('"Instructor","Email"') && csv.includes('"Robin Teacher","rt@example.com"'), csv);

  await page.waitForTimeout(1000);
  const audit = await api("audit", { token: T });
  const entries = JSON.stringify(audit);
  check("Copy and CSV logged in the audit log", entries.includes("Copied 4 instructor email addresses") && entries.includes("CSV of 4 instructor email addresses"));

  // tab links on the other pages
  for (const h of ["#/outreach", "#/mass-email", "#/outreach-settings"]) {
    await page.goto(BASE + "/" + h); await page.waitForSelector(".tabs");
    check(`Instructors tab link on ${h}`, (await page.$('.tabs a[href="#/emails/instructors"]')) !== null);
  }
  // student tabs unchanged
  await page.goto(BASE + "/#/emails/collin"); await page.waitForSelector("#emBox");
  check("Collin tab still works", (await page.getAttribute('.tabs a[href="#/emails/collin"]', "class")).includes("active"));

  await page.goto(BASE + "/#/emails/instructors"); await page.waitForSelector("#eiTable");
  await page.screenshot({ path: process.env.SHOT || "/tmp/instructor-emails.png", fullPage: true });
  check("No page errors", errors.length === 0, errors);
  await browser.close();
  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
