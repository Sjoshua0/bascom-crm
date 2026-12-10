/* BASCOM Student CRM — Emails → Mass email.
   One message to a whole group (current students, alumni or instructors), sent as SEPARATE emails:
   the CRM prepares a Word mail-merge package (one row per person) and you send from your own Outlook.
   Nobody is ever put in To, CC or BCC together. Current students are emailed only at their Collin address. */
(function () {
  "use strict";
  const C = window.CRM;
  const { esc, $, $$ } = C;
  const isCollin = (e) => /@collin\.edu$/i.test(e || "");
  const FIELDS = [["FirstName", "First name"], ["LastName", "Last name"], ["Signature", "Your signature (Outreach settings)"]];
  const STUDENT_STATUSES = [["Active", "Active"], ["Admitted", "Admitted, not started"], ["Inactive", "Inactive"], ["Prospect", "Prospects"]];

  const GROUPS = {
    students: { label: "Current students", noun: "student", where: "their Collin email address", log: true },
    alumni: { label: "Alumni", noun: "graduate", where: "their personal email (Collin email if no personal one is on file)", log: true },
    instructors: { label: "Instructors", noun: "instructor", where: "the first email on their instructor record", log: false },
  };
  const DEFAULT_DRAFT = {
    students: { subject: "", body: "Hello {FirstName},\n\n\n\n{Signature}" },
    alumni: { subject: "", body: "Hello {FirstName},\n\n\n\n{Signature}" },
    instructors: { subject: "", body: "Hello {FirstName},\n\n\n\n{Signature}" },
  };

  // drafts are kept in this browser only, so a half-written message survives a reload
  const draftKey = (g) => `bascom.mass.draft.${g}`;
  const getDraft = (g) => { try { return { ...DEFAULT_DRAFT[g], ...JSON.parse(localStorage.getItem(draftKey(g)) || "{}") }; } catch { return { ...DEFAULT_DRAFT[g] }; } };
  const setDraft = (g, d) => { try { localStorage.setItem(draftKey(g), JSON.stringify(d)); } catch { /* private window: not kept */ } };
  const getFilter = (g) => C.ssGet(`bascom.mass.filter.${g}`, g === "students" ? { statuses: ["Active", "Admitted"], conc: "" } : g === "alumni" ? { gradTerm: "" } : {});

  const splitName = (name) => { const p = String(name || "").trim().split(/\s+/); return { first: p[0] || "", last: p.length > 1 ? p.slice(1).join(" ") : "" }; };

  // everyone in the group: { key, first, last, email, note, out (reason left out, or "") }
  function people(g, f) {
    if (g === "instructors") {
      return (C.state.db.faculty || []).map((x) => {
        const n = splitName(x.name), em = (x.emails || []).filter(Boolean);
        return { key: x.id, first: n.first, last: n.last, name: x.name || "(no name)", email: em[0] || "", note: em.length > 1 ? `${em.length} emails on file; using ${em[0]}` : "", out: em.length ? "" : "No email on file", link: `#/instructors/${encodeURIComponent(x.id)}` };
      }).sort((a, b) => `${a.last} ${a.first}`.localeCompare(`${b.last} ${b.first}`));
    }
    const list = C.students().filter((s) => (g === "alumni"
      ? s.status === "Graduated" && (!f.gradTerm || (s.gradTerm || "Not recorded") === f.gradTerm)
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

    v.innerHTML = `
      <div class="page-head"><div><h1>Emails</h1><div class="muted">Write one message for a whole group. The CRM prepares a mail-merge package so Outlook sends a separate email to each person. Nobody is put in To, CC or BCC together.</div></div></div>
      <div class="tabs"><a href="#/emails/collin">Collin email</a><a href="#/emails/personal">Personal email</a><a href="#/emails/alumni">Alumni personal email</a><a href="#/outreach">Campaigns</a><a href="#/mass-email" class="active">Mass email</a><a href="#/outreach-settings">Outreach settings</a></div>
      <div class="tabs" id="meGroups" style="margin-top:-6px">${Object.entries(GROUPS).map(([k, x]) => `<a href="#/mass-email/${k}" class="${k === g ? "active" : ""}">${esc(x.label)}</a>`).join("")}</div>
      <div class="grid two" style="align-items:start">
        <div class="panel" id="meWrite">
          <h2>Message to ${esc(G.label.toLowerCase())}</h2>
          <label>Subject<input id="meSubject" value="${esc(d.subject)}" placeholder="Subject line (the same for everyone)"></label>
          <label style="margin-top:10px">Message<textarea id="meBody" rows="12">${esc(d.body)}</textarea></label>
          <p class="inline fine" style="align-items:center;flex-wrap:wrap">Insert: ${FIELDS.map(([k, l]) => `<button class="btn sm" data-ins="${k}" title="${esc(l)}">{${k}}</button>`).join("")}</p>
          <div id="meWarn"></div>
          ${/\{Signature\}/.test(d.body) && !C.outreach.settings().signature ? `<p class="err fine">No signature is saved yet: add it on <a href="#/outreach-settings">Outreach settings</a>, or remove {Signature}.</p>` : ""}
          <p class="fine muted">Your draft is kept in this browser until you clear it. <a href="javascript:void 0" id="meClear">Clear draft</a></p>
          ${sample ? `<h3 style="margin-top:14px">Preview for ${esc(sample.name)}</h3>
            <div class="me-preview" id="mePreview"></div>` : ""}
        </div>
        <div class="panel" id="meWho">
          <h2>Who gets it</h2>
          <div class="filters" style="margin:0 0 8px;align-items:center;flex-wrap:wrap">
            ${g === "students" ? `${STUDENT_STATUSES.map(([k, l]) => `<label class="inline fine" style="align-items:center"><input type="checkbox" data-st="${k}" style="width:auto" ${(f.statuses || []).includes(k) ? "checked" : ""}> ${esc(l)}</label>`).join("")}
              <select id="meConc" style="width:auto"><option value="">All concentrations</option>${concs.map((c) => `<option ${f.conc === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>` : ""}
            ${g === "alumni" ? `<select id="meGrad" style="width:auto"><option value="">All graduation semesters</option>${gradTerms.map((t) => `<option ${f.gradTerm === t ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>` : ""}
          </div>
          <p class="fine">Each ${esc(G.noun)} gets their own email at ${esc(G.where)}.</p>
          <p><strong id="meCount">${chosen.length} of ${eligible.length}</strong> ${esc(G.noun)}${eligible.length === 1 ? "" : "s"} selected
            ${eligible.length ? `<span class="fine"> · <a href="javascript:void 0" id="meAll">select all</a> · <a href="javascript:void 0" id="meNone">select none</a></span>` : ""}</p>
          <div class="table-wrap" style="max-height:340px;overflow:auto"><table class="small-table" id="meList"><tbody>
            ${eligible.map((p) => `<tr><td style="width:28px"><input type="checkbox" data-pick="${esc(p.key)}" style="width:auto" ${off.has(p.key) ? "" : "checked"}></td><td><a href="${p.link}">${esc(p.name)}</a></td><td class="fine">${esc(p.email)}${p.note ? `<br><span class="muted">${esc(p.note)}</span>` : ""}</td></tr>`).join("") || `<tr><td class="empty">No one in this group with an email on file.</td></tr>`}
          </tbody></table></div>
          ${left.length ? `<details style="margin-top:10px"><summary class="fine">${left.length} left out (and why)</summary><ul class="fine" id="meLeft">${left.map((p) => `<li><a href="${p.link}">${esc(p.name)}</a>: ${esc(p.out)}</li>`).join("")}</ul></details>` : ""}
          <hr style="margin:14px 0">
          <label class="fine" style="display:flex;gap:8px;align-items:flex-start;font-weight:400"><input type="checkbox" id="meDrafts" style="width:auto;margin-top:3px;flex:none"> Include a .eml draft for each person (opens as a ready-to-send draft in classic Outlook)</label>
          <p class="inline"><button class="btn primary" id="meZip">Download mail-merge package (.zip)</button></p>
          <p class="fine"><span id="meNeedSubj"></span>Data (.xlsx) + email (.docx) + how-to. Send it from your own Outlook with Word's mail merge.</p>
          <div id="mePending">${pending && G.log ? `<div class="oc-pending"><p><strong>Downloaded ${esc(C.fmtDate(pending.downloaded))} for ${pending.cwids.length} ${esc(G.noun)}${pending.cwids.length === 1 ? "" : "s"}.</strong> After you send it from Outlook, mark it sent so it's logged on each record.</p>
            <p class="inline" style="align-items:center"><label class="inline fine" style="align-items:center">Date sent<input type="date" id="meSentDate" value="${esc(C.today())}" max="${esc(C.today())}" style="width:auto"></label>
            <button class="btn primary sm" id="meMarkSent">Mark ${pending.cwids.length} as sent</button><button class="btn sm" id="meDiscard">I didn't send it</button></p></div>` : ""}</div>
        </div>
      </div>`;

    const rer = () => { const y = scrollY; C.routes["mass-email"](v, g); scrollTo(0, y); };
    const saveDraft = () => setDraft(g, { subject: $("#meSubject").value, body: $("#meBody").value });
    // typing updates the preview, the field check and the download button in place
    const refresh = () => {
      const subj = $("#meSubject").value, body = $("#meBody").value, unk = unknownFields(subj + body);
      $("#meWarn").innerHTML = unk.length ? `<p class="err fine">Unknown field${unk.length === 1 ? "" : "s"}: ${unk.map((x) => `{${esc(x)}}`).join(", ")}. Use only the fields above.</p>` : "";
      if (sample) $("#mePreview").innerHTML = `<div class="fine"><strong>To:</strong> ${esc(sample.email)}<br><strong>Subject:</strong> ${esc(subj || "(no subject)")}</div><pre style="white-space:pre-wrap;font:inherit;margin:8px 0 0">${esc(C.campaigns.render(body, values(sample)))}</pre>`;
      $("#meZip").disabled = !(chosen.length && subj.trim() && body.trim() && !unk.length);
      $("#meNeedSubj").textContent = subj.trim() ? "" : "Add a subject to download. ";
    };
    ["#meSubject", "#meBody"].forEach((sel) => $(sel).addEventListener("input", () => { saveDraft(); refresh(); }));
    $$("[data-ins]", v).forEach((b) => b.addEventListener("click", () => {
      const ta = $("#meBody"), s = ta.selectionStart ?? ta.value.length, e = ta.selectionEnd ?? s, ins = `{${b.dataset.ins}}`;
      ta.value = ta.value.slice(0, s) + ins + ta.value.slice(e); saveDraft(); refresh(); ta.focus(); ta.setSelectionRange(s + ins.length, s + ins.length);
    }));
    $("#meClear").addEventListener("click", () => { if (!confirm("Clear this draft?")) return; try { localStorage.removeItem(draftKey(g)); } catch { /* ignore */ } rer(); });
    $$("[data-st]", v).forEach((cb) => cb.addEventListener("change", () => { C.ssSet(`bascom.mass.filter.${g}`, { ...f, statuses: $$("[data-st]", v).filter((x) => x.checked).map((x) => x.dataset.st) }); rer(); }));
    $("#meConc")?.addEventListener("change", (e) => { C.ssSet(`bascom.mass.filter.${g}`, { ...f, conc: e.target.value }); rer(); });
    $("#meGrad")?.addEventListener("change", (e) => { C.ssSet(`bascom.mass.filter.${g}`, { ...f, gradTerm: e.target.value }); rer(); });
    $$("[data-pick]", v).forEach((cb) => cb.addEventListener("change", () => { if (cb.checked) off.delete(cb.dataset.pick); else off.add(cb.dataset.pick); C.ssSet(offKey, [...off]); rer(); }));
    $("#meAll")?.addEventListener("click", () => { C.ssSet(offKey, []); rer(); });
    $("#meNone")?.addEventListener("click", () => { C.ssSet(offKey, eligible.map((p) => p.key)); rer(); });

    refresh();
    $("#meZip").addEventListener("click", async () => {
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
        const r = await C.api("outreach/sent", { method: "POST", body: JSON.stringify({ campaign: "mass", name: pending.name, version: 1, date, cwids: pending.cwids, terms: Object.fromEntries(pending.cwids.map((c) => [c, term])) }) });
        C.ssSet(`bascom.mass.pending.${g}`, null);
        await C.loadData(); C.toast(`Logged on ${r.count} record${r.count === 1 ? "" : "s"}`); rer();
      } catch (err) { e.target.disabled = false; C.toast(err.message, true); }
    });
    $("#meDiscard")?.addEventListener("click", () => { if (!confirm("Forget this download without logging it?")) return; C.ssSet(`bascom.mass.pending.${g}`, null); rer(); });
  };
  C.mass = { people, GROUPS };
})();
