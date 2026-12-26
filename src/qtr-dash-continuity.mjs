// qtr-dash-continuity.mjs - browser code for the dashboard's "Continue this
// project", client delivery and "Open traveler" panels. qtr-serve.mjs inlines
// each function's source, so they are real JavaScript (no string escaping) and
// use the page's own esc/api/dlFile/load globals.
/* global esc, api, request, dlFile, load, clean, addProject, projectList, STATUS */

export function copyText(text, msg, fallback) {
  const show = () => {
    fallback.hidden = false;
    fallback.value = text;
    fallback.focus();
    fallback.select();
    msg.textContent = 'Clipboard unavailable - the brief is selected below, press Ctrl+C.';
  };
  if (!navigator.clipboard) return show();
  navigator.clipboard.writeText(text).then(() => { msg.textContent = 'Copied.'; }, show);
}

export function continuitySummary(c) {
  const latest = c.latest;
  const fact = (label, value) => '<div><p class="eyebrow">' + esc(label) + '</p><p>' + esc(value) + '</p></div>';
  const missing = [!c.objective && 'objective', latest && !c.next && 'next action'].filter(Boolean).join(' and ');
  return (missing ? '<div class="notice" role="alert"><div>Missing ' + esc(missing) + ' - record it so a new agent can continue.</div></div>' : '')
    + (latest ? '' : '<div class="notice plain"><div>Save what happened and your next step. Then copy the brief to a new chat.</div></div>')
    + (latest && latest.blocker ? '<div class="notice bad"><div><b>Blocked:</b> ' + esc(latest.blocker) + '</div></div>' : '')
    + '<p class="eyebrow">Next action</p><p class="nextstep">' + esc(c.next || 'Not recorded yet.') + '</p>'
    + '<div class="facts">' + fact('Latest checkpoint' + (latest ? ' · #' + latest.id + ' · ' + latest.at.slice(0, 16).replace('T', ' ') + 'Z' : ''), latest ? latest.summary : 'None yet.')
    + fact('Objective', c.objective || 'Not recorded yet.') + '</div>';
}

export function historyHtml(history) {
  const replaced = new Map(history.filter((h) => h.supersedes).map((h) => [h.supersedes, h.id]));
  const row = (label, value) => (value ? '<p class="pre"><b>' + label + '</b> ' + esc(value) + '</p>' : '');
  return [...history].reverse().map((h) => '<li><p class="eyebrow">#' + esc(h.id) + ' · ' + esc(String(h.at).slice(0, 16).replace('T', ' ')) + 'Z</p><p class="pre">' + esc(h.summary) + '</p>'
    + (h.decision ? '<p class="pre"><b>Decision</b> ' + esc(h.decision) + (replaced.has(h.id) ? ' <span class="chip warn">Replaced by #' + esc(replaced.get(h.id)) + '</span>' : '') + '</p>' : '')
    + row('Why', h.reason) + row('Next', h.next) + row('Failed', h.failed) + row('Evidence', h.evidence) + row('Blocker', h.blocker) + '</li>').join('')
    || '<li class="msg">No checkpoints yet.</li>';
}

// The draft's text stays out of the page until the person asks for it.
export function showDraft(panel, draft) {
  panel.draft = draft || null;
  const box = panel.querySelector('#cdraft');
  box.hidden = !draft;
  if (draft) panel.querySelector('#cdraftwhen').textContent = 'Draft from an agent session, ' + draft.at.slice(0, 16).replace('T', ' ') + 'Z. It is not a checkpoint until you review and save it.';
}

