// qtr-dash-project.mjs - browser code for one project's page: status, the
// continuity sheet, project steps, brief editor, files and records.
/* global TOK, intakePanel, wireIntake, $, esc, api, request, clean, load, go, humanize, slugFrom, isOwner, PAGE, NAVSEQ, KEPT, SHOWN,
   startOpenStatus, clearOpenStatus, continuityPanel, wireContinuity, refreshContinuity, deliveryPanel, wireDelivery, progressSummary, projectList, STATUS */
/* eslint-disable no-global-assign */

export function needsText(needs) {
  return Object.entries(needs || {}).filter(([, v]) => (Array.isArray(v) ? v.length : v))
    .map(([k, v]) => k + ': ' + (Array.isArray(v) ? v.join(', ') : v)).join(' · ');
}

export function stopFileCheck() {
  const el = $('filecheck');
  if (el?.controller) el.controller.abort();
}

export function fileProgress(done, total) {
  const known = Number.isSafeInteger(total) && total > 0 && Number.isSafeInteger(done) && done >= 0 && done <= total;
  const detail = known && done === total ? 'Comparing baseline...' : known ? done.toLocaleString() + ' of ' + total.toLocaleString() + ' files - ' + Math.floor(done * 100 / total) + '%'
    : total === 0 ? 'Comparing baseline...' : 'Finding files...';
  return '<div class="notice plain scan"><div><div class="scan-head"><b>Verifying project files</b><span' + (known && done === total ? ' role="status"' : '') + '>' + detail + '</span></div>'
    + '<progress aria-label="Files checked"' + (known ? ' max="' + total + '" value="' + done + '"' : '') + '></progress></div></div>';
}

export async function checkFiles(pid, seq) {
  const el = $('filecheck');
  const controller = el.controller = new AbortController();
  const here = () => !controller.signal.aborted && seq === NAVSEQ && PAGE === 'project' && el.isConnected && el.controller === controller;
  el.innerHTML = fileProgress();
  const timer = setTimeout(() => controller.abort('timeout'), 605000);
  try {
    const response = await fetch('/api/project?view=verify&id=' + encodeURIComponent(pid), {
      signal: controller.signal, headers: { 'x-qtr-session': TOK || '' }, cache: 'no-store',
    });
    if (!response.ok || !response.body) throw Error();
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    while (here()) {
      const chunk = await reader.read();
      if (!here()) return;
      if (chunk.done) throw Error();
      buf += chunk.value;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) {
        const msg = JSON.parse(line);
        if (msg.error) throw Error();
        if (msg.result) { el.innerHTML = verifyNotice(msg.result); return; }
        el.innerHTML = fileProgress(msg.done, msg.total);
      }
    }
  } catch {
    if (!here() && controller.signal.reason !== 'timeout') return;
    if (seq !== NAVSEQ || PAGE !== 'project' || !el.isConnected || el.controller !== controller) return;
    el.innerHTML = '<div class="notice"><div role="status">File check incomplete. No verification result. <button type="button" class="btn small">Retry file check</button></div></div>';
    el.querySelector('button').onclick = () => checkFiles(pid, seq);
  } finally {
    clearTimeout(timer);
    if (el.controller === controller) delete el.controller;
    controller.abort();
  }
}

