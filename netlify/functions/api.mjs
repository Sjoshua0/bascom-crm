// BASCOM CRM API: one Netlify Function behind /api/*.
// Rebuilt December 2026 after the original server source was lost. Every route, rule and stored shape
// matches the live site (recovered from the pages that call it and from saved copies of the original code).
import crypto from "node:crypto";
import {
  store, json, readKey, mutateKey, DB_KEY, USERS_KEY, emptyDb, nowIso, nowLocalIn,
  hashPassword, checkPassword, signToken, verifyToken,
} from "../lib/shared.mjs";
import { emailConfigured, runDigest } from "../lib/digest-core.mjs";

export const config = { path: "/api/*" };

const HISTORY_CAP = 80;
const SNAPSHOT_CAP = 30;
const MERGE_WINDOW_MS = 10 * 60 * 1000;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const ADMIN_META = new Set(["settings", "onboarding", "termCalendar", "metricDefs", "alertRules", "degreePlan", "outreach", "outreachTemplates"]);
const EDITABLE_META = new Set(["sections", "faculty", ...ADMIN_META]);
const RECORD_SKIP = new Set(["updatedAt", "updatedBy", "updatedById", "_base"]);
const CLIENT_AUDIT_ACTIONS = new Set(["export.data", "export.backup"]);

const uid = () => crypto.randomUUID();
const normEmail = (e) => String(e || "").trim().toLowerCase();
const fullName = (s) => `${s?.first || ""} ${s?.last || ""}`.trim() || s?.cwid || "";
const err = (message, status = 400) => Object.assign(new Error(message), { status });
const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, active: u.active !== false, digest: !!u.digest, digestNames: !!u.digestNames, lastLogin: u.lastLogin || null, createdAt: u.createdAt || null });
const today = () => nowLocalIn().slice(0, 10);

// ---------- audit log (audit/YYYY-MM) ----------
async function audit(user, action, details = {}) {
  const key = `audit/${nowIso().slice(0, 7)}`;
  const entry = { id: uid(), at: nowIso(), by: user?.name || "system", byId: user?.id || null, action, ...details };
  await mutateKey(key, [], (list) => {
    const last = list[list.length - 1];
    // collapse rapid autosaves of the same student by the same person
    if (action === "student.update" && last && last.action === action && last.byId === entry.byId && last.cwid === entry.cwid &&
        Date.now() - Date.parse(last.at) < MERGE_WINDOW_MS) {
      last.at = entry.at;
      last.summary = [...new Set([...(last.summary || "").split("; "), ...(entry.summary || "").split("; ")])].filter(Boolean).join("; ").slice(0, 500);
      return;
    }
    list.push(entry);
  });
}

// ---------- per-student change history (history/<cwid>) ----------
function diffStudent(a = {}, b = {}) {
  const out = [];
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (RECORD_SKIP.has(k)) continue;
    const x = a[k], y = b[k];
    if (JSON.stringify(x ?? null) === JSON.stringify(y ?? null)) continue;
    if (k === "reqs") {
      const fmt = (r) => (r ? [r.status, r.verified, r.source].filter(Boolean).join(" · ") : "");
      const xs = new Map((x || []).map((r) => [r.id, r])), ys = new Map((y || []).map((r) => [r.id, r]));
      for (const id of new Set([...xs.keys(), ...ys.keys()])) {
        const r1 = xs.get(id), r2 = ys.get(id);
        if (JSON.stringify(r1) !== JSON.stringify(r2)) out.push({ field: `Requirement: ${(r2 || r1).name}`, from: fmt(r1), to: r2 ? fmt(r2) : "removed" });
      }
    } else if (k === "courses") {
      const cs = new Set([...Object.keys(x || {}), ...Object.keys(y || {})]);
      for (const c of cs) if ((x || {})[c] !== (y || {})[c]) out.push({ field: c, from: (x || {})[c] || "", to: (y || {})[c] || "" });
    } else if (Array.isArray(x) || Array.isArray(y)) {
      const n1 = (x || []).length, n2 = (y || []).length;
      const label = { activity: "Activity log", tasks: "Follow-ups", core: "Core components", emails: "Emails" }[k] || k;
      out.push({ field: label, from: `${n1} item${n1 === 1 ? "" : "s"}`, to: n1 === n2 ? `${n2} (edited)` : `${n2} item${n2 === 1 ? "" : "s"}` });
    } else if (x && typeof x === "object" || y && typeof y === "object") {
      out.push({ field: k, from: x ? "(set)" : "", to: y ? "(changed)" : "removed" });
    } else {
      out.push({ field: k, from: String(x ?? "").slice(0, 120), to: String(y ?? "").slice(0, 120) });
    }
  }
  return out;
}
async function recordHistory(user, cwid, before, after, action = "edit") {
  await mutateKey(`history/${cwid}`, [], (list) => {
    const last = list[0];
    if (action === "edit" && last && last.action === "edit" && last.byId === user.id && Date.now() - Date.parse(last.at) < MERGE_WINDOW_MS) {
      last.at = nowIso();
      last.changes = diffStudent(last.before, after);
      if (!last.changes.length) list.shift();
      return;
    }
    const changes = diffStudent(before || {}, after || {});
    if (!changes.length && action === "edit") return;
    list.unshift({ id: uid(), at: nowIso(), by: user.name, byId: user.id, action, changes, before: before || null });
    list.length = Math.min(list.length, HISTORY_CAP);
  });
}
async function recordHistoryMany(user, befores, afters, action) {
  const entries = Object.entries(befores);
  for (let i = 0; i < entries.length; i += 25) {
    await Promise.all(entries.slice(i, i + 25).map(([cwid, before]) => recordHistory(user, cwid, before, afters[cwid], action).catch(() => {})));
  }
}

// ---------- restore points (snapshots/<id> + snapshots-index) ----------
async function takeSnapshot(user, reason) {
  const { data: db } = await readKey(DB_KEY, emptyDb());
  const id = nowIso().replace(/[:.]/g, "-");
  await store().setJSON(`snapshots/${id}`, db);
  let removed = [];
  await mutateKey("snapshots-index", [], (list) => {
    list.unshift({ id, at: nowIso(), by: user.name, reason, students: Object.keys(db.students || {}).length });
    removed = list.splice(SNAPSHOT_CAP);
  });
  for (const r of removed) await store().delete(`snapshots/${r.id}`).catch(() => {});
  return id;
}

// ---------- terms (server copy of the client's rules) ----------
const SEASON_ORDER_S = { S1: 1, S: 1, S2: 2, Sm: 3, F1: 4, F: 4, F2: 5 };
function parseTermS(code) { const m = String(code || "").match(/^(S1|S2|S|Sm|F1|F2|F)\s+(\d{2})$/); if (!m) return null; const y = 2000 + Number(m[2]); return { season: m[1], year: y, order: y * 10 + SEASON_ORDER_S[m[1]] }; }
function termEndS(v) { const t = parseTermS(v); if (!t) return null; return t.season === "F" ? t.year * 10 + 5 : t.season === "S" ? t.year * 10 + 2 : t.order; }
// current 8-week term, on the Central calendar
function currentTermOrderS() {
  const [y, m1, day] = today().split("-").map(Number), m = m1 - 1;
  const s = m < 2 || (m === 2 && day < 10) ? "S1" : m < 5 ? "S2" : m < 7 ? "Sm" : m < 9 || (m === 9 && day < 15) ? "F1" : "F2";
  return y * 10 + SEASON_ORDER_S[s];
}
const semOfS = (o) => Math.floor(o / 10) * 10 + ({ 1: 1, 2: 1, 3: 3, 4: 4, 5: 4 }[o % 10]);
const semLabelS = (order) => `${{ 1: "Spring", 2: "Spring", 3: "Summer", 4: "Fall", 5: "Fall" }[order % 10]} ${Math.floor(order / 10)}`;
const semBlocks = (order) => { const y = Math.floor(order / 10), s = order % 10; return s <= 2 ? [y * 10 + 1, y * 10 + 2] : s === 3 ? [y * 10 + 3] : [y * 10 + 4, y * 10 + 5]; };
const inSemester = (v, order) => { const t = parseTermS(v); if (!t) return false; const sp = [t.order, termEndS(v)]; const b = semBlocks(order); return sp[0] <= b[b.length - 1] && sp[1] >= b[0]; };
const TERM_CODE_S = (o) => `${{ 1: "S1", 2: "S2", 3: "Sm", 4: "F1", 5: "F2" }[o % 10]} ${String(Math.floor(o / 10)).slice(-2)}`;
const inTermS = (v, o) => { const t = parseTermS(v); return !!t && t.order <= o && termEndS(v) >= o; };