export function continuityPanel(c) {
  if (c.error) return '<section class="card sheet"><h2>Traveler sheet</h2><div class="notice" role="alert" style="margin-top:12px"><div>' + esc(c.error) + '</div></div></section>';
  const area = (id, label, rows, value, required) => '<label for="' + id + '">' + label + '</label><textarea id="' + id + '" rows="' + rows + '"' + (required ? ' required' : '') + ' maxlength="4000">' + esc(value || '') + '</textarea>';
  return '<section class="card sheet" id="cont" aria-label="Traveler sheet">'
    + '<div id="csummary">' + continuitySummary(c) + '</div>'
    + '<div class="row"><button type="button" class="btn gold" id="ccopy">Copy agent brief</button>'
    + '<button type="button" class="btn dark" data-unfold="d-check" aria-controls="d-check" aria-expanded="false">Save checkpoint</button>'
    + '<button type="button" class="btn" data-unfold="d-move" aria-controls="d-move" aria-expanded="false">Create traveler</button><span id="ccopymsg" class="msg" role="status"></span></div>'
    + '<textarea id="cfallback" rows="8" readonly hidden aria-label="Agent brief to copy"></textarea>'
    + '<details id="d-check" class="action"><summary>Save a checkpoint</summary><h3>Save a checkpoint</h3><form id="fcheck">'
    + '<div id="cdraft" class="notice plain" hidden><div><span id="cdraftwhen"></span><div class="row"><button type="button" class="btn small" id="cusedraft">Use draft</button>'
    + '<button type="button" class="btn small" id="cdropdraft">Discard draft</button><span id="cdraftmsg" class="msg" role="status"></span></div></div></div>'
    + area('k-summary', 'What happened', 2, '', true)
    + area('k-next', 'Exact next action', 2, '', true)
    + '<details><summary>Decision, failure, evidence and more</summary>'
    + area('k-decision', 'Decision', 2) + area('k-reason', 'Reason', 2)
    + '<label for="k-supersedes">Replaces decision number</label><input id="k-supersedes" inputmode="numeric" pattern="[0-9]*">'
    + area('k-failed', 'Failed approach', 2) + area('k-blocker', 'Blocker (leave empty to keep the current one)', 2)
    + '<label class="check"><input type="checkbox" id="k-clear"> Clear the blocker</label>'
    + area('k-evidence', 'Evidence', 2) + area('k-files', 'Files', 2) + area('k-environment', 'Environment', 2)
    + '</details><div class="row"><button type="submit" class="btn dark">Save checkpoint</button><span id="ckmsg" class="msg" role="status"></span></div></form></details>'
    + '<details id="d-move" class="action"><summary>Move to another machine</summary><h3>Move to another machine</h3>'
    + '<p class="msg">The working traveler is <b>private</b>: keep it to yourself.</p>'
    + '<label for="tpass">Key passphrase (only if your signing key has one)</label><input id="tpass" type="password" autocomplete="off">'
    + (c.large_transfer ? '<div class="notice"><div>Some files are too large for a full traveler. Choose <b>Context only</b>, move the files yourself (git or a drive), then run <code>qtr probe .</code> on the other machine.</div></div>' : '')
    + '<label class="check"><input type="checkbox" id="tctx"> Context only - transfer project files separately</label>'
    + '<label class="check"><input type="checkbox" id="tenc"> Encrypt for transfer</label>'
    + '<p class="msg">Signed by default. Anyone with the file can read it unless you encrypt it. Share the passphrase separately; it cannot be recovered. This protects your own working record. Client deliveries can optionally be sealed to a recipient key.</p>'
    + '<div id="tlockbox" hidden><label for="tlock">Transfer passphrase (12 or more characters, not your key passphrase)</label><input id="tlock" type="password" autocomplete="new-password">'
    + '<label for="tlock2">Repeat the transfer passphrase</label><input id="tlock2" type="password" autocomplete="new-password"></div>'
    + (typeof STATUS !== 'undefined' && STATUS?.security?.enrolled ? '<label for="travel-code">Fresh authenticator code to create this Traveler</label><input id="travel-code" data-nodirty autocomplete="one-time-code" inputmode="numeric">' : '')
    + '<div class="row"><button type="button" class="btn dark" id="tgo">Create working traveler</button><span id="tmsg" class="msg" role="status"></span></div>'
    + '<div id="tout"></div></details>'
    + '<details><summary>Connect an agent</summary><p class="msg">Optional. In a trusted project, your editor can run <code>qtr hook</code> when a session starts to point the agent at this brief. Adding <code>qtr hook --capture-draft</code> on stop keeps its last reply here as a draft for you to review. Quittary never edits editor settings; see <code>docs/agent-hooks.md</code>.</p>'
    + (typeof STATUS !== 'undefined' && STATUS?.viewer_clearance === 'owner' ? '<p class="msg">Read-only MCP: only confirm a code you requested in a trusted editor open to this exact folder. This permits access to saved goals, constraints, decisions, failures and next steps for up to 10 minutes. Your client may send results to its provider. Stop access before switching projects.</p>'
      + '<form id="mcp-connect" data-nodirty><p class="msg">Ask the agent to call quittary_discover first. Requests expire in two minutes. Select only the code shown in your editor.</p>'
      + '<button type="button" class="btn" id="mcp-refresh">Check requests</button><label for="mcp-code">Matching workspace requests</label><select id="mcp-code" required><option value="">Select a matching code</option></select>'
      + (typeof STATUS !== 'undefined' && STATUS?.security?.enrolled ? '<label for="mcp-factor">Fresh authenticator code</label><input id="mcp-factor" type="password" autocomplete="one-time-code">' : '')
      + '<div class="row"><button type="submit" class="btn">Allow read access for 10 minutes</button><button type="button" class="btn" id="mcp-revoke">Stop access</button></div><p class="msg" role="status" id="mcp-result"></p></form>' : '')
    + '</details>'
    + '<details><summary>Set objective</summary><form id="fintent">'
    + area('cobj', 'Objective', 2, c.objective, true)
    + area('ccon', 'Constraints', 3, c.constraints)
    + '<div class="row"><button type="submit" class="btn dark">Save objective</button><span id="cimsg" class="msg" role="status"></span></div></form></details>'
    + '<details id="d-history"><summary>Traveler history</summary><p class="msg">A checkpoint records work, not approval.</p><ol class="history" id="chistory">' + historyHtml(c.history || []) + '</ol></details>'
    + '<details><summary>View brief</summary><pre id="cbrief">' + esc(c.brief) + '</pre></details></section>';
}

