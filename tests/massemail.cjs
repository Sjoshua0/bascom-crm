// Emails → Mass email, on a LOCAL test server with made-up data (run tests/seed.mjs first).
const { chromium } = require("playwright");
const { execSync } = require("child_process");
const fs = require("fs"), path = require("path"), os = require("os");
const BASE = "http://localhost:8888";
const results = [];
const check = (name, ok, detail = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail !== "" ? `  →  ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`); };
const api = async (p, { method = "GET", body, token } = {}) => { const r = await fetch(`${BASE}/api/${p}`, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined }); return r.json(); };
let page;
// read a workbook with the page's own copy of the spreadsheet library
const readRows = (file) => page.evaluate((b64) => { const wb = XLSX.read(b64, { type: "base64" }); return XLSX.utils.sheet_to_json(wb.Sheets.Merge); }, fs.readFileSync(file).toString("base64"));
const unzip = (file) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mass-")); execSync(`unzip -q -o "${file}" -d "${dir}"`); return dir; };

(async () => {
  const T = (await api("login", { method: "POST", body: { email: "coach@example.edu", password: "CoachPass1234" } })).token;
  // made-up Collin addresses for the sample students, plus an opted-out and a withdrawn student
  const db = await api("data", { token: T });
  const set = async (cwid, patch) => { const s = db.students[cwid]; await api(`students/${cwid}`, { method: "PUT", token: T, body: { ...s, ...patch, _base: s } }); };
  await set("T0000001", { emails: ["t0000001.sample@collin.edu", "avery.home@example.com"] });
  await set("T0000002", { emails: ["t0000002.sample@collin.edu"] });
  await set("T0000003", { emails: ["t0000003.sample@collin.edu"], outreachOptOut: { at: "2026-12-01", by: "Casey Coach" } });
  await set("T0000004", { emails: ["t0000004.sample@collin.edu"] });
  await set("T0000006", { emails: ["finley.personal@example.com", "t0000006.sample@collin.edu"] });
  await api("meta/faculty", { method: "PUT", token: T, body: { value: [{ id: "f1", name: "Pat Instructor", emails: ["pat.instructor@example.edu"] }, { id: "f2", name: "Robin Teacher", emails: ["robin.teacher@example.edu", "rt@example.com"] }, { id: "f3", name: "Sam Noemail", emails: [] }] } });

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, timezoneId: "America/Chicago", acceptDownloads: true });
  page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("dialog", (d) => d.accept());
  await page.goto(BASE);
  await page.fill("#loginEmail", "coach@example.edu"); await page.fill("#loginPw", "CoachPass1234");
  await page.click("#loginForm button");
  await page.waitForSelector("#app:not(.hidden)");

  // ---- current students ----
  await page.goto(`${BASE}/#/emails/collin`); await page.waitForTimeout(500);
  await page.click('a[href="#/mass-email"]'); await page.waitForTimeout(600);
  check("Mass email tab opens from Emails", await page.isVisible("#meWrite"));
  await page.click('#meGroups a[href="#/mass-email/students"]'); await page.waitForTimeout(500);
  const listed = await page.$$eval("#meList [data-pick]", (els) => els.map((e) => e.closest("tr").textContent));
  const leftText = await page.textContent("#meLeft").catch(() => "");
  check("Current students: only Collin addresses listed", listed.length >= 3 && listed.every((t) => /@collin\.edu/.test(t)) && !listed.some((t) => /example\.com/.test(t)), listed);
  check("Opted-out student left out with the reason", /Placeholder.*Opted out/.test(leftText), leftText);
  check("Graduates aren't in current students", !listed.some((t) => /Dummy|Indigo/.test(t)));
  // ---- default: one email, everyone in Bcc ----
  check("Bcc is the default way to send", await page.isChecked('[name=meMode][value=bcc]') && !(await page.$("#meZip")));
  check("Copy buttons disabled until there's a subject", await page.isDisabled("[data-copybcc]"));
  await page.fill("#meSubject", "Advising week (Bcc test)");
  await page.fill("#meBody", "Hello {FirstName},\n\nMade-up announcement.\n\n{Signature}");
  check("Names can't be used with Bcc", /can't be used when everyone is in Bcc/.test(await page.textContent("#meWarn")) && await page.isDisabled("[data-copybcc]"));
  await page.fill("#meBody", "Hello BASCOM students,\n\nMade-up announcement.");
  const bccBox = await page.inputValue(".me-batch textarea");
  const bccList = bccBox.split("; ");
  check("Bcc box: the selected students' Collin addresses, separated by ;", bccList.length === listed.length && bccList.every((e) => /^[^;\s]+@collin\.edu$/.test(e)), bccBox);
  check("Preview shows To = your address and the Bcc count", /To:\s*coach@example\.edu/.test(await page.textContent("#mePreview")) && /Bcc:\s*\d+ students/.test(await page.textContent("#mePreview")));
  const href = await page.getAttribute("#meOpen", "href");
  check("Open-email link puts only your address in To (no Bcc list in it)", href.startsWith("mailto:coach%40example.edu?subject=Advising%20week") && !/collin\.edu/.test(decodeURIComponent(href)), href);
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.click("[data-copybcc]"); await page.waitForTimeout(500);
  check("Copy Bcc puts the addresses on the clipboard", (await page.evaluate(() => navigator.clipboard.readText())) === bccBox);
  await page.waitForSelector("#meMarkSent");
  await page.click("#meMarkSent"); await page.waitForTimeout(1500);
  const afterBcc = await api("data", { token: T });
  check("Bcc send marked sent on each student's record", Object.values(afterBcc.students).filter((s) => (s.outreachLog || []).some((e) => e.c === "mass" && e.name === "Advising week (Bcc test)")).length === bccList.length);
  // ---- separate email to each person (mail merge) ----
  await page.check('[name=meMode][value=merge]'); await page.waitForTimeout(500);
  await page.fill("#meSubject", "");
  check("Download disabled until there's a subject", await page.isDisabled("#meZip"));
  await page.fill("#meSubject", "Spring registration reminder");
  await page.fill("#meBody", "Hello {FirstName},\n\nRegistration opens soon (made-up test message).\n\n{Signature}");
  check("Preview fills in the first person's name", /Hello Blake,|Hello Avery,|Hello Devon,|Hello Harper,|Hello Kai,/.test(await page.textContent("#mePreview")), await page.textContent("#mePreview"));
  await page.fill("#meBody", "Hello {Nickname}");
  check("Unknown field is flagged and blocks download", /Unknown field/.test(await page.textContent("#meWarn")) && await page.isDisabled("#meZip"));
  await page.fill("#meBody", "Hello {FirstName},\n\nRegistration opens soon (made-up test message).");
  // untick one student
  const firstKey = await page.$eval("#meList [data-pick]", (e) => e.dataset.pick);
  await page.uncheck(`[data-pick="${firstKey}"]`); await page.waitForTimeout(400);
  const n = await page.$$eval("#meList [data-pick]:checked", (els) => els.length);
  await page.check("#meDrafts");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#meZip")]);
  const zipPath = path.join(os.tmpdir(), dl.suggestedFilename()); await dl.saveAs(zipPath);
  const dir = unzip(zipPath);
  const files = execSync(`cd "${dir}" && find . -type f | sort`).toString().trim().split("\n");
  const xl = files.find((f) => f.endsWith(".xlsx")), doc = files.find((f) => f.endsWith(".docx"));
  const rows = await readRows(path.join(dir, xl));
  check("Data file has one row per selected student, one address each", rows.length === n && rows.every((r) => /^[^;,\s]+@collin\.edu$/.test(r.Email)) && !rows.some((r) => r.Email.startsWith(firstKey.toLowerCase())), rows);
  const emls = files.filter((f) => f.endsWith(".eml"));
  const emlOk = emls.length === n && emls.every((f) => { const t = fs.readFileSync(path.join(dir, f), "utf8"); return (t.match(/^To: /gm) || []).length === 1 && !/^(Cc|Bcc):/mi.test(t) && /Subject: Spring registration reminder/.test(t); });
  check("One .eml draft per person: single To, no CC/BCC", emlOk, emls.length);
  const docXml = execSync(`unzip -p "${path.join(dir, doc)}" word/document.xml`).toString();
  check("Word document has the FirstName merge field", /MERGEFIELD FirstName/.test(docXml));
  const how = fs.readFileSync(path.join(dir, "HOW-TO-SEND.txt"), "utf8");
  check("How-to has the subject and the one-person-per-email rule", /Subject line:\s+Spring registration reminder/.test(how) && /never put several students in To, CC or BCC/.test(how));
  await page.waitForSelector("#meMarkSent");
  await page.click("#meMarkSent"); await page.waitForTimeout(1500);
  const after = await api("data", { token: T });
  const logged = Object.values(after.students).filter((s) => (s.outreachLog || []).some((e) => e.c === "mass" && e.name === "Spring registration reminder"));
  check("Mark as sent logs it on each student's record", logged.length === n, logged.length);
  await page.goto(`${BASE}/#/student/${logged[0].cwid}`); await page.waitForTimeout(800);
  check("Shows in the student's Outreach emails", /MASS\s*Spring registration reminder/.test(await page.textContent("#xOutreach").catch(() => "")));

  // ---- alumni ----
  await page.goto(`${BASE}/#/mass-email/alumni`); await page.waitForTimeout(700);
  const alum = await page.$$eval("#meList [data-pick]", (els) => els.map((e) => e.closest("tr").textContent));
  check("Alumni: personal email preferred", alum.some((t) => /Dummy.*finley\.personal@example\.com/.test(t)) && !alum.some((t) => /Sample.*Avery/.test(t)), alum);
  check("Draft is separate per group", (await page.inputValue("#meSubject")) === "");

  // ---- instructors ----
  await page.goto(`${BASE}/#/mass-email/instructors`); await page.waitForTimeout(700);
  const inst = await page.$$eval("#meList [data-pick]", (els) => els.map((e) => e.closest("tr").textContent));
  check("Instructors listed with their first email; no-email one left out", inst.length === 2 && inst.some((t) => /Robin Teacher.*robin\.teacher@example\.edu/.test(t)) && /Sam Noemail: No email on file/.test(await page.textContent("#meLeft")), inst);
  await page.check('[name=meMode][value=merge]'); await page.waitForTimeout(400);
  await page.fill("#meSubject", "Faculty meeting"); await page.fill("#meBody", "Dear {FirstName} {LastName},\n\nMade-up test.");
  check("Instructor preview uses first and last name", /Dear (Pat Instructor|Robin Teacher),/.test(await page.textContent("#mePreview")));
  const [dl2] = await Promise.all([page.waitForEvent("download"), page.click("#meZip")]);
  const z2 = path.join(os.tmpdir(), "inst-" + dl2.suggestedFilename()); await dl2.saveAs(z2);
  const d2 = unzip(z2); const r2 = await readRows(path.join(d2, fs.readdirSync(d2).find((f) => f.endsWith(".xlsx"))));
  check("Instructor data file: 2 rows", r2.length === 2 && r2.every((r) => r.Email && !/;/.test(r.Email)));
  check("No 'mark as sent' for instructors (no student records)", !(await page.$("#meMarkSent")));
  const log = await api(`audit?month=${new Date().toISOString().slice(0, 7)}`, { token: T });
  check("Downloads recorded in the audit log", log.entries.filter((e) => /Mass email package/.test(e.summary || "")).length >= 2);

  // draft survives a reload
  await page.reload(); await page.waitForSelector("#app:not(.hidden)"); await page.goto(`${BASE}/#/mass-email/instructors`); await page.waitForTimeout(700);
  check("Draft kept after reload", (await page.inputValue("#meSubject")) === "Faculty meeting");
  // phone width
  await page.setViewportSize({ width: 390, height: 800 }); await page.waitForTimeout(400);
  check("No sideways scrolling on a phone", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  check("No page errors", !errors.length, errors);
  await browser.close();
  console.log(`RESULT: ${results.every(Boolean) ? "PASS" : "FAIL"} (${results.filter(Boolean).length}/${results.length})`);
})().catch((e) => { console.error(e); console.log("RESULT: FAIL"); process.exit(1); });
