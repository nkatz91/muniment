// mark-torture.mjs - empirical watermark survival test. Marks sample
// deliverables, applies real-world transformations, reports whether the
// mark survives AND whether the file still works afterwards.
// Usage: node scripts/mark-torture.mjs
import { embedMark, extractMark, similarity } from '../src/qtr-mark.mjs';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const MARK = '0123456789abcdef';

const samples = {
  'markdown doc': `# Deliverable: Brand Guide\n\nThis document describes the brand system.\n\n## Colors\n\nPrimary: #1a2b3c\nSecondary: #f5e6d0\n\n## Typography\n\nHeadings use Grotesk 700.\nBody text uses Grotesk 400 at 16px/1.6.\n\n## Usage\n\nDo not stretch the logo. Do not recolor.\nMinimum clear space is 24px on all sides.\n`,
  'javascript': `// renderer.mjs\nexport function render(data) {\n  const out = [];\n  for (const row of data) {\n    out.push(row.name + ": " + row.value);\n  }\n  return out.join("\\n");\n}\n\nexport function total(data) {\n  let t = 0;\n  for (const r of data) t += r.value;\n  return t;\n}\n\nconsole.log(total([{value:1},{value:2}]));\n`,
  'python': `# analyzer.py\nimport sys\n\ndef analyze(rows):\n    total = 0\n    for r in rows:\n        total += r\n    return total\n\ndef main():\n    data = [1, 2, 3, 4, 5]\n    print(analyze(data))\n\nif __name__ == "__main__":\n    main()\n`,
  'plain text': `CONFIDENTIAL REPORT\n\nSection 1: Findings\nRevenue grew 14% quarter over quarter.\n\nSection 2: Risks\nChurn in the SMB segment remains elevated.\n\nSection 3: Outlook\nGuidance unchanged for fiscal year end.\n`,
  'csv': `date,revenue,users,region\n2025-01,142000,8300,NA\n2025-02,151000,8600,NA\n2025-03,149000,8450,EU\n2025-04,163000,9100,NA\n2025-05,171000,9350,EU\n2025-06,168000,9200,APAC\n2025-07,175000,9800,NA\n`,
};

const transforms = {
  'identity (copy-paste, re-save, commit)': (t) => t,
  'UTF-8 NFC normalize': (t) => t.normalize('NFC'),
  'line join (minify-ish: newlines -> space)': (t) => t.replace(/\n+/g, ' '),
  'strip trailing whitespace per line': (t) => t.split('\n').map((l) => l.replace(/\s+$/g, '')).join('\n'),
  'strip ALL zero-width chars (attacker scrubs)': (t) => t.replace(/[​‌‍﻿]/g, ''),
  'reflow: collapse blank lines': (t) => t.replace(/\n{2,}/g, '\n'),
  'retype 60% (drops 40% of lines)': (t) => t.split('\n').filter((_, i) => i % 5 !== 3).join('\n'),
  'quote in email (> prefix)': (t) => t.split('\n').map((l) => '> ' + l).join('\n'),
};

function tryParse(kind, text) {
  try {
    if (kind === 'javascript') {
      const dir = mkdtempSync(join(tmpdir(), 'qtr-torture-'));
      const f = join(dir, 't.mjs');
      writeFileSync(f, text);
      execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
      return 'ok';
    }
    if (kind === 'python') {
      const dir = mkdtempSync(join(tmpdir(), 'qtr-torture-'));
      const f = join(dir, 't.py');
      writeFileSync(f, text);
      try {
        execFileSync('python', ['-m', 'py_compile', f], { stdio: 'pipe' });
        return 'ok';
      } catch {
        try { execFileSync('py', ['-m', 'py_compile', f], { stdio: 'pipe' }); return 'ok'; }
        catch { return 'python-not-installed'; }
      }
    }
    return 'n/a';
  } catch (e) {
    return `BROKEN: ${String(e.stderr || e.message).split('\n').filter(Boolean).slice(-1)[0]}`;
  }
}

// --- binary round-trip check (export path does utf8 decode -> encode) ---
const pngLike = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0xFF, 0xD8, 0xFE, 0x00, 0x61, 0x0A, 0x62, 0x0A, 0x63]);
const roundTripped = Buffer.from(pngLike.toString('utf8'), 'utf8');
console.log('BINARY utf8 decode->encode round-trip:',
  roundTripped.equals(pngLike) ? 'LOSSLESS' : `CORRUPTS BYTES (${pngLike.length} -> ${roundTripped.length})`);
console.log('');

for (const [kind, text] of Object.entries(samples)) {
  const { text: marked, embedded } = embedMark(text, MARK);
  console.log(`=== ${kind} (${text.split('\n').length} lines, ${embedded} mark placements) ===`);
  console.log(`  post-mark file still valid: ${tryParse(kind, marked)}`);
  for (const [tname, fn] of Object.entries(transforms)) {
    const suspect = fn(marked);
    const { marks, found } = extractMark(suspect);
    const sim = similarity(suspect, marked).score;
    const chA = found && marks.includes(MARK) ? 'MARK-OK ' : 'mark-lost';
    const chB = sim >= 0.5 ? `sim:${sim}` : `sim:${sim}(low)`;
    console.log(`  ${chA} ${chB.padEnd(14)} ${tname}`);
  }
  console.log('');
}
