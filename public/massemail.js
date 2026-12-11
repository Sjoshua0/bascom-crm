/* BASCOM Student CRM — Emails → Mass email.
   One message to a whole group (current students, alumni or instructors), sent as SEPARATE emails:
   the CRM prepares a Word mail-merge package (one row per person) and you send from your own Outlook.
   Nobody is ever put in To, CC or BCC together. Current students are emailed only at their Collin address. */
(function () {
  "use strict";
  const C = window.CRM;
  const { esc, $, $$ } = C;
  const isCollin = (e) => /@collin\.edu$/i.test(e || "");
  const FIELDS = [["FirstName", "First name"], ["LastName", "Last name"], ["Signature", "Your signature (Outreach settings)"], ["SurveyLink", "Alumni survey link (Outreach settings)"]];
  const STUDENT_STATUSES = [["Active", "Active"], ["Admitted", "Admitted, not started"], ["Inactive", "Inactive"], ["Prospect", "Prospects"]];

  const GROUPS = {
    students: { label: "Current students", noun: "student", where: "their Collin email address", log: true },
    alumni: { label: "Alumni", noun: "graduate", where: "their personal email (Collin email if no personal one is on file)", log: true },
    survey: { label: "Alumni survey", noun: "graduate", where: "their personal email (Collin email if no personal one is on file)", log: true, campaign: "survey" },
    instructors: { label: "Instructors", noun: "instructor", where: "the first email on their instructor record", log: false },
  };
  const DEFAULT_DRAFT = {
    students: { subject: "", body: "Hello {FirstName},\n\n\n\n{Signature}" },
    alumni: { subject: "", body: "Hello {FirstName},\n\n\n\n{Signature}" },
    instructors: { subject: "", body: "Hello {FirstName},\n\n\n\n{Signature}" },
    survey: { subject: "BAS alumni survey: how are you doing?", body: "Hello,\n\nWe would love to hear how you are doing since completing the Bachelor of Applied Science in Clinical Operations Management at Collin College.\n\nPlease take a few minutes to complete our alumni survey:\n{SurveyLink}\n\nYour answers help us improve the program for future students. Thank you!\n\n{Signature}" },
  };

  // drafts are kept in this browser only, so a half-written message survives a reload
  const draftKey = (g) => `bascom.mass.draft.${g}`;
  const getDraft = (g) => { try { return { ...DEFAULT_DRAFT[g], ...JSON.parse(localStorage.getItem(draftKey(g)) || "{}") }; } catch { return { ...DEFAULT_DRAFT[g] }; } };
  const setDraft = (g, d) => { try { localStorage.setItem(draftKey(g), JSON.stringify(d)); } catch { /* private window: not kept */ } };
  const getFilter = (g) => C.ssGet(`bascom.mass.filter.${g}`, g === "students" ? { statuses: ["Active", "Admitted"], conc: "" } : g === "alumni" ? { gradTerm: "" } : g === "survey" ? { old: false, kind: "all" } : {});

  const splitName = (name) => { const p = String(name || "").trim().split(/\s+/); return { first: p[0] || "", last: p.length > 1 ? p.slice(1).join(" ") : "" }; };

  // everyone in the group: { key, first, last, email, note, out (reason left out, or "") }
  function people(g, f) {
    if (g === "instructors") {
      return (C.state.db.faculty || []).map((x) => {
        const n = splitName(x.name), em = (x.emails || []).filter(Boolean);
        return { key: x.id, first: n.first, last: n.last, name: x.name || "(no name)", email: em[0] || "", note: em.length > 1 ? `${em.length} emails on file; using ${em[0]}` : "", out: em.length ? "" : "No email on file", link: `#/instructors/${encodeURIComponent(x.id)}` };
      }).sort((a, b) => `${a.last} ${a.first}`.localeCompare(`${b.last} ${b.first}`));
    }
    const surveyOk = (s) => { const st = C.outreach.surveyStatus(s).state, k = f.kind || "all";
      return (k !== "followup" && (st === "due" || (f.old && st === "old"))) || (k !== "first" && st === "followup"); };
    const list = C.students().filter((s) => (g === "survey" ? s.status === "Graduated" && surveyOk(s)
      : g === "alumni" ? s.status === "Graduated" && (!f.gradTerm || (s.gradTerm || "Not recorded") === f.gradTerm)
      : (f.statuses || []).includes(s.status) && (!f.conc || s.concentration === f.conc)));
    return list.map((s) => {
      let email = "", note = "", out = "";
      if (g === "students") {
        const ce = C.campaigns.collinEmail(s); email = ce.email; note = ce.note;
        if (C.currentStage(s) === "Withdrawn") out = "Withdrawn";
        else if (!email) out = "No Collin email on file";
      } else {
        const personal = (s.emails || []).filter((e) => !isCollin(e)), collin = (s.emails || []).filter(isCollin);
        email = personal[0] || collin[0] || "";
        if (!personal.length && collin.length) note = "No personal email; using the Collin address (it may no longer work)";
        else if (personal.length > 1) note = `${personal.length} personal emails; using ${personal[0]}`;
        if (!email) out = "No email on file";
      }
      if (!out && s.outreachOptOut) out = `Opted out of outreach emails (${C.fmtDate(s.outreachOptOut.at)})`;
      if (g === "survey") { const ss = C.outreach.surveyStatus(s);
        const what = ss.state === "followup" ? `Yearly follow-up due ${C.fmtDate(ss.due)} (sent ${ss.sends} time${ss.sends === 1 ? "" : "s"}, last ${C.fmtDate(ss.last)})` : `Graduated ${ss.grad && s.gradTerm ? s.gradTerm : C.fmtDate(ss.grad)}; first survey due ${C.fmtDate(ss.due)}`;
        note = [what, note].filter(Boolean).join(". "); }
      return { key: s.cwid, cwid: s.cwid, first: s.first || "", last: s.last || "", name: C.fullName(s), email, note, out, link: `#/student/${encodeURIComponent(s.cwid)}`, s };
    }).sort((a, b) => `${a.last} ${a.first}`.localeCompare(`${b.last} ${b.first}`));
  }

  // ---------- files ----------
  const fileSafe = (x) => String(x).replace(/[\\/:*?"<>|\r\n]+/g, "_").replace(/\s+/g, "-").slice(0, 60);
  function xlsx(rows) {
    const head = ["Email", "FirstName", "LastName"];
    const ws = XLSX.utils.aoa_to_sheet([head, ...rows.map((r) => head.map((k) => r.values[k]))]);
    ws["!cols"] = [{ wch: 34 }, { wch: 18 }, { wch: 22 }];
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Merge");
    return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
  }
  function howTo(G, d, rows, files, left) {
    return [`BASCOM CRM — Mass email to ${G.label.toLowerCase()}`, `Prepared ${C.fmtDate(C.today())} by ${C.state.user} for ${rows.length} ${G.noun}${rows.length === 1 ? "" : "s"}.`, "",
      "WHAT'S IN THIS FOLDER", `- ${files.data}: one row per ${G.noun} (sheet "Merge")`, `- ${files.doc}: the email, with the merge fields already in place`, ...(files.eml ? [`- drafts\\: one .eml draft per ${G.noun} (opens as a ready-to-send draft in classic Outlook)`] : []), "",
      "SEND WITH WORD MAIL MERGE (classic Outlook must be your default mail program)",
      "1. Unzip this folder to your computer (right-click > Extract All).",
      `2. Open ${files.doc} in Word.`,
      "3. Mailings > Start Mail Merge > E-mail Messages.",
      `4. Mailings > Select Recipients > Use an Existing List... > choose ${files.data} > select the "Merge" sheet > OK.`,
      "5. Mailings > Preview Results. Click through a few to check them.",
      "6. Mailings > Finish & Merge > Send Email Messages...",
      "   To:            Email",
      `   Subject line:  ${d.subject}`,
      "   Mail format:   HTML",
      "   Send records:  All",
      `7. Click OK. Outlook sends one separate email to each ${G.noun}.`, "",
      "IMPORTANT", `- One person per email: never put several ${G.noun}s in To, CC or BCC.`, "- Word can't put a merge field in the subject line, so use the subject above for everyone.",
      ...(left.length ? ["- Not in this file:", ...left.map((x) => `    ${x}`)] : []), "",
      ...(files.eml ? ["USING THE .EML DRAFTS INSTEAD", "- Double-click a draft: it opens in classic Outlook as a new message with To and Subject filled in. Review it, then click Send.", ""] : []),
      ...(G.log ? ["AFTER SENDING", "- Back in the CRM, mark this export as sent so it's logged on each record.", ""] : [])].join("\r\n");
  }
  async function packageBlob(g, d, rows, { drafts, left }) {
    const G = GROUPS[g], stamp = C.today(), enc = new TextEncoder();
    const files = { data: `mass-${g}-data-${stamp}.xlsx`, doc: `mass-${g}-email-${stamp}.docx`, eml: drafts };
    const docBlob = C.zip(C.campaigns.docx(d.body));
    const parts = [{ name: files.data, data: xlsx(rows) }, { name: files.doc, data: new Uint8Array(await docBlob.arrayBuffer()) }, { name: "HOW-TO-SEND.txt", data: enc.encode(howTo(G, d, rows, files, left)) }];
    if (drafts) rows.forEach((r, i) => parts.push({ name: `drafts/${fileSafe(`${r.p.last}-${r.p.first}`) || "person"}-${String(i + 1).padStart(3, "0")}.eml`, data: enc.encode(C.campaigns.eml(r, d)) }));
    return C.zip(parts);
  }
  const unknownFields = (text) => [...new Set([...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((k) => !FIELDS.some(([f]) => f === k)))];

  // ---------- alumni survey tracker: who has been sent the survey and who hasn't ----------
  const TRK = [["all", "All graduates"], ["notsent", "Never sent"], ["sent", "Sent at least once"], ["due", "Due now"], ["optout", "Opted out / no email"]];
  function trackerRows(filter) {
    return C.students().filter((s) => s.status === "Graduated").map((s) => {
      const ss = C.outreach.surveyStatus(s), noEmail = !(s.emails || []).length;
      const [cls, label] = s.outreachOptOut ? ["none", "Opted out"]
        : { due: ["bad", "First survey due"], followup: ["bad", "Follow-up due"], sent: ["ok", "Sent"], done: ["ok", "Sent"], later: ["plan", "Not due yet"], old: ["none", "Never sent (graduated 2+ years ago)"], unknown: ["none", "No graduation semester"] }[ss.state];
      const next = s.outreachOptOut || ["done", "unknown", "old"].includes(ss.state) ? "" : ss.due;
      return { s, ss, cls, label: label + (noEmail && !s.outreachOptOut ? " (no email on file)" : ""), noEmail, next, grad: s.gradTerm || (ss.grad ? C.fmtDate(ss.grad) : "") };
    }).filter((r) => filter === "notsent" ? !r.ss.sends : filter === "sent" ? r.ss.sends > 0 : filter === "due" ? !r.s.outreachOptOut && ["due", "followup"].includes(r.ss.state) : filter === "optout" ? r.s.outreachOptOut || r.noEmail : true)
      .sort((a, b) => String(b.ss.grad || "").localeCompare(String(a.ss.grad || "")) || C.sortName(a.s).localeCompare(C.sortName(b.s)));
  }
  function trackerHtml() {
    const filter = C.ssGet("bascom.mass.trk", "all"), rows = trackerRows(filter), all = trackerRows("all");
    const sent = all.filter((r) => r.ss.sends > 0).length;
    return `<div class="panel" id="meTracker" style="margin-top:16px">
      <div class="page-head" style="margin:0 0 6px"><h2 style="margin:0">Survey tracker</h2>
        <div class="inline"><select id="meTrk" style="width:auto">${TRK.map(([k, l]) => `<option value="${k}" ${filter === k ? "selected" : ""}>${esc(l)}</option>`).join("")}</select><button class="btn sm" id="meTrkCsv" ${rows.length ? "" : "disabled"}>Export CSV</button></div></div>
      <p class="fine" id="meTrkSummary">${all.length} graduates · ${sent} sent the survey at least once · ${all.length - sent} never sent</p>
      <div class="table-wrap" style="max-height:480px;overflow:auto"><table class="small-table" id="meTrkTable"><thead><tr><th>Graduate</th><th>Graduated</th><th>Status</th><th>Surveys sent</th><th>Last sent</th><th>Next due</th></tr></thead>
      <tbody>${rows.map((r) => `<tr data-cwid="${esc(r.s.cwid)}"><td><a href="#/student/${encodeURIComponent(r.s.cwid)}">${esc(C.fullName(r.s))}</a></td><td>${esc(r.grad)}</td><td><span class="chip ${r.cls}">${esc(r.label)}</span></td><td>${r.ss.sends || 0}</td><td>${r.ss.last ? esc(C.fmtDate(r.ss.last)) : "—"}</td><td>${r.next ? esc(C.fmtDate(r.next)) : "—"}</td></tr>`).join("") || `<tr><td colspan="6" class="empty">Nobody here.</td></tr>`}</tbody></table></div></div>`;
  }

  // ---------- page ----------
  C.routes["mass-email"] = (v, group) => {
    const g = GROUPS[group] ? group : C.ssGet("bascom.mass.group", "students");
    C.ssSet("bascom.mass.group", g);
    const G = GROUPS[g], f = getFilter(g), d = getDraft(g);
    const all = people(g, f);
    const offKey = `bascom.mass.off.${g}`, off = new Set(C.ssGet(offKey, []));
    const eligible = all.filter((p) => !p.out), left = all.filter((p) => p.out);
    const chosen = eligible.filter((p) => !off.has(p.key));
    const concs = [...new Set(C.students().map((s) => s.concentration).filter(Boolean))].sort();
    const gradTerms = [...new Set(C.students().filter((s) => s.status === "Graduated").map((s) => s.gradTerm || "Not recorded"))].sort((a, b) => C.gradTermSort(b) - C.gradTermSort(a));
    const pending = C.ssGet(`bascom.mass.pending.${g}`, null);
    const sample = chosen[0];
    const values = (p) => ({ Email: p.email, FirstName: p.first, LastName: p.last });
    // how it's sent: "bcc" = one email, everyone in Bcc (the default); "merge" = a separate email per person
    const mode = C.ssGet("bascom.mass.mode", "bcc") === "merge" ? "merge" : "bcc";
    const bcc = mode === "bcc";
    let myTo = ""; try { myTo = localStorage.getItem("bascom.mass.to") || ""; } catch { /* ignore */ }
    if (!myTo) myTo = C.state.me?.email || "";
    const BATCH = 450; // Microsoft 365 allows 500 recipients per message; stay under it
    const batches = []; for (let i = 0; i < chosen.length; i += BATCH) batches.push(chosen.slice(i, i + BATCH));
    const fields = bcc ? FIELDS.filter(([k]) => k === "Signature" || k === "SurveyLink") : FIELDS;

    v.innerHTML = `
      <div class="page-head"><div><h1>Emails</h1><div class="muted">Write one message for a whole group and send it from your own Outlook. Recipients always go in <strong>Bcc</strong>, so nobody sees anyone else's address.</div></div></div>
      <div class="tabs"><a href="#/emails/collin">Collin email</a><a href="#/emails/personal">Personal email</a><a href="#/emails/alumni">Alumni personal email</a><a href="#/emails/instructors">Instructors</a><a href="#/outreach">Campaigns</a><a href="#/mass-email" class="active">Mass email</a><a href="#/outreach-settings">Outreach settings</a></div>
      <div class="tabs" id="meGroups" style="margin-top:-6px">${Object.entries(GROUPS).map(([k, x]) => `<a href="#/mass-email/${k}" class="${k === g ? "active" : ""}">${esc(x.label)}</a>`).join("")}</div>
      <div class="grid two" style="align-items:start">
        <div class="panel" id="meWrite">
          <h2>Message to ${esc(G.label.toLowerCase())}</h2>
          <label>Subject<input id="meSubject" value="${esc(d.subject)}" placeholder="Subject line (the same for everyone)"></label>
          <label style="margin-top:10px">Message<textarea id="meBody" rows="12">${esc(d.body)}</textarea></label>
          <p class="inline fine" style="align-items:center;flex-wrap:wrap">Insert: ${fields.map(([k, l]) => `<button class="btn sm" data-ins="${k}" title="${esc(l)}">{${k}}</button>`).join("")}
            ${(() => { const ks = C.outreach.knownSems(); return `<select id="meTerm" style="width:auto" title="Adds the semester's key dates from Outreach settings → Term setup"><option value="">Insert term dates…</option>${ks.map((s) => `<option>${esc(s)}</option>`).join("")}</select>${ks.length ? "" : ` <a href="#/outreach-settings" class="fine">add term dates</a>`}`; })()}</p>
          <div id="meWarn"></div>
          ${/\{SurveyLink\}/.test(d.body) && !C.outreach.surveyLink() ? `<p class="err fine">No survey link is saved: add it on <a href="#/outreach-settings">Outreach settings</a>, or remove {SurveyLink}.</p>` : ""}
          ${/\{Signature\}/.test(d.body) && !C.outreach.settings().signature ? `<p class="err fine">No signature is saved yet: add it on <a href="#/outreach-settings">Outreach settings</a>, or remove {Signature}.</p>` : ""}
          <p class="fine muted">Your draft is kept in this browser until you clear it. <a href="javascript:void 0" id="meClear">Clear draft</a></p>
          ${bcc ? `<p class="fine">Everyone gets the same email, so it can't include names or anything about one person (FERPA). To greet each person by name, choose <em>A separate email to each person</em>.</p>` : ""}
          ${sample ? `<h3 style="margin-top:14px">${bcc ? "Preview" : `Preview for ${esc(sample.name)}`}</h3>
            <div class="me-preview" id="mePreview"></div>` : ""}
        </div>
        <div class="panel" id="meWho">
          <h2>Who gets it</h2>
          <div class="filters" style="margin:0 0 8px;align-items:center;flex-wrap:wrap">
            ${g === "students" ? `${STUDENT_STATUSES.map(([k, l]) => `<label class="inline fine" style="align-items:center"><input type="checkbox" data-st="${k}" style="width:auto" ${(f.statuses || []).includes(k) ? "checked" : ""}> ${esc(l)}</label>`).join("")}
              <select id="meConc" style="width:auto"><option value="">All concentrations</option>${concs.map((c) => `<option ${f.conc === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>` : ""}
            ${g === "survey" ? (() => { const grads = C.students().filter((s) => s.status === "Graduated" && !s.outreachOptOut), cnt = (st) => grads.filter((s) => C.outreach.surveyStatus(s).state === st).length, cfg = C.outreach.surveyCfg();
              return `<div class="fine" id="meSurveyInfo">First survey: at the start of the next ${cfg.summer ? "" : "Fall or Spring "}semester after graduation. ${cfg.followUp ? "Then a yearly follow-up, 12 months after the last one was sent." : "No follow-ups."} <a href="#/outreach-settings">Change</a>
                ${!C.outreach.surveyLink() ? `<br><span class="err">No survey link saved on <a href="#/outreach-settings">Outreach settings</a>.</span>` : ""}</div>
                <select id="meKind" style="width:auto"><option value="all">Everyone due (${cnt("due") + cnt("followup")})</option><option value="first" ${f.kind === "first" ? "selected" : ""}>First survey only (${cnt("due")})</option><option value="followup" ${f.kind === "followup" ? "selected" : ""}>Yearly follow-ups only (${cnt("followup")})</option></select>
                ${f.kind !== "followup" && cnt("old") ? `<label class="inline fine" style="align-items:center"><input type="checkbox" id="meOld" style="width:auto" ${f.old ? "checked" : ""}> Also include ${cnt("old")} graduate${cnt("old") === 1 ? "" : "s"} from more than 2 years ago who never got it</label>` : ""}`; })() : ""}
            ${g === "alumni" ? `<select id="meGrad" style="width:auto"><option value="">All graduation semesters</option>${gradTerms.map((t) => `<option ${f.gradTerm === t ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>` : ""}
          </div>
          <p class="fine">Uses ${esc(G.where)}.</p>
          <p><strong id="meCount">${chosen.length} of ${eligible.length}</strong> ${esc(G.noun)}${eligible.length === 1 ? "" : "s"} selected
            ${eligible.length ? `<span class="fine"> · <a href="javascript:void 0" id="meAll">select all</a> · <a href="javascript:void 0" id="meNone">select none</a></span>` : ""}</p>
          <div class="table-wrap" style="max-height:340px;overflow:auto"><table class="small-table" id="meList"><tbody>
            ${eligible.map((p) => `<tr><td style="width:28px"><input type="checkbox" data-pick="${esc(p.key)}" style="width:auto" ${off.has(p.key) ? "" : "checked"}></td><td><a href="${p.link}">${esc(p.name)}</a></td><td class="fine">${esc(p.email)}${p.note ? `<br><span class="muted">${esc(p.note)}</span>` : ""}</td></tr>`).join("") || `<tr><td class="empty">No one in this group with an email on file.</td></tr>`}
          </tbody></table></div>
          ${left.length ? `<details style="margin-top:10px"><summary class="fine">${left.length} left out (and why)</summary><ul class="fine" id="meLeft">${left.map((p) => `<li><a href="${p.link}">${esc(p.name)}</a>: ${esc(p.out)}</li>`).join("")}</ul></details>` : ""}
          <hr style="margin:14px 0">
          <h3 style="margin-top:0">How to send</h3>
          <label class="fine" style="display:flex;gap:8px;align-items:flex-start;font-weight:400"><input type="radio" name="meMode" value="bcc" style="width:auto;margin-top:3px;flex:none" ${bcc ? "checked" : ""}> <span><strong>One email, everyone in Bcc</strong> (recommended). Your own address goes in To.</span></label>
          <label class="fine" style="display:flex;gap:8px;align-items:flex-start;font-weight:400;margin-top:4px"><input type="radio" name="meMode" value="merge" style="width:auto;margin-top:3px;flex:none" ${bcc ? "" : "checked"}> <span><strong>A separate email to each person</strong> (Word mail merge). Lets you use {FirstName} and {LastName}.</span></label>
          <p class="fine" id="meNeedSubj" style="margin-top:10px"></p>
          ${bcc ? `<div id="meBcc">
            <label class="fine">To (your own address)<input id="meTo" value="${esc(myTo)}" placeholder="you@collin.edu"></label>
            <ol class="fine" style="padding-left:18px;margin:10px 0">
              <li><a id="meOpen" href="#" target="_blank" rel="noopener">Open a new email</a> with To, subject and message filled in (or use the Copy buttons below).</li>
              <li>In Outlook, show the <strong>Bcc</strong> line (Options → Bcc) and paste the addresses there, never in To or CC.</li>
              <li>Check it, then send.${batches.length > 1 ? ` There are ${batches.length} batches: send one email per batch (Outlook allows up to 500 recipients per email).` : ""}</li>
            </ol>
            <p class="inline" style="flex-wrap:wrap"><button class="btn sm" id="meCopySubj">Copy subject</button><button class="btn sm" id="meCopyBody">Copy message</button></p>
            ${batches.map((b, i) => `<div class="me-batch" data-batch="${i}" style="margin-top:10px">
              <div class="inline" style="align-items:center;justify-content:space-between"><strong class="fine">Bcc${batches.length > 1 ? ` batch ${i + 1} of ${batches.length}` : ""}: ${b.length} address${b.length === 1 ? "" : "es"}</strong><button class="btn primary sm" data-copybcc="${i}">Copy Bcc addresses</button></div>
              <textarea rows="3" readonly style="font-size:12.5px;margin-top:6px">${esc(b.map((p) => p.email).join("; "))}</textarea></div>`).join("") || `<p class="muted fine">Select at least one ${esc(G.noun)}.</p>`}
            <p class="fine muted" style="margin-top:8px">If a Copy button doesn't work, click in the box, press Ctrl+A, then Ctrl+C.</p>
          </div>` : `
          <label class="fine" style="display:flex;gap:8px;align-items:flex-start;font-weight:400"><input type="checkbox" id="meDrafts" style="width:auto;margin-top:3px;flex:none"> Include a .eml draft for each person (opens as a ready-to-send draft in classic Outlook)</label>
          <p class="inline"><button class="btn primary" id="meZip">Download mail-merge package (.zip)</button></p>
          <p class="fine">Data (.xlsx) + email (.docx) + how-to. Send it from your own Outlook with Word's mail merge.</p>`}
          <div id="mePending">${pending && G.log ? `<div class="oc-pending"><p><strong>${pending.how === "bcc" ? "Copied addresses" : "Downloaded"} ${esc(C.fmtDate(pending.downloaded))} for ${pending.cwids.length} ${esc(G.noun)}${pending.cwids.length === 1 ? "" : "s"}.</strong> After you send it from Outlook, mark it sent so it's logged on each record.</p>
            <p class="inline" style="align-items:center"><label class="inline fine" style="align-items:center">Date sent<input type="date" id="meSentDate" value="${esc(C.today())}" max="${esc(C.today())}" style="width:auto"></label>
            <button class="btn primary sm" id="meMarkSent">Mark ${pending.cwids.length} as sent</button><button class="btn sm" id="meDiscard">I didn't send it</button></p></div>` : ""}</div>
        </div>
      </div>
      ${g === "survey" ? trackerHtml() : ""}`;

    const rer = () => { const y = scrollY; C.routes["mass-email"](v, g); scrollTo(0, y); };
    $("#meKind")?.addEventListener("change", (e) => { C.ssSet(`bascom.mass.filter.${g}`, { ...f, kind: e.target.value }); C.ssSet(offKey, []); rer(); });
    $("#meTrk")?.addEventListener("change", (e) => { C.ssSet("bascom.mass.trk", e.target.value); rer(); });
    $("#meTrkCsv")?.addEventListener("click", () => {
      const rows = trackerRows(C.ssGet("bascom.mass.trk", "all"));
      C.logExport(`CSV of the alumni survey tracker (${rows.length} graduates)`);
      const q = (x) => `"${String(x ?? "").replace(/"/g, '""')}"`;
      C.download(new Blob([[["CWID", "Last Name", "First Name", "Graduated", "Status", "Surveys sent", "Last sent", "Next due"], ...rows.map((r) => [r.s.cwid, r.s.last, r.s.first, r.grad, r.label, r.ss.sends, r.ss.last || "", r.next])].map((r) => r.map(q).join(",")).join("\r\n")], { type: "text/csv" }), `bascom-alumni-survey-tracker-${C.today()}.csv`);
    });
    const saveDraft = () => setDraft(g, { subject: $("#meSubject").value, body: $("#meBody").value });
    // typing updates the preview, the field check and the download button in place
    const refresh = () => {
      const subj = $("#meSubject").value, body = $("#meBody").value, unk = unknownFields(subj + body);
      const named = bcc ? [...new Set([...(subj + body).matchAll(/\{(FirstName|LastName)\}/g)].map((m) => m[1]))] : [];
      $("#meWarn").innerHTML = (unk.length ? `<p class="err fine">Unknown field${unk.length === 1 ? "" : "s"}: ${unk.map((x) => `{${esc(x)}}`).join(", ")}. Use only the fields above.</p>` : "")
        + (named.length ? `<p class="err fine">${named.map((x) => `{${x}}`).join(" and ")} can't be used when everyone is in Bcc (they'd all get the same email). Remove ${named.length === 1 ? "it" : "them"}, or choose <em>A separate email to each person</em>.</p>` : "");
      const ok = chosen.length && subj.trim() && body.trim() && !unk.length && !named.length;
      if (sample) $("#mePreview").innerHTML = bcc
        ? `<div class="fine"><strong>To:</strong> ${esc($("#meTo")?.value || "(your address)")}<br><strong>Bcc:</strong> ${chosen.length} ${esc(G.noun)}${chosen.length === 1 ? "" : "s"} (hidden from each other)<br><strong>Subject:</strong> ${esc(subj || "(no subject)")}</div><pre style="white-space:pre-wrap;font:inherit;margin:8px 0 0">${esc(C.campaigns.render(body, {}))}</pre>`
        : `<div class="fine"><strong>To:</strong> ${esc(sample.email)}<br><strong>Subject:</strong> ${esc(subj || "(no subject)")}</div><pre style="white-space:pre-wrap;font:inherit;margin:8px 0 0">${esc(C.campaigns.render(body, values(sample)))}</pre>`;
      if ($("#meZip")) $("#meZip").disabled = !ok;
      $$("[data-copybcc], #meCopySubj, #meCopyBody", v).forEach((b) => (b.disabled = !ok));
      const open = $("#meOpen");
      if (open) { open.href = ok ? `mailto:${encodeURIComponent($("#meTo").value.trim())}?subject=${encodeURIComponent(subj)}&body=${encodeURIComponent(C.campaigns.render(body, {}))}` : "#"; open.classList.toggle("disabled", !ok); }
      $("#meNeedSubj").textContent = !subj.trim() ? "Add a subject first. " : !body.trim() ? "Write a message first. " : "";
    };
    ["#meSubject", "#meBody"].forEach((sel) => $(sel).addEventListener("input", () => { saveDraft(); refresh(); }));
    $$("[data-ins]", v).forEach((b) => b.addEventListener("click", () => {
      const ta = $("#meBody"), s = ta.selectionStart ?? ta.value.length, e = ta.selectionEnd ?? s, ins = `{${b.dataset.ins}}`;
      ta.value = ta.value.slice(0, s) + ins + ta.value.slice(e); saveDraft(); refresh(); ta.focus(); ta.setSelectionRange(s + ins.length, s + ins.length);
    }));
    $("#meTerm").addEventListener("change", (e) => {
      const sem = e.target.value; e.target.value = ""; if (!sem) return;
      const ta = $("#meBody"), s = ta.selectionStart ?? ta.value.length, en = ta.selectionEnd ?? s, ins = C.outreach.termText(sem) + "\n";
      ta.value = ta.value.slice(0, s) + ins + ta.value.slice(en); saveDraft(); refresh(); ta.focus(); ta.setSelectionRange(s + ins.length, s + ins.length);
    });
    $("#meClear").addEventListener("click", () => { if (!confirm("Clear this draft?")) return; try { localStorage.removeItem(draftKey(g)); } catch { /* ignore */ } rer(); });
    $$("[data-st]", v).forEach((cb) => cb.addEventListener("change", () => { C.ssSet(`bascom.mass.filter.${g}`, { ...f, statuses: $$("[data-st]", v).filter((x) => x.checked).map((x) => x.dataset.st) }); rer(); }));
    $("#meOld")?.addEventListener("change", (e) => { C.ssSet(`bascom.mass.filter.${g}`, { ...f, old: e.target.checked }); rer(); });
    $("#meConc")?.addEventListener("change", (e) => { C.ssSet(`bascom.mass.filter.${g}`, { ...f, conc: e.target.value }); rer(); });
    $("#meGrad")?.addEventListener("change", (e) => { C.ssSet(`bascom.mass.filter.${g}`, { ...f, gradTerm: e.target.value }); rer(); });
    $$("[data-pick]", v).forEach((cb) => cb.addEventListener("change", () => { if (cb.checked) off.delete(cb.dataset.pick); else off.add(cb.dataset.pick); C.ssSet(offKey, [...off]); rer(); }));
    $("#meAll")?.addEventListener("click", () => { C.ssSet(offKey, []); rer(); });
    $("#meNone")?.addEventListener("click", () => { C.ssSet(offKey, eligible.map((p) => p.key)); rer(); });

    $$("[name=meMode]", v).forEach((r) => r.addEventListener("change", () => { C.ssSet("bascom.mass.mode", r.value); rer(); }));
    $("#meTo")?.addEventListener("input", (e) => { try { localStorage.setItem("bascom.mass.to", e.target.value.trim()); } catch { /* ignore */ } refresh(); });
    $("#meOpen")?.addEventListener("click", (e) => { if ($("#meOpen").getAttribute("href") === "#") e.preventDefault(); });
    const copy = async (text, el) => { try { await navigator.clipboard.writeText(text); return true; } catch { if (el) { el.focus(); el.select(); } return document.execCommand && document.execCommand("copy"); } };
    $("#meCopySubj")?.addEventListener("click", async () => { if (await copy($("#meSubject").value)) C.toast("Subject copied"); });
    $("#meCopyBody")?.addEventListener("click", async () => { if (await copy(C.campaigns.render($("#meBody").value, {}))) C.toast("Message copied"); });
    $$("[data-copybcc]", v).forEach((b) => b.addEventListener("click", async () => {
      const i = Number(b.dataset.copybcc), list = batches[i], box = b.closest(".me-batch").querySelector("textarea");
      if (!(await copy(list.map((p) => p.email).join("; "), box))) return C.toast("Couldn't copy: select the addresses in the box and press Ctrl+C.", true);
      C.toast(`${list.length} address${list.length === 1 ? "" : "es"} copied: paste them in Bcc`);
      const d = getDraft(g);
      C.logExport(`Mass email (Bcc): ${G.label}${batches.length > 1 ? ` batch ${i + 1} of ${batches.length}` : ""} (${list.length}), subject "${d.subject.slice(0, 80)}"`);
      if (G.log) {
        const prev = C.ssGet(`bascom.mass.pending.${g}`, null), cw = list.map((p) => p.cwid);
        const same = prev && prev.how === "bcc" && prev.name === d.subject.slice(0, 80);
        C.ssSet(`bascom.mass.pending.${g}`, { how: "bcc", downloaded: C.today(), name: d.subject.slice(0, 80), cwids: [...new Set([...(same ? prev.cwids : []), ...cw])] });
        const box2 = $("#mePending"); if (box2 && !$("#meMarkSent")) rer();
      }
    }));
    refresh();
    $("#meZip")?.addEventListener("click", async () => {
      const d = getDraft(g);
      const rows = chosen.map((p) => ({ p, values: values(p) }));
      const leftNotes = [...left.map((p) => `${p.name}: ${p.out}`), ...eligible.filter((p) => off.has(p.key)).map((p) => `${p.name}: not selected`)];
      try {
        const blob = await packageBlob(g, d, rows, { drafts: $("#meDrafts").checked, left: leftNotes });
        C.download(blob, `mass-email-${g}-${C.today()}.zip`);
        C.logExport(`Mass email package: ${G.label} (${rows.length}), subject "${d.subject.slice(0, 80)}"`);
        if (G.log) C.ssSet(`bascom.mass.pending.${g}`, { downloaded: C.today(), name: d.subject.slice(0, 80), cwids: rows.map((r) => r.p.cwid) });
        C.toast(`Package ready for ${rows.length} ${G.noun}${rows.length === 1 ? "" : "s"}`);
        rer();
      } catch (e) { C.toast(e.message, true); }
    });
    $("#meMarkSent")?.addEventListener("click", async (e) => {
      const date = $("#meSentDate").value; if (!date) return C.toast("Choose the date you sent it.", true);
      e.target.disabled = true;
      const term = C.outreach.curSem();
      try {
        const r = await C.api("outreach/sent", { method: "POST", body: JSON.stringify({ campaign: G.campaign || "mass", name: pending.name, version: 1, date, cwids: pending.cwids, terms: Object.fromEntries(pending.cwids.map((c) => [c, term])) }) });
        C.ssSet(`bascom.mass.pending.${g}`, null);
        await C.loadData(); C.toast(`Logged on ${r.count} record${r.count === 1 ? "" : "s"}`); rer();
      } catch (err) { e.target.disabled = false; C.toast(err.message, true); }
    });
    $("#meDiscard")?.addEventListener("click", () => { if (!confirm("Forget this download without logging it?")) return; C.ssSet(`bascom.mass.pending.${g}`, null); rer(); });
  };
  C.mass = { people, GROUPS };
})();
