/* global $, api, STATUS, load */
export const SECURITY_HTML = `<section id="view-security" class="view" hidden>
<header class="pagehead"><div><p class="eyebrow">Your account</p><h1 class="page-title" tabindex="-1">Security</h1></div></header>
<div class="card security-card" data-nodirty><h2>Authenticator app</h2>
<p>Use a six-digit code for sign-in and to confirm working Traveler creation and every confirmed import in this dashboard. Other export tools and the CLI have separate policies. Wait for a new code after each use. This does not replace checking a sender's fingerprint.</p>
<p id="factor-state"></p>
<form id="factor-start"><label for="factor-password">Current password</label><input id="factor-password" required type="password" autocomplete="current-password"><div class="row"><button class="btn dark">Set up authenticator</button></div></form>
<form id="factor-check" hidden><p>Scan the code with your authenticator, or enter the setup key manually. Confirm within five minutes or start over. Keep this key private.</p>
<svg id="factor-qr" role="img" aria-label="Authenticator QR code. The equivalent setup key follows." width="224" height="224" style="background:white;max-width:100%;forced-color-adjust:none" shape-rendering="crispEdges"><path fill="black"></path></svg>
<label for="factor-key">Setup key</label><input id="factor-key" readonly autocomplete="off">
<label for="factor-code">Six-digit code</label><input id="factor-code" inputmode="numeric" autocomplete="one-time-code" required pattern="[0-9]{6}">
<div class="row"><button class="btn dark">Verify and enable</button><button class="btn" type="button" id="factor-cancel">Cancel</button></div></form>
<div id="factor-saved" hidden><label for="factor-backups">One-use recovery codes. Save offline now. They will not be shown again.</label><textarea id="factor-backups" rows="8" readonly></textarea><button class="btn" type="button" id="factor-done">I saved my codes</button></div>
<p class="msg" role="status" id="factor-msg"></p></div>
<section class="card security-card" aria-labelledby="usage-title"><h2 id="usage-title">Optional usage reporting</h2>
<p>Off by default. Sharing a project never turns reporting on. CLI and MCP settings apply to all projects under the computer account running Quittary. Only a sole human owner can generate dashboard reports. Multi-user dashboards never report.</p>
<details><summary>See exactly what leaves this computer</summary>
<p>With ongoing permission, each checkpoint save, working Traveler creation or restore, successful MCP resume or different-next-action warning can send one empty POST. No project details or identifiers. Cloudflare processes IP address, time and headers.</p>
<p>In the local terminal, run <code>qtr analytics status</code> to see the current setting, exact destinations, headers and latest ongoing results. Only a 204 confirms acceptance. Use <code>qtr analytics off</code> to stop and clear local results. This cannot recall requests already started.</p>
<p>Optional: <code>qtr analytics on</code> previews ongoing reporting before confirmation. <code>qtr analytics once</code> offers a single MCP resume report for up to 24 hours. Skipping both changes nothing about your work.</p></details></section>
<form id="policy-form" class="card security-card" data-nodirty hidden><h2>Organization tool approvals</h2>
<p id="policy-state"></p><p>Independent review requires a different owner or master. Individual mode lets only the sole human owner explicitly approve their own declarations using a fresh authenticator code. It does not change who can use a tool.</p>
<label for="policy-code">Fresh authenticator code</label><input id="policy-code" required inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}">
<div class="row"><button class="btn dark" id="policy-save"></button></div><p id="policy-msg" role="status" class="msg"></p></form></section>`;

function renderSecurity() {
  const s = STATUS.security;
  $('factor-state').textContent = s.enrolled ? 'Two-factor sign-in is on.' : 'Two-factor sign-in is off.';
  $('factor-start').hidden = s.enrolled || !$('factor-check').hidden;
  $('policy-form').hidden = !s.owner;
  $('policy-state').textContent = !s.eligible ? 'Independent review required: another privileged account exists.' : s.mode === 'individual' ? 'Individual mode selected.' : 'Independent review selected.';
  $('policy-save').textContent = s.mode === 'individual' ? 'Require independent review' : 'Enable individual approval';
  $('policy-save').disabled = $('policy-code').disabled = !s.enrolled || (!s.eligible && s.mode !== 'individual');
  if (!s.enrolled) $('policy-state').textContent += ' Set up an authenticator first.';
}