export function wireContinuity(pid, continuation) {
  const state = document.getElementById('cont');
  if (!state) return;
  // Scoped to this panel: a late response never touches another project's.
  const el = (id) => state.querySelector('#' + id);
  if (el('mcp-connect')) {
    const codes = el('mcp-code');
    const message = el('mcp-result');
    const options = () => codes.replaceChildren(new Option('Select a matching code', ''));
    const refresh = async () => {
      const r = await api('/api/admin/mcp', { project_id: pid, action: 'pending' });
      options();
      if (!r.ok) {
        message.textContent = r.error || 'Use the local 127.0.0.1 dashboard.';
        return;
      }
      for (const code of r.codes) codes.add(new Option(code, code));
      message.textContent = r.codes.length ? 'Compare the code with your editor before allowing access.'
        : 'No matching requests. Check the active folder and ask your agent to retry discovery.';
    };
    el('mcp-refresh').onclick = refresh;
    const details = codes.closest('details');
    details.addEventListener('toggle', () => { if (details.open) refresh(); });
    // One change at a time, so a late approval cannot follow a revocation.
    const buttons = [el('mcp-connect').querySelector('button[type="submit"]'), el('mcp-revoke')];
    const update = async (action) => {
      const body = { project_id: pid, action,
        ...(action === 'approve' ? { code: codes.value, second_factor: el('mcp-factor')?.value } : {}) };
      for (const b of buttons) b.disabled = true;
      const r = await api('/api/admin/mcp', body);
      for (const b of buttons) b.disabled = false;
      el('mcp-connect').reset();
      options();
      // A refusal from the wrong address carries neither ok nor error.
      message.textContent = !r.ok ? r.error || 'Not changed. Open the local dashboard at its 127.0.0.1 address.'
        : action === 'approve' ? 'Approval saved until ' + new Date(r.expires_at).toLocaleTimeString() + '. Retry in the same workspace.'
          : 'Access stopped.';
    };
    el('mcp-connect').onsubmit = (e) => { e.preventDefault(); update('approve'); };
    el('mcp-revoke').onclick = () => update('revoke');
  }
  state.brief = continuation.brief;
  state.querySelectorAll('[data-unfold]').forEach((b) => {
    const target = el(b.dataset.unfold);
    b.onclick = () => {
      target.open = !target.open;
      if (target.open) Array.from(target.querySelectorAll('textarea,input,button')).find((field) => !field.disabled && field.getClientRects().length)?.focus();
    };
    target.ontoggle = () => b.setAttribute('aria-expanded', String(target.open));
  });
  el('ccopy').onclick = () => copyText(state.brief, el('ccopymsg'), el('cfallback'));
  showDraft(state, continuation.draft);
  el('cusedraft').onclick = () => {
    const summary = el('k-summary');
    if (!state.draft) return;
    if (summary.value.trim()) { el('cdraftmsg').textContent = 'Your typed summary is kept. Clear it to use the draft.'; return; }
    summary.value = state.draft.summary;
    summary.setAttribute('data-dirty', '');
    state.usedDraft = state.draft.id;
    el('cdraftmsg').textContent = 'Edit it, then add the exact next action.';
    summary.focus();
  };
  el('cdropdraft').onclick = async () => {
    if (!state.draft) return;
    const r = await api('/api/admin/discard-draft', { project_id: pid, draft_id: state.draft.id });
    el('cdraftmsg').textContent = r.ok ? '' : r.error || 'failed';
    if (r.ok) showDraft(state, null);
    else await refreshContinuity(pid);
  };
  el('tenc').onchange = () => { el('tlockbox').hidden = !el('tenc').checked; };
  const snapshot = (form) => JSON.stringify([...form.querySelectorAll('input,textarea')].map((x) => (x.type === 'checkbox' ? x.checked : x.value)));
  const save = async (kind, form, fields, msg, settle) => {
    const button = form.querySelector('[type=submit]');
    const sent = snapshot(form);
    button.disabled = true;
    msg.textContent = 'Saving...';
    const r = await api('/api/admin/continuity', { project_id: pid, kind, fields, draft_id: kind === 'checkpoint' ? state.usedDraft : undefined });
    if (r.ok && kind === 'checkpoint') state.usedDraft = undefined;
    button.disabled = false;
    if (!r.ok) { msg.textContent = r.error || 'failed'; return; }
    // Typing done while the save was in flight stays as a draft.
    if (snapshot(form) === sent) { settle(); clean(form); }
    load(true);
    const saved = kind === 'checkpoint' ? 'Checkpoint saved. Try Copy agent brief in a fresh chat.' : 'Saved.';
    msg.textContent = r.warning ? saved + ' ' + r.warning : saved;
    await refreshContinuity(pid);
  };
  el('fintent').onsubmit = (event) => {
    event.preventDefault();
    save('intent', el('fintent'), { objective: el('cobj').value, constraints: el('ccon').value }, el('cimsg'), () => {});
  };
  el('fcheck').onsubmit = (event) => {
    event.preventDefault();
    const fields = {};
    for (const k of ['summary', 'next', 'decision', 'reason', 'supersedes', 'failed', 'blocker', 'evidence', 'files', 'environment']) {
      const value = el('k-' + k).value.trim();
      if (value) fields[k] = value;
    }
    if (el('k-clear').checked) fields.blocker = '';
    save('checkpoint', el('fcheck'), fields, el('ckmsg'), () => el('fcheck').reset());
  };
  el('tgo').onclick = async () => {
    const encrypt = el('tenc').checked;
    if (encrypt && (el('tlock').value.length < 12 || el('tlock').value !== el('tlock2').value)) {
      el('tmsg').textContent = 'Enter the same transfer passphrase twice, 12 or more characters.';
      return;
    }
    const out = el('tout');
    for (const a of out.querySelectorAll('a')) URL.revokeObjectURL(a.href);
    out.textContent = '';
    el('tmsg').textContent = 'Creating...';
    el('tgo').disabled = true;
    const keyPass = el('tpass').value || undefined;
    el('tpass').value = '';
    el('tpass').removeAttribute('data-dirty');
    const passphrase = encrypt ? el('tlock').value : undefined;
    for (const field of ['tlock', 'tlock2']) { el(field).value = ''; el(field).removeAttribute('data-dirty'); }
    const action_code = el('travel-code')?.value.trim();
    if (el('travel-code')) el('travel-code').value = '';
    const r = await api('/api/admin/travel', { project_id: pid, key_pass: keyPass, context_only: el('tctx').checked, encrypt, traveler_passphrase: passphrase, action_code });
    el('tgo').disabled = false;
    if (!r.bundle_text) { el('tmsg').textContent = r.error || 'failed'; return; }
    el('tmsg').textContent = (r.encrypted ? 'Ready and encrypted.' : 'Ready.') + (r.context_only ? ' Project files are NOT included - transfer them separately.' : '');
    for (const [label, name, text] of [['Save traveler', pid + '.qtb.json', r.bundle_text], ['Save signer key', pid + '-signer.pem', r.signer_pub]]) {
      const a = document.createElement('a');
      a.className = 'save';
      a.textContent = label;
      a.rel = 'noopener';
      a.download = name;
      a.href = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }));
      out.appendChild(a);
    }
    const note = document.createElement('div');
    note.className = 'msg';
    note.textContent = 'Signer fingerprint ' + r.key_id + ' - note it separately from the files and compare it when you open the traveler.';
    out.appendChild(note);
  };
}

