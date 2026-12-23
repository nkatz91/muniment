// Zero-width mark scheme from src/qtr-mark.mjs: preamble, then 34 base-4
// symbols = 16 nibbles of mark id plus an XOR checksum. Nothing is uploaded.
const MAX_BYTES = 5 * 1024 * 1024;
const ZW = ['\u200B', '\u200C', '\u200D', '\uFEFF'];
const MAGIC = ZW[0] + ZW[0] + ZW[1];
const byId = (id) => document.getElementById(id);
const paste = byId('paste');
const status = byId('verify-status');
const marks = byId('marks');
const drop = byId('drop');
const picker = byId('picker');

function decodeMarks(text) {
  const found = [];
  for (let start = text.indexOf(MAGIC); start !== -1; start = text.indexOf(MAGIC, start + MAGIC.length)) {
    const symbols = [];
    for (let i = start + MAGIC.length; i < text.length && symbols.length < 34 && ZW.includes(text[i]); i++) {
      symbols.push(ZW.indexOf(text[i]));
    }
    if (symbols.length !== 34) continue;
    const nibbles = [];
    for (let k = 0; k < 34; k += 2) nibbles.push(symbols[k] * 4 + symbols[k + 1]);
    const check = nibbles.pop();
    if (nibbles.reduce((a, b) => a ^ b, 0) === check) found.push(nibbles.map((n) => n.toString(16)).join(''));
  }
  return [...new Set(found)];
}

function say(text, kind = '') {
  status.textContent = text;
  status.className = `status ${kind}`;
}

function check(text) {
  marks.textContent = '';
  if (text.length > MAX_BYTES) { say('That is more than 5 MB of text. Paste the part you want to check.', 'bad'); return; }
  if (!text) { say('Choose a file or paste some text first.', 'bad'); return; }
  const found = decodeMarks(text);
  for (const id of found) {
    const item = document.createElement('li');
    item.textContent = `Mark ID ${id}`;
    marks.append(item);
  }
  say(found.length
    ? `${found.length} surviving mark ID found. A seller can compare it with their delivery records. It does not by itself show who leaked or owns the text.`
    : 'No mark found. This is inconclusive: the text may never have been marked, or the mark may have been removed.', found.length ? 'ok' : '');
}

async function readFile(file) {
  if (!file) return;
  marks.textContent = '';
  if (file.size > MAX_BYTES) { say('That file is over 5 MB. Paste the part you want to check.', 'bad'); return; }
  try {
    paste.value = await file.text();
    check(paste.value);
  } catch { say('The file could not be read.', 'bad'); }
}

drop.addEventListener('click', () => picker.click());
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  readFile(e.dataTransfer.files[0]);
});
picker.addEventListener('change', () => readFile(picker.files[0]));
const reset = () => { marks.textContent = ''; say(''); };
paste.addEventListener('input', reset);
picker.addEventListener('click', () => { picker.value = ''; reset(); });
byId('check').addEventListener('click', () => check(paste.value));