function clearSecurity() {
  for (const id of ['factor-key','factor-code','factor-password','factor-backups','policy-code']) $(id).value = '';
  $('factor-qr').querySelector('path').removeAttribute('d');
  $('factor-check').hidden = $('factor-saved').hidden = true;
  $('factor-msg').textContent = $('policy-msg').textContent = '';
}

function wireSecurity() {
  let generation = 0;
  let expiry;
  const panel = $('view-security');
  panel.canLeave = () => {
    if (panel.verifying) {
      $('factor-msg').textContent = 'Finishing setup. Please wait for your recovery codes.';
      return false;
    }
    return $('factor-saved').hidden || window.confirm('Leaving will hide the recovery codes permanently. Have you saved them?');
  };
  window.addEventListener('beforeunload', (event) => {
    if (sessionStorage.getItem('QTR_tok') && (panel.verifying || !$('factor-saved').hidden)) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
  const send = (data) => api('/api/admin/security', data);
  function cancel() {
    generation++;
    clearTimeout(expiry);
    if (!$('factor-check').hidden) void send({ action: 'cancel' });
    clearSecurity();
    if (STATUS) renderSecurity();
  }
  $('view-security').cancelSetup = cancel;
  $('factor-cancel').onclick = () => { cancel(); $('factor-password').focus(); };
  $('factor-done').onclick = () => { clearSecurity(); $('factor-msg').textContent = 'Recovery codes hidden.'; };
  for (const [id, action] of [['factor-start','begin'], ['factor-check','verify'], ['policy-form','mode']]) {
    const form = $(id);
    form.onsubmit = async (e) => {
      e.preventDefault();
      const button = form.querySelector('button');
      if (button.disabled) return;
      const msg = $(action === 'mode' ? 'policy-msg' : 'factor-msg');
      const data = { action };
      if (action === 'begin') data.password = $('factor-password').value;
      else if (action === 'verify') data.code = $('factor-code').value.trim();
      else {
        data.mode = STATUS.security.mode === 'individual' ? 'independent' : 'individual';
        if (!window.confirm('Change tool approval policy to ' + data.mode + '? No pending tool will be activated.')) return;
        data.confirm = true;
        data.code = $('policy-code').value.trim();
      }
      const seq = generation;
      button.disabled = true;
      if (action === 'verify') panel.verifying = $('factor-cancel').disabled = true;
      msg.textContent = 'Checking...';
      for (const input of form.querySelectorAll('input:not([readonly])')) input.value = '';
      const result = await send(data);
      button.disabled = false;
      if (action === 'verify') panel.verifying = $('factor-cancel').disabled = false;
      if (seq !== generation) return;
      msg.textContent = result.error || '';
      if (result.error) return;
      if (result.secret) {
        const qr = $('factor-qr');
        qr.setAttribute('viewBox', '0 0 ' + result.qr.size + ' ' + result.qr.size);
        qr.querySelector('path').setAttribute('d', result.qr.path);
        $('factor-key').value = result.secret;
        $('factor-start').hidden = true;
        $('factor-check').hidden = false;
        $('factor-code').focus();
        expiry = setTimeout(() => { if (panel.verifying) return; cancel(); $('factor-msg').textContent = 'Setup expired. You can start again.'; }, 300000);
      } else {
        if (result.recovery) {
          clearTimeout(expiry);
          clearSecurity();
          $('factor-backups').value = result.recovery.join('\n');
          $('factor-saved').hidden = false;
          $('factor-backups').focus();
        }
        msg.textContent = result.recovery ? 'Authenticator enabled. Save your codes.' : 'Approval policy updated.';
        await load(true);
      }
    };
  }
}
export const SECURITY_CLIENT = [renderSecurity, clearSecurity, wireSecurity].map(String).join('\n');