export async function refreshContinuity(pid) {
  const panel = document.getElementById('cont');
  if (!panel) return;
  const seq = panel.seq = (panel.seq || 0) + 1;
  const { data } = await request('/api/project?view=summary&id=' + encodeURIComponent(pid));
  const c = data.continuation;
  if (panel.seq !== seq || document.getElementById('root')?.dataset.pid !== pid || !c || c.error) return;
  panel.brief = c.brief;
  panel.querySelector('#csummary').innerHTML = continuitySummary(c);
  panel.querySelector('#cbrief').textContent = c.brief;
  panel.querySelector('#chistory').innerHTML = historyHtml(c.history || []);
  showDraft(panel, c.draft);
  for (const [id, value] of [['cobj', c.objective], ['ccon', c.constraints]]) {
    const input = panel.querySelector('#' + id);
    if (!input.hasAttribute('data-dirty')) input.value = value;
  }
}

export function deliveryPanel() {
  return '<details class="card" id="delivery"><summary>Client delivery · Pro (a licensed copy, not your working traveler)</summary>'
    + '<p class="msg">Licensed client deliveries are a Pro feature; evaluation use is permitted.</p>'
    + '<p class="msg">Working memory is never included. Only UTF-8 .txt files can carry a recipient mark; all other files ship unmarked. The delivery is recorded in the signed audit chain.</p>'
    + '<label for="shlic">Recipient / licensee id</label><input id="shlic">'
    + '<label for="shpub">Recipient delivery public key (optional - seals the payload to them)</label><textarea id="shpub" rows="3"></textarea>'
    + '<label class="check"><input type="checkbox" id="shcontent" checked> Include file contents</label>'
    + '<label class="check"><input type="checkbox" id="shpubish"> Host a pickup link on quittary.dev (90 days)</label>'
    + '<label for="shpass">Release key passphrase</label><input id="shpass" type="password" autocomplete="off">'
    + '<div class="row"><button type="button" class="btn dark" id="shgo">Prepare client delivery</button><span id="shmsg" class="msg" role="status"></span></div></details>';
}

