// SPDX-License-Identifier: GPL-3.0-or-later
// Builds a single self-contained HTML (worklet + samples embedded) that also works
// when opened from disk (file://). Usage: node build-single.js out.html
const fs = require('fs'), path = require('path');
const dir = __dirname;
const wav = {};
for (const f of fs.readdirSync(path.join(dir, 'sounds'))) if (f.endsWith('.wav')) wav[f.slice(0, -4)] = fs.readFileSync(path.join(dir, 'sounds', f)).toString('base64');
const embed = { worklet: fs.readFileSync(path.join(dir, '../audio/detector-worklet.js'), 'utf8'), wav };
const tag = '<script>window.TXALA_EMBED = ' + JSON.stringify(embed).replace(/</g, '\\u003c') + ';</script>\n';
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8').replace('</head>', tag + '</head>');
fs.writeFileSync(process.argv[2] || path.join(dir, 'txalaparta-prueba-audio.html'), html);