export function verifyNotice(v) {
  if (!v) return '';
  if (v.ok !== true && v.ok !== false) return '<div class="notice"><div>The project files could not be checked: ' + esc(v.error || 'unknown') + '</div></div>';
  const counts = v.counts || {};
  const when = (t) => (t ? String(t).slice(0, 16).replace('T', ' ') + 'Z' : 'unknown');
  const times = 'Checked ' + esc(when(v.checked_at)) + ' against the baseline scanned ' + esc(when(v.scanned_at)) + '. File verification is not signer approval.';
  if (v.ok && !counts.unexpected) return '<p class="msg ok" id="verified" role="status">' + esc(v.count) + ' files match. ' + times + '</p>';
  const tool = v.tool_count || 0;
  const added = counts.unexpected - tool;
  const group = (title, count, paths) => !count ? '' : '<details><summary>' + esc(title) + ' (' + esc(count) + ')</summary><div class="mono pre">'
    + esc(paths.join('\n')) + '</div>' + (count > paths.length ? '<small>First ' + paths.length + ' shown</small>' : '') + '</details>';
  return '<div class="notice scan-result' + (counts.missing ? ' bad' : '') + '" role="status"><div><b>File comparison</b> &middot; '
    + esc(counts.changed) + ' changed, ' + esc(counts.missing) + ' missing, ' + esc(counts.unexpected) + ' new'
    + (counts.changed || counts.missing || added ? '<p><b>Review progress and scope.</b> These differences are not reflected in the saved file baseline. Compare the current work with the original objective, authorized scope, completed steps and next action before relying on the plan. A difference alone does not prove who made it or whether it was approved.</p>'
      + '<a href="#project-steps">Review project steps</a>' : '')
    + group('Missing baseline files', counts.missing, v.missing) + group('Changed baseline files', counts.changed, v.changed)
    + group('Other new files', added, v.unexpected) + group('New files in tool folders', tool, v.tool_examples || [])
    + '<div class="msg">' + times + ' No baseline changes were made.</div></div></div>';
}

export function actionLabel(id) {
  return ({
    authenticate: 'signed in', 'continuity-checkpoint': 'saved a checkpoint', 'continuity-intent': 'updated the objective',
    'project-brief': 'updated the project brief', 'deliverable-done': 'completed a step', 'deliverable-reopened': 'reopened a step',
    assign: 'assigned access', 'project-status': 'updated project status', 'traveler-created': 'created a traveler',
    'example-created': 'created the example', 'project-renamed': 'renamed a project', 'operator-brief-updated': 'updated the shared instruction',
  })[id] || String(id).replaceAll('-', ' ');
}

export function stepEditor(step = {}) {
  const tools = ((step.requires && step.requires.tools) || []).join(', ');
  return '<div class="editstep" data-edit-step data-id="' + esc(step.id || '') + '"><div class="fields">'
    + '<label><span>Step name</span><input data-name required maxlength="200" value="' + esc(step.name || '') + '"></label>'
    + '<label><span>Tools (optional)</span><input data-tools placeholder="e.g. Node.js, Git" value="' + esc(tools) + '"></label>'
    + '<button type="button" class="link" data-remove-step>Remove</button></div>'
    + '<div class="removed" hidden><span class="msg">Step will be removed when you save.</span><button type="button" class="link" data-undo-step>Undo</button></div></div>';
}

export function newStepId(name, used) {
  let base = slugFrom(name);
  if (base.length < 2) base = 'step';
  let id = base;
  for (let n = 2; used.has(id); n++) id = base.slice(0, 60 - String(n).length) + '-' + n;
  used.add(id);
  return id;
}

export function stepsHtml(d) {
  const p = d.project;
  const steps = p.deliverables || [];
  const done = steps.filter((x) => x.done).length;
  return '<div class="card" id="project-steps" tabindex="-1"><div class="section-head" style="margin:0 0 6px"><h2>Project steps</h2><div class="actions">'
    + (steps.length ? '<span class="chip' + (done === steps.length ? ' ok' : '') + '">' + done + ' of ' + steps.length + ' done</span>' : '')
    + (d.can_brief ? '<button type="button" class="btn small" id="pedit" aria-controls="briefbox">' + (steps.length ? 'Edit steps &amp; brief' : 'Add steps') + '</button>' : '') + '</div></div>'
    + (steps.map((x) => '<div class="step"><input type="checkbox" data-step="' + esc(x.id) + '" id="step-' + esc(x.id) + '"' + (x.done ? ' checked' : '') + '>'
      + '<label for="step-' + esc(x.id) + '">' + esc(x.name)
      + (x.done && x.done_by ? '<small>Done by ' + esc(x.done_by) + ' · ' + esc(String(x.done_at).slice(0, 10)) + '</small>' : '')
      + (needsText(x.requires) ? '<small>Needs ' + esc(needsText(x.requires)) + '</small>' : '') + '</label></div>').join('')
      || '<p class="msg">No steps defined yet.</p>')
    + (needsText(p.needs) ? '<p class="msg" style="margin-top:12px"><b>Needs</b> ' + esc(needsText(p.needs)) + '</p>' : '')
    + (d.can_brief ? '<div id="briefslot"></div>' : '') + '</div>';
}

