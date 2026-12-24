// qtr-dash-intake.mjs - "Read project with an agent" panel. Browser functions
// are inlined into the dashboard by source (page globals: $, esc, api,
// copyText, TOK).

/* global $, esc, api, copyText, TOK */

export function intakePanel(kind) {
  return `<details class="card intake" id="intake-${kind}"><summary>Read project with an agent</summary>
<p class="msg">No need to write a brief first. Quittary gathers a few project documents, an agent drafts the objective and route, and you decide what to keep. Nothing is read until you press Preview sources, and nothing is sent by itself.</p>
<label for="in-${kind}-extra">Excerpt from an earlier discussion (optional)</label><textarea id="in-${kind}-extra" data-in="extra" rows="3" maxlength="6000"></textarea>
<div class="row"><button type="button" class="btn" data-in="preview">Preview sources</button><span data-in="msg" class="msg" role="status"></span></div>
<div data-in="found"></div><div data-in="result"></div></details>`;
}

export function intakeFoundHtml(kind, p) {
  return '<p><b>' + p.sources.length + ' source(s)</b></p><ul>' + p.sources.map((s) => '<li>' + esc(s.name) + (s.truncated ? ' <span class="chip">truncated</span>' : '') + '</li>').join('') + '</ul>'
    + '<p class="msg">' + esc(p.omitted) + ' detected file(s) left out (unsafe, sensitive or over the limit).</p>'
    + '<div class="notice"><div>Excerpts can contain sensitive information. Read the full text below before you give it to any agent or service.</div></div>'
    + '<details><summary>Full text to be sent</summary><label for="in-' + kind + '-packet">Instructions and excerpts</label><textarea id="in-' + kind + '-packet" data-in="packet" rows="10" readonly data-nodirty></textarea></details>'
    + (p.local_model
      ? '<div class="row"><button type="button" class="btn dark" data-in="ask">Ask local model (' + esc(p.local_model) + ')</button></div><p class="msg">The local service may forward this data to others. Check how it is configured.</p>'
      : '<p class="msg">To ask a local model, set QUITTARY_PLAN_BACKEND (a 127.0.0.1 address) and QUITTARY_PLAN_MODEL, then restart the dashboard.</p>')
    + '<div class="row"><button type="button" class="btn" data-in="copy">Copy for my agent</button></div><textarea data-in="fallback" rows="6" readonly hidden data-nodirty aria-label="Text to copy"></textarea>'
    + '<label for="in-' + kind + '-reply">Paste agent reply</label><textarea id="in-' + kind + '-reply" data-in="reply" rows="6"></textarea>'
    + '<div class="row"><button type="button" class="btn" data-in="review">Review draft</button></div>';
}

export function intakeDraftHtml(d) {
  const items = (label, values) => (values.length ? '<p><b>' + label + '</b></p><ul>' + values.map((v) => '<li class="pre">' + esc(v) + '</li>').join('') + '</ul>' : '');
  const line = (label, value) => '<p class="pre"><b>' + label + '</b> ' + esc(value) + '</p>';
  return '<div class="notice plain"><div><b>Draft only - nothing signed, saved or assigned</b></div></div>'
    + line('Objective', d.objective) + line('Status', d.status) + items('Constraints', d.constraints)
    + items('Scope questions', d.questions) + line('Sources', d.sources.join(', '))
    + '<p><b>Proposed route</b></p><ol class="history">' + d.deliverables.map((s) => '<li><p class="pre"><b>' + esc(s.name) + '</b> <span class="mono">' + esc(s.id) + '</span>'
      + (s.requires.human_input ? ' <span class="chip warn">Needs a person</span>' : '') + '</p>'
      + line('Who', s.who) + line('Where', s.where) + line('Done when', s.acceptance)
      + line('Complexity', s.requires.complexity || 'unknown') + items('Skills', s.requires.skills || [])
      + items('Tools', s.requires.tools) + items('Decisions', s.requires.decisions) + items('Questions', s.requires.questions.map((q) => q.text))
      + items('Depends on', s.requires.depends_on.map((x) => x.id + ' (' + x.strength + ')'))
      + line('Sources', s.sources.join(', ')) + '</li>').join('') + '</ol>'
    + '<div class="row"><button type="button" class="btn" data-in="download">Download draft JSON</button><button type="button" class="btn" data-in="use">Use objective</button></div>';
}

