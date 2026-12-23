// qtr-qr.mjs - terminal QR rendering (half-block ANSI). Inverted so the
// "paper" is bright on dark terminals; scanners want dark-on-light.
// Vendored encoder: src/qrcodegen.mjs (Nayuki qrcodegen v1.8.0, MIT).

import qrcodegen from './qrcodegen.mjs';

export function qrToTerminal(text, { border = 4 } = {}) {
  const qr = qrcodegen.QrCode.encodeText(text, qrcodegen.QrCode.Ecc.LOW);
  const size = qr.size;
  const dark = (x, y) =>
    x >= 0 && y >= 0 && x < size && y < size && qr.getModule(x, y);
  const lines = [];
  for (let y = -border; y < size + border; y += 2) {
    let line = '';
    for (let x = -border; x < size + border; x++) {
      const top = dark(x, y), bot = dark(x, y + 1);
      // Inverted: light module -> bright block, dark module -> gap.
      line += top ? (bot ? ' ' : '▄') : (bot ? '▀' : '█');
    }
    lines.push(line);
  }
  return lines.join('\n');
}