export function briefForm(p) {
  const list = (k) => esc(((p.needs && p.needs[k]) || []).join(', '));
  return '<form id="briefbox" hidden><label for="bfd">Description</label><textarea id="bfd" rows="3" maxlength="4000">' + esc(p.description || '') + '</textarea>'
    + '<fieldset id="step-rows"><legend>Project steps</legend>' + (p.deliverables || []).map((x) => stepEditor(x)).join('') + '</fieldset>'
    + '<button type="button" class="btn small" id="addstep">+ Add step</button>'
    + '<div class="form-grid"><div><label for="bnp">People needed (comma-separated)</label><input id="bnp" value="' + list('people') + '"></div>'
    + '<div><label for="bnt">Tools needed</label><input id="bnt" value="' + list('tools') + '"></div>'
    + '<div class="wide"><label for="bnm">Materials needed</label><input id="bnm" value="' + list('materials') + '"></div></div>'
    + '<div class="row"><button type="submit" class="btn dark">Save steps &amp; brief</button><span id="bfmsg" class="msg bad" role="alert"></span></div></form>';
}

// Untouched fields keep the stored value, so commas inside entries survive.
export function briefPayload(form, project) {
  const csv = (v) => v.split(',').map((x) => x.trim()).filter(Boolean);
  const field = (id) => form.querySelector('#' + id);
  const kept = (input, original, parse) => (input.value === input.defaultValue ? original : parse(input.value));
  const stored = new Map((project.deliverables || []).map((x) => [x.id, x]));
  const used = new Set(stored.keys());
  const rows = [...form.querySelectorAll('[data-edit-step]')];
  rows.forEach((row) => used.add(row.dataset.id));
  const deliverables = rows.filter((row) => !row.dataset.removed).map((row) => {
    const original = stored.get(row.dataset.id);
    const name = row.querySelector('[data-name]').value.trim();
    const tools = row.querySelector('[data-tools]');
    const requires = { ...((original && original.requires) || {}) };
    if (tools.value !== tools.defaultValue) {
      const list = csv(tools.value);
      if (list.length) requires.tools = list;
      else delete requires.tools;
    }
    return { id: row.dataset.id || newStepId(name, used), name, requires };
  });
  const needs = project.needs || {};
  return {
    description: kept(field('bfd'), project.description || null, (v) => v || null),
    deliverables,
    needs: {
      people: kept(field('bnp'), needs.people || [], csv), tools: kept(field('bnt'), needs.tools || [], csv),
      materials: kept(field('bnm'), needs.materials || [], csv),
    },
  };
}

export function wireStepRows(form) {
  const rows = form.querySelector('#step-rows');
  const touched = () => rows.setAttribute('data-dirty', '');
  form.querySelector('#addstep').onclick = () => {
    rows.insertAdjacentHTML('beforeend', stepEditor());
    touched();
    rows.lastElementChild.querySelector('[data-name]').focus();
  };
  rows.onclick = (e) => {
    const b = e.target.closest('[data-remove-step],[data-undo-step]');
    if (!b) return;
    const row = b.closest('[data-edit-step]');
    const remove = b.hasAttribute('data-remove-step');
    if (remove) row.dataset.removed = '1';
    else delete row.dataset.removed;
    row.querySelector('.fields').hidden = remove;
    row.querySelector('.removed').hidden = !remove;
    row.querySelectorAll('input').forEach((x) => { x.disabled = remove; });
    touched();
    row.querySelector(remove ? '[data-undo-step]' : '[data-name]').focus();
  };
}

