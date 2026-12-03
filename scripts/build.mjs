#!/usr/bin/env node
// Builds the two simulators into single, self-contained pages that also work offline:
//
//   lcs/index.html   LCS Machine Lab            (src/lcs)
//   rsa/index.html   RSA Parallel Machine Lab   (src/rsa)
//
// three.js, the fonts, the styles and the measured data are inlined; nothing is loaded from the network.
//
//   npm install
//   npm run build          (or: node scripts/build.mjs lcs | rsa)
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODULES = path.join(ROOT, 'node_modules');
const font = (file) => fs.readFileSync(path.join(MODULES, file)).toString('base64');
const face = (family, weight, file) =>
  `@font-face{font-family:'${family}';font-weight:${weight};font-display:block;src:url(data:font/woff2;base64,${font(file)}) format('woff2');}`;
const FONTS = [
  face('Inter', '100 900', '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'),
  ...[400, 600, 700].map((w) => face('JetBrains Mono', w, `@fontsource/jetbrains-mono/files/jetbrains-mono-latin-${w}-normal.woff2`)),
].join('\n');
const ICON = (color) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#16191d"/><rect x="7" y="7" width="8" height="8" rx="2" fill="${color}"/><rect x="17" y="7" width="8" height="8" rx="2" fill="#3a414c"/><rect x="7" y="17" width="8" height="8" rx="2" fill="#3a414c"/><rect x="17" y="17" width="8" height="8" rx="2" fill="${color}"/></svg>`)}`;

const SIMS = {
  lcs: {
    entry: 'src/lcs/main.js',
    css: 'src/lcs/style.css',
    out: 'lcs/index.html',
    title: 'LCS Machine Lab',
    description: 'Interactive 3D simulator of the Longest Common Subsequence on one core, on an MPI cluster and on a CUDA GPU.',
    color: '#ffad1f',
    base: '',
  },
  rsa: {
    entry: 'src/rsa/main.js',
    css: 'src/rsa/style.css',
    out: 'rsa/index.html',
    title: 'RSA Parallel Machine Lab',
    description: 'Interactive 3D simulator of RSA key generation, encryption and the factoring attack on one core, an MPI cluster and a CUDA GPU.',
    color: '#ff6a1a',
    base: '*{box-sizing:border-box}html,body{margin:0;height:100%;overflow:hidden}',
  },
};

async function build(name) {
  const S = SIMS[name];
  const t0 = Date.now();
  const res = await esbuild.build({
    entryPoints: [path.join(ROOT, S.entry)],
    bundle: true,
    format: 'esm',
    minify: true,
    write: false,
    target: 'es2022',
    legalComments: 'none',
    logLevel: 'warning',
  });
  const js = res.outputFiles[0].text.replace(/<\/script/g, '<\\/script');
  const css = fs.readFileSync(path.join(ROOT, S.css), 'utf8');
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${S.title}</title>
<meta name="description" content="${S.description}">
<link rel="icon" href="${ICON(S.color)}">
<style>${FONTS}
${S.base}
${css}</style>
</head>
<body>
<div id="app"></div>
<script type="module">
${js}
</script>
</body>
</html>
`;
  const out = path.join(ROOT, S.out);
  fs.mkdirSync(path.dirname(out), {recursive: true});
  fs.writeFileSync(out, html);
  console.log(`${S.out.padEnd(16)} ${(html.length / 1024).toFixed(0).padStart(5)} KB  ${Date.now() - t0} ms`);
}

const which = process.argv.slice(2);
for (const name of which.length ? which : Object.keys(SIMS)) {
  if (!SIMS[name]) {
    console.error(`unknown simulator "${name}" (expected: ${Object.keys(SIMS).join(', ')})`);
    process.exit(1);
  }
  await build(name);
}
