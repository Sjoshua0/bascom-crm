// Semester audit schedule (shared by the API and the email digest).
// Each audit opens the day after that semester's final grades post (Emails → Outreach settings → Term setup →
// "Final grades posted"). When that date isn't entered, it falls back to Feb 1 (Fall), Jun 1 (Spring), Sep 1 (Summer).
// The key (YYYY-02 / -06 / -09) identifies the audit and never changes.
export const AUDIT_SCHEDULE = [
  { month: 2, label: (y) => `Fall ${y - 1}`, terms: (y) => [`F1 ${String(y - 1).slice(-2)}`, `F2 ${String(y - 1).slice(-2)}`] },
  { month: 6, label: (y) => `Spring ${y}`, terms: (y) => [`S1 ${String(y).slice(-2)}`, `S2 ${String(y).slice(-2)}`] },
  { month: 9, label: (y) => `Summer ${y}`, terms: (y) => [`Sm ${String(y).slice(-2)}`] },
];
const nextDay = (iso) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);

// when one audit opens: the day after final grades post, or the fallback date
export function auditDate(a, yr, db) {
  const posted = db?.outreach?.terms?.[a.label(yr)]?.gradesPosted;
  return /^\d{4}-\d{2}-\d{2}$/.test(posted || "") ? nextDay(posted) : `${yr}-${String(a.month).padStart(2, "0")}-01`;
}

// Audits that have opened within the last 12 months, newest first.
export function recentAudits(todayIso, db) {
  const y = Number(todayIso.slice(0, 4));
  const out = [];
  for (const yr of [y + 1, y, y - 1]) {
    for (const a of AUDIT_SCHEDULE) {
      const key = `${yr}-${String(a.month).padStart(2, "0")}`;
      const date = auditDate(a, yr, db);
      if (date <= todayIso && daysBetween(date, todayIso) < 365) out.push({ key, date, label: a.label(yr), terms: a.terms(yr) });
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

// The most recent audit that hasn't been marked complete, or null.
export function currentDueAudit(db, todayIso) {
  const latest = recentAudits(todayIso, db)[0];
  return latest && !db.audits?.[latest.key]?.completedAt ? latest : null;
}