export function teamPanel(brief) {
  return '<details class="card" id="teambrief"><summary>Share with assigned operators · Team pilot</summary>'
    + '<p class="msg">Only this text is shown to operators assigned to this project. Your working memory, checkpoints and notes are never shared. Choose Revoke to withdraw it.</p>'
    + '<label for="optext">Work instruction</label><textarea id="optext" rows="4" maxlength="2000">' + esc(brief ? brief.text : '') + '</textarea>'
    + '<div class="row"><button type="button" class="btn dark" id="opsave">Share instruction</button><button type="button" class="btn" id="oprevoke">Revoke</button>'
    + '<span id="opmsg" class="msg" role="status">' + (brief ? 'Shared ' + esc(String(brief.at).slice(0, 10)) : 'Nothing is shared.') + '</span></div></details>';
}

export function recordsHtml(d) {
  const p = d.project;
  const size = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n > 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' B');
  const fold = (title, body) => '<details class="card"><summary>' + title + '</summary>' + body + '</details>';
  const items = (list, fmt, empty) => list.map(fmt).join('') || '<p class="msg">' + empty + '</p>';
  const owner = d.continuation !== undefined;
  return fold('Files (' + d.files.length + ')', '<p class="msg">'
    + 'Served to you: ' + esc(d.served) + ' · cap ' + Math.round(p.disclosure_cap * 100) + '% of the manifest</p><div class="scroll">'
    + items(d.files, (f) => '<button type="button" class="filebtn" data-file="' + esc(f.path) + '"><span class="chip">' + esc(f.tier) + '</span><span class="mono">' + esc(f.path) + '</span><span class="mono">' + size(f.size) + '</span></button>', 'No file list yet - enroll the project to index it.')
    + '</div><div id="pview" hidden><div class="row"><span id="pvmeta" class="mono" role="status"></span></div><pre id="pvtext"></pre></div>')
    + fold('Tasks and threads', items(d.tasks, (t) => '<div class="item"><span class="grow">' + esc(t.name) + '</span><span class="chip">' + esc(t.status) + '</span></div>', 'No tasks.')
      + items(d.threads, (t) => '<div class="item"><span class="mono grow">' + esc(t.thread_id) + '</span><span>' + esc(t.harness) + '</span><span class="chip">' + esc(t.state) + '</span></div>', 'No threads.'))
    + fold('Details and access', [
      ['Access level', p.required_clearance], ['Lifecycle', p.lifecycle], ['Who is working', p.checked_out_by || 'Nobody'],
      ['Original backlog', (p.next_steps || []).join(' · ')],
      ['Check-in note', p.last_checkpoint ? (p.last_checkpoint.by || 'imported') + ' · ' + p.last_checkpoint.at.slice(0, 16).replace('T', ' ') + 'Z · ' + p.last_checkpoint.note : owner ? 'No check-in note yet' : ''],
      ['Folder', p.canonical_root],
    ].filter(([, v]) => v).map(([k, v]) => '<div class="item"><b>' + k + '</b><span class="grow pre">' + esc(v) + '</span></div>').join(''))
    + (owner ? teamPanel(p.operator_brief) : '')
    + fold('Activity', items(d.activity, (e) => '<div class="item"><span class="mono">' + esc(e.ts.slice(5, 16).replace('T', ' ')) + 'Z</span><span class="grow" title="' + esc(e.action) + '"><b>' + esc(e.actor) + '</b> ' + esc(actionLabel(e.action)) + '</span></div>', 'Nothing yet.'))
    + (d.is_admin && d.can_brief ? deliveryPanel() : '');
}