// a stored timestamp's calendar date in the CRM's time zone (Central), not UTC
const localDateOf = (iso) => { if (!iso) return ""; const s = String(iso); if (s.length <= 10) return s; return new Intl.DateTimeFormat("en-CA", { timeZone: process.env.APP_TIMEZONE || "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(s)); };
const addDaysIso = (iso, n) => { const d = new Date(String(iso).slice(0, 10) + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (a, b) => Math.round((new Date(String(b).slice(0, 10) + "T12:00:00Z") - new Date(String(a).slice(0, 10) + "T12:00:00Z")) / 86400000);
const semOrderOfLabel = (label) => { const m = String(label || "").match(/^(Spring|Summer|Fall) (\d{4})$/); return m ? Number(m[2]) * 10 + { Spring: 1, Summer: 3, Fall: 4 }[m[1]] : null; };

// ---------- lifecycle stages ----------
const STAGE_STATUS = { Inquiry: "Prospect", Applied: "Prospect", "Transcript Evaluated": "Prospect", Admitted: "Admitted", Enrolled: "Active", Persisting: "Active", Graduated: "Graduated", "Placed/Promoted": "Graduated", "Stopped Out": "Inactive", Withdrawn: "Inactive" };
const currentStage = (s) => ((s.stages || []).at(-1) || {}).to || null;
function stageForStatus(status, cur) {
  if (!status || status === "Unverified") return null;
  if (cur && STAGE_STATUS[cur] === status) return cur; // already consistent (e.g. Applied is still a Prospect)
  return { Prospect: "Inquiry", Admitted: "Admitted", Active: "Enrolled", Inactive: "Stopped Out", Graduated: "Graduated" }[status] || null;
}
function addStage(s, to, by, source, note = "", extra = {}) {
  const from = currentStage(s);
  if (!to || to === from) return false;
  s.stages = [...(s.stages || []), { id: uid(), from, to, date: nowIso(), by, note, source, ...extra }];
  return true;
}
// keep stage and status in step after any save, and keep transcript received/evaluated dates
function syncStage(before, rec, byName, via) {
  const added = (rec.stages || []).length > ((before && before.stages) || []).length;
  if (!before) { if (!added) addStage(rec, stageForStatus(rec.status, null), byName, "staff", via === "import" ? "Added by spreadsheet import" : "Added to the CRM"); }
  else if (added) {
    const st = STAGE_STATUS[currentStage(rec)]; if (st && rec.status !== st && rec.status !== "Unverified") rec.status = st;
  }
  else if (rec.status !== before.status) {
    const to = stageForStatus(rec.status, currentStage(rec));
    if (to) addStage(rec, to, byName, "auto", `Status changed to ${rec.status === "Graduated" ? "Alumni" : rec.status}${via !== "record" ? ` (${via})` : ""}`, rec.status === "Active" ? { term: semLabelS(currentTermOrderS()) } : {});
  }
  // transcript dates for turnaround reporting
  const tPrev = before?.transcripts || "", tNow = rec.transcripts || "";
  if (tNow !== tPrev) {
    rec.transcriptDates = { ...(rec.transcriptDates || {}) };
    if (tNow === "Received – evaluation pending" && !rec.transcriptDates.received) rec.transcriptDates.received = today();
    if (tNow === "Evaluated") {
      // keep a date that came with this save (typed or imported); otherwise today
      if (!rec.transcriptDates.evaluated || rec.transcriptDates.evaluated === before?.transcriptDates?.evaluated) rec.transcriptDates.evaluated = today();
      if (["Inquiry", "Applied"].includes(currentStage(rec))) addStage(rec, "Transcript Evaluated", byName, "auto", "Transcript marked Evaluated");
    }
  }
}

// ---------- drops and returns, applied on every save path (record, Records page, import) ----------
// Going Inactive: current/future courses come off the schedule, their registration verification is voided,
// and both are kept in rec.drops. Coming back (not to Graduated): the open drop is marked returned.
function applyStatusTransition(before, rec, byName, via) {
  if (!before) return null;
  const wasIn = before.status === "Inactive", isIn = rec.status === "Inactive";
  const day = today();
  if (!wasIn && isIn) {
    if ((rec.drops || []).length > (before.drops || []).length) return null; // the student page already recorded it
    const cur = currentTermOrderS();
    rec.courses = { ...(rec.courses || {}) }; rec.regChecks = { ...(rec.regChecks || {}) };
    const affected = Object.keys(rec.courses).filter((c) => { const e = termEndS(rec.courses[c]); return e && e >= cur; });
    const voided = {};
    for (const [k, ch] of Object.entries(rec.regChecks)) if (Number(k) >= semOfS(cur)) { voided[k] = ch; delete rec.regChecks[k]; }
    const courses = Object.fromEntries(affected.map((c) => [c, rec.courses[c]]));
    affected.forEach((c) => delete rec.courses[c]);
    rec.drops = [...(rec.drops || []), { id: uid(), date: day, by: byName, via, reason: rec.inactiveReason || "", courses, voidedVerification: voided }];
    if (!rec.inactiveDate || rec.inactiveDate === before.inactiveDate) rec.inactiveDate = day;
    return "drop";
  }
  if (wasIn && !isIn && rec.status !== "Graduated") {
    rec.drops = [...(rec.drops || [])].map((d) => ({ ...d }));
    const open = [...rec.drops].reverse().find((d) => !d.returnedAt);
    if (open) { open.returnedAt = day; open.returnedBy = byName; open.returnedVia = open.returnedVia || via; }
    else if (!rec.drops.some((d) => d.returnedAt === day)) rec.drops.push({ id: uid(), date: rec.inactiveDate || "", by: "", reason: rec.inactiveReason || "", courses: {}, voidedVerification: {}, recordedLater: true, returnedAt: day, returnedBy: byName, returnedVia: via });
    return "return";
  }
  return null;
}

// ---------- three-way merge for student saves ----------
// The page sends the record it started from (_base). Fields the person changed win; fields they didn't
// touch keep whatever is on the server now (someone else may have changed them meanwhile).
const J = (x) => JSON.stringify(x ?? null);
const isObj = (x) => x && typeof x === "object" && !Array.isArray(x);
const idList = (x) => Array.isArray(x) && x.every((i) => isObj(i) && i.id);
function merge3(base, mine, theirs) {
  if (J(mine) === J(base)) return structuredClone(theirs);
  if (J(theirs) === J(base) || J(theirs) === J(mine)) return structuredClone(mine);
  if (isObj(mine) && isObj(theirs)) {
    const b = isObj(base) ? base : {}, out = {};
    for (const k of new Set([...Object.keys(b), ...Object.keys(mine), ...Object.keys(theirs)])) {
      const v = merge3(b[k], mine[k], theirs[k]);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (idList(mine) && idList(theirs) && (base === undefined || idList(base))) {
    const bm = new Map((base || []).map((i) => [i.id, i])), mm = new Map(mine.map((i) => [i.id, i]));
    const out = [];
    for (const t of theirs) {
      if (bm.has(t.id) && !mm.has(t.id)) continue; // I removed it
      out.push(mm.has(t.id) ? merge3(bm.get(t.id), mm.get(t.id), t) : structuredClone(t));
    }
    const have = new Set(theirs.map((i) => i.id));
    for (const m of mine) if (!have.has(m.id) && !bm.has(m.id)) out.push(structuredClone(m)); // I added it
    return out;
  }
  return structuredClone(mine);
}

// ---------- automatic jobs, run when the data loads ----------
// once: give every existing student a starting point (date unknown) so history starts somewhere
async function migrateStages() {
  const { data: peek } = await readKey(DB_KEY, emptyDb());
  if (!Object.values(peek.students || {}).some((s) => !s.stagesStarted)) return 0;
  return mutateKey(DB_KEY, emptyDb(), (db) => {
    let n = 0;
    for (const s of Object.values(db.students || {})) {
      if (s.stagesStarted) continue;
      s.stagesStarted = true; n++;
      const to = stageForStatus(s.status, null);
      if (!(s.stages || []).length && to) s.stages = [{ id: uid(), from: null, to, date: null, by: "Starting point", note: "Stage tracking began; earlier dates aren't known", source: "start" }];
    }
    if (n) db.updatedAt = nowIso();
    return n;
  });
}

// Admitted students become Active automatically once a course on their card has started or is complete.
const courseStarted = (v, cur) => { if (v === "COMPLETE") return true; const t = parseTermS(v); if (!t) return false; const start = t.season === "F" ? t.year * 10 + 4 : t.season === "S" ? t.year * 10 + 1 : t.order; return start <= cur; };
const activationDue = (s, cur) => s && s.status === "Admitted" && Object.values(s.courses || {}).some((v) => courseStarted(v, cur));
async function autoActivate() {
  const cur = currentTermOrderS();
  const { data: peek } = await readKey(DB_KEY, emptyDb());
  if (!Object.values(peek.students || {}).some((s) => activationDue(s, cur))) return 0;
  const system = { id: "system", name: "Automatic (first course started)" };
  const befores = {};
  const after = await mutateKey(DB_KEY, emptyDb(), (db) => {
    for (const s of Object.values(db.students || {})) {
      if (!activationDue(s, cur)) continue;
      befores[s.cwid] = structuredClone(s);
      s.status = "Active"; s.activatedAt = nowIso();
      addStage(s, "Enrolled", system.name, "auto", "First course started", { term: semLabelS(cur) });
      s.updatedAt = nowIso(); s.updatedBy = system.name; s.updatedById = system.id;
    }
    if (Object.keys(befores).length) db.updatedAt = nowIso();
    return Object.fromEntries(Object.keys(befores).map((c) => [c, structuredClone(db.students[c])]));
  });
  const n = Object.keys(befores).length;
  if (!n) return 0;
  await recordHistoryMany(system, befores, after, "edit");
  await audit(system, "auto.activate", { summary: `${n} admitted student${n === 1 ? "" : "s"} moved to Active (first course started): ${Object.values(after).map((s) => fullName(s)).join(", ").slice(0, 400)}` });
  return n;
}

// A semester counts as finished the day after: Spring → May 31, Summer → Aug 15, Fall → Dec 31.
const TERM_END = { spring: "05-31", summer: "08-15", fall: "12-31" };
function gradTermEnded(term, todayIso) {
  const m = String(term || "").match(/^(Spring|Summer|Fall)\s+(\d{4})$/i);
  return !!m && todayIso > `${m[2]}-${TERM_END[m[1].toLowerCase()]}`;
}
// Only active students whose graduation term has ended and who have completed all 11 MHSM courses graduate automatically.
const MHSM_CODES = ["MHSM 3305", "MHSM 3310", "MHSM 3311", "MHSM 3313", "MHSM 3315", "MHSM 3320", "MHSM 3335", "MHSM 4302", "MHSM 4312", "MHSM 4315", "MHSM 4440"];
const missingMhsm = (s) => MHSM_CODES.filter((c) => s.courses?.[c] !== "COMPLETE");
const gradTermOver = (s, day) => s && s.status === "Active" && s.gradTerm && gradTermEnded(s.gradTerm, day);
const autoGradEligible = (s, day) => gradTermOver(s, day) && !missingMhsm(s).length;
// …the rest get one follow-up per graduation term instead of being moved to Alumni
const needsGradFollowUp = (s, day) => gradTermOver(s, day) && missingMhsm(s).length && !(s.tasks || []).some((t) => t.auto === "gradIncomplete" && t.term === s.gradTerm);
async function autoGraduate() {
  const day = today();
  const { data: peek } = await readKey(DB_KEY, emptyDb());
  const st = Object.values(peek.students || {});
  if (!st.some((s) => autoGradEligible(s, day) || needsGradFollowUp(s, day))) return 0;
  const system = { id: "system", name: "Automatic (graduation semester ended)" };
  const befores = {}, followUps = [];
  const after = await mutateKey(DB_KEY, emptyDb(), (db) => {
    followUps.length = 0;
    for (const s of Object.values(db.students || {})) {
      if (autoGradEligible(s, day)) {
        befores[s.cwid] = structuredClone(s);
        s.status = "Graduated"; s.graduatedAt = nowIso();
        addStage(s, "Graduated", system.name, "auto", `Graduation semester ${s.gradTerm} ended with all MHSM courses complete`);
        s.updatedAt = nowIso(); s.updatedBy = system.name; s.updatedById = system.id;
      } else if (needsGradFollowUp(s, day)) {
        const miss = missingMhsm(s), at = nowIso();
        (s.tasks = s.tasks || []).push({ id: uid(), auto: "gradIncomplete", term: s.gradTerm, done: false, due: day,
          text: `${s.gradTerm} graduation semester ended, but ${miss.length} MHSM course${miss.length === 1 ? " isn't" : "s aren't"} complete: update the courses or the graduation term`,
          by: "CRM (automatic)", byId: null, createdAt: at, reminder: { at: `${day}T09:00`, dismissed: false },
          notes: [{ id: uid(), at, by: "CRM (automatic)", text: `Not complete: ${miss.join(", ")}.` }] });
        followUps.push(s.cwid);
      }
    }
    if (Object.keys(befores).length || followUps.length) db.updatedAt = nowIso();
    return Object.fromEntries(Object.keys(befores).map((c) => [c, structuredClone(db.students[c])]));
  });
  const n = Object.keys(befores).length;
  if (n) {
    await recordHistoryMany(system, befores, after, "graduated");
    await audit(system, "auto.graduate", { summary: `${n} student${n === 1 ? "" : "s"} moved to Alumni (graduation semester ended): ${Object.values(after).map((s) => fullName(s)).join(", ").slice(0, 400)}` });
  }
  return n;
}

// The separate "Advisor notes" box was retired; any text left in it becomes a dated Note in the activity log.
async function migrateNotes() {
  const { data: peek } = await readKey(DB_KEY, emptyDb());
  if (!Object.values(peek.students || {}).some((s) => String(s.notes || "").trim())) return 0;
  const day = today();
  let moved = 0;
  await mutateKey(DB_KEY, emptyDb(), (db) => {
    moved = 0;
    for (const s of Object.values(db.students || {})) {
      const text = String(s.notes || "").trim();
      if (!text) continue;
      s.activity = s.activity || [];
      if (!s.activity.some((a) => a.text === text || a.text === `Advisor notes (moved from the notes box): ${text}`)) {
        s.activity.push({ id: uid(), type: "Note", date: day, by: "Moved from advisor notes", text: `Advisor notes (moved from the notes box): ${text}` });
      }
      delete s.notes; moved++;
    }
    if (moved) db.updatedAt = nowIso();
  });
  if (moved) await audit({ id: "system", name: "CRM (automatic)" }, "notes.migrated", { summary: `Moved advisor notes for ${moved} student${moved === 1 ? "" : "s"} into their activity logs` });
  return moved;
}

// once per semester: enrolled students with a course this semester are recorded as Persisting
async function recordPersistence() {
  const cur = currentTermOrderS(), label = semLabelS(cur);
  const due = (s) => s.status === "Active" && ["Enrolled", "Persisting"].includes(currentStage(s)) && !(s.stages || []).some((e) => e.term === label && ["Enrolled", "Persisting"].includes(e.to)) && Object.values(s.courses || {}).some((v) => inSemester(v, cur));
  const { data: peek } = await readKey(DB_KEY, emptyDb());
  if (!Object.values(peek.students || {}).some(due)) return 0;
  return mutateKey(DB_KEY, emptyDb(), (db) => {
    let n = 0;
    for (const s of Object.values(db.students || {})) {
      if (!due(s)) continue;
      s.stages = [...(s.stages || []), { id: uid(), from: currentStage(s), to: "Persisting", date: nowIso(), by: "Automatic (enrolled this semester)", note: `Has a course in ${label}`, source: "auto", term: label }];
      n++;
    }
    if (n) db.updatedAt = nowIso();
    return n;
  });
}

// term census: once per 8-week term, who is taking a course in it (base for the drop-rate run chart).
// The census stays open for the first 14 days after it's first taken, so late registrations are counted too.
const CENSUS_OPEN_DAYS = 14;
const censusDue = (s, cur, code) => !(s.census || []).includes(code) && ((s.status === "Active" && Object.values(s.courses || {}).some((v) => inTermS(v, cur)))
  || (s.drops || []).some((d) => Object.values(d.courses || {}).some((v) => inTermS(v, cur))));
async function recordCensus() {
  const cur = currentTermOrderS(), code = TERM_CODE_S(cur), day = today();
  const open = (db) => { const t = db.censusTaken?.[code]; return !t || daysBetween(t.at, day) <= CENSUS_OPEN_DAYS; };
  const { data: peek } = await readKey(DB_KEY, emptyDb());
  if (!open(peek) || !Object.values(peek.students || {}).some((s) => censusDue(s, cur, code))) return 0;
  let n = 0;
  await mutateKey(DB_KEY, emptyDb(), (db) => {
    n = 0; if (!open(db)) return;
    for (const s of Object.values(db.students || {})) if (censusDue(s, cur, code)) { s.census = [...(s.census || []), code]; n++; }
    if (!n) return;
    const prev = db.censusTaken?.[code];
    db.censusTaken = { ...(db.censusTaken || {}), [code]: { at: prev?.at || day, count: (prev?.count || 0) + n } };
    db.updatedAt = nowIso();
  });
  return n;
}

// ---------- early alerts ----------
// Rules live in db.alertRules (Admin → Early alerts). Nothing runs until an administrator saves the rules.
const CONTACT_TYPES_DEFAULT = ["Email", "Call", "Meeting", "Advising"];
function lastContactOf(s, types) {
  return (s.activity || []).filter((a) => types.includes(a.type) && a.date).map((a) => String(a.date).slice(0, 10)).sort().pop() || "";
}
// owner: the rule's default owner, else the staff member who last logged activity with the student
function alertOwner(rule, s, users) {
  const active = users.filter((u) => u.active !== false);
  if (rule.owner && active.some((u) => u.id === rule.owner)) return { id: rule.owner, why: "default owner for this rule" };
  const acts = [...(s.activity || [])].filter((a) => a.by).sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
  for (let i = acts.length - 1; i >= 0; i--) { const u = active.find((x) => x.name === acts[i].by); if (u) return { id: u.id, why: "last staff member to log activity with this student" }; }
  return { id: null, why: "no default owner and no staff activity logged" };
}
function computeAlerts(db, users, day) {
  const R = db.alertRules; if (!R) return { add: [], close: [] };
  const weeks = Number(db.metricDefs?.earlyDrop?.params?.weeks) || 4;
  const flagDays = Number(db.metricDefs?.transcriptTurnaround?.params?.flagDays) || 14;
  const cal = Object.entries(db.termCalendar || {}).map(([code, d]) => ({ code, start: d })).sort((a, b) => a.start.localeCompare(b.start));
  const add = [], close = [];
  for (const s of Object.values(db.students || {})) {
    const open = (s.tasks || []).filter((t) => t.auto === "alert" && !t.done);
    const has = (key) => (s.tasks || []).some((t) => t.alertKey === key);
    const want = (rule, key, text, due, note) => { if (!has(key)) add.push({ cwid: s.cwid, rule, key, text, due, note, owner: alertOwner(R[rule] || {}, s, users) }); };
    // 1) early drop → outreach within N hours
    const r1 = R.earlyDrop;
    if (r1?.on) for (const d of s.drops || []) {
      const dd = String(d.date || "").slice(0, 10); if (!dd || dd < localDateOf(r1.since)) continue;
      const term = [...cal].reverse().find((t) => t.start <= dd && daysBetween(t.start, dd) < 56);
      if (!term || daysBetween(term.start, dd) >= weeks * 7) continue;
      const hrs = Number(r1.hours) || 48;
      want("earlyDrop", `earlyDrop:${d.id}`, `Early drop: reach out within ${hrs} hours`, addDaysIso(dd, Math.ceil(hrs / 24)),
        `Dropped on ${dd}, in week ${Math.floor(daysBetween(term.start, dd) / 7) + 1} of ${term.code} (started ${term.start}). Early = first ${weeks} weeks (Reports → Metric definitions → Early Drop).`);
    }
    // 2) enrolled but not registered for next semester by the check date
    const r2 = R.noReg;
    if (r2?.on && s.status === "Active") for (const [label, date] of Object.entries(r2.checkDates || {})) {
      const order = semOrderOfLabel(label); if (!order || !date || day < date) continue;
      if (Object.values(s.courses || {}).some((v) => inSemester(v, order))) continue;
      if (!MHSM_CODES.some((c) => s.courses?.[c] !== "COMPLETE")) continue; // nothing left to take
      if (day > addDaysIso(date, 60)) continue; // long past: don't backfill
      want("noReg", `noReg:${label}`, `Not registered for ${label}: reach out`, addDaysIso(day, 2), `No course on the card for ${label} as of the check date ${date}.`);
    }
    // 3) transcript evaluation open more than N days
    const r3 = R.transcript, rec = s.transcriptDates?.received;
    if (r3?.on && s.transcripts === "Received – evaluation pending" && rec && daysBetween(rec, day) > flagDays)
      want("transcript", `transcript:${rec}`, `Transcript evaluation open more than ${flagDays} days`, day, `Received ${rec}; still waiting for evaluation (${daysBetween(rec, day)} days). Limit set in Reports → Metric definitions → Transcript Eval Turnaround.`);
    // 4) no advising contact in N days (Active and Admitted students)
    const r4 = R.noContact;
    if (r4?.on && ["Active", "Admitted"].includes(s.status)) {
      const types = r4.types?.length ? r4.types : CONTACT_TYPES_DEFAULT, days = Number(r4.days) || 30;
      const last = lastContactOf(s, types);
      const base = [last, localDateOf(s.createdAt), localDateOf(r4.since)].filter(Boolean).sort().pop();
      if (base && daysBetween(base, day) >= days)
        want("noContact", `noContact:${last || "none"}`, `No advising contact in ${days} days`, addDaysIso(day, 3), last ? `Last contact logged ${last} (${types.join(", ")}).` : `No contact logged (${types.join(", ")}) since the student was added or the rule was turned on.`);
    }
    // close alerts whose situation has cleared
    for (const t of open) {
      let why = "";
      if (t.alert === "noReg") { const label = t.alertKey.slice(6), order = semOrderOfLabel(label); if (s.status !== "Active") why = `Student is now ${s.status === "Graduated" ? "Alumni" : s.status}.`; else if (Object.values(s.courses || {}).some((v) => inSemester(v, order))) why = `A course for ${label} is now on the card.`; }
      if (t.alert === "transcript" && s.transcripts !== "Received – evaluation pending") why = `Transcript is now "${s.transcripts || "not set"}".`;
      if (t.alert === "noContact") { const last = lastContactOf(s, R.noContact?.types?.length ? R.noContact.types : CONTACT_TYPES_DEFAULT); if (last && last > (t.alertKey.slice(10) === "none" ? "" : t.alertKey.slice(10))) why = `Contact logged ${last}.`; else if (!["Active", "Admitted"].includes(s.status)) why = `Student is now ${s.status === "Graduated" ? "Alumni" : s.status}.`; }
      if (why) close.push({ cwid: s.cwid, id: t.id, why });
    }
  }
  return { add, close };
}
async function runAlerts() {
  const { data: peek } = await readKey(DB_KEY, emptyDb());
  if (!peek.alertRules) return 0;
  const { data: users } = await readKey(USERS_KEY, []);
  const day = today();
  const first = computeAlerts(peek, users, day);
  if (!first.add.length && !first.close.length) return 0;
  let made = [];
  await mutateKey(DB_KEY, emptyDb(), (db) => {
    const { add, close } = computeAlerts(db, users, day); made = add;
    const at = nowIso();
    for (const a of add) {
      const s = db.students[a.cwid];
      (s.tasks = s.tasks || []).push({ id: uid(), auto: "alert", alert: a.rule, alertKey: a.key, text: a.text, due: a.due, done: false,
        by: "CRM early alert", byId: null, assignee: a.owner.id, createdAt: at, reminder: { at: `${a.due}T09:00`, dismissed: false },
        notes: [{ id: uid(), at, by: "CRM (automatic)", text: `${a.note} Owner: ${a.owner.why}.` }] });
    }
    for (const c of close) {
      const t = (db.students[c.cwid].tasks || []).find((x) => x.id === c.id); if (!t) continue;
      t.done = true; t.doneAt = at; t.doneBy = "CRM (automatic)"; t.resolution = { text: `Resolved automatically: ${c.why}`, by: "CRM (automatic)", at };
      (t.notes = t.notes || []).push({ id: uid(), at, by: "CRM (automatic)", text: t.resolution.text });
    }
    if (add.length || close.length) db.updatedAt = at;
  });
  if (made.length) await audit({ id: "system", name: "CRM (automatic)" }, "alerts.created", { summary: `${made.length} early alert${made.length === 1 ? "" : "s"}: ${made.map((a) => a.text).join("; ").slice(0, 400)}` });
  return made.length;
}

// ---------- daily counts for the "over time" charts (metrics-daily) ----------
function countsOf(db) {
  const out = { active: 0, alumni: 0, inactive: 0, total: 0, byConc: {} };
  for (const s of Object.values(db.students || {})) {
    out.total++;
    const k = s.status === "Active" ? "active" : s.status === "Graduated" ? "alumni" : s.status === "Inactive" ? "inactive" : null;
    if (!k) continue;
    out[k]++;
    const c = s.concentration || "Not recorded";
    out.byConc[c] = out.byConc[c] || { active: 0, alumni: 0, inactive: 0 };
    out.byConc[c][k]++;
  }
  return out;
}
async function recordDailyMetrics(db) {
  const day = today();
  const counts = countsOf(db);
  const { data } = await readKey("metrics-daily", {});
  if (JSON.stringify(data[day]) === JSON.stringify(counts)) return;
  await mutateKey("metrics-daily", {}, (m) => { m[day] = counts; });
}

// ---------- spreadsheet import (turned off on the live site since the spreadsheet was retired) ----------
const T_RANK = { "": 0, "Not requested": 0, Requested: 1, "Received – evaluation pending": 2, Complete: 2, Evaluated: 3 };
const transcriptConflict = (crm, sheet) => (crm || "") !== (sheet || "") && (crm || "") !== "" && (T_RANK[crm || ""] ?? 1) >= (T_RANK[sheet || ""] ?? 1);
// fields the CRM owns: a workbook import never overwrites them
const CRM_ONLY = ["activity", "tasks", "stages", "stagesStarted", "drops", "census", "outreachLog", "kiv", "degreeAudit", "capstone", "reqs", "transcriptDates", "transcriptMeta", "outcomes", "createdAt", "outreachOptOut", "primaryEmail", "regChecks"];

// =====================================================================
export default async (req) => {
  const url = new URL(req.url);
  const parts = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  const method = req.method;
  const body = async () => (method === "GET" ? {} : await req.json().catch(() => ({})));
  try {
    // --- no sign-in needed ---
    if (parts[0] === "status" && method === "GET") {
      const { data: users } = await readKey(USERS_KEY, []);
      return json({ setupNeeded: users.length === 0 });
    }
    if (parts[0] === "setup" && method === "POST") {
      const { setupKey, name, email, password } = await body();
      if (!process.env.APP_PASSWORD || setupKey !== process.env.APP_PASSWORD) return json({ error: "That setup key isn't right." }, 403);
      if (!String(name || "").trim() || !normEmail(email).includes("@")) return json({ error: "Name and email are required." }, 400);
      if (String(password || "").length < 10) return json({ error: "Password must be at least 10 characters." }, 400);
      const user = await mutateKey(USERS_KEY, [], (users) => {
        if (users.length) throw err("Setup has already been completed. Sign in instead.", 409);
        const u = { id: uid(), name: String(name).trim(), email: normEmail(email), role: "admin", active: true, createdAt: nowIso(), lastLogin: nowIso(), ...hashPassword(password) };
        users.push(u);
        return u;
      });
      await audit(user, "user.setup", { summary: `Initial setup by ${user.name}` });
      return json({ token: signToken(user), user: publicUser(user), mustChangePassword: false });
    }
    if (parts[0] === "login" && method === "POST") {
      const { email, password } = await body();
      const { data: users } = await readKey(USERS_KEY, []);
      const u = users.find((x) => x.email === normEmail(email));
      const check = u && u.active !== false ? checkPassword(String(password || ""), u) : { ok: false };
      if (!check.ok) {
        await audit(u || null, "login.failed", { summary: `Failed sign-in for ${normEmail(email).slice(0, 80)}` }).catch(() => {});
        return json({ error: "Email or password is incorrect." }, 401);
      }
      const saved = await mutateKey(USERS_KEY, [], (list) => {
        const x = list.find((y) => y.id === u.id); if (!x) return u;
        x.lastLogin = nowIso();
        if (check.rehash) Object.assign(x, hashPassword(String(password))); // move older hashes to the current scheme
        return { ...x };
      });
      await audit(saved, "login", { summary: "Signed in" });
      return json({ token: signToken(saved), user: publicUser(saved), mustChangePassword: !!saved.mustChangePassword });
    }

    // --- everything else needs a valid token ---
    const tok = verifyToken((req.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""));
    if (!tok) return json({ error: "Not signed in" }, 401);
    const { data: users } = await readKey(USERS_KEY, []);
    const me = users.find((u) => u.id === tok.uid);
    if (!me || me.active === false) return json({ error: "Session expired" }, 401);
    const isAdmin = me.role === "admin";
    const adminOnly = () => (isAdmin ? null : json({ error: "Only an administrator can do that." }, 403));

    if (parts[0] === "me" && !parts[1] && method === "GET") return json({ user: publicUser(me), mustChangePassword: !!me.mustChangePassword, emailConfigured: emailConfigured() });
    if (parts[0] === "me" && parts[1] === "password" && method === "POST") {
      const { current, next } = await body();
      if (!checkPassword(String(current || ""), me).ok) return json({ error: "Current password is incorrect." }, 400);
      if (String(next || "").length < 10) return json({ error: "New password must be at least 10 characters." }, 400);
      if (next === current) return json({ error: "Choose a password different from the current one." }, 400);
      await mutateKey(USERS_KEY, [], (list) => { const x = list.find((y) => y.id === me.id); Object.assign(x, hashPassword(next)); delete x.mustChangePassword; });
      await audit(me, "user.password", { summary: "Changed own password" });
      return json({ ok: true });
    }
    if (me.mustChangePassword) return json({ error: "Please choose your own password before continuing." }, 403);

    if (parts[0] === "me" && parts[1] === "prefs" && method === "PUT") {
      const { digest, digestNames } = await body();
      const u = await mutateKey(USERS_KEY, [], (list) => { const x = list.find((y) => y.id === me.id); x.digest = !!digest; x.digestNames = !!digestNames; return { ...x }; });
      return json(publicUser(u));
    }
    if (parts[0] === "directory" && method === "GET") return json(users.filter((u) => u.active !== false).map((u) => ({ id: u.id, name: u.name })));

    if (parts[0] === "users") {
      const deny = adminOnly(); if (deny) return deny;
      if (method === "GET") return json(users.map(publicUser));
      if (method === "POST" && !parts[1]) {
        const { name, email, role, password } = await body();
        if (!String(name || "").trim() || !normEmail(email).includes("@")) return json({ error: "Name and email are required." }, 400);
        if (String(password || "").length < 10) return json({ error: "Temporary password must be at least 10 characters." }, 400);
        const u = await mutateKey(USERS_KEY, [], (list) => {
          if (list.some((x) => x.email === normEmail(email))) throw err("An account with that email already exists.", 409);
          const x = { id: uid(), name: String(name).trim(), email: normEmail(email), role: role === "admin" ? "admin" : "advisor", active: true, createdAt: nowIso(), mustChangePassword: true, ...hashPassword(password) };
          list.push(x);
          return x;
        });
        await audit(me, "user.create", { summary: `Added ${u.name} (${u.role})` });
        return json(publicUser(u));
      }
      if (method === "PUT" && parts[1]) {
        const patch = await body();
        const u = await mutateKey(USERS_KEY, [], (list) => {
          const x = list.find((y) => y.id === parts[1]);
          if (!x) throw err("Account not found", 404);
          if (patch.name !== undefined) { if (!String(patch.name).trim()) throw err("Name can't be empty."); x.name = String(patch.name).trim(); }
          if (patch.email !== undefined) {
            const e = normEmail(patch.email); if (!e.includes("@")) throw err("Enter a valid email.");
            if (list.some((y) => y.id !== x.id && y.email === e)) throw err("Another account already uses that email.", 409);
            x.email = e;
          }
          if (patch.role !== undefined) x.role = patch.role === "admin" ? "admin" : "advisor";
          if (patch.active !== undefined) x.active = !!patch.active;
          if (patch.digest !== undefined) x.digest = !!patch.digest;
          if (patch.password !== undefined) {
            if (String(patch.password).length < 10) throw err("Password must be at least 10 characters.");
            Object.assign(x, hashPassword(patch.password)); x.mustChangePassword = true;
          }
          const admins = list.filter((y) => y.role === "admin" && y.active !== false);
          if (!admins.length) throw err("There must be at least one active administrator.");
          return { ...x };
        });
        const what = Object.keys(patch).map((k) => (k === "password" ? "password reset" : `${k}=${patch[k]}`)).join(", ");
        await audit(me, "user.update", { summary: `Updated ${u.name}: ${what}` });
        return json(publicUser(u));
      }
    }

    // --- data ---
    if (parts[0] === "data" && method === "GET") {
      await migrateStages().catch(() => 0);
      await autoActivate().catch(() => 0);
      const graduated = await autoGraduate().catch(() => 0);
      await migrateNotes().catch(() => 0);
      await recordPersistence().catch(() => 0);
      await recordCensus().catch(() => 0);
      await runAlerts().catch(() => 0);
      const { data: db } = await readKey(DB_KEY, emptyDb());
      if (graduated) db.autoGraduated = graduated;
      if (Object.keys(db.students || {}).length) await recordDailyMetrics(db).catch(() => {});
      return json({ ...emptyDb(), ...db });
    }

    // outreach: "Mark as sent" logs one entry per student for a campaign export, in one update
    if (parts[0] === "outreach" && parts[1] === "sent" && method === "POST") {
      const b = await body();
      const cwids = Array.isArray(b.cwids) ? [...new Set(b.cwids.map(String))].slice(0, 2000) : [];
      if (!/^(c[1-6]|mass|survey)$/.test(b.campaign || "") || !cwids.length || !/^\d{4}-\d{2}-\d{2}$/.test(b.date || "") || !b.terms || typeof b.terms !== "object") return json({ error: "Campaign, students, date and terms are required." }, 400);
      const at = nowIso(), befores = {};
      const after = await mutateKey(DB_KEY, emptyDb(), (db) => {
        const out = {};
        for (const cw of cwids) {
          const s = db.students?.[cw]; if (!s) continue;
          befores[cw] = structuredClone(s);
          s.outreachLog = [...(s.outreachLog || []), { id: uid(), c: b.campaign, name: String(b.name || "").slice(0, 80), term: String(b.terms[cw] || "").slice(0, 30), date: b.date, v: Number(b.version) || 1, by: me.name, at }];
          s.updatedAt = at; s.updatedBy = me.name; s.updatedById = me.id;
          out[cw] = structuredClone(s);
        }
        db.updatedAt = at;
        return out;
      });
      const n = Object.keys(after).length;
      await recordHistoryMany(me, befores, after, "edit");
      await audit(me, "outreach.sent", { summary: `Marked ${b.campaign === "mass" ? "mass email" : b.campaign === "survey" ? "alumni survey" : b.campaign.toUpperCase()} (${String(b.name || "").slice(0, 80)}) sent on ${b.date} to ${n} student${n === 1 ? "" : "s"}, template version ${Number(b.version) || 1}` });
      return json({ count: n, at });
    }

    // save one student (create, edit or change CWID). Body: the record plus _base (the copy the page started from).
    if (parts[0] === "students" && parts[1] && method === "PUT") {
      const s = await body();
      const base = s && typeof s._base === "object" ? s._base : null;
      if (!s || typeof s !== "object") return json({ error: "No record sent" }, 400);
      delete s._base;
      s.cwid = String(s.cwid || "").trim().toUpperCase();
      if (!s.cwid) return json({ error: "CWID is required." }, 400);
      const key = parts[1];
      let before = null, transition = null;
      const saved = await mutateKey(DB_KEY, emptyDb(), (db) => {
        db.students = db.students || {};
        const cur = db.students[key] || null;
        if (s.cwid !== key && db.students[s.cwid]) throw err(`A student with CWID ${s.cwid} already exists.`, 409);
        before = cur ? structuredClone(cur) : null;
        const rec = cur && base ? merge3(base, s, cur) : s;
        rec.cwid = s.cwid;
        transition = applyStatusTransition(before, rec, me.name, "record");
        syncStage(before, rec, me.name, "record");
        if (!rec.createdAt) rec.createdAt = before?.createdAt || nowIso();
        if (!before) rec.stagesStarted = true;
        rec.updatedAt = nowIso(); rec.updatedBy = me.name; rec.updatedById = me.id;
        if (s.cwid !== key) delete db.students[key];
        db.students[s.cwid] = rec;
        db.updatedAt = nowIso();
        return structuredClone(rec);
      });
      if (s.cwid !== key && before) await recordHistory(me, s.cwid, before, saved, "edit").catch(() => {});
      else await recordHistory(me, saved.cwid, before, saved, before ? "edit" : "create").catch(() => {});
      const changes = diffStudent(before || {}, saved).map((c) => c.field);
      await audit(me, before ? "student.update" : "student.create", { cwid: saved.cwid, student: fullName(saved),
        summary: (before ? `${s.cwid !== key ? `CWID ${key} → ${s.cwid}; ` : ""}${[...new Set(changes)].join("; ")}${transition === "drop" ? "; drop recorded" : transition === "return" ? "; return recorded" : ""}` : "Record created").slice(0, 500) });
      return json(saved);
    }

    if (parts[0] === "students" && parts[1] && method === "DELETE") {
      const deny = adminOnly(); if (deny) return deny;
      let before = null;
      await mutateKey(DB_KEY, emptyDb(), (db) => { before = db.students?.[parts[1]] || null; if (db.students) delete db.students[parts[1]]; db.updatedAt = nowIso(); });
      if (before) await recordHistory(me, parts[1], before, {}, "delete");
      await audit(me, "student.delete", { cwid: parts[1], student: fullName(before), summary: "Record deleted" });
      return json({ ok: true });
    }

    if (parts[0] === "history" && parts[1] && method === "GET") {
      const { data } = await readKey(`history/${parts[1]}`, []);
      return json(data);
    }

    // Semester audits: PUT /api/audits/:key  { completed: true|false, note }
    if (parts[0] === "audits" && parts[1] && method === "PUT") {
      const deny = adminOnly(); if (deny) return deny;
      if (!/^\d{4}-(02|06|09)$/.test(parts[1])) return json({ error: "Unknown audit" }, 400);
      const { completed, note = "", label = parts[1] } = await body();
      await mutateKey(DB_KEY, emptyDb(), (db) => {
        db.audits = db.audits || {};
        if (completed) db.audits[parts[1]] = { completedAt: nowIso(), by: me.name, note: String(note).slice(0, 1000) };
        else delete db.audits[parts[1]];
        db.updatedAt = nowIso();
      });
      await audit(me, completed ? "semester.audit" : "semester.audit.reopen", { summary: `${completed ? "Completed" : "Reopened"} the ${String(label).slice(0, 40)} semester audit${note ? `: ${String(note).slice(0, 200)}` : ""}` });
      return json({ ok: true });
    }

    if (parts[0] === "metrics" && method === "GET") {
      const { data } = await readKey("metrics-daily", {});
      return json(data);
    }

    // settings-like parts of the database: PUT /api/meta/:key { value }
    if (parts[0] === "meta" && parts[1] && method === "PUT") {
      const k = parts[1];
      if (!EDITABLE_META.has(k)) return json({ error: "Unknown setting" }, 400);
      if (ADMIN_META.has(k)) { const deny = adminOnly(); if (deny) return deny; }
      const { value } = await body();
      if (value === undefined) return json({ error: "No value sent" }, 400);
      if ((k === "sections" || k === "faculty") && !Array.isArray(value)) return json({ error: `${k} must be a list` }, 400);
      await mutateKey(DB_KEY, emptyDb(), (db) => { db[k] = value; db.updatedAt = nowIso(); });
      await audit(me, `meta.${k}`, { summary: `Saved ${k}${Array.isArray(value) ? ` (${value.length} item${value.length === 1 ? "" : "s"})` : ""}` });
      return json({ ok: true });
    }

    // End-of-term rollover: items = [{cwid, course, result: "complete" | "clear" | "keep"}]
    if (parts[0] === "rollover" && method === "POST") {
      const deny = adminOnly(); if (deny) return deny;
      const { term, items = [], snapshot = true } = await body();
      if (!term || !Array.isArray(items)) return json({ error: "term and items are required" }, 400);
      const snap = snapshot ? await takeSnapshot(me, `Before rollover of ${term}`) : null;
      const befores = {};
      const result = await mutateKey(DB_KEY, emptyDb(), (db) => {
        let completed = 0, cleared = 0;
        for (const it of items) {
          const s = db.students?.[it.cwid];
          if (!s || s.courses?.[it.course] !== term) continue;
          befores[it.cwid] = befores[it.cwid] || structuredClone(s);
          // Course completion rates for program review: counts per term and course
          if (it.result === "complete" || it.result === "clear") {
            const o = ((db.courseOutcomes = db.courseOutcomes || {})[term] = db.courseOutcomes[term] || {});
            const c = (o[it.course] = o[it.course] || { completed: 0, notCompleted: 0 });
            if (it.result === "complete") c.completed++; else c.notCompleted++;
          }
          if (it.result === "complete") { s.courses[it.course] = "COMPLETE"; completed++; }
          else if (it.result === "clear") { delete s.courses[it.course]; cleared++; }
          s.updatedAt = nowIso(); s.updatedBy = me.name;
        }
        db.updatedAt = nowIso();
        return { completed, cleared, after: Object.fromEntries(Object.keys(befores).map((c) => [c, structuredClone(db.students[c])])) };
      });
      await recordHistoryMany(me, befores, result.after, "rollover");
      await audit(me, "rollover", { summary: `Rolled over ${term}: ${result.completed} marked complete, ${result.cleared} cleared for rescheduling (${Object.keys(befores).length} students)` });
      return json({ completed: result.completed, cleared: result.cleared, students: Object.keys(befores).length, snapshot: snap });
    }

    // Bulk course updates (e.g. applying suggested study plans): updates = [{cwid, courses: {code: value}}]
    if (parts[0] === "bulk-courses" && method === "POST") {
      const { updates = [], reason = "Bulk course update", snapshot = true } = await body();
      if (!Array.isArray(updates) || !updates.length) return json({ error: "No updates sent" }, 400);
      const snap = snapshot ? await takeSnapshot(me, `Before ${String(reason).slice(0, 80)}`) : null;
      const befores = {};
      const after = await mutateKey(DB_KEY, emptyDb(), (db) => {
        for (const u of updates) {
          const s = db.students?.[u.cwid]; if (!s || !u.courses || typeof u.courses !== "object") continue;
          befores[u.cwid] = befores[u.cwid] || structuredClone(s);
          s.courses = { ...(s.courses || {}) };
          for (const [c, v] of Object.entries(u.courses)) { if (v === "" || v === null) delete s.courses[c]; else s.courses[c] = String(v); }
          s.updatedAt = nowIso(); s.updatedBy = me.name; s.updatedById = me.id;
        }
        db.updatedAt = nowIso();
        return Object.fromEntries(Object.keys(befores).map((c) => [c, structuredClone(db.students[c])]));
      });
      await recordHistoryMany(me, befores, after, "bulk");
      await audit(me, "bulk.courses", { summary: `${String(reason).slice(0, 120)}: ${Object.keys(befores).length} students` });
      return json({ students: Object.keys(befores).length, snapshot: snap });
    }

    // spreadsheet import on/off
    if (parts[0] === "import-settings" && method === "PUT") {
      const deny = adminOnly(); if (deny) return deny;
      const { retired } = await body();
      await mutateKey(DB_KEY, emptyDb(), (db) => { if (retired) db.importRetired = { at: nowIso(), by: me.name }; else delete db.importRetired; db.updatedAt = nowIso(); });
      await audit(me, retired ? "import.retired" : "import.enabled", { summary: retired ? "Retired the spreadsheet: the CRM is the master copy" : "Turned spreadsheet imports back on" });
      return json({ ok: true });
    }

    if (parts[0] === "import" && method === "POST") {
      const deny = adminOnly(); if (deny) return deny;
      const { mode = "merge", students = [], sections, faculty, replaceSections = false, resolveTranscripts = {} } = await body();
      if (!Array.isArray(students)) return json({ error: "No students in the file" }, 400);
      const { data: peek } = await readKey(DB_KEY, emptyDb());
      if (peek.importRetired) return json({ error: "Spreadsheet imports are turned off: the CRM is the master copy." }, 409);
      const snap = await takeSnapshot(me, `Before ${mode === "replace" ? "replace" : "merge"} import`);
      const r = { added: 0, updated: 0, transcriptsKept: [], transcriptsFromSheet: [], drops: [], returns: [], scheduleIgnored: [], snapshot: snap };
      const befores = {};
      const after = await mutateKey(DB_KEY, emptyDb(), (db) => {
        Object.assign(r, { added: 0, updated: 0, transcriptsKept: [], transcriptsFromSheet: [], drops: [], returns: [], scheduleIgnored: [] });
        const prev = db.students || {}, next = mode === "replace" ? {} : { ...prev };
        for (const raw of students) {
          const cw = String(raw?.cwid || "").trim().toUpperCase(); if (!cw) continue;
          const old = prev[cw] || null;
          const rec = old ? { ...old } : { createdAt: nowIso(), activity: [], tasks: [] };
          for (const [k, v] of Object.entries(raw)) if (!CRM_ONLY.includes(k)) rec[k] = structuredClone(v);
          rec.cwid = cw;
          if (old) {
            for (const k of CRM_ONLY) if (old[k] !== undefined) rec[k] = old[k];
            if (transcriptConflict(old.transcripts, raw.transcripts)) {
              if (resolveTranscripts[cw] === "sheet") r.transcriptsFromSheet.push(cw); else { rec.transcripts = old.transcripts; r.transcriptsKept.push(cw); }
            }
            befores[cw] = structuredClone(old);
          }
          if (rec.status === "Inactive" && old?.status === "Inactive") {
            const cur = currentTermOrderS(), had = Object.keys(rec.courses || {}).filter((c) => { const e = termEndS(rec.courses[c]); return e && e >= cur && rec.courses[c] !== old.courses?.[c]; });
            if (had.length) { rec.courses = { ...rec.courses }; had.forEach((c) => (old.courses?.[c] ? (rec.courses[c] = old.courses[c]) : delete rec.courses[c])); r.scheduleIgnored.push(cw); }
          }
          const tr = applyStatusTransition(old, rec, me.name, "import");
          if (tr === "drop") r.drops.push(cw); else if (tr === "return") r.returns.push(cw);
          syncStage(old, rec, me.name, "import");
          if (!old) rec.stagesStarted = true;
          rec.updatedAt = nowIso(); rec.updatedBy = me.name; rec.updatedById = me.id;
          next[cw] = rec;
          if (old) r.updated++; else r.added++;
        }
        db.students = next;
        if (Array.isArray(sections) && (replaceSections || !(db.sections || []).length)) db.sections = sections;
        if (Array.isArray(faculty) && faculty.length && !(db.faculty || []).length) db.faculty = faculty;
        db.lastImport = { at: nowIso(), by: me.name, added: r.added, updated: r.updated, mode };
        db.updatedAt = nowIso();
        return Object.fromEntries(Object.keys(befores).filter((c) => next[c]).map((c) => [c, structuredClone(next[c])]));
      });
      await recordHistoryMany(me, Object.fromEntries(Object.keys(after).map((c) => [c, befores[c]])), after, "import");
      await audit(me, "import", { summary: `${mode === "replace" ? "Replace" : "Merge"} import: ${r.added} added, ${r.updated} updated` });
      return json(r);
    }

    // restore points
    if (parts[0] === "snapshots" && !parts[1] && method === "GET") {
      const deny = adminOnly(); if (deny) return deny;
      const { data } = await readKey("snapshots-index", []);
      return json(data);
    }
    if (parts[0] === "snapshots" && parts[1] && parts[2] === "restore" && method === "POST") {
      const deny = adminOnly(); if (deny) return deny;
      const { data: index } = await readKey("snapshots-index", []);
      const entry = index.find((x) => x.id === parts[1]);
      const snapDb = entry ? await store().get(`snapshots/${parts[1]}`, { type: "json" }) : null;
      if (!snapDb) return json({ error: "That restore point no longer exists." }, 404);
      const safety = await takeSnapshot(me, `Before restoring ${entry.at.slice(0, 16).replace("T", " ")} UTC (${entry.reason})`);
      await mutateKey(DB_KEY, emptyDb(), (db) => { for (const k of Object.keys(db)) delete db[k]; Object.assign(db, snapDb, { updatedAt: nowIso() }); });
      await audit(me, "snapshot.restore", { summary: `Restored data to ${entry.at} (${entry.reason}); safety copy ${safety}` });
      return json({ ok: true, safety });
    }

    // files (syllabi): stored as binary blobs under files/<id>
    if (parts[0] === "files" && !parts[1] && method === "POST") {
      const { name, type, data } = await body();
      if (!name || !data) return json({ error: "No file sent" }, 400);
      const buf = Buffer.from(String(data), "base64");
      if (buf.length > MAX_FILE_BYTES) return json({ error: "That file is larger than 8 MB." }, 400);
      const meta = { id: uid(), name: String(name).slice(0, 200), type: String(type || "application/octet-stream").slice(0, 100), size: buf.length, at: nowIso(), by: me.name };
      await store().set(`files/${meta.id}`, buf, { metadata: meta });
      return json(meta);
    }
    if (parts[0] === "files" && parts[1] && method === "GET") {
      const r = await store().getWithMetadata(`files/${parts[1]}`, { type: "arrayBuffer" });
      if (!r) return json({ error: "File not found" }, 404);
      const m = r.metadata || {};
      return new Response(r.data, { headers: { "content-type": m.type || "application/octet-stream", "content-disposition": `attachment; filename="${String(m.name || "file").replace(/["\\\r\n]/g, "_")}"`, "cache-control": "no-store" } });
    }

    // audit log
    if (parts[0] === "audit" && method === "GET") {
      const deny = adminOnly(); if (deny) return deny;
      const month = /^\d{4}-\d{2}$/.test(url.searchParams.get("month") || "") ? url.searchParams.get("month") : nowIso().slice(0, 7);
      const { data } = await readKey(`audit/${month}`, []);
      return json({ month, entries: [...data].reverse() });
    }
    if (parts[0] === "audit" && method === "POST") {
      const { action, summary = "" } = await body();
      if (!CLIENT_AUDIT_ACTIONS.has(action)) return json({ error: "Unknown action" }, 400);
      await audit(me, action, { summary: String(summary).slice(0, 300) });
      return json({ ok: true });
    }

    if (parts[0] === "digest" && parts[1] === "test" && method === "POST") return json({ results: await runDigest({ force: true, onlyUserId: me.id }) });

    return json({ error: "Not found" }, 404);
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error(e);
    return json({ error: status >= 500 ? `Server error: ${e.message}` : e.message }, status);
  }
};

// pure rules, exported for the read-only checks in tests/ (not used by the site)
export const __rules = { activationDue, autoGradEligible, needsGradFollowUp, computeAlerts, censusDue, currentTermOrderS, TERM_CODE_S, semLabelS, inSemester, currentStage, merge3, diffStudent, today, daysBetween };
