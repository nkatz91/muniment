// giant-isolation.mjs - automated isolation checks for Iron Giant.
// Scans runtime source files for dependencies on the sibling Steel Trap
// project or disallowed external tooling. A violation is a defect, not a
// warning.

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, resolve, isAbsolute, dirname, sep } from 'node:path';

// Forbidden substrings are built dynamically so this checker does not trip
// its own literal scan. They mark the sibling project and banned tooling.
const SIB = 'steel' + '-';
const FORBIDDEN_LITERALS = [
  'agent' + '-bridge',
  SIB + 'trap',
  SIB + 'visibility',
  'vodka-run\\' + 'agent' + '-bridge',
  'vodka-run/' + 'agent' + '-bridge',
  'chat' + 'gpt',
  'cod' + 'ex',
  'open' + 'ai',
];
// Any absolute path or import that resolves outside the project root, or any
// path mentioning the sibling workspace directory, is a violation.
const SIBLING_DIR_RX = new RegExp('vodka' + '-run[\\\\/]agent' + '-bridge', 'i');
const IMPORT_RX = /(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)|import\(\s*['"]([^'"]+)['"]\s*\)/g;
const ABS_WIN_RX = /[A-Za-z]:[\\/](?:[^\\/\n"']+[\\/])*[^\\/\n"']*/g;

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) yield* walk(p);
    else if (/\.(mjs|js|cjs)$/.test(name)) yield p;
  }
}

// Returns { violations: [{file, line, reason}], scanned }.
// Runtime code lives under src/; tests may legitimately contain forbidden
// literals as synthetic fixtures, so only `dirs` (default ['src']) are scanned.
export function checkIsolation(root, dirs = ['src']) {
  const resolvedRoot = resolve(root);
  const violations = [];
  let scanned = 0;
  const files = [];
  for (const d of dirs) {
    const dir = join(resolvedRoot, d);
    if (existsSync(dir)) files.push(...walk(dir));
  }
  for (const file of files) {
    scanned++;
    const text = readFileSync(file, 'utf8');
    const lines = text.split(/\r?\n/);
    lines.forEach((line, idx) => {
      const ln = idx + 1;
      for (const lit of FORBIDDEN_LITERALS) {
        if (line.toLowerCase().includes(lit.toLowerCase())) {
          violations.push({ file, line: ln, reason: `forbidden reference '${lit}'` });
          break;
        }
      }
      if (SIBLING_DIR_RX.test(line)) {
        violations.push({ file, line: ln, reason: 'sibling workspace path referenced' });
      }
      // Dynamic indirection defeats literal scanning - ban it outright in
      // runtime code.
      if (/\bimport\s*\(\s*[^'")\s]/.test(line)) {
        violations.push({ file, line: ln, reason: 'dynamic import() without literal specifier (unverifiable)' });
      }
      // CJS interop builtin is assembled so this file does not flag itself.
      const dynRx = new RegExp('\\beval\\s*\\(|new Function\\s*\\(|\\b' + 'create' + 'Require\\b');
      if (dynRx.test(line)) {
        violations.push({ file, line: ln, reason: 'eval or CJS require-factory usage (unverifiable)' });
      }
      IMPORT_RX.lastIndex = 0;
      let m;
      while ((m = IMPORT_RX.exec(line))) {
        const spec = m[1] || m[2] || m[3];
        if (!spec) continue;
        if (spec.startsWith('.')) {
          const target = resolve(dirname(file), spec);
          if (!target.toLowerCase().startsWith(resolvedRoot.toLowerCase() + sep)
              && target.toLowerCase() !== resolvedRoot.toLowerCase()) {
            violations.push({ file, line: ln, reason: `import escapes project root: ${spec}` });
          }
        } else if (isAbsolute(spec) || /^[A-Za-z]:[\\/]/.test(spec)) {
          violations.push({ file, line: ln, reason: `absolute import '${spec}'` });
        }
        // bare specifiers like node:fs are fine
      }
      ABS_WIN_RX.lastIndex = 0;
      while ((m = ABS_WIN_RX.exec(line))) {
        const p = m[0];
        const low = p.toLowerCase();
        if (!low.startsWith(resolvedRoot.toLowerCase())) {
          if (SIBLING_DIR_RX.test(p) || /vodka-run/i.test(p)) {
            violations.push({ file, line: ln, reason: `absolute path outside project: ${p}` });
          }
        }
      }
    });
  }
  return { violations, scanned };
}