export function projectHtml(pid, d) {
  const p = d.project;
  const name = p.name || humanize(pid);
  const next = (p.next_steps || [])[0];
  const owner = d.continuation !== undefined;
  const shared = !owner && p.operator_brief;
  return '<div class="crumb"><button type="button" class="link" data-page="projects">Projects</button><span>/</span><span>' + esc(name) + '</span></div>'
    + '<header class="pagehead"><div><h1 class="page-title" tabindex="-1">' + esc(name) + '</h1><p class="mono">' + esc(pid) + (p.example ? ' <span class="chip">Example</span>' : '') + '</p>'
    + (p.description ? '<p class="lead">' + esc(p.description) + '</p>' : '') + (p.status_line ? '<p class="lead">' + esc(p.status_line) + '</p>' : '') + '</div>'
    + '<div class="actions">' + (p.checked_out_by ? '<span class="chip warn">Checked out by ' + esc(p.checked_out_by) + '</span>' : '')
    + (isOwner() ? '<button type="button" class="btn small" id="prename" aria-controls="renamebox">Rename</button>' : '')
    + (d.can_checkout && p.require_2fa ? '<span class="codebox"><label for="pco-code">Authentication or recovery code</label><input id="pco-code" type="password" autocomplete="one-time-code"></span>' : '')
    + (d.can_checkout ? '<button type="button" class="btn small" id="pco">Check out</button>' : '')
    + (d.can_checkin ? '<button type="button" class="btn small" id="pci" aria-controls="cibox">Check in</button>' : '') + '</div></header>'
    + '<p id="pmsg" class="msg warn" role="status"></p><div id="cislot"></div>'
    + (isOwner() ? '<form id="renamebox" class="card" hidden><label for="pname">Display name</label><input id="pname" maxlength="100" value="' + esc(name) + '">'
      + '<div class="row"><button type="submit" class="btn dark">Save name</button><span class="msg">The project ID does not change.</span></div></form>' : '')
    + (p.example ? '<div class="notice plain"><div><b>This is a sample, not customer work.</b> Open Traveler history: the first decision, to use the ticket ID alone, was replaced when a second printer reused a number. An agent that only read the code would not know why.'
      + (isOwner() ? '<div class="row"><button type="button" class="btn small" id="hidesample">Hide sample</button></div>' : '') + '</div></div>' : '')
    + (d.folder_available === false ? '<div class="notice bad" role="alert"><div>The project folder is unavailable on this computer.</div></div>' : '<div id="filecheck">' + (d.verify?.pending ? fileProgress() : verifyNotice(d.verify)) + '</div>')
    + '<div id="project-summary">' + progressSummary(projectList().find((item) => item.project_id === pid), STATUS.queues) + '</div>'
    + (shared ? '<div class="card sheet"><p class="eyebrow">Instruction from the owner</p><p class="nextstep pre">' + esc(shared.text) + '</p><p class="msg">Shared ' + esc(String(shared.at).slice(0, 10)) + '. No other working context is shared with you.</p></div>' : '')
    + (d.continuation ? '<div id="contslot"></div>'
      : '<div class="card sheet"><p class="eyebrow">Next step</p><p class="nextstep">' + esc(next || 'No next step recorded.') + '</p></div>')
    + (owner && d.folder_available !== false ? intakePanel('existing') : '')
    + stepsHtml(d) + recordsHtml(d);
}

export function openErrorText(res) {
  if (res && res.timeout) return 'Opening this project timed out. Try again or return to Projects.';
  if (res && res.status === 401) return 'Your session has expired. Sign in again to open this project.';
  if (res && res.status === 403) return 'You do not have access to this project.';
  if (res && res.status === 404) return 'This project could not be found.';
  if (res && res.invalid) return 'The server returned an unexpected response while opening this project.';
  if (res && res.status === 0) return 'Could not reach the local server.';
  return 'This project could not be opened.';
}

export function projectErrorHtml(pid, message) {
  return '<div class="crumb"><button type="button" class="link" data-page="projects">Projects</button><span>/</span><span>' + esc(humanize(pid)) + '</span></div>'
    + '<header class="pagehead"><div><h1 class="page-title" tabindex="-1">Could not open project</h1><p class="mono">' + esc(pid) + '</p></div></header>'
    + '<div class="notice bad" role="alert"><div>' + esc(message) + '</div></div>'
    + '<div class="row"><button type="button" class="btn" data-page="projects">Projects</button>'
    + '<button type="button" class="btn dark" data-open="' + esc(pid) + '">Retry</button></div>';
}

