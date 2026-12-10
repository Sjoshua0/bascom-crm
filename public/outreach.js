/* BASCOM Student CRM — email outreach (mail merge): settings and the campaign calendar.
   Emails → Outreach settings holds term dates, links and the signature. Session start dates are the same
   setting as Planning → Rotation & rules → Term calendar (one source). The CRM never sends email. */
(function () {
  "use strict";
  const C = window.CRM;
  const { esc, $, $$ } = C;
  const SEM_ORDER = { Spring: 1, Summer: 3, Fall: 4 };
  const yy = (y) => String(y).slice(-2);
  // a semester label like "Fall 2026" → its session codes
  const sessionsOf = (label) => { const [n, y] = label.split(" "); return n === "Summer" ? { one: `Sm ${yy(y)}` } : { first: `${n[0]}1 ${yy(y)}`, second: `${n[0]}2 ${yy(y)}` }; };
  const semOrder = (label) => { const [n, y] = label.split(" "); return Number(y) * 10 + SEM_ORDER[n]; };
  const nextSem = (label) => { const [n, y] = label.split(" "); return n === "Spring" ? `Summer ${y}` : n === "Summer" ? `Fall ${y}` : `Spring ${Number(y) + 1}`; };
  const curSem = () => { const o = C.currentTermOrder(); return `${o % 10 <= 2 ? "Spring" : o % 10 === 3 ? "Summer" : "Fall"} ${Math.floor(o / 10)}`; };
  const upcomingSems = (n = 4) => { const out = [curSem()]; while (out.length < n) out.push(nextSem(out.at(-1))); return out; };

  const settings = () => { const o = C.state.db.outreach || {}; return { terms: o.terms || {}, links: o.links || {}, signature: o.signature || "", updatedAt: o.updatedAt, updatedBy: o.updatedBy }; };
  // everything known about one semester: session dates (from the term calendar) + registration and graduation dates
  function termInfo(label) {
    const cal = C.state.db.termCalendar || {}, t = settings().terms[label] || {}, s = sessionsOf(label);
    return label.startsWith("Summer")
      ? { label, summer: true, start: cal[s.one] || "", end: t.end || "", regOpen: t.regOpen || "", regLast: t.regLast || "", gradAppDeadline: t.gradAppDeadline || "", gradesPosted: t.gradesPosted || "" }
      : { label, summer: false, f1Start: cal[s.first] || "", f1End: t.f1End || "", f2Start: cal[s.second] || "", f2End: t.f2End || "", regOpen: t.regOpen || "", regLast: t.regLast || "", regLast2: t.regLast2 || "", gradAppDeadline: t.gradAppDeadline || "", gradesPosted: t.gradesPosted || "",
        start: cal[s.first] || "", end: t.f2End || "" };
  }
  const fmtShort = (d) => { if (!d) return ""; const x = new Date(d + "T12:00:00"); return `${x.getMonth() + 1}/${x.getDate()}`; };
  const daysTo = (a, b) => Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 86400000);

  // ---------- campaign calendar: which campaign is due now or soon ----------
  const CAMPAIGNS = {
    c1: "2nd 8-week registration prep", c2: "Next term 1st 8-week registration", c3: "Summer registration", c4: "Personalized degree progress", c5: "Apply for graduation",
  };
  function calendar(today = C.today(), soonDays = 21) {
    const out = [], add = (id, state, text, extra = {}) => out.push({ id, name: CAMPAIGNS[id], state, text, ...extra });
    const sems = upcomingSems(4);
    const cur = sems[0], ti = termInfo(cur);
    const window = (id, from, to, dueText, soonText, missing) => {
      if (!from || !to) return add(id, "setup", missing);
      if (today >= from && today <= to) return add(id, "due", dueText, { from, to });
      if (today < from && daysTo(today, from) <= soonDays) return add(id, "soon", soonText, { from, to });
      return null;
    };
    // 1: start of a fall/spring semester until the 2nd 8-week registration closes
    const fs = sems.filter((x) => !x.startsWith("Summer")).slice(0, 2);
    for (const sem of fs) { const t = termInfo(sem); window("c1", t.f1Start, t.regLast2, `${CAMPAIGNS.c1} is due — ${sem} started ${fmtShort(t.f1Start)}; 2nd 8-week registration closes ${fmtShort(t.regLast2)}`, `${CAMPAIGNS.c1} for ${sem} starts ${fmtShort(t.f1Start)}`, `Add ${sem}'s 1st 8-week start and 2nd 8-week last day to register`); }
    // 2: registration opens for the next fall/spring
    const nextFS = sems.slice(1).find((x) => !x.startsWith("Summer"));
    { const t = termInfo(nextFS); window("c2", t.regOpen, t.regLast, `${CAMPAIGNS.c2} is due — registration for ${nextFS} opened ${fmtShort(t.regOpen)}`, `${CAMPAIGNS.c2}: registration for ${nextFS} opens ${fmtShort(t.regOpen)}`, `Add ${nextFS}'s registration open date and last day to register`); }
    // 3: summer registration
    const sm = sems.find((x) => x.startsWith("Summer") && x !== cur) || sems.find((x) => x.startsWith("Summer"));
    { const t = termInfo(sm); window("c3", t.regOpen, t.regLast, `${CAMPAIGNS.c3} is due — registration for ${sm} opened ${fmtShort(t.regOpen)}`, `${CAMPAIGNS.c3}: registration for ${sm} opens ${fmtShort(t.regOpen)}`, `Add ${sm}'s registration open date and last day to register`); }
    // 5: the capstone term — from the semester's first day until the graduation application deadline; reminder in the last 14 days
    // (Collin's deadline, e.g. Oct 15 / Mar 1, falls before 2nd 8-week registration closes, so registration can't be the trigger)
    if (!ti.summer) {
      if (!ti.f1Start || !ti.gradAppDeadline) add("c5", "setup", `Add ${cur}'s 1st 8-week start and graduation application deadline`);
      else if (today >= ti.f1Start && today <= ti.gradAppDeadline) add("c5", "due", `${CAMPAIGNS.c5} is due — ${cur} started ${fmtShort(ti.f1Start)}; application deadline ${fmtShort(ti.gradAppDeadline)}${daysTo(today, ti.gradAppDeadline) <= 14 ? " (send the reminder now)" : ""}`, { from: ti.f1Start, to: ti.gradAppDeadline });
      else if (today < ti.f1Start && daysTo(today, ti.f1Start) <= soonDays) add("c5", "soon", `${CAMPAIGNS.c5}: ${cur} starts ${fmtShort(ti.f1Start)}; application deadline ${fmtShort(ti.gradAppDeadline)}`);
    }
    return out.filter((x, i, a) => !(x.state === "setup" && a.some((y) => y.id === x.id && y.state !== "setup")));
  }

  C.outreach = { settings, termInfo, calendar, CAMPAIGNS, upcomingSems, curSem, nextSem, sessionsOf, semOrder, fmtShort };

  // ---------- dashboard panel ----------
  C.outreach.dashboardHtml = () => {
    const items = calendar().filter((x) => x.state !== "setup" || C.isAdmin());
    if (!items.length) return "";
    const icon = { due: "📣", soon: "🗓", setup: "⚙" };
    return `<div class="panel" id="dashOutreach"><h2>Outreach calendar</h2><ul class="alert-list">${items.map((x) => `<li data-c="${x.id}" data-state="${x.state}"><span>${icon[x.state]} ${x.state === "setup" ? `<span class="fine">${esc(x.name)}: ${esc(x.text)}</span>` : esc(x.text)}</span>${x.state === "due" ? `<span class="chip bad">Due</span>` : x.state === "soon" ? `<span class="chip plan">Soon</span>` : ""}</li>`).join("")}</ul>
      <p class="fine"><a href="#/outreach-settings">Outreach settings</a></p></div>`;
  };

  // ---------- Emails → Outreach settings ----------
  const LINKS = [["registration", "Registration instructions"], ["gradApp", "Graduation application"], ["advising", "Advising appointment booking"], ["degreePlan", "Degree plan"]];
  C.routes["outreach-settings"] = (v) => {
    const canEdit = C.isAdmin(), dis = canEdit ? "" : "disabled", o = settings(), sems = upcomingSems(4);
    const d = (label, key, val, hint = "") => `<label class="fine">${esc(label)}<input type="date" data-t="${key}" value="${esc(val || "")}" ${dis}>${hint ? `<span class="fine muted">${esc(hint)}</span>` : ""}</label>`;
    v.innerHTML = `
      <div class="page-head"><div><h1>Emails</h1><div class="muted">Dates, links and signature used by the outreach campaigns. The CRM prepares mail-merge files; you send from your own Outlook.</div></div></div>
      <div class="tabs"><a href="#/emails/collin">Collin email</a><a href="#/emails/personal">Personal email</a><a href="#/emails/alumni">Alumni personal email</a><a href="#/emails/instructors">Instructors</a><a href="#/outreach">Campaigns</a><a href="#/mass-email">Mass email</a><a href="#/outreach-settings" class="active">Outreach settings</a></div>
      ${canEdit ? "" : `<p class="fine">Only administrators can change these settings.</p>`}
      <div class="panel"><h2>Term setup</h2>
        <p class="fine">Session start dates are shared with Planning → Rotation &amp; rules → Term calendar (early alerts use them too).</p>
        <div class="os-terms">${sems.map((sem) => { const t = termInfo(sem); return `<div class="os-term" data-sem="${esc(sem)}"><h3>${esc(sem)}</h3><div class="os-grid">
          ${t.summer ? `${d("Summer session starts", "start", t.start)}${d("Summer session ends", "end", t.end)}`
            : `${d("1st 8-week starts", "f1Start", t.f1Start)}${d("1st 8-week ends", "f1End", t.f1End)}${d("2nd 8-week starts", "f2Start", t.f2Start)}${d("2nd 8-week ends", "f2End", t.f2End)}`}
          ${d("Registration opens", "regOpen", t.regOpen)}${d(t.summer ? "Last day to register" : "Last day to register (1st 8-week / 16-week)", "regLast", t.regLast)}
          ${t.summer ? "" : d("Last day to register (2nd 8-week)", "regLast2", t.regLast2)}${d("Graduation application deadline", "gradAppDeadline", t.gradAppDeadline)}${d("Final grades posted", "gradesPosted", t.gradesPosted, "The semester audit opens the next day")}
        </div></div>`; }).join("")}</div>
      </div>
      <div class="panel"><h2>Links</h2><div class="form-grid">
        ${LINKS.map(([k, l]) => `<label>${esc(l)}<input type="url" data-link="${k}" value="${esc(o.links[k] || "")}" placeholder="https://…" ${dis}></label>`).join("")}
      </div></div>
      <div class="panel"><h2>Signature</h2>
        <label>Added at the end of every campaign email<textarea id="osSig" rows="5" ${dis} placeholder="Your name&#10;Title&#10;Program&#10;Phone · email">${esc(o.signature)}</textarea></label>
      </div>
      ${canEdit ? `<p class="inline"><button class="btn primary" id="osSave">Save outreach settings</button><span class="fine">${o.updatedAt ? `Last saved ${esc(C.fmtDate(o.updatedAt))} by ${esc(o.updatedBy || "")}` : "Not saved yet"}</span></p>` : ""}`;
    if (!canEdit) return;
    $("#osSave").addEventListener("click", async () => {
      const terms = { ...settings().terms }, cal = { ...(C.state.db.termCalendar || {}) }, links = {};
      for (const box of $$(".os-term", v)) {
        const sem = box.dataset.sem, s = sessionsOf(sem), val = (k) => box.querySelector(`[data-t="${k}"]`)?.value || "";
        const t = {};
        for (const k of ["f1End", "f2End", "end", "regOpen", "regLast", "regLast2", "gradAppDeadline", "gradesPosted"]) if (val(k)) t[k] = val(k);
        terms[sem] = t;
        const setCal = (code, k) => { if (val(k)) cal[code] = val(k); else delete cal[code]; };
        if (s.one) setCal(s.one, "start"); else { setCal(s.first, "f1Start"); setCal(s.second, "f2Start"); }
        // simple sanity checks
        const pairs = s.one ? [["start", "end"], ["regOpen", "regLast"]] : [["f1Start", "f1End"], ["f2Start", "f2End"], ["f1End", "f2Start"], ["regOpen", "regLast"]];
        for (const [a, b] of pairs) if (val(a) && val(b) && val(a) > val(b)) return C.toast(`${sem}: ${box.querySelector(`[data-t="${a}"]`).parentElement.firstChild.textContent.trim()} is after ${box.querySelector(`[data-t="${b}"]`).parentElement.firstChild.textContent.trim().toLowerCase()}.`, true);
      }
      for (const [k] of LINKS) { const u = v.querySelector(`[data-link="${k}"]`).value.trim(); if (u && !/^https:\/\/\S+$/i.test(u)) return C.toast(`${LINKS.find((x) => x[0] === k)[1]}: links must start with https://`, true); if (u) links[k] = u; }
      const value = { terms, links, signature: $("#osSig").value.replace(/\s+$/, ""), updatedAt: C.today(), updatedBy: C.state.user };
      try {
        await C.api("meta/outreach", { method: "PUT", body: JSON.stringify({ value }) });
        if (JSON.stringify(cal) !== JSON.stringify(C.state.db.termCalendar || {})) await C.api("meta/termCalendar", { method: "PUT", body: JSON.stringify({ value: cal }) });
        C.state.db.outreach = value; C.state.db.termCalendar = cal; C.toast("Outreach settings saved"); C.routes["outreach-settings"](v);
      } catch (e) { C.toast(e.message, true); }
    });
  };
})();