export function wireDelivery(pid) {
  const panel = document.getElementById('delivery');
  if (!panel) return;
  const el = (id) => panel.querySelector('#' + id);
  el('shgo').onclick = async () => {
    const licensee = el('shlic').value.trim();
    const msg = el('shmsg');
    if (!licensee) { msg.textContent = 'recipient id required'; return; }
    msg.textContent = 'packaging...';
    el('shgo').disabled = true;
    const publish = el('shpubish').checked;
    const keyPass = el('shpass').value || null;
    el('shpass').value = '';
    el('shpass').removeAttribute('data-dirty');
    const r = await api('/api/admin/ship', {
      project_id: pid, licensee, delivery_pub: el('shpub').value.trim() || null,
      include_content: el('shcontent').checked, key_pass: keyPass, publish,
    });
    el('shgo').disabled = false;
    if (!r.files) { msg.textContent = r.error || 'failed'; return; }
    try {
      for (const f of r.files) await dlFile(f);
    } catch (e) { msg.textContent = 'The delivery was prepared, but ' + e.message + '.'; return; }
    msg.textContent = 'Prepared for ' + licensee + ': ' + r.files.length + ' files, '
      + r.marked_files + ' marked, ' + r.unmarked_files + ' unmarked' + (r.sealed ? ', sealed to their key' : '')
      + (publish && !r.pickup ? '. Pickup upload failed - send the files.' : '.');
    if (r.pickup) {
      const link = document.createElement('a');
      link.className = 'save';
      link.textContent = 'Pickup link';
      link.href = r.pickup.url;
      link.target = '_blank';
      msg.appendChild(link);
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'btn small';
      copy.textContent = 'Copy link';
      copy.onclick = async () => {
        try { await navigator.clipboard.writeText(r.pickup.url); copy.textContent = 'Copied'; }
        catch { copy.textContent = 'Copy from pickup link'; }
      };
      const email = document.createElement('a');
      email.className = 'save';
      email.textContent = 'Email it';
      email.href = 'mailto:?subject=' + encodeURIComponent('Your deliverable - ' + licensee) + '&body=' + encodeURIComponent('Pickup: ' + r.pickup.url + '\nExpires in ' + r.pickup.expires_days + ' days. Confirm the signer fingerprint with your sender separately.');
      msg.append(copy, email);
    }
  };
}