export async function openProject(pid) {
  stopFileCheck();
  const seq = ++NAVSEQ;
  const root = $('root');
  startOpenStatus(seq);
  const res = await request('/api/project?view=summary&id=' + encodeURIComponent(pid), { timeout: 15000 });
  if (seq !== NAVSEQ) return;
  clearOpenStatus();
  const d = res.data;
  const validPayload = !!d && typeof d === 'object' && !Array.isArray(d) && !d.error
    && !!d.project && typeof d.project === 'object' && !Array.isArray(d.project)
    && d.project.project_id === pid
    && Array.isArray(d.files) && Array.isArray(d.tasks)
    && Array.isArray(d.threads) && Array.isArray(d.activity);
  let html = null;
  let invalidRender = false;
  if (res.status > 0 && res.status < 400 && !res.timeout && !res.invalid && validPayload) {
    try { html = projectHtml(pid, d); } catch { invalidRender = true; }
  }
  const failed = !html;
  const hadFocus = root.contains(document.activeElement);
  // Unsaved drafts survive re-rendering and visits to other pages, except denied access.
  if (root.dataset.pid && root.dataset.openState !== 'error'
    && !(root.dataset.pid === pid && (res.status === 401 || res.status === 403))) {
    KEPT.set(root.dataset.pid, {
      cont: root.querySelector('#cont'),
      brief: root.querySelector('#briefbox [data-dirty]') ? root.querySelector('#briefbox') : null,
      checkin: root.querySelector('#cibox [data-dirty]') ? root.querySelector('#cibox') : null,
      delivery: root.querySelector('#delivery [data-dirty]') ? root.querySelector('#delivery') : null,
      file: root.querySelector('#pview [data-dirty]') ? root.querySelector('#pview') : null,
      team: root.querySelector('#teambrief [data-dirty]') ? root.querySelector('#teambrief') : null,
      intake: root.querySelector('#intake-existing[data-used]'),
    });
  }
  if (failed) {
    if (res.status === 401 || res.status === 403) KEPT.delete(pid);
    const errRes = (invalidRender || (!res.timeout && !res.invalid && res.status > 0 && res.status < 400 && !validPayload))
      ? { ...res, invalid: true }
      : res;
    root.dataset.pid = pid;
    root.dataset.openState = 'error';
    root.innerHTML = projectErrorHtml(pid, openErrorText(errRes));
    go('project');
    if (hadFocus) root.querySelector('.page-title')?.focus({ preventScroll: true });
    return;
  }
  const keep = KEPT.get(pid) || {};
  const unfolded = root.dataset.pid === pid && root.dataset.openState !== 'error'
    ? [...root.querySelectorAll(':scope > details')].map((x) => x.open) : [];
  root.dataset.pid = pid;
  delete root.dataset.openState;
  root.innerHTML = html;
  go('project');
  if (d.continuation) {
    const slot = $('contslot');
    if (keep.cont && !d.continuation.error) { slot.replaceWith(keep.cont); refreshContinuity(pid); }
    else { slot.outerHTML = continuityPanel(d.continuation); wireContinuity(pid, d.continuation); }
  }
  if (keep.delivery && $('delivery')) $('delivery').replaceWith(keep.delivery);
  if (keep.file) $('pview').replaceWith(keep.file);
  if (keep.team && $('teambrief')) $('teambrief').replaceWith(keep.team);
  if (keep.intake && $('intake-existing')) $('intake-existing').replaceWith(keep.intake);
  root.querySelectorAll(':scope > details').forEach((x, i) => { if (unfolded[i]) x.open = true; });
  wireProject(pid, d, keep);
  if (d.verify?.pending && $('filecheck')) void checkFiles(pid, seq);
  if (hadFocus && !root.contains(document.activeElement)) root.querySelector('.page-title')?.focus({ preventScroll: true });
}

