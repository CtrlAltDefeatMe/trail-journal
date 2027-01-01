// Bundles everything into dist/trail-journal.html, one file that opens by double-click on a computer.
import { build } from 'esbuild'; import { readFile, writeFile, mkdir } from 'node:fs/promises';
const r = await build({ entryPoints: ['js/main.js'], bundle: true, format: 'iife', write: false, minify: true, charset: 'utf8', target: 'es2022' });
const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'), b64 = async f => (await readFile(f)).toString('base64');
const css = (await readFile('vendor/leaflet/leaflet.css', 'utf8')) + (await readFile('app.css', 'utf8')).replace('fonts/national-park.woff2', `data:font/woff2;base64,${await b64('fonts/national-park.woff2')}`), icon = `data:image/png;base64,${await b64('icons/icon-192.png')}`;
const html = (await readFile('index.html', 'utf8')).replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\n/, '').replace(/<link rel="manifest"[^>]*>\n/, '').replace(/<link rel="icon"[^\n]*\n/, () => `<link rel="icon" href="${icon}">\n`).replace(/<link rel="stylesheet"[^\n]*\n/, () => `<style>${css}</style>\n`).replace(/<script type="module"[^\n]*\n/, () => `<script>${js}</script>\n`);
await mkdir('dist', { recursive: true }); await writeFile('dist/trail-journal.html', html); console.log('dist/trail-journal.html', Math.round(html.length / 1024) + ' KB');
