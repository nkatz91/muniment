// A hosted client delivery. The preview is unverified; individual files are
// released only after this browser checks the signature and every checksum
// against the signer fingerprint the recipient confirmed with the sender.
const FORMATS = ['quittary-bundle/1.0', 'muniment-bundle/1.0'];
const id = new URLSearchParams(location.search).get('id') || '';
const byId = (name) => document.getElementById(name);
const status = byId('pickup-status');
const utf8 = new TextEncoder();

// Exactly the canonical form dist/qtr-receive.mjs signs and checks.
function canonicalize(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonicalize).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonicalize(v[k])).join(',') + '}';
}

const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (data) => hex(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? utf8.encode(data) : data));
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const fromHex = (text) => {
  if (typeof text !== 'string' || !/^(?:[0-9a-f]{2})+$/i.test(text)) throw new Error('the signature is malformed');
  return Uint8Array.from(text.match(/../g), (pair) => parseInt(pair, 16));
};

function say(text, kind = '') {
  status.textContent = text;
  status.className = `status ${kind}`;
}

function need(condition, message) {
  if (!condition) throw new Error(message);
}

async function load(query) {
  const res = await fetch(`/api/shipment?id=${encodeURIComponent(id)}${query}`, { cache: 'no-store' });
  need(res.ok, res.status === 404 ? 'This delivery was not found. Links expire after 90 days.' : 'The delivery could not be loaded. Try again later.');
  return res.json();
}

async function verifyBundle(bundle, meta, fingerprint) {
  need(FORMATS.includes(bundle.format), 'unsupported bundle format');
  const { sections, checksums, signer } = bundle;
  need(sections && checksums && signer, 'the bundle is incomplete');
  const names = Object.keys(sections).sort();
  need(JSON.stringify(names) === JSON.stringify(Object.keys(checksums).sort()), 'sections and checksums do not match');
  for (const name of names) need(await sha256(canonicalize(sections[name])) === checksums[name], `section '${name}' was altered`);
  need(signer.public_pem === meta.signer.public_pem, 'the signer differs from the preview');
  const keyId = (await sha256(signer.public_pem)).slice(0, 16);
  need(keyId === fingerprint && signer.key_id === fingerprint, 'the signer does not match the confirmed fingerprint');
  const der = fromBase64(signer.public_pem.replace(/-----[^-]+-----|\s/g, ''));
  const key = await crypto.subtle.importKey('spki', der, { name: 'Ed25519' }, false, ['verify']);
  const signed = canonicalize({
    format: bundle.format, checksums, exported_at: bundle.exported_at, project_id: bundle.project_id, signer,
  });
  need(await crypto.subtle.verify({ name: 'Ed25519' }, key, fromHex(bundle.signature), utf8.encode(signed)), 'the signature is not valid');

  const { grant, continuity, contents, files } = sections;
  need(grant && continuity === undefined, 'this is not a client delivery');
  const { signature, ...unsigned } = grant;
  need(await crypto.subtle.verify({ name: 'Ed25519' }, key, fromHex(signature), utf8.encode(canonicalize(unsigned))), 'the license grant is not valid');
  need(grant.project_id === bundle.project_id, 'the license is for a different project');
  need(!grant.expires_at || Date.parse(grant.expires_at) > Date.now(), 'the license has expired');
  need(contents && !contents.alg && Object.keys(contents).length, 'there are no readable files in this delivery');

  // What was shown and confirmed must be what was signed.
  const listing = (entries) => JSON.stringify(entries.map((f) => [f.path, f.sha256, f.size]).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  const terms = (g) => JSON.stringify([g.serial, g.licensee, g.rights, g.expires_at ?? null]);
  need(bundle.project_id === meta.project_id && bundle.exported_at === meta.exported_at
    && terms({ ...grant, licensee: grant.licensee?.id }) === terms(meta.grant || {})
    && listing(Object.entries(files?.files || {}).map(([path, f]) => ({ path, sha256: f.sha256, size: f.size }))) === listing(meta.files),
  'the delivery differs from the preview you confirmed');

  const ready = [];
  for (const [path, entry] of Object.entries(contents)) {
    const listed = files?.files?.[path];
    need(listed && listed.sha256 === entry.sha256, `'${path}' is not in the signed file list`);
    const bytes = fromBase64(entry.b64);
    need(await sha256(bytes) === entry.sha256, `'${path}' does not match its checksum`);
    ready.push({ path, bytes });
  }
  return ready;
}

function save(bytes, name, type = 'application/octet-stream') {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([bytes], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 4000);
}

function row(label, value) {
  const item = document.createElement('li');
  const name = document.createElement('span');
  const text = document.createElement('span');
  name.textContent = label;
  text.textContent = value;
  item.append(name, text);
  return item;
}

async function main() {
  need(/^shp_[0-9a-f]{32}$/i.test(id), 'This link is missing or has a malformed delivery ID.');
  const meta = await load('&meta=1');
  need(typeof meta?.signer?.public_pem === 'string' && Array.isArray(meta.files), 'The delivery preview is not valid.');
  const fingerprint = (await sha256(meta.signer.public_pem)).slice(0, 16);
  const grant = meta.grant || {};
  const sealed = !!meta.sealed;
  const readable = !sealed && meta.has_contents === true;

  byId('fingerprint').textContent = fingerprint;
  byId('terms').append(
    row('Project', String(meta.project_id)),
    row('Licensed to', String(grant.licensee || 'not stated')),
    row('Rights', (grant.rights || []).join(', ') || 'not stated'),
    row('Expires', grant.expires_at ? String(grant.expires_at).slice(0, 10) : 'no expiry stated'),
    row('Exported', String(meta.exported_at || '').slice(0, 10)),
  );
  byId('filelist').append(...meta.files.map((f) => row(String(f.path), `${f.size} bytes`)));
  byId('sealed').hidden = !sealed;
  byId('manifest-only').hidden = meta.has_contents === true;
  byId('preview').hidden = false;
  say('Preview loaded. Nothing has been verified yet.');

  const confirmed = byId('confirmed');
  const bundleButton = byId('get-bundle');
  const filesButton = byId('get-files');
  confirmed.addEventListener('change', () => {
    bundleButton.disabled = !confirmed.checked;
    filesButton.disabled = !confirmed.checked || !readable;
  });
  bundleButton.addEventListener('click', async () => {
    try {
      const bundle = await load('');
      save(utf8.encode(JSON.stringify(bundle)), `${String(meta.project_id).replace(/[^a-z0-9-]/gi, '_')}.qtb.json`, 'application/json');
      say('Raw bundle handed to your browser. Check it with the standalone receiver before using its files.');
    } catch (e) { say(e.message, 'bad'); }
  });
  filesButton.addEventListener('click', async () => {
    filesButton.disabled = true;
    say('Checking the signature and every file...');
    try {
      need(crypto.subtle, 'this browser cannot check signatures');
      const ready = await verifyBundle(await load(''), meta, fingerprint);
      need(confirmed.checked, 'the sender confirmation was withdrawn');
      for (const file of ready) save(file.bytes, file.path.split(/[\\/]/).pop());
      say(`${ready.length} file(s) checked against the confirmed signer and handed to your browser. Check your downloads; a browser may block some.`, 'ok');
    } catch (e) {
      say(`No files were released: ${e.message}. Download the raw bundle and use the standalone receiver, or tell your sender.`, 'bad');
    }
    filesButton.disabled = !confirmed.checked || !readable;
  });
}

main().catch((e) => say(e.message, 'bad'));