export function wireProject(pid, d, keep) {
  const root = $('root');
  const seq = NAVSEQ;
  const here = () => PAGE === 'project' && root.dataset.pid === pid;
  const say = (text) => { if (here() && $('pmsg')) $('pmsg').textContent = text || ''; };
  wireIntake('existing', pid);
  const done = async (r, ok, failed) => {
    if (!ok) { say(r.error || failed); return false; }
    await load(true);
    // A navigation made meanwhile wins over this refresh.
    if (here() && NAVSEQ === seq) await openProject(pid);
    say(r.continuity_warning || r.warning);
    return true;
  };
  wireDelivery(pid);
  if ($('pco')) $('pco').onclick = async () => {
    const field = $('pco-code');
    const code = (field && field.value.trim()) || undefined;
    if (field) { field.value = ''; field.removeAttribute('data-dirty'); }
    const r = await api('/api/checkout', { project_id: pid, second_factor: code });
    done(r, r.checkout_token, 'Check out was refused.');
  };
  if ($('pco-code')) $('pco-code').onkeydown = (e) => { if (e.key === 'Enter') $('pco').click(); };
  if ($('prename')) {
    const box = $('renamebox');
    $('prename').onclick = () => { box.hidden = !box.hidden; if (!box.hidden) $('pname').focus(); };
    box.onsubmit = async (e) => {
      e.preventDefault();
      const r = await api('/api/admin/project-name', { project_id: pid, name: $('pname').value });
      if (r.ok) clean(box);
      if (await done(r, r.ok, 'The name could not be saved.') && here()) $('prename').focus();
    };
  }
  if ($('hidesample')) $('hidesample').onclick = async () => {
    const r = await api('/api/admin/example', { action: 'hide' });
    if (!r.ok) { say(r.error || 'The sample could not be hidden.'); return; }
    await load(true);
    if (here()) go('home');
  };
  if ($('teambrief')) {
    const panel = $('teambrief');
    const msg = panel.querySelector('#opmsg');
    const share = async (text) => {
      const r = await api('/api/admin/operator-brief', { project_id: pid, text });
      if (!r.ok) { msg.textContent = r.error || 'The instruction could not be saved.'; return; }
      panel.querySelector('#optext').value = text.trim();
      clean(panel);
      msg.textContent = text.trim() ? 'Shared with assigned operators.' : 'Revoked. Nothing is shared.';
    };
    panel.querySelector('#opsave').onclick = () => share(panel.querySelector('#optext').value);
    panel.querySelector('#oprevoke').onclick = () => share('');
  }
  if ($('pci')) {
    let box = keep.checkin;
    if (box) { $('cislot').replaceWith(box); box.hidden = false; }
    else {
      $('cislot').outerHTML = '<form id="cibox" class="card" hidden><label for="cinote">Check-in note (optional): where does this leave the project?</label><textarea id="cinote" rows="2" maxlength="500"></textarea>'
        + '<div class="row"><button type="submit" class="btn dark">Check in</button></div></form>';
      box = $('cibox');
    }
    $('pci').onclick = () => { box.hidden = !box.hidden; if (!box.hidden) $('cinote').focus(); };
    box.onsubmit = async (e) => {
      e.preventDefault();
      const r = await api('/api/checkin', { project_id: pid, note: box.querySelector('#cinote').value.trim() || null });
      if (r.checked_in) clean(box);
      done(r, r.checked_in, 'Check in was refused.');
    };
  }
  root.querySelectorAll('[data-file]').forEach((b) => { b.onclick = () => viewFile(pid, b.dataset.file, d.can_edit); });
  root.querySelectorAll('[data-step]').forEach((box) => {
    box.onchange = async () => {
      box.removeAttribute('data-dirty');
      box.disabled = true;
      const r = await api('/api/deliverable', { project_id: pid, deliverable_id: box.dataset.step, done: box.checked });
      if (!r.id) { box.checked = !box.checked; box.disabled = false; }
      if (await done(r, r.id, 'The step could not be updated.') && here()) $('step-' + r.id)?.focus();
    };
  });
  if (!$('pedit')) return;
  if (keep.brief) $('briefslot').replaceWith(keep.brief);
  else $('briefslot').outerHTML = briefForm(d.project);
  const form = $('briefbox');
  wireStepRows(form);
  $('pedit').onclick = () => { form.hidden = !form.hidden; if (!form.hidden) form.querySelector('#bfd').focus(); };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const button = form.querySelector('[type=submit]');
    button.disabled = true;
    const r = await api('/api/admin/brief', { project_id: pid, ...briefPayload(form, d.project) });
    button.disabled = false;
    if (!r.ok) { form.querySelector('#bfmsg').textContent = r.error || 'The brief could not be saved.'; return; }
    clean(form);
    const y = window.scrollY;
    await done(r, true);
    if (!here()) return;
    window.scrollTo(0, y);
    $('pedit')?.focus({ preventScroll: true });
  };
}

