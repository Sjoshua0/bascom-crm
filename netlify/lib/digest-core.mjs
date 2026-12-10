// Weekday-morning email digest: each opted-in staff member gets counts of their own follow-ups
// (overdue, due today, reminder due) and, for administrators, a due semester audit.
// Sending only happens when an administrator has configured RESEND_API_KEY and DIGEST_FROM.
// By default the email contains no student names; each person can opt in to names on their account page.
import { readKey, DB_KEY, USERS_KEY, emptyDb, nowLocalIn } from "./shared.mjs";
import { currentDueAudit } from "./audits.mjs";

export const emailConfigured = () => !!(process.env.RESEND_API_KEY && process.env.DIGEST_FROM);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const taskOwner = (t, users) => t.assignee || t.byId || (users.find((u) => u.name === t.by) || {}).id || null;

export function digestFor(db, user, users, nowLocal) {
  const today = nowLocal.slice(0, 10);
  const items = [];
  let overdue = 0, dueToday = 0, reminders = 0;
  for (const s of Object.values(db.students || {})) {
    for (const t of s.tasks || []) {
      if (t.done || taskOwner(t, users) !== user.id) continue;
      const od = t.due && t.due < today, dt = t.due === today;
      const rem = t.reminder?.at && !t.reminder.dismissed && t.reminder.at <= nowLocal;
      if (!od && !dt && !rem) continue;
      if (od) overdue++; if (dt) dueToday++; if (rem) reminders++;
      items.push({ student: `${s.first || ""} ${s.last || ""}`.trim() || s.cwid, text: t.text, due: t.due || "" });
    }
  }
  const auditDue = user.role === "admin" ? currentDueAudit(db, today) : null;
  return { items, overdue, dueToday, reminders, auditDue };
}

export function renderDigest(d, user, siteUrl) {
  const subject = d.items.length
    ? `BASCOM CRM: ${d.items.length} follow-up${d.items.length === 1 ? "" : "s"} need attention today${d.auditDue ? " · semester audit due" : ""}`
    : d.auditDue ? `BASCOM CRM: the ${d.auditDue.label} semester audit is due` : "BASCOM CRM: nothing needs attention today";
  const auditHtml = d.auditDue ? `<p><b>Semester audit due:</b> review ${esc(d.auditDue.label)} students and update course loads. <a href="${esc(siteUrl)}/#/audit">Open the audit</a></p>` : "";
  const list = user.digestNames && d.items.length
    ? `<ul>${d.items.map((i) => `<li>${esc(i.student)}: ${esc(i.text)}${i.due ? ` (due ${esc(i.due)})` : ""}</li>`).join("")}</ul>` : "";
  const html = `<p>Good morning, ${esc(user.name)}.</p><p>${d.overdue} overdue, ${d.dueToday} due today, ${d.reminders} reminder${d.reminders === 1 ? "" : "s"} due.</p>${list}${auditHtml}<p><a href="${esc(siteUrl)}/#/tasks">Open the CRM</a></p>`;
  const text = `Good morning, ${user.name}.\n${d.overdue} overdue, ${d.dueToday} due today, ${d.reminders} reminders due.${d.auditDue ? `\nSemester audit due: ${d.auditDue.label}` : ""}\n${siteUrl}/#/tasks`;
  return { subject, html, text };
}

// force: send even when nothing is due (test email). onlyUserId: just that person.
export async function runDigest({ force = false, onlyUserId = null } = {}) {
  const siteUrl = process.env.URL || "https://bascom-crm.netlify.app";
  const results = [];
  const { data: users } = await readKey(USERS_KEY, []);
  const targets = users.filter((u) => u.active !== false && (onlyUserId ? u.id === onlyUserId : u.digest));
  if (!emailConfigured()) return targets.map((u) => ({ user: u.email, sent: false, reason: "Email sending isn't set up yet" }));
  const { data: db } = await readKey(DB_KEY, emptyDb());
  const nowLocal = nowLocalIn();
  for (const u of targets) {
    const d = digestFor(db, u, users, nowLocal);
    if (!d.items.length && !d.auditDue && !force) { results.push({ user: u.email, sent: false, reason: "nothing due" }); continue; }
    const m = renderDigest(d, u, siteUrl);
    try {
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json" },
        body: JSON.stringify({ from: process.env.DIGEST_FROM, to: [u.email], subject: m.subject, html: m.html, text: m.text }),
      });
      results.push(r.ok ? { user: u.email, sent: true } : { user: u.email, sent: false, reason: `Email service said ${r.status}` });
    } catch (e) { results.push({ user: u.email, sent: false, reason: e.message }); }
  }
  return results;
}
