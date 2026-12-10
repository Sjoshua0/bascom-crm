// Loads MADE-UP sample records into a local test server (never the live site).
// Usage: node tests/seed.mjs [http://localhost:8888]
const BASE = process.argv[2] || "http://localhost:8888";
if (!/localhost|127\.0\.0\.1/.test(BASE)) { console.error("Refusing to seed anything but a local test server."); process.exit(1); }
const call = async (path, { method = "GET", body, token } = {}) => {
  const r = await fetch(`${BASE}/api/${path}`, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${j.error || ""}`);
  return j;
};
const st = await call("status");
let token;
if (st.setupNeeded) token = (await call("setup", { method: "POST", body: { setupKey: "setupkey123", name: "Casey Coach", email: "coach@example.edu", password: "CoachPass1234" } })).token;
else token = (await call("login", { method: "POST", body: { email: "coach@example.edu", password: "CoachPass1234" } })).token;
const users = await call("users", { token });
if (!users.some((u) => u.email === "advisor@example.edu")) await call("users", { method: "POST", token, body: { name: "Alex Advisor", email: "advisor@example.edu", role: "advisor", password: "TempPass12345" } });

const C = ["MHSM 3305", "MHSM 3310", "MHSM 3311", "MHSM 3313", "MHSM 3315", "MHSM 3320", "MHSM 3335", "MHSM 4302", "MHSM 4312", "MHSM 4315", "MHSM 4440"];
const all = (v) => Object.fromEntries(C.map((c) => [c, v]));
const S = [
  { cwid: "T0000001", first: "Avery", last: "Sample", status: "Active", concentration: "Healthcare Leadership", startTerm: "Fall 2025", gradTerm: "Spring 2027",
    courses: { ...Object.fromEntries(C.slice(0, 5).map((c) => [c, "COMPLETE"])), "MHSM 3320": "F2 26", "MHSM 3335": "S 27" }, genEd: "Complete", lower44: "Complete", transcripts: "Evaluated" },
  { cwid: "T0000002", first: "Blake", last: "Example", status: "Active", startTerm: "Spring 2026", gradTerm: "Fall 2027", courses: { "MHSM 3305": "COMPLETE", "MHSM 3310": "F2 26" }, genEd: "Needed", lower44: "In progress", transcripts: "Received – evaluation pending" },
  { cwid: "T0000003", first: "Casey", last: "Placeholder", status: "Active", startTerm: "Fall 2024", gradTerm: "Fall 2026", courses: all("COMPLETE"), genEd: "Complete", lower44: "Complete", transcripts: "Evaluated" },
  { cwid: "T0000004", first: "Devon", last: "Testcase", status: "Admitted", startTerm: "Spring 2027", courses: { "MHSM 3305": "S1 27" }, transcripts: "Needed" },
  { cwid: "T0000005", first: "Emery", last: "Mockrecord", status: "Inactive", inactiveReason: "Personal", courses: { "MHSM 3305": "COMPLETE" } },
  { cwid: "T0000006", first: "Finley", last: "Dummy", status: "Graduated", gradTerm: "Spring 2026", courses: all("COMPLETE"), genEd: "Complete", lower44: "Complete" },
  { cwid: "T0000007", first: "Gray", last: "Fictional", status: "Prospect", transcripts: "Sent" },
  { cwid: "T0000008", first: "Harper", last: "Madeup", status: "Active", startTerm: "Fall 2025", gradTerm: "Spring 2027", courses: { "MHSM 3305": "COMPLETE", "MHSM 3311": "F1 26", "MHSM 3313": "F1 26" } },
];
for (const s of S) {
  s.emails = [`${s.first.toLowerCase()}.${s.last.toLowerCase()}@example.edu`];
  s.activity = [{ id: `act-${s.cwid}`, type: "Email", date: "2026-11-02", text: "Sample note (made up)", by: "Casey Coach" }];
  s.tasks = []; s.core = []; s.createdAt = "2026-10-01T15:00:00.000Z";
  await call(`students/${s.cwid}`, { method: "PUT", token, body: { ...s, _base: null } });
}
await call("meta/faculty", { method: "PUT", token, body: { value: [{ id: "f1", name: "Pat Instructor", email: "pat.instructor@example.edu" }] } });
console.log(`seeded ${S.length} made-up students`);