export function wireIntake(kind, pid) {
  const panel = document.getElementById('intake-' + kind);
  if (!panel || panel.intakeReset) return;
  const el = (name) => panel.querySelector('[data-in="' + name + '"]');
  const say = (text) => { el('msg').textContent = text; };
  let packet = null;
  let draft = null;
  let turn = 0;
  const target = () => {
    const extra = el('extra').value;
    return { ...(kind === 'new' ? { path: $('a-path').value.trim() } : { project_id: pid }), ...(extra.trim() ? { extra } : {}) };
  };
  const reset = () => {
    turn++;
    packet = draft = null;
    el('found').textContent = '';
    el('result').textContent = '';
    say('');
  };
  // Leaving a folder also drops its private excerpt and any objective filled from it.
  panel.intakeReset = () => {
    if (kind === 'new' && panel.filledGoal && $('a-goal').value === panel.filledGoal) $('a-goal').value = '';
    panel.filledGoal = null;
    reset();
    el('extra').value = '';
  };
  el('extra').addEventListener('input', reset);
  if (kind === 'new') $('a-path').addEventListener('input', panel.intakeReset);

  // A reply that arrives after the folder, excerpt or session changed is dropped.
  const call = async (button, body, waiting) => {
    const mine = ++turn;
    const sent = JSON.stringify(target());
    const token = TOK;
    button.disabled = true;
    say(waiting);
    const r = await api('/api/admin/intake', { ...JSON.parse(sent), ...body });
    button.disabled = false;
    if (mine !== turn || sent !== JSON.stringify(target()) || token !== TOK) return null;
    say(r.error || '');
    return r.error ? null : r;
  };
  const show = (r) => {
    if (!r) return;
    if (!r.draft) { say('No draft came back.'); return; }
    draft = r.draft;
    el('result').innerHTML = intakeDraftHtml(draft);
  };
  const clear = () => { draft = null; el('result').textContent = ''; };

  const useObjective = () => {
    const field = kind === 'new' ? $('a-goal') : document.getElementById('cobj');
    if (!field) { say('There is no objective field on this page.'); return; }
    if (draft.objective.trim().toLowerCase() === 'unknown') { say('The draft has no objective to use.'); return; }
    if (field.value.trim()) { say('The objective already has text - nothing was changed.'); return; }
    field.value = draft.objective;
    if (kind === 'new') panel.filledGoal = field.value;
    field.setAttribute('data-dirty', '');
    for (let box = field.closest('details'); box; box = box.parentElement.closest('details')) box.open = true;
    field.focus();
    say('Objective filled in. Nothing is saved until you save it.');
  };

  panel.addEventListener('input', (e) => {
    if (e.target.dataset.in === 'reply') { turn++; clear(); say(''); }
  });
  panel.addEventListener('click', async (e) => {
    const button = e.target.closest('button[data-in]');
    if (!button) return;
    const action = button.dataset.in;
    if (action === 'preview') {
      reset();
      if (kind === 'new' && !$('a-path').value.trim()) { say('Enter the folder path first.'); return; }
      panel.setAttribute('data-used', '');
      const r = await call(button, { action }, 'Reading the project documents...');
      if (!r) return;
      if (!r.sources) { say('No preview came back.'); return; }
      packet = r;
      el('found').innerHTML = intakeFoundHtml(kind, r);
      el('packet').value = r.message;
    } else if (action === 'copy' && packet) {
      copyText(packet.message, el('msg'), el('fallback'));
    } else if (action === 'ask' && packet) {
      clear();
      show(await call(button, { action, fingerprint: packet.fingerprint }, 'Waiting for the local model...'));
    } else if (action === 'review' && packet) {
      clear();
      show(await call(button, { action: 'review', fingerprint: packet.fingerprint, reply: el('reply').value }, 'Checking the reply...'));
    } else if (action === 'download' && draft) {
      const link = document.createElement('a');
      link.download = 'intake-draft.json';
      link.href = URL.createObjectURL(new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' }));
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } else if (action === 'use' && draft) {
      useObjective();
    }
  });
}

export const INTAKE_CLIENT = [intakePanel, intakeFoundHtml, intakeDraftHtml, wireIntake].map(String).join('\n');