export async function impbundle() {
  const el = (id) => document.getElementById(id);
  const msg = el('impmsg');
  const file = el('impfile').files[0];
  if (!file) { msg.textContent = 'pick a .qtb.json traveler first'; return; }
  const stale = () => el('impfile').files[0] !== file;
  el('impstage').textContent = '';
  msg.textContent = 'staging...';
  el('impbtn').disabled = true;
  // Held only for this staged file; the field itself is cleared at once.
  const passphrase = el('imppass').value || undefined;
  el('imppass').value = '';
  el('imppass').removeAttribute('data-dirty');
  const text = await file.text();
  const r = await api('/api/admin/import', { bundle_text: text, confirmed: false, traveler_passphrase: passphrase });
  el('impbtn').disabled = false;
  if (stale()) return;
  if (r.error) { msg.textContent = r.error; return; }
  msg.textContent = '';
  // Two-phase by design: show the signer fingerprint and what the bundle
  // carries; the human verifies it out-of-band, then confirms to unpack.
  el('impstage').innerHTML = '<div class="notice plain" style="margin-top:16px"><div><b>' + esc(r.project_id || '?') + '</b>'
    + (r.context_only ? ' · context only' : '') + (r.license ? ' · license ' + esc(r.license.serial || '') : '') + (r.sealed ? ' · sealed to a delivery key' : '')
    + '<p class="eyebrow" style="margin-top:8px">Signer fingerprint</p><p class="mono">' + esc(r.signer_key_id || '?') + '</p></div></div>'
    + (r.requires_pinning ? '<div class="notice"><div>You have not trusted this signer yet. Compare the fingerprint with the sender, then choose their signer .pem above.</div></div>' : '')
    + '<label for="impdir">Restore into a new or empty folder (blank = ./restored)</label><input id="impdir">'
    + (typeof STATUS !== 'undefined' && STATUS?.security?.enrolled ? '<label for="import-code">Fresh authenticator code to restore into this folder</label><input id="import-code" data-nodirty autocomplete="one-time-code" inputmode="numeric">' : '')
    + '<div class="row"><button type="button" class="btn dark" id="impgo">Fingerprint matches - import</button><span id="impres" class="msg bad" role="alert"></span></div>';
  el('impgo').onclick = async () => {
    const res = el('impres');
    const confirm = el('impgo');
    if (stale()) { el('impstage').textContent = ''; return; }
    const body = { bundle_text: text, confirmed: true, target_dir: el('impdir').value.trim() || null, traveler_passphrase: passphrase };
    if (r.requires_pinning) {
      const pem = el('imppem').files[0];
      if (!pem) { res.textContent = 'choose the signer .pem file first'; return; }
      Object.assign(body, { pin_key_id: r.signer_key_id, pin_pubkey: await pem.text() });
    }
    if (el('import-code')) { body.action_code = el('import-code').value.trim(); el('import-code').value = ''; }
    confirm.disabled = true;
    const done = await api('/api/admin/import', body);
    confirm.disabled = false;
    if (stale()) return;
    if (!done.staged) { res.textContent = done.error || done.reason || 'refused'; return; }
    showImport(done);
    ['impfile', 'imppem'].forEach((id) => el(id).removeAttribute('data-dirty'));
    el('impdir')?.removeAttribute('data-dirty');
    load(true);
  };
}