export async function viewFile(pid, path, canEdit, discard) {
  const panel = $('pview');
  if (!panel) return;
  const meta = panel.querySelector('#pvmeta');
  if (!discard && panel.querySelector('[data-dirty]')) {
    if (panel.dataset.path === path) return;
    meta.textContent = 'You have unsaved changes to ' + panel.dataset.path + '. ';
    const keep = () => { meta.textContent = panel.dataset.path; panel.querySelector('#pvtext').focus(); };
    for (const [label, act] of [['Discard and open', () => viewFile(pid, path, canEdit, true)], ['Keep editing', keep]]) {
      const choice = document.createElement('button');
      choice.type = 'button';
      choice.className = 'btn small';
      choice.textContent = label;
      choice.onclick = act;
      meta.append(choice, ' ');
    }
    return;
  }
  const seq = panel.seq = (panel.seq || 0) + 1;
  const { data: d } = await request('/api/file?project=' + encodeURIComponent(pid) + '&path=' + encodeURIComponent(path));
  if (panel.seq !== seq || !panel.isConnected) return;
  panel.hidden = false;
  panel.dataset.path = path;
  panel.querySelector('#pvedit')?.remove();
  const pre = document.createElement('pre');
  pre.id = 'pvtext';
  panel.querySelector('#pvtext').replaceWith(pre);
  if (d.error) { meta.textContent = 'Denied: ' + d.error; return; }
  meta.textContent = d.path + ' · ' + d.tier + ' · ' + d.size + ' B · sha256 ' + d.sha256.slice(0, 16) + '… · recorded in your disclosure ledger' + (d.truncated ? ' · truncated' : '');
  pre.textContent = d.text;
  if (!canEdit || d.truncated) return;
  const b = document.createElement('button');
  b.type = 'button';
  b.id = 'pvedit';
  b.className = 'btn small';
  b.textContent = 'Edit';
  b.onclick = () => {
    const area = document.createElement('textarea');
    area.id = 'pvtext';
    area.setAttribute('aria-label', 'File contents');
    area.value = d.text;
    panel.querySelector('#pvtext').replaceWith(area);
    b.textContent = 'Save file';
    b.onclick = async () => {
      const sent = area.value;
      b.disabled = true;
      const w = await api('/api/file-write', { project: pid, path, text: sent });
      b.disabled = false;
      if (panel.seq !== seq || !panel.contains(area)) return;
      if (!w.ok) { meta.textContent = 'Denied: ' + (w.error || 'write failed'); return; }
      if (area.value !== sent) { meta.textContent = 'Saved. Newer edits are still unsaved.'; return; }
      clean(panel);
      if (panel.isConnected && $('root').dataset.pid === pid) viewFile(pid, path, canEdit, true);
    };
  };
  meta.after(b);
}

export const PROJECT_CLIENT = [
  needsText, stopFileCheck, fileProgress, checkFiles, verifyNotice, actionLabel, stepEditor, newStepId, briefPayload, wireStepRows, stepsHtml, teamPanel, briefForm, recordsHtml, projectHtml, openErrorText, projectErrorHtml, openProject, wireProject, viewFile,
].map(String).join('\n');
