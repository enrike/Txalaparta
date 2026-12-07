// SPDX-License-Identifier: GPL-3.0-or-later
// Builds the app as one self-contained HTML file (scripts, worklet, logo and the default
// sample set inside), which also works when opened from disk (file://).
// Usage: node build-single.js [out.html]
const fs = require('fs'), path = require('path');
const dir = __dirname, web = path.join(dir, '..');
const read = (p) => fs.readFileSync(path.join(dir, p));
const sdir = path.join(web, 'sounds/0salazar4-mp3');
const sounds = {};
for (const f of JSON.parse(fs.readFileSync(path.join(sdir, 'index.json'), 'utf8'))) sounds[f] = fs.readFileSync(path.join(sdir, f)).toString('base64');
const embed = { worklet: read('../audio/detector-worklet.js').toString('base64'), sounds };
let html = read('index.html').toString('utf8');
// inline every local script, in order
html = html.replace(/<script src="([^"]+)"><\/script>/g, (m, src) =>
  '<script>\n' + read(src).toString('utf8').replace(/<\/script/gi, '<\\/script') + '\n</script>');
// no manifest in a single file; the icon goes inside
html = html.replace(/<link rel="manifest"[^>]*>\n?/, '').replace(/<link rel="apple-touch-icon"[^>]*>\n?/, '')
  .replace('href="icons/icon-192.png"', 'href="data:image/png;base64,' + read('icons/icon-192.png').toString('base64') + '"');
html = html.replace('src="ixi_logo.gif"', 'src="data:image/gif;base64,' + read('ixi_logo.gif').toString('base64') + '"');
html = html.replace('</head>', '<script>window.TXALA_EMBED = ' + JSON.stringify(embed) + ';</script>\n</head>');
const out = process.argv[2] || path.join(dir, 'txalaparta.html');
fs.writeFileSync(out, html);
console.log(out, (html.length / 1e6).toFixed(1) + ' MB');
