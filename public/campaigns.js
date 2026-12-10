/* BASCOM Student CRM — email outreach campaigns (Word mail merge).
   The CRM prepares files; you send from your own Outlook. Each email goes to ONE student at their Collin
   address, and each student's degree information appears only in their own row / draft.
   Package: data .xlsx (one row per student) + .docx with real MERGEFIELDs + how-to + optional .eml drafts. */
(function () {
  "use strict";
  const C = window.CRM;
  const { esc, $, $$ } = C;
  const isCollin = (e) => /@collin\.edu$/i.test(e || "");

  // ---------- merge fields (Excel column headers = Word MERGEFIELD names, exactly) ----------
  const FIELDS = [
    ["Email", "Student's Collin email (the To: column)"], ["FirstName", "First name"], ["LastName", "Last name"], ["TermName", "The term this campaign is about"],
    ["CreditsCompleted", "Credits completed"], ["CreditsRemaining", "Credits remaining"], ["EstimatedGradTerm", "Estimated graduation term"],
    ["PersonalizedBlock", "The student's personalized section"], ["RegistrationDeadline", "Last day to register (campaign's term)"], ["GradAppDeadline", "Graduation application deadline"],
    ["AdvisingLink", "Advising booking link"], ["RegistrationLink", "Registration instructions link"], ["GradAppLink", "Graduation application link"], ["DegreePlanLink", "Degree plan link"],
  ];
  const FIELD_NAMES = FIELDS.map((f) => f[0]);
  // {Signature} is the same for everyone, so it's written into the Word document as text, not merged

  // ---------- terms ----------
  const semOfOrder = (o) => `${o % 10 <= 2 ? "Spring" : o % 10 === 3 ? "Summer" : "Fall"} ${Math.floor(o / 10)}`;
  function semCodes(label) {
    const [n, y] = label.split(" "), yy = y.slice(-2), Y = Number(y);
    return n === "Summer" ? { sm: `Sm ${yy}`, orders: [Y * 10 + 3] } : { first: `${n[0]}1 ${yy}`, second: `${n[0]}2 ${yy}`, full: `${n[0]} ${yy}`, orders: n === "Spring" ? [Y * 10 + 1, Y * 10 + 2] : [Y * 10 + 4, Y * 10 + 5] };
  }
  const inSem = (v, label) => { const sp = C.termSpan(v), o = semCodes(label).orders; return !!sp && sp[0] <= o[o.length - 1] && sp[1] >= o[0]; };
  // which terms each campaign is about, from the current 8-week term (fixed in tests)
  function context(cur = C.currentTermOrder()) {
    const nxt = C.outreach.nextSem, now = semOfOrder(cur);
    const nextFS = nxt(now).startsWith("Summer") ? nxt(nxt(now)) : nxt(now);
    const summer = now.startsWith("Summer") ? now : [nxt(now), nxt(nxt(now))].find((x) => x.startsWith("Summer"));
    return { cur, now, next: nxt(now), nextFS, summer };
  }
  const fmtD = (d) => (d ? C.fmtDate(d) : "");

  // ---------- campaigns ----------
  const SIG_CLOSE = "\n\n{Signature}";
  const CAMPAIGNS = {
    c1: { id: "c1", name: "2nd 8-week registration prep", subject: "Room in your schedule for the 2nd 8-week session", auto: true, eml: false,
      who: "Active students who can still add a course they need in this semester's 2nd 8-week session",
      template: `Hi {FirstName},

The 2nd 8-week session is coming up fast, and I took a look at your plan. There's still room to keep moving this term.

{PersonalizedBlock}

Registration instructions: {RegistrationLink}
If you'd like to talk it through first, book a time with me: {AdvisingLink}

You've got this.${SIG_CLOSE}` },
    c2: { id: "c2", name: "Next term 1st 8-week registration", subject: "Registration is open: your BASCOM plan for next term", auto: true, eml: false,
      who: "Active students not yet registered for next fall/spring who aren't finishing this term",
      template: `Hi {FirstName},

Registration for {TermName} is open, and I want to help you lock in the right courses early, before sections fill.

{PersonalizedBlock}

Register here: {RegistrationLink}
The last day to register is {RegistrationDeadline}.
Questions about your plan? Book a time with me: {AdvisingLink}

Proud of the work you're putting in.${SIG_CLOSE}` },
    c3: { id: "c3", name: "Summer registration", subject: "Summer courses that fit your BASCOM plan", auto: true, eml: false,
      who: "Active students with a course they need that's offered this summer",
      template: `Hi {FirstName},

Summer is a great chance to get ahead. Here's what you could take in {TermName}, based on where you are in the program.

{PersonalizedBlock}

Summer registration closes {RegistrationDeadline}. Instructions: {RegistrationLink}
Not sure summer fits your life right now? That's okay. Let's talk: {AdvisingLink}${SIG_CLOSE}` },
    c4: { id: "c4", name: "Personalized degree progress", subject: "Your BASCOM degree progress", auto: false, eml: true,
      who: "Students you choose (one at a time from the audit, or a list)",
      template: `Hi {FirstName},

I wanted to send you a snapshot of where you stand in the BASCOM program and what comes next. You've put real work into getting here, and I want the path to the finish line to be clear.

{PersonalizedBlock}

If anything here doesn't match what you expected, or you'd like to talk through your plan, grab a time with me: {AdvisingLink}

Keep going. You're closer than you think.${SIG_CLOSE}` },
    c6: { id: "c6", name: "Transcripts & degree audit request", subject: "Action needed: transcripts and degree audit for your BASCOM credits", auto: true, eml: false,
      who: "Active and admitted students whose hours aren't awarded yet (Lower 44 not Complete) and who are still missing official transcripts or a degree audit request",
      template: `Hi {FirstName},

I want to make sure nothing slows down your registration for {TermName}. Before I can award your transfer hours, I need two things on file: official transcripts from every college you've attended, and your degree audit (transfer credit evaluation).

{PersonalizedBlock}

Until these are complete, I can't finalize the hours that count toward your degree, and that can hold up registering for future courses. The last day to register for {TermName} is {RegistrationDeadline}, so the sooner the better.

If you hit a snag or aren't sure what's missing, book a time with me: {AdvisingLink}

Thank you for taking care of this. It makes a real difference.${SIG_CLOSE}` },
    c5: { id: "c5", name: "Apply for graduation", subject: "Time to apply for graduation", auto: true, eml: true,
      who: "Students registered for the capstone this term or next who haven't submitted their graduation application",
      template: `Hi {FirstName},

You're registered for the capstone, which means the finish line is in sight. Congratulations. That's a big deal, and you earned it.

{PersonalizedBlock}

Apply for graduation here: {GradAppLink}
The deadline is {GradAppDeadline}. Don't wait on this one: it's quick, and it makes sure your degree is awarded on time.

If anything looks off, reply to this email or book a time with me: {AdvisingLink}${SIG_CLOSE}` },
  };

  // templates: saved versions override the standard text (admin edits); version goes up with each save
  const templates = () => C.state.db.outreachTemplates || {};
  const template = (id) => { const t = templates()[id]; return t ? { subject: t.subject, body: t.body, version: t.version, updatedAt: t.updatedAt, updatedBy: t.updatedBy } : { subject: CAMPAIGNS[id].subject, body: CAMPAIGNS[id].template, version: 1, standard: true }; };

  // ---------- who's left out (with the reason) ----------
  function collinEmail(s) {
    const cl = (s.emails || []).filter(isCollin);
    if (!cl.length) return { email: "", note: "" };
    if (s.primaryEmail && cl.includes(s.primaryEmail)) return { email: s.primaryEmail, note: "" };
    return { email: cl[0], note: cl.length > 1 ? `Two Collin addresses; using ${cl[0]} (choose one on the student's record)` : "" };
  }
  function exclusion(s) {
    if (s.status === "Graduated") return "Graduated";
    if (C.currentStage(s) === "Withdrawn") return "Withdrawn";
    if (s.outreachOptOut) return `Opted out of outreach emails (${C.fmtDate(s.outreachOptOut.at)})`;
    if (!collinEmail(s).email) return "No Collin email on file";
    return "";
  }

  // ---------- target-list rules (one per campaign) ----------
  // each returns null (not in this campaign) or { why } for a student, given their audit and the context
  const capstoneCode = () => (C.planning.settings().capstone || "MHSM 4440");
  const RULES = {
    c1: (s, a, x) => {
      if (s.status !== "Active" || x.now.startsWith("Summer")) return null;
      const g = a.eligibleIn(semCodes(x.now).orders[1]).filter((c) => !C.degreePlan.isFull(c.code));
      return g.length ? { why: `${g.length} course${g.length === 1 ? "" : "s"} they can add in the ${x.now} 2nd 8-week`, courses: g } : null;
    },
    c2: (s, a, x) => {
      if (s.status !== "Active") return null;
      if (Object.values(s.courses || {}).some((v) => inSem(v, x.nextFS))) return null;           // already registered for next term
      if (a.estimate?.term === x.now) return null;                                                // finishing this term
      if (!a.remaining.length && !a.notYet.length && !a.eligibleBySession.length) return null;    // nothing left to take
      return { why: `Not registered for ${x.nextFS}` };
    },
    c3: (s, a, x) => {
      if (s.status !== "Active" || !x.summer) return null;
      if (Object.values(s.courses || {}).some((v) => inSem(v, x.summer))) return null;           // already registered for summer
      const g = a.eligibleIn(semCodes(x.summer).orders[0]);
      return g.length ? { why: `${g.length} course${g.length === 1 ? "" : "s"} offered in ${x.summer}`, courses: g } : null;
    },
    c4: () => ({ why: "Chosen by you" }),
    c6: (s) => {
      if (!["Active", "Admitted"].includes(s.status)) return null;
      const n = c6Needs(s);
      if (!n.transcripts && !n.audit) return null;
      return { why: [n.transcripts === "send" ? "No official transcripts yet" : n.transcripts === "sent" ? "Transcripts sent, not received" : "", n.audit ? "Degree audit not requested" : ""].filter(Boolean).join(" · "), needs: n };
    },
    c5: (s, a, x) => {
      if (s.status !== "Active" || C.completion(s) !== "Not submitted") return null;
      const v = s.courses?.[capstoneCode()];
      const sem = v && v !== "COMPLETE" ? [x.now, x.next].find((l) => inSem(v, l)) : null;
      return sem ? { why: `${capstoneCode()} in ${C.termLabel(v)}; application not submitted`, sem, term: v } : null;
    },
  };

  // Campaign 6: what this student still owes. Transcripts: not recorded / Needed → send them; Sent → not arrived yet.
  // Degree audit: form not submitted and no audit hours on the record → request it in Workday.
  // Students whose Lower 44 is already Complete have had their hours awarded, so they're left out.
  function c6Needs(s) {
    if (s.lower44 === "Complete") return { transcripts: "", audit: false, auditInProcess: false }; // hours already awarded
    const t = s.transcripts || "";
    return { transcripts: t === "" || t === "Needed" ? "send" : t === "Sent" ? "sent" : "", audit: !(s.degreeAudit?.stage) && !C.hoursKnown(s), auditInProcess: s.degreeAudit?.stage === "submitted" };
  }

  // ---------- personalized blocks (plain language, short paragraphs and dash lists) ----------
  const courseLine = (c) => `${c.code} ${c.title}`;
  const estLine = (a) => (a.estimate?.term ? `Estimated graduation: ${a.estimate.term}. This is an estimate, based on taking ${a.load} course${a.load === 1 ? "" : "s"} per 8-week term.` : "");
  function studentTodos(s, a) {
    const out = [];
    if (a.flags.some((f) => f.kind === "student" && /Transcript evaluation/.test(f.text))) out.push("Your transcript evaluation isn't finished yet. If you have transcripts from another college that we haven't received, please send them so all of your transfer credit counts.");
    for (const r of C.pendingReqs(s)) out.push(`${r.name}: still pending${r.next?.text ? ` (${r.next.text})` : ""}.`);
    return out;
  }
  const todoLines = (s, a) => { const t = studentTodos(s, a); return t.length ? ["", "Please take care of", ...t.map((x) => `- ${x}`)] : []; };
  const BLOCKS = {
    c1: (s, a, x, hit) => {
      const ti = C.outreach.termInfo(x.now), L = [`Courses you can still add for the ${x.now} 2nd 8-week session${ti.f2Start ? ` (starts ${fmtD(ti.f2Start)})` : ""}:`];
      hit.courses.forEach((c) => L.push(`- ${courseLine(c)}`));
      const reg = [...a.inProgress, ...a.registered].filter((c) => c.term === semCodes(x.now).second);
      if (reg.length) L.push("", "Already registered for the 2nd 8-week:", ...reg.map((c) => `- ${courseLine(c)}`));
      if (ti.regLast2) L.push("", `Last day to register for the 2nd 8-week: ${fmtD(ti.regLast2)}.`);
      return [...L, ...todoLines(s, a)].join("\n");
    },
    c2: (s, a, x) => {
      const sc = semCodes(x.nextFS), rec = Object.entries(a.placed).filter(([, p]) => p.term === sc.first || p.term === sc.full).map(([code]) => a.remaining.find((c) => c.code === code)).filter(Boolean);
      const L = [];
      if (rec.length) { L.push(`Recommended for ${x.nextFS}, 1st 8-week${rec.some((c) => C.degreePlan.isFull(c.code)) ? " (and 16-week)" : ""}:`); rec.forEach((c) => L.push(`- ${courseLine(c)}${C.degreePlan.isFull(c.code) ? " (16-week)" : ""}`)); }
      else {
        const any = sc.orders.flatMap((o) => a.eligibleIn(o)).filter((c, i, arr) => arr.findIndex((y) => y.code === c.code) === i);
        if (any.length) { L.push(`Courses you're eligible for in ${x.nextFS}:`); any.forEach((c) => L.push(`- ${courseLine(c)} (${c.session})`)); }
        else L.push(`I don't see a course for you in the ${x.nextFS} 1st 8-week session yet. Let's talk about the best next step for your plan.`);
      }
      if (a.remainingHours !== null) L.push("", `Credits remaining: ${a.remainingHours}`);
      if (estLine(a)) L.push(estLine(a));
      return [...L, ...todoLines(s, a)].join("\n");
    },
    c3: (s, a, x, hit) => {
      const L = [`Courses you could take in ${x.summer}:`, ...hit.courses.map((c) => `- ${courseLine(c)}`)];
      // what-if: schedule up to the summer load and re-estimate
      const pick = [...hit.courses].sort((p, q) => a.blocks(q.code) - a.blocks(p.code) || p.code.localeCompare(q.code)).slice(0, a.sumLoad);
      const sim = structuredClone(s); sim.courses = { ...(sim.courses || {}) }; pick.forEach((c) => (sim.courses[c.code] = c.term));
      const b = C.degreeAudit.run(sim, { cur: x.cur });
      if (a.estimate?.term && b.estimate?.term) {
        L.push("");
        L.push(b.estimate.order < a.estimate.order ? `Taking ${pick.map((c) => c.code).join(" and ")} this summer could move your estimated graduation from ${a.estimate.term} to ${b.estimate.term}.`
          : `Your estimated graduation is ${a.estimate.term} either way, but taking ${pick.length === 1 ? "a course" : "courses"} this summer lightens your load later.`);
        L.push(`(These are estimates, based on taking ${a.load} course${a.load === 1 ? "" : "s"} per 8-week term.)`);
      }
      return [...L, ...todoLines(s, a)].join("\n");
    },
    c4: (s, a) => {
      const L = ["Where you stand"];
      if (a.remainingHours !== null && a.total) {
        L.push(`- Credits completed: ${a.completedHours} of ${a.total}`);
        L.push(`- Credits remaining: ${a.remainingHours}${a.inProgressHours ? ` (${a.inProgressHours} of those are in courses you're taking or registered for now)` : ""}`);
      } else L.push("- I'm still confirming part of your record, so I've left the credit totals out for now.");
      const now = [...a.inProgress, ...a.registered];
      if (now.length) { L.push("", "Taking now or registered"); now.forEach((c) => L.push(`- ${courseLine(c)} (${c.session})`)); }
      const need = a.groups.filter((g) => (g.mode === "courses" ? g.remaining.length : g.remainingHours > 0));
      if (need.length) {
        L.push("", "What you still need");
        for (const g of need) { if (g.mode === "courses") { L.push(`${g.name}:`); g.remaining.forEach((c) => L.push(`- ${courseLine(c)}`)); } else L.push(`${g.name}: ${g.remainingHours} hours`); }
      } else if (!a.remaining.length) L.push("", "You've completed or registered for every course in the degree plan.");
      if (a.eligibleBySession.length) {
        L.push("", "Courses you can take next");
        a.eligibleBySession.forEach((g) => { L.push(`${g.label}:`); g.courses.forEach((c) => L.push(`- ${courseLine(c)}`)); });
      }
      if (estLine(a)) L.push("", estLine(a));
      return [...L, ...todoLines(s, a)].join("\n");
    },
    c6: (s, a, x, hit) => {
      const n = hit.needs || c6Needs(s), L = ["Here's what's still open on your record:"];
      if (n.transcripts === "send") L.push("- Official transcripts: please have every college you've attended send an official transcript to Collin College.");
      if (n.transcripts === "sent") L.push("- Official transcripts: you've sent them, but they haven't arrived yet. If it's been more than two weeks, please check with the college that sent them.");
      if (n.audit) L.push("- Degree audit (transfer credit evaluation): not requested yet.");
      else if (n.auditInProcess) L.push("- Degree audit: your request is already in process, so there's no need to submit it again.");
      if (n.audit) L.push("", "How to request your degree audit in Workday:",
        "1. Log in to Workday and check your Academic Progress to make sure all of your credits are accounted for. If anything is missing or incorrect, note it in your request.",
        "2. On your Workday homepage, open the Transfer Credit Evaluation Request application.",
        "3. Read the instructions, fill out the request, and click Submit. It's routed for processing automatically.",
        "Please don't email degreeplans@collin.edu: these requests now go through Workday.");
      return L.join("\n");
    },
    c5: (s, a, x, hit) => {
      const o = c5Open(a), cap = capstoneCode();
      // remaining Core / Lower 44 hours can be finished alongside the capstone in the final semester: a reminder, not a problem
      const hoursLine = o.hours.length ? `Along with ${cap}, make sure you finish your remaining ${o.hours.map((h) => `${h.hours} hour${h.hours === 1 ? "" : "s"} of ${h.name}`).join(" and ")} this semester, so everything is complete when you finish the capstone.` : "";
      if (!o.open.length) return [`I checked your degree audit: ${cap} (${C.degreeAudit.sessLabel(hit.term)}) is the last MHSM course on your plan. Finish it strong, and you've earned your degree.`, ...(hoursLine ? ["", hoursLine] : [])].join("\n");
      return ["Before you graduate", "I checked your degree audit, and a few items still show as open besides the capstone:", ...o.open.map((x) => `- ${x}`),
        "It may simply be a record that hasn't caught up yet. Let's sort it out together before the deadline.", ...(hoursLine ? ["", hoursLine] : [])].join("\n");
    },
  };
  // C5: anything besides the capstone still unmet
  // open = needs your review (MHSM courses left, hours with no record, courses after the capstone); hours = Core / Lower 44 hours
  // still to finish, which may be taken alongside the capstone in the final semester (a reminder in the email, not a flag)
  function c5Open(a) {
    const cap = capstoneCode(), open = [], hours = [];
    for (const g of a.groups) {
      if (g.mode === "credits") { if (g.remainingHours === null) open.push(`${g.name}: no record yet`); else if (g.remainingHours > 0) hours.push({ name: g.name, hours: g.remainingHours }); }
      else g.remaining.filter((c) => c.code !== cap).forEach((c) => open.push(courseLine(c)));
    }
    const capEnd = [...a.inProgress, ...a.registered].find((c) => c.code === cap)?.span[1];
    if (capEnd !== undefined) [...a.inProgress, ...a.registered].filter((c) => c.code !== cap && c.span[1] > capEnd).forEach((c) => open.push(`${courseLine(c)} (scheduled after the capstone)`));
    return { open, hours };
  }
  // items that need your eyes before this student's email goes out (degree-plan gaps are shown once at the top instead)
  function reviewReasons(id, s, a, ce) {
    if (id === "c6") return ce.note ? [ce.note] : [];
    const r = a.flags.filter((f) => f.kind === "review").map((f) => f.text);
    if (ce.note) r.push(ce.note);
    if (id === "c5") { const o = c5Open(a); if (o.open.length) r.unshift(`Audit shows more than ${capstoneCode()} still open: ${o.open.join("; ")}`); }
    return r;
  }

  // ---------- one student's merge row ----------
  function row(id, s, hit, x = context()) {
    const a = hit?.audit || C.degreeAudit.run(s, { cur: x.cur }), o = C.outreach, set = o.settings(), ce = collinEmail(s);
    hit = hit || RULES[id](s, a, x) || { why: "" };
    const termOf = { c1: x.now, c2: x.nextFS, c3: x.summer, c4: x.now, c5: hit.sem || x.now, c6: x.nextFS }[id];
    const ti = o.termInfo(termOf || x.now);
    const deadline = { c1: ti.regLast2, c2: ti.regLast, c3: ti.regLast, c4: o.termInfo(x.nextFS).regLast, c5: "", c6: ti.regLast }[id];
    const values = {
      Email: ce.email, FirstName: s.first || "", LastName: s.last || "", TermName: termOf || "",
      CreditsCompleted: a.completedKnown ? String(a.completedHours) : "", CreditsRemaining: a.remainingHours === null ? "" : String(a.remainingHours),
      EstimatedGradTerm: a.estimate?.term || "", PersonalizedBlock: BLOCKS[id](s, a, x, hit),
      RegistrationDeadline: fmtD(deadline), GradAppDeadline: fmtD(ti.gradAppDeadline),
      AdvisingLink: set.links.advising || "", RegistrationLink: set.links.registration || "", GradAppLink: set.links.gradApp || "", DegreePlanLink: set.links.degreePlan || "",
    };
    const sent = (s.outreachLog || []).filter((e) => e.c === id && e.term === values.TermName).at(-1) || null;
    return { cwid: s.cwid, name: C.fullName(s), s, values, audit: a, why: hit.why, review: reviewReasons(id, s, a, ce), excluded: exclusion(s), sent };
  }
  // everyone a campaign's rule picks (C4: the students you chose)
  function targets(id, { cur, chosen = [] } = {}) {
    const x = context(cur);
    const pool = id === "c4" ? chosen.map((c) => C.state.db.students[c]).filter(Boolean) : C.students();
    const out = [];
    for (const s of pool) {
      if (id !== "c4" && (s.status === "Graduated" || s.status === "Unverified")) continue;
      const a = C.degreeAudit.run(s, { cur: x.cur }), hit = RULES[id](s, a, x);
      if (hit) out.push(row(id, s, { ...hit, audit: a }, x));
    }
    return out.sort((p, q) => C.sortName(p.s).localeCompare(C.sortName(q.s)));
  }
  // degree-plan gaps affect everyone's text, so they're shown once
  const planGaps = () => (C.degreePlan.confirmations().length ? C.degreePlan.confirmations() : []);

  // fill a template for preview / .eml
  // the same for everyone, so written in as text: {Signature} and {SurveyLink} (from Outreach settings)
  const fixedFields = () => ({ Signature: C.outreach.settings().signature, SurveyLink: C.outreach.surveyLink() });
  const render = (text, values) => { const fx = fixedFields(); return text.replace(/\{(\w+)\}/g, (m, k) => (k in fx ? fx[k] : k in values ? values[k] : m)); };
  const unknownFields = (text) => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((k) => !(k in fixedFields()) && !FIELD_NAMES.includes(k)))];

  // ---------- files ----------
  const xmlEsc = (x) => String(x).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  function docx(body) {
    const fx = fixedFields();
    const lines = body.replace(/\{(Signature|SurveyLink)\}/g, (m, k) => fx[k]).split("\n");
    const run = (t) => `<w:r><w:t xml:space="preserve">${xmlEsc(t)}</w:t></w:r>`;
    const field = (k) => `<w:fldSimple w:instr=" MERGEFIELD ${k} "><w:r><w:rPr><w:noProof/></w:rPr><w:t>«${k}»</w:t></w:r></w:fldSimple>`;
    const para = (line) => `<w:p>${line.split(/(\{\w+\})/).filter((x) => x !== "").map((part) => { const m = part.match(/^\{(\w+)\}$/); return m && FIELD_NAMES.includes(m[1]) ? field(m[1]) : run(part); }).join("")}</w:p>`;
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    const enc = new TextEncoder();
    return [
      { name: "[Content_Types].xml", data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`) },
      { name: "_rels/.rels", data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`) },
      { name: "word/_rels/document.xml.rels", data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`) },
      { name: "word/styles.xml", data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults></w:styles>`) },
      { name: "word/document.xml", data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${lines.map(para).join("")}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`) },
    ];
  }
  const fieldsInBody = (body) => [...new Set([...body.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((k) => FIELD_NAMES.includes(k)))];
  function xlsx(rows) {
    const ws = XLSX.utils.aoa_to_sheet([FIELD_NAMES, ...rows.map((r) => FIELD_NAMES.map((k) => r.values[k]))]);
    ws["!cols"] = FIELD_NAMES.map((k) => ({ wch: k === "PersonalizedBlock" ? 80 : k === "Email" ? 30 : 18 }));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Merge");
    return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
  }
  function howTo(camp, t, rows, files, left) {
    return [`BASCOM CRM — Campaign: ${camp.name}`, `Prepared ${C.fmtDate(C.today())} by ${C.state.user} for ${rows.length} student${rows.length === 1 ? "" : "s"}. Template version ${t.version}.`, "",
      "WHAT'S IN THIS FOLDER", `- ${files.data}: one row per student (sheet "Merge")`, `- ${files.doc}: the email, with the merge fields already in place`, ...(files.eml ? [`- drafts\\: one .eml draft per student (opens as a ready-to-send draft in classic Outlook)`] : []), "",
      "SEND WITH WORD MAIL MERGE (classic Outlook must be your default mail program)",
      "1. Unzip this folder to your computer (right-click > Extract All).",
      `2. Open ${files.doc} in Word.`,
      "3. Mailings > Start Mail Merge > E-mail Messages.",
      `4. Mailings > Select Recipients > Use an Existing List... > choose ${files.data} > select the "Merge" sheet > OK.`,
      "5. Mailings > Preview Results. Click through a few students to check them.",
      "6. Mailings > Finish & Merge > Send Email Messages...",
      "   To:            Email",
      `   Subject line:  ${t.subject}`,
      "   Mail format:   HTML",
      "   Send records:  All",
      "7. Click OK. Outlook sends one separate email to each student, at their own Collin address.", "",
      "IMPORTANT", "- One student per email: never add other students to To, CC or BCC.", "- Word can't put a merge field in the subject line, so use the subject above for everyone.",
      ...(left.length ? ["- Not in this file (decide on these yourself):", ...left.map((x) => `    ${x}`)] : []), "",
      ...(files.eml ? ["USING THE .EML DRAFTS INSTEAD", "- Double-click a draft: it opens in classic Outlook as a new message with To and Subject filled in. Review it, then click Send.", ""] : []),
      "AFTER SENDING", "- Back in the CRM, mark this export as sent so it's logged on each student's record.", ""].join("\r\n");
  }
  function eml(r, t) {
    const body = render(t.body, r.values).replace(/\r?\n/g, "\r\n");
    const subj = /^[\x20-\x7e]*$/.test(t.subject) ? t.subject : `=?UTF-8?B?${btoa(unescape(encodeURIComponent(t.subject)))}?=`;
    return ["X-Unsent: 1", `To: ${r.values.Email}`, `Subject: ${subj}`, "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: 8bit", "", body, ""].join("\r\n");
  }
  const fileSafe = (x) => String(x).replace(/[\\/:*?"<>|\r\n]+/g, "_").replace(/\s+/g, "-").slice(0, 60);
  async function packageBlob(id, rows, { drafts = false, left = [] } = {}) {
    const camp = CAMPAIGNS[id], t = template(id), stamp = C.today(), enc = new TextEncoder();
    const files = { data: `${id}-data-${stamp}.xlsx`, doc: `${id}-email-${stamp}.docx`, eml: drafts };
    const docBlob = C.zip(docx(t.body));
    const parts = [{ name: files.data, data: xlsx(rows) }, { name: files.doc, data: new Uint8Array(await docBlob.arrayBuffer()) }, { name: "HOW-TO-SEND.txt", data: enc.encode(howTo(camp, t, rows, files, left)) }];
    if (drafts) rows.forEach((r) => parts.push({ name: `drafts/${fileSafe(`${r.s.last}-${r.s.first}`)}-${r.cwid.slice(-4)}.eml`, data: enc.encode(eml(r, t)) }));
    return { blob: C.zip(parts), names: parts.map((p) => p.name), version: t.version };
  }

  C.campaigns = { studentLogHtml, bindStudentLog, CAMPAIGNS, FIELDS, FIELD_NAMES, RULES, context, targets, template, row, render, exclusion, collinEmail, docx, xlsx, eml, packageBlob, unknownFields, fieldsInBody, semCodes };

  // ---------- communication log ----------
  // after a download, offer "Mark as sent" (kept for this browser session until you mark it or discard it)
  function showPending(id, box, rer) {
    const p = C.ssGet(`bascom.outreach.pending.${id}`, null);
    if (!box) return;
    if (!p) { box.innerHTML = ""; return; }
    box.innerHTML = `<div class="oc-pending"><p><strong>Downloaded ${esc(C.fmtDate(p.downloaded))} for ${p.cwids.length} student${p.cwids.length === 1 ? "" : "s"}.</strong> After you send it from Outlook, mark it sent so it's logged on each student's record.</p>
      <p class="inline" style="align-items:center"><label class="inline fine" style="align-items:center">Date sent<input type="date" id="ocSentDate" value="${esc(C.today())}" max="${esc(C.today())}" style="width:auto"></label>
      <button class="btn primary sm" id="ocMarkSent">Mark ${p.cwids.length} as sent</button><button class="btn sm" id="ocDiscard">I didn't send it</button></p></div>`;
    $("#ocMarkSent", box).addEventListener("click", async (e) => {
      const date = $("#ocSentDate", box).value; if (!date) return C.toast("Choose the date you sent it.", true);
      e.target.disabled = true;
      try {
        const r = await C.api("outreach/sent", { method: "POST", body: JSON.stringify({ campaign: id, name: p.name, version: p.version, date, cwids: p.cwids, terms: p.terms }) });
        C.ssSet(`bascom.outreach.pending.${id}`, null); C.ssSet(`bascom.outreach.off.${id}`, null);
        await C.loadData(); C.toast(`Logged on ${r.count} student record${r.count === 1 ? "" : "s"}`); rer();
      } catch (err) { e.target.disabled = false; C.toast(err.message, true); }
    });
    $("#ocDiscard", box).addEventListener("click", () => { if (!confirm("Forget this download without logging it?")) return; C.ssSet(`bascom.outreach.pending.${id}`, null); rer(); });
  }
  // who received this campaign, by term, with notes
  function logPanel(id) {
    const entries = C.students().flatMap((s) => (s.outreachLog || []).filter((e) => e.c === id).map((e) => ({ s, e })));
    const terms = [...new Set(entries.map((x) => x.e.term))].sort((a, b) => (C.outreach.semOrder(b) || 0) - (C.outreach.semOrder(a) || 0));
    if (!terms.length) return `<div class="panel" id="ocLog"><h2>Sent log</h2><p class="muted">Nothing marked sent for this campaign yet.</p></div>`;
    const dflt = terms.includes(C.outreach.curSem()) ? C.outreach.curSem() : terms[0]; // the current semester first
    let term = C.ssGet(`bascom.outreach.logTerm.${id}`, dflt); if (!terms.includes(term)) term = dflt;
    const list = entries.filter((x) => x.e.term === term).sort((a, b) => b.e.date.localeCompare(a.e.date) || C.sortName(a.s).localeCompare(C.sortName(b.s)));
    return `<div class="panel" id="ocLog"><h2>Sent log</h2>
      <label class="inline fine" style="align-items:center">Term<select id="ocLogTerm" style="width:auto">${terms.map((t) => `<option ${t === term ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
      <p class="fine">${list.length} email${list.length === 1 ? "" : "s"} logged for ${esc(term)}. Notes about replies or follow-up are added on the student's record.</p>
      <div class="table-wrap"><table class="small-table" id="ocLogTable"><thead><tr><th>Student</th><th>Sent</th><th>Template</th><th>Marked by</th><th>Note</th></tr></thead><tbody>
      ${list.map(({ s, e }) => `<tr><td><a href="#/student/${encodeURIComponent(s.cwid)}">${esc(C.fullName(s))}</a></td><td>${esc(C.fmtDate(e.date))}</td><td>v${e.v}</td><td class="fine">${esc(e.by || "")}</td><td class="fine">${esc(e.note || "")}</td></tr>`).join("")}</tbody></table></div></div>`;
  }
  // the student's record: every outreach email, with a note for replies/actions
  function studentLogHtml(s) {
    const log = [...(s.outreachLog || [])].sort((a, b) => b.date.localeCompare(a.date) || b.at.localeCompare(a.at));
    return `<div class="panel" id="xOutreach"><h2>Outreach emails</h2>
      ${log.length ? `<ul class="timeline">${log.map((e) => `<li data-ol="${esc(e.id)}"><div><span class="type">${esc(e.c === "survey" ? "ALUMNI SURVEY" : e.c.toUpperCase())}</span> <strong>${esc(e.name)}</strong> <span class="when">· ${esc(e.term)} · sent ${esc(C.fmtDate(e.date))} · template v${e.v} · ${esc(e.by || "")}</span></div>
        <label class="fine">Reply or action (optional)<input data-olnote value="${esc(e.note || "")}" placeholder="e.g. Replied: registering for 4302; booked advising"></label>${e.noteBy ? `<span class="fine muted">Note by ${esc(e.noteBy)}, ${esc(C.fmtDate(e.noteAt))}</span>` : ""}</li>`).join("")}</ul>`
        : `<p class="muted">No outreach emails logged yet. They appear here when an export is marked sent on Emails → Campaigns.</p>`}</div>`;
  }
  function bindStudentLog(v, s, change) {
    v.querySelectorAll("#xOutreach [data-olnote]").forEach((el) => el.addEventListener("change", () => {
      const e = (s.outreachLog || []).find((x) => x.id === el.closest("[data-ol]").dataset.ol); if (!e) return;
      e.note = el.value.trim(); e.noteBy = C.state.user; e.noteAt = C.today(); change(false, true);
    }));
  }

  // ---------- Emails → Campaigns ----------
  const selKey = "bascom.outreach.sel";
  C.routes.outreach = (v) => {
    const [, id0, cwRaw] = location.hash.replace(/^#\/?/, "").split("/"); const cwid = cwRaw ? decodeURIComponent(cwRaw) : "";
    const id = CAMPAIGNS[id0] ? id0 : "c4", camp = CAMPAIGNS[id];
    let sel = C.ssGet(selKey, { c4: [] });
    if (cwid && C.state.db.students[cwid] && !sel.c4.includes(cwid)) { sel.c4 = [...sel.c4, cwid]; C.ssSet(selKey, sel); history.replaceState(null, "", `#/outreach/${id}`); }
    const x = context();
    const allRows = targets(id, { chosen: sel.c4 || [] });
    const hideSent = !!C.ssGet("bascom.outreach.hideSent", false), nSent = allRows.filter((r) => r.sent).length;
    const rows = hideSent ? allRows.filter((r) => !r.sent) : allRows;
    const ok = rows.filter((r) => !r.excluded), excl = rows.filter((r) => r.excluded);
    const offKey = `bascom.outreach.off.${id}`;
    const unchecked = new Set(C.ssGet(offKey, null) ?? ok.filter((r) => r.review.length || r.sent).map((r) => r.cwid));
    const t = template(id), canEdit = C.isAdmin(), gaps = planGaps();
    const prevCw = C.ssGet("bascom.outreach.preview", "");
    const prev = ok.find((r) => r.cwid === prevCw) || ok[0];
    const all = C.students().filter((s) => s.status !== "Graduated").sort((a, b) => C.sortName(a).localeCompare(C.sortName(b)));
    const bad = unknownFields(t.body);
    const termNote = { c1: `about the ${x.now} 2nd 8-week session`, c2: `about ${x.nextFS}`, c3: `about ${x.summer}`, c4: "", c5: `for capstone students in ${x.now} or ${x.next}`, c6: `before ${x.nextFS} registration` }[id];
    const nIn = ok.filter((r) => !unchecked.has(r.cwid)).length;
    v.innerHTML = `
      <div class="page-head"><div><h1>Emails</h1><div class="muted">Prepare personalized emails, then send them yourself from Outlook with Word mail merge. The CRM never sends email.</div></div></div>
      <div class="tabs"><a href="#/emails/collin">Collin email</a><a href="#/emails/personal">Personal email</a><a href="#/emails/alumni">Alumni personal email</a><a href="#/emails/instructors">Instructors</a><a href="#/outreach" class="active">Campaigns</a><a href="#/mass-email">Mass email</a><a href="#/outreach-settings">Outreach settings</a></div>
      <div class="oc-camps" role="tablist">${Object.values(CAMPAIGNS).map((c) => `<a role="tab" class="chip ${c.id === id ? "plan" : ""}" href="#/outreach/${c.id}" aria-selected="${c.id === id}">${c.id.toUpperCase()}: ${esc(c.name)}</a>`).join("")}</div>
      ${(() => { if (id === "c4" || id === "c6") return ""; const cal = C.outreach.calendar().filter((c) => c.id === id); const due = cal.find((c) => c.state === "due");
        if (due) return `<div class="panel oc-when oc-due" id="ocWhen">📣 ${esc(due.text)}</div>`;
        const soon = cal.find((c) => c.state === "soon"), setup = cal.find((c) => c.state === "setup");
        return `<div class="panel oc-when" id="ocWhen"><strong>This campaign isn't due right now.</strong> ${soon ? esc(soon.text) + "." : setup ? `Its dates aren't set: ${esc(setup.text)} (<a href="#/outreach-settings">Outreach settings</a>).` : "Its window for this term has passed or hasn't opened yet (see the dashboard's Outreach calendar)."} Check the dates in the message before you send it.</div>`; })()}
      ${gaps.length ? `<div class="panel au-flags"><strong>The degree plan isn't complete yet</strong>, so audit-based text may be missing hours or courses. <a href="#/degree-plan">Requirements → Degree plan</a> lists ${gaps.length} item${gaps.length === 1 ? "" : "s"} to confirm.</div>` : ""}
      <div class="grid two">
        <div class="panel" id="ocWho"><h2>Who <span class="fine">${esc(termNote)}</span></h2><p class="fine">${esc(camp.who)}. Students who are graduated, withdrawn, opted out, or have no Collin email are left out automatically.</p>
          ${camp.auto ? "" : `<div class="inline"><input id="ocAdd" list="ocAddList" placeholder="Add a student: start typing a name or CWID…" style="min-width:300px"><datalist id="ocAddList">${all.map((s) => `<option value="${esc(`${s.last}, ${s.first} — ${s.cwid}`)}">`).join("")}</datalist>${rows.length ? `<button class="btn sm" id="ocClear">Clear list</button>` : ""}</div>`}
          ${nSent ? `<label class="inline fine" style="align-items:center;margin-top:8px"><input type="checkbox" id="ocHideSent" ${hideSent ? "checked" : ""} style="width:auto"> Hide the ${nSent} student${nSent === 1 ? "" : "s"} who already received this campaign for ${esc(termNote.replace(/^(about|for capstone students in) (the )?/, "") || "this term")}</label>` : ""}
          ${rows.length ? `<div class="table-wrap"><table class="small-table" id="ocList" style="margin-top:10px"><thead><tr><th>Send</th><th>Student</th><th>To</th><th>Notes</th>${camp.auto ? "" : "<th></th>"}</tr></thead><tbody>
            ${rows.map((r) => `<tr data-cw="${esc(r.cwid)}" class="${r.excluded ? "oc-excl" : r.review.length ? "oc-rev" : ""}">
              <td>${r.excluded ? "—" : `<input type="checkbox" data-inc ${unchecked.has(r.cwid) ? "" : "checked"} aria-label="Include ${esc(r.name)}" style="width:auto">`}</td>
              <td><a href="#/student-audit/${encodeURIComponent(r.cwid)}">${esc(r.name)}</a>${camp.auto && r.why ? `<div class="fine muted">${esc(r.why)}</div>` : ""}</td><td class="fine">${esc(r.values.Email || "—")}</td>
              <td class="fine">${r.excluded ? `<span class="pill none">Left out</span> ${esc(r.excluded)}` : r.review.length ? `<span class="pill bad">Review first</span> ${r.review.map(esc).join("; ")}` : `<span class="pill ok">Ready</span>`}${r.sent ? ` <span class="pill" title="Template version ${r.sent.v}, marked sent by ${esc(r.sent.by)}">Already sent ${esc(C.fmtDate(r.sent.date))}</span>` : ""}</td>
              ${camp.auto ? "" : `<td><a href="javascript:void 0" class="fine err" data-rm>Remove</a></td>`}</tr>`).join("")}</tbody></table></div>
            <p class="fine" id="ocCount">${nIn} of ${rows.length} will be in the package. Students marked "Review first" or "Already sent" start unticked: tick them to include them.</p>`
            : `<p class="muted" style="margin-top:10px">${camp.auto ? "No students match this campaign right now." : `No students yet. Use "Create message" on a student's audit, or add students here.`}</p>`}
        </div>
        <div class="panel" id="ocPreview"><h2>Preview</h2>
          ${prev ? `<label class="inline fine" style="align-items:center">Student<select id="ocPrev" style="width:auto;max-width:100%">${ok.map((r) => `<option value="${esc(r.cwid)}" ${r === prev ? "selected" : ""}>${esc(r.name)}</option>`).join("")}</select></label>
            <div class="oc-mail"><div class="fine"><strong>To:</strong> ${esc(prev.values.Email)} <span class="muted">(only this student)</span></div><div class="fine"><strong>Subject:</strong> ${esc(t.subject)}</div><pre id="ocBody">${esc(render(t.body, prev.values))}</pre></div>`
            : `<p class="muted">No one to preview yet.</p>`}
        </div>
      </div>
      <div class="panel" id="ocTpl"><h2>Template <span class="fine">version ${t.version}${t.standard ? " (standard)" : ` · saved ${esc(C.fmtDate(t.updatedAt))} by ${esc(t.updatedBy || "")}`}</span></h2>
        <label>Subject (the same for every student: Word can't merge the subject line)<input id="ocSubj" value="${esc(t.subject)}" ${canEdit ? "" : "disabled"}></label>
        <label>Message<textarea id="ocTplBody" rows="14" ${canEdit ? "" : "disabled"}>${esc(t.body)}</textarea></label>
        ${bad.length ? `<p class="err fine">Unknown merge field${bad.length > 1 ? "s" : ""}: ${bad.map((b) => `{${esc(b)}}`).join(", ")}. Use only the fields listed below.</p>` : ""}
        <p class="fine">Merge fields: ${FIELDS.map(([k, l]) => `<code title="${esc(l)}">{${k}}</code>`).join(" ")} <code title="Your signature from Outreach settings">{Signature}</code></p>
        ${canEdit ? `<p class="inline"><button class="btn sm primary" id="ocTplSave">Save template</button>${t.standard ? "" : `<button class="btn sm" id="ocTplReset">Back to the standard text</button>`}</p>` : `<p class="fine">Only administrators can change templates.</p>`}
      </div>
      <div class="panel" id="ocExport"><h2>Export for Word mail merge</h2>
        <label class="inline fine" style="align-items:center"><input type="checkbox" id="ocDrafts" ${camp.eml ? "checked" : ""} style="width:auto"> Include a .eml draft for each student (opens as a ready-to-send draft in classic Outlook)${id === "c5" ? ". Useful for the students marked Review first." : ""}</label>
        <p class="inline"><button class="btn primary" id="ocZip" ${nIn && !bad.length ? "" : "disabled"}>Download mail-merge package (.zip)</button><span class="fine">Data (.xlsx) + email (.docx) + how-to. Subject to type in Word: <strong>${esc(t.subject)}</strong></span></p>
        <div id="ocAfter"></div>
      </div>
      ${logPanel(id)}`;

    const rer = () => { const y = scrollY; C.routes.outreach(v); scrollTo(0, y); };
    const setSel = (list) => { sel.c4 = list; C.ssSet(selKey, sel); };
    $("#ocAdd")?.addEventListener("change", (e) => { const m = e.target.value.match(/—\s*(\S+)\s*$/); const c = m ? m[1] : e.target.value.trim(); if (!C.state.db.students[c]) return C.toast("Pick a student from the list.", true); if (!sel.c4.includes(c)) setSel([...sel.c4, c]); rer(); });
    $("#ocClear")?.addEventListener("click", () => { setSel([]); C.ssSet(offKey, null); rer(); });
    $$("#ocList [data-rm]").forEach((a) => a.addEventListener("click", () => { setSel(sel.c4.filter((c) => c !== a.closest("tr").dataset.cw)); rer(); }));
    $$("#ocList [data-inc]").forEach((cb) => cb.addEventListener("change", () => { const cw = cb.closest("tr").dataset.cw; cb.checked ? unchecked.delete(cw) : unchecked.add(cw); C.ssSet(offKey, [...unchecked]); rer(); }));
    $("#ocPrev")?.addEventListener("change", (e) => { C.ssSet("bascom.outreach.preview", e.target.value); rer(); });
    $("#ocHideSent")?.addEventListener("change", (e) => { C.ssSet("bascom.outreach.hideSent", e.target.checked); rer(); });
    $("#ocLogTerm")?.addEventListener("change", (e) => { C.ssSet(`bascom.outreach.logTerm.${id}`, e.target.value); rer(); });
    showPending(id, $("#ocAfter"), rer);
    const saveTpl = async (entry) => { const allT = { ...templates(), [id]: { ...entry, version: template(id).version + 1, updatedAt: C.today(), updatedBy: C.state.user } };
      try { await C.api("meta/outreachTemplates", { method: "PUT", body: JSON.stringify({ value: allT }) }); C.state.db.outreachTemplates = allT; C.toast(`Template saved (version ${allT[id].version})`); rer(); } catch (e) { C.toast(e.message, true); } };
    $("#ocTplSave")?.addEventListener("click", () => {
      const body = $("#ocTplBody").value.replace(/\r/g, ""), subject = $("#ocSubj").value.trim();
      if (!subject) return C.toast("Add a subject line.", true);
      const u = unknownFields(body); if (u.length) return C.toast(`Unknown merge field: {${u[0]}}`, true);
      if (/\{\w+\}/.test(subject)) return C.toast("Word mail merge can't put merge fields in the subject line. Use plain text.", true);
      saveTpl({ subject, body });
    });
    $("#ocTplReset")?.addEventListener("click", () => { if (confirm("Go back to the standard text for this campaign? Your edits will be replaced.")) saveTpl({ subject: CAMPAIGNS[id].subject, body: CAMPAIGNS[id].template }); });
    $("#ocZip").addEventListener("click", async () => {
      const inc = ok.filter((r) => !unchecked.has(r.cwid));
      const left = [...excl.map((r) => `${r.name}: ${r.excluded}`), ...ok.filter((r) => unchecked.has(r.cwid)).map((r) => `${r.name}: not ticked${r.review.length ? ` (review: ${r.review.join("; ")})` : ""}`)];
      const pkg = await packageBlob(id, inc, { drafts: $("#ocDrafts").checked, left });
      C.logExport?.(`Outreach ${id.toUpperCase()} mail-merge package (${inc.length} students)`, "export.outreach");
      C.download(pkg.blob, `bascom-${id}-${C.today()}.zip`);
      C.toast(`Package ready: ${inc.length} student${inc.length === 1 ? "" : "s"}`);
      C.ssSet(`bascom.outreach.pending.${id}`, { cwids: inc.map((r) => r.cwid), terms: Object.fromEntries(inc.map((r) => [r.cwid, r.values.TermName])), version: pkg.version, name: camp.name, downloaded: C.today() });
      showPending(id, $("#ocAfter"), rer);
    });
  };
})();