export function showImport(done) {
  const rec = done.recovery || {};
  const missing = rec.files_missing || [];
  const tools = rec.tools_missing_required || [];
  document.getElementById('impstage').innerHTML = '<div class="notice plain ok" style="margin-top:16px"><div>Imported <b>' + esc(done.project_id) + '</b> into ' + esc(done.target) + '</div></div>'
    + (rec.context_only ? '<div class="notice"><div><b>Context only.</b> ' + esc(rec.files_note) + '</div></div>' : '')
    + '<p class="eyebrow">Next step</p><p class="pre">' + esc(rec.next_action || '-') + '</p>'
    + '<p class="msg">Files restored ' + esc(rec.files_restored) + ' · audit chain ' + (done.audit_chain_ok ? 'intact' : 'BROKEN') + '</p>'
    + (missing.length ? '<div class="notice"><div>Missing files (' + missing.length + '):<div class="pre mono">' + esc(missing.slice(0, 50).join('\n')) + '</div></div></div>' : '')
    + (tools.length ? '<div class="notice"><div>Missing tools: ' + esc(tools.join(', ')) + '</div></div>' : '')
    + (done.brief ? '<p class="msg">Agent brief: ' + esc(rec.agent_brief) + '</p><div class="row"><button type="button" class="btn gold" id="impcopy">Copy agent brief</button><span id="impcopymsg" class="msg" role="status"></span></div><textarea id="impfallback" aria-label="Imported agent brief to copy" rows="8" readonly hidden></textarea>' : '');
  if (done.brief && !rec.context_only && STATUS.can_enroll) {
    const stage = document.getElementById('impstage');
    if (projectList().some((p) => p.project_id === done.project_id)) {
      stage.insertAdjacentHTML('beforeend', '<p class="msg">A project with this ID is already on your dashboard; it was not changed.</p>');
    } else {
      stage.insertAdjacentHTML('beforeend', '<div class="row"><button type="button" class="btn dark" id="impadd">Add to projects</button></div>');
      document.getElementById('impadd').onclick = () => addProject(done.target, done.project_id, '');
    }
  }
  if (done.brief) {
    document.getElementById('impcopy').onclick = () => copyText(done.brief,
      document.getElementById('impcopymsg'), document.getElementById('impfallback'));
  }
}

export const DASH_CLIENT = [
  copyText, continuitySummary, historyHtml, showDraft, continuityPanel, wireContinuity, refreshContinuity,
  deliveryPanel, wireDelivery, impbundle, showImport,
].map(String).join('\n');
