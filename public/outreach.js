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

  const linkValOf = (k) => { const l = (C.state.db.outreach || {}).links || {}; return k in l ? l[k] : k === "alumniSurvey" ? "https://www.surveymonkey.com/r/KWKTMQ8" : ""; };
  const settings = () => { const o = C.state.db.outreach || {}; return { terms: o.terms || {}, links: o.links || {}, signature: o.signature || "", survey: o.survey || {}, updatedAt: o.updatedAt, updatedBy: o.updatedBy }; };
  // everything known about one semester: session dates (from the term calendar) + registration and graduation dates
  function termInfo(label) {
    const cal = C.state.db.termCalendar || {}, t = settings().terms[label] || {}, s = sessionsOf(label);
    return label.startsWith("Summer")
      ? { label, summer: true, start: cal[s.one] || "", end: t.end || "", regOpen: t.regOpen || "", regLast: t.regLast || "", gradAppDeadline: t.gradAppDeadline || "", gradesPosted: t.gradesPosted || "" }
      : { label, summer: false, f1Start: cal[s.first] || "", f1End: t.f1End || "", f2Start: cal[s.second] || "", f2End: t.f2End || "", regOpen: t.regOpen || "", regLast: t.regLast || "", regLast2: t.regLast2 || "", gradAppDeadline: t.gradAppDeadline || "", gradesPosted: t.gradesPosted || "",
        start: cal[s.first] || "", end: t.f2End || "" };
  }
  // a plain-text "key dates" block for one semester, ready to paste into an email (only dates that are filled in)
  const fmtLong = (d) => new Date(d + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const span = (a, b) => (a && b ? `${fmtLong(a)} to ${fmtLong(b)}` : a ? `starts ${fmtLong(a)}` : b ? `ends ${fmtLong(b)}` : "");
  function termText(label, t = termInfo(label)) {
    const rows = (t.summer || label.startsWith("Summer"))
      ? [["Summer session", span(t.start, t.end)], ["Registration opens", t.regOpen && fmtLong(t.regOpen)], ["Last day to register", t.regLast && fmtLong(t.regLast)]]
      : [["1st 8-week session", span(t.f1Start, t.f1End)], ["2nd 8-week session", span(t.f2Start, t.f2End)], ["Registration opens", t.regOpen && fmtLong(t.regOpen)],
        ["Last day to register (1st 8-week and 16-week)", t.regLast && fmtLong(t.regLast)], ["Last day to register (2nd 8-week)", t.regLast2 && fmtLong(t.regLast2)]];
    rows.push(["Graduation application deadline", t.gradAppDeadline && fmtLong(t.gradAppDeadline)], ["Final grades posted", t.gradesPosted && fmtLong(t.gradesPosted)]);
    const lines = rows.filter(([, x]) => x).map(([k, x]) => `• ${k}: ${x}`);
    return lines.length ? `${label} key dates\n${lines.join("\n")}` : "";
  }
  // semesters with any dates saved, newest last (for Mass email → Insert term dates)
  const knownSems = () => [...new Set([...upcomingSems(4), ...Object.keys(settings().terms)])].filter((s) => /^(Spring|Summer|Fall) \d{4}$/.test(s) && termText(s)).sort((a, b) => semOrder(a) - semOrder(b));
  // ---------- alumni survey ----------
  // First survey: at the start of the semester after the graduation semester (the next Fall or Spring; Summer counts
  // only if Outreach settings says so). Then a yearly follow-up, 12 months after the last one was marked sent.
  // Semester start = Term setup's 1st 8-week start (or summer start); if not filled in: Jan 15, Jun 1 or Aug 25.
  const SURVEY_OLD_MONTHS = 24;
  const addMonths = (iso, n) => { const [y, m, d] = iso.split("-").map(Number); const x = new Date(Date.UTC(y, m - 1 + n, 1)); const last = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate(); x.setUTCDate(Math.min(d, last)); return x.toISOString().slice(0, 10); };
  const surveyCfg = () => { const x = (C.state.db.outreach || {}).survey || {}; return { summer: !!x.summer, followUp: x.followUp !== false }; };
  const START_FALLBACK = { Spring: "01-15", Summer: "06-01", Fall: "08-25" };
  const semStart = (label) => { const t = termInfo(label); return (t.summer ? t.start : t.f1Start) || `${label.split(" ")[1]}-${START_FALLBACK[label.split(" ")[0]]}`; };
  function gradSem(s) {
    const m = String(s.gradTerm || "").match(/(Spring|Summer|Fall)\s+(\d{4})/i);
    if (m) return `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2]}`;
    if (!s.graduatedAt) return "";
    const [y, mo] = String(s.graduatedAt).slice(0, 7).split("-").map(Number);
    return `${mo <= 5 ? "Spring" : mo <= 8 ? "Summer" : "Fall"} ${y}`;
  }
  function gradDate(s) {
    const sem = gradSem(s); if (!sem) return "";
    if (!s.gradTerm && s.graduatedAt) return String(s.graduatedAt).slice(0, 10);
    const t = termInfo(sem), end = t.summer ? t.end : t.f2End;
    return end || `${sem.split(" ")[1]}-${{ Spring: "05-31", Summer: "08-31", Fall: "12-31" }[sem.split(" ")[0]]}`;
  }
  function firstSurveySem(s) { const g = gradSem(s); if (!g) return ""; let n = nextSem(g); if (!surveyCfg().summer && n.startsWith("Summer")) n = nextSem(n); return n; }
  const surveySends = (s) => (s.outreachLog || []).filter((e) => e.c === "survey").sort((a, b) => String(a.date).localeCompare(String(b.date)));
  // state: "due" (first survey due) | "followup" (yearly follow-up due) | "sent" (waiting for the next follow-up) | "done" (sent, follow-ups off)
  //        | "later" (first survey not due yet) | "old" (never sent, graduated more than 2 years ago) | "unknown" (no graduation semester)
  function surveyStatus(s, today = C.today()) {
    const sem = firstSurveySem(s); if (!sem) return { state: "unknown", grad: "", sends: 0 };
    const grad = gradDate(s), sends = surveySends(s), last = sends.at(-1);
    if (!last) { const due = semStart(sem); return { state: today < due ? "later" : today > addMonths(grad, SURVEY_OLD_MONTHS) ? "old" : "due", grad, sem, due, sends: 0 }; }
    if (!surveyCfg().followUp) return { state: "done", grad, sem, due: "", sends: sends.length, last: last.date };
    const due = addMonths(last.date, 12);
    return { state: today < due ? "sent" : "followup", grad, sem, due, sends: sends.length, last: last.date };
  }
  const surveyDueCounts = () => { const out = { due: 0, followup: 0 }; for (const s of C.students()) { if (s.status !== "Graduated" || s.outreachOptOut) continue; const st = surveyStatus(s).state; if (st in out) out[st]++; } return out; };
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

  C.outreach = { gradDate, gradSem, surveyStatus, surveyDueCounts, surveyCfg, surveyLink: () => linkValOf("alumniSurvey"), settings, termInfo, termText, knownSems, calendar, CAMPAIGNS, upcomingSems, curSem, nextSem, sessionsOf, semOrder, fmtShort };

  // ---------- dashboard panel ----------
  C.outreach.dashboardHtml = () => {
    const items = calendar().filter((x) => x.state !== "setup" || C.isAdmin());
    const sv = surveyDueCounts();
    if (sv.due || sv.followup) items.push({ id: "survey", name: "Alumni survey", state: "due", href: "#/mass-email/survey",
      text: `Alumni survey due: ${[sv.due ? `${sv.due} first survey${sv.due === 1 ? "" : "s"}` : "", sv.followup ? `${sv.followup} yearly follow-up${sv.followup === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ")}` });
    if (!items.length) return "";
    const icon = { due: "📣", soon: "🗓", setup: "⚙" };
    return `<div class="panel" id="dashOutreach"><h2>Outreach calendar</h2><ul class="alert-list">${items.map((x) => `<li data-c="${x.id}" data-state="${x.state}"><span>${icon[x.state]} ${x.state === "setup" ? `<span class="fine">${esc(x.name)}: ${esc(x.text)}</span>` : x.href ? `<a href="${x.href}">${esc(x.text)}</a>` : esc(x.text)}</span>${x.state === "due" ? `<span class="chip bad">Due</span>` : x.state === "soon" ? `<span class="chip plan">Soon</span>` : ""}</li>`).join("")}</ul>
      <p class="fine"><a href="#/outreach-settings">Outreach settings</a></p></div>`;
  };

  // ---------- Emails → Outreach settings ----------
  const LINKS = [["registration", "Registration instructions"], ["gradApp", "Graduation application"], ["advising", "Advising appointment booking"], ["degreePlan", "Degree plan"], ["alumniSurvey", "Alumni survey (SurveyMonkey)"]];
  const LINK_DEFAULTS = { alumniSurvey: "https://www.surveymonkey.com/r/KWKTMQ8" }; // filled in until you save a different link (or clear it)
  const linkVal = (o, k) => (k in o.links ? o.links[k] : LINK_DEFAULTS[k] || "");
  C.routes["outreach-settings"] = (v) => {
    const canEdit = C.isAdmin(), dis = canEdit ? "" : "disabled", o = settings(), sems = upcomingSems(4);
    const d = (label, key, val, hint = "") => `<label class="fine">${esc(label)}<input type="date" data-t="${key}" value="${esc(val || "")}" ${dis}>${hint ? `<span class="fine muted">${esc(hint)}</span>` : ""}</label>`;
    const KEYS = ["start", "end", "f1Start", "f1End", "f2Start", "f2End", "regOpen", "regLast", "regLast2", "gradAppDeadline", "gradesPosted"];
    const edited = {}; // semester label → dates typed in but not saved yet (kept when you switch a card to another year)
    const readCard = (box) => { const t = { summer: box.dataset.sem.startsWith("Summer") }; for (const k of KEYS) { const el = box.querySelector(`[data-t="${k}"]`); if (el) t[k] = el.value; } return t; };
    const thisYear = Number(curSem().split(" ")[1]);
    const gridHtml = (sem) => { const t = edited[sem] || termInfo(sem); return `
          ${t.summer ? `${d("Summer session starts", "start", t.start)}${d("Summer session ends", "end", t.end)}`
            : `${d("1st 8-week starts", "f1Start", t.f1Start)}${d("1st 8-week ends", "f1End", t.f1End)}${d("2nd 8-week starts", "f2Start", t.f2Start)}${d("2nd 8-week ends", "f2End", t.f2End)}`}
          ${d("Registration opens", "regOpen", t.regOpen)}${d(t.summer ? "Last day to register" : "Last day to register (1st 8-week / 16-week)", "regLast", t.regLast)}
          ${t.summer ? "" : d("Last day to register (2nd 8-week)", "regLast2", t.regLast2)}${d("Graduation application deadline", "gradAppDeadline", t.gradAppDeadline)}${d("Final grades posted", "gradesPosted", t.gradesPosted, "The semester audit opens the next day")}`; };
    const cardHtml = (sem) => { const [season, year] = sem.split(" "), y = Number(year), years = []; for (let i = Math.min(thisYear - 1, y); i <= Math.max(thisYear + 4, y); i++) years.push(i);
      return `<div class="os-term" data-sem="${esc(sem)}"><div class="os-term-head"><h3>${esc(season)} <select data-year aria-label="${esc(season)} year">${years.map((n) => `<option ${n === y ? "selected" : ""}>${n}</option>`).join("")}</select></h3>
        <button class="btn sm" data-copyterm title="Copy these dates as text to paste into an email">Copy dates</button></div><div class="os-grid">${gridHtml(sem)}</div></div>`; };
    v.innerHTML = `
      <div class="page-head"><div><h1>Emails</h1><div class="muted">Dates, links and signature used by the outreach campaigns. The CRM prepares mail-merge files; you send from your own Outlook.</div></div></div>
      <div class="tabs"><a href="#/emails/collin">Collin email</a><a href="#/emails/personal">Personal email</a><a href="#/emails/alumni">Alumni personal email</a><a href="#/emails/instructors">Instructors</a><a href="#/outreach">Campaigns</a><a href="#/mass-email">Mass email</a><a href="#/outreach-settings" class="active">Outreach settings</a></div>
      ${canEdit ? "" : `<p class="fine">Only administrators can change these settings.</p>`}
      <div class="panel"><h2>Term setup</h2>
        <p class="fine">Session start dates are shared with Planning → Rotation &amp; rules → Term calendar (early alerts use them too). Change a card's year to fill in dates ahead of time or look back at a past semester.</p>
        <div class="os-terms">${sems.map(cardHtml).join("")}</div>
        <div class="os-copy">
          <div class="inline" style="align-items:center;justify-content:space-between;flex-wrap:wrap"><strong class="fine">Email template: key dates for the semesters shown above</strong><button class="btn sm primary" id="osCopyAll">Copy all</button></div>
          <textarea id="osTermText" rows="8" readonly style="font-size:12.5px;margin-top:6px"></textarea>
          <p class="fine muted">Paste into any email, or use <em>Insert term dates</em> on <a href="#/mass-email">Mass email</a>. Unsaved changes show here too, so save before you send.</p>
        </div>
      </div>
      <div class="panel"><h2>Links</h2><div class="form-grid">
        ${LINKS.map(([k, l]) => `<label>${esc(l)}<input type="url" data-link="${k}" value="${esc(linkVal(o, k))}" placeholder="https://…" ${dis}></label>`).join("")}
      </div><p class="fine muted">The alumni survey link can go in any Mass email with <code>{SurveyLink}</code>. The survey itself stays in SurveyMonkey; no CRM data is sent there.</p></div>
      <div class="panel" id="osSurvey"><h2>Alumni survey</h2><div class="form-grid">
        <label>First survey goes out<select id="osSvFirst" ${dis}><option value="">At the start of the next Fall or Spring semester after graduation</option><option value="summer" ${o.survey.summer ? "selected" : ""}>At the start of the next semester after graduation (Summer counts)</option></select></label>
        <label>Follow-ups<select id="osSvFollow" ${dis}><option value="yearly">Every year, 12 months after the last survey was sent</option><option value="none" ${o.survey.followUp === false ? "selected" : ""}>None (send it once)</option></select></label>
      </div><p class="fine muted">Semester start dates come from Term setup above. If a semester has no start date yet, the CRM uses Jan 15 (Spring), Jun 1 (Summer) or Aug 25 (Fall). Graduates who are due show on the Dashboard and in <a href="#/mass-email/survey">Mass email → Alumni survey</a>.</p></div>
      <div class="panel"><h2>Signature</h2>
        <label>Added at the end of every campaign email<textarea id="osSig" rows="5" ${dis} placeholder="Your name&#10;Title&#10;Program&#10;Phone · email">${esc(o.signature)}</textarea></label>
      </div>
      ${canEdit ? `<p class="inline"><button class="btn primary" id="osSave">Save outreach settings</button><span class="fine">${o.updatedAt ? `Last saved ${esc(C.fmtDate(o.updatedAt))} by ${esc(o.updatedBy || "")}` : "Not saved yet"}</span></p>` : ""}`;
    // ---- year dropdowns, copy-as-text ----
    const copyText = async (text, msg) => {
      if (!text) return C.toast("No dates filled in yet.", true);
      try { await navigator.clipboard.writeText(text); C.toast(msg); }
      catch { const box = $("#osTermText"); box.value = text; box.select(); try { document.execCommand("copy"); C.toast(msg); } catch { C.toast("Press Ctrl+C to copy the selected text.", true); } }
    };
    const allText = () => $$(".os-term", v).map((box) => termText(box.dataset.sem, readCard(box))).filter(Boolean).join("\n\n");
    const updText = () => { $("#osTermText").value = allText(); };
    const wire = (box) => {
      box.querySelector("[data-year]").addEventListener("change", (e) => {
        const old = box.dataset.sem, sem = `${old.split(" ")[0]} ${e.target.value}`;
        edited[old] = readCard(box);
        box.dataset.sem = sem; box.querySelector(".os-grid").innerHTML = gridHtml(sem);
        if (!canEdit) $$("input", box).forEach((x) => { x.disabled = true; });
        updText();
      });
      box.querySelector("[data-copyterm]").addEventListener("click", () => copyText(termText(box.dataset.sem, readCard(box)), `${box.dataset.sem} dates copied`));
    };
    $$(".os-term", v).forEach(wire);
    v.addEventListener("input", (e) => { if (e.target.matches?.("[data-t]")) updText(); });
    $("#osCopyAll").addEventListener("click", () => copyText(allText(), "Key dates copied"));
    updText();
    if (!canEdit) return;
    $("#osSave").addEventListener("click", async () => {
      const terms = { ...settings().terms }, cal = { ...(C.state.db.termCalendar || {}) }, links = {};
      const shown = $$(".os-term", v).map((box) => box.dataset.sem);
      const dup = shown.find((x, i) => shown.indexOf(x) !== i);
      if (dup) return C.toast(`${dup} is shown twice. Change one of the years first.`, true);
      // the cards as they are now, plus semesters you edited and then switched away from
      const work = { ...Object.fromEntries(Object.entries(edited).filter(([k]) => !shown.includes(k))), ...Object.fromEntries($$(".os-term", v).map((box) => [box.dataset.sem, readCard(box)])) };
      const LABEL = { start: "Summer session starts", end: "Summer session ends", f1Start: "1st 8-week starts", f1End: "1st 8-week ends", f2Start: "2nd 8-week starts", f2End: "2nd 8-week ends", regOpen: "Registration opens", regLast: "Last day to register" };
      for (const [sem, card] of Object.entries(work)) {
        const s = sessionsOf(sem), val = (k) => card[k] || "";
        const t = {};
        for (const k of ["f1End", "f2End", "end", "regOpen", "regLast", "regLast2", "gradAppDeadline", "gradesPosted"]) if (val(k)) t[k] = val(k);
        terms[sem] = t;
        const setCal = (code, k) => { if (val(k)) cal[code] = val(k); else delete cal[code]; };
        if (s.one) setCal(s.one, "start"); else { setCal(s.first, "f1Start"); setCal(s.second, "f2Start"); }
        // simple sanity checks
        const pairs = s.one ? [["start", "end"], ["regOpen", "regLast"]] : [["f1Start", "f1End"], ["f2Start", "f2End"], ["f1End", "f2Start"], ["regOpen", "regLast"]];
        for (const [a, b] of pairs) if (val(a) && val(b) && val(a) > val(b)) return C.toast(`${sem}: ${LABEL[a]} is after ${LABEL[b].toLowerCase()}.`, true);
      }
      for (const [k] of LINKS) { const u = v.querySelector(`[data-link="${k}"]`).value.trim(); if (u && !/^https:\/\/\S+$/i.test(u)) return C.toast(`${LINKS.find((x) => x[0] === k)[1]}: links must start with https://`, true); if (u || k in LINK_DEFAULTS) links[k] = u; }
      const value = { ...(C.state.db.outreach || {}), terms, links, signature: $("#osSig").value.replace(/\s+$/, ""), survey: { summer: $("#osSvFirst").value === "summer", followUp: $("#osSvFollow").value !== "none" }, updatedAt: C.today(), updatedBy: C.state.user };
      try {
        await C.api("meta/outreach", { method: "PUT", body: JSON.stringify({ value }) });
        if (JSON.stringify(cal) !== JSON.stringify(C.state.db.termCalendar || {})) await C.api("meta/termCalendar", { method: "PUT", body: JSON.stringify({ value: cal }) });
        C.state.db.outreach = value; C.state.db.termCalendar = cal; C.toast("Outreach settings saved"); C.routes["outreach-settings"](v);
      } catch (e) { C.toast(e.message, true); }
    });
  };
})();
