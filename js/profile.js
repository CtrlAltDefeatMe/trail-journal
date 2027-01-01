// Elevation profile: a static SVG for reports, plus an interactive version with a scrub line tied to the map.
import { h } from './ui.js';
const nice = (span, n) => { const r = span / n, p = 10 ** Math.floor(Math.log10(r)); return [1, 2, 2.5, 5, 10].map(k => k * p).find(k => k >= r); };
export function profileSVG(p, { w, h: H, fmt, color, ink = 'currentColor', marks = [] }) {
  const L = 46, Rt = 12, T = 10, B = 24, pts = p.pts.filter(q => q[3] != null), total = p.pts.at(-1)[0];
  const lo = p.min / fmt.unitE, hi = p.max / fmt.unitE, st = nice(Math.max(hi - lo, fmt.mi ? 200 : 60), 3);
  const y0 = Math.floor(lo / st) * st, y1 = Math.max(y0 + st, Math.ceil(hi / st) * st);
  const X = d => L + d / total * (w - L - Rt), Y = e => T + (1 - (e / fmt.unitE - y0) / (y1 - y0)) * (H - T - B);
  const path = pts.map((q, i) => `${i ? 'L' : 'M'}${X(q[0]).toFixed(1)},${Y(q[3]).toFixed(1)}`).join('');
  let g = ''; const txt = (x, y, a, s) => `<text x="${x}" y="${y}" text-anchor="${a}" fill="${ink}" opacity=".75" font-size="12">${s}</text>`;
  for (let v = y0; v <= y1 + 1e-6; v += st) { const y = Y(v * fmt.unitE); g += `<line x1="${L}" x2="${w - Rt}" y1="${y}" y2="${y}" stroke="${ink}" opacity=".15"/>` + txt(L - 6, y + 4, 'end', Math.round(v).toLocaleString('en-US')); }
  const u = total / fmt.unitD, xs = nice(u, Math.max(2, Math.floor(w / 90)));
  for (let i = 0; i * xs <= u + 1e-9; i++) { const v = i * xs, x = X(v * fmt.unitD); if (x < w - Rt - 14 || i === 0) g += txt(x, H - 6, 'middle', +v.toFixed(2)); }
  g += txt(w - 2, H - 6, 'end', fmt.dName);
  const dots = marks.map(m => { const q = at(p, m.along); return q[3] == null ? '' : `<circle cx="${X(m.along).toFixed(1)}" cy="${Y(q[3]).toFixed(1)}" r="4" fill="${color}" stroke="var(--card,#fff)" stroke-width="2"/>`; }).join('');
  return { svg: `<svg viewBox="0 0 ${w} ${H}" width="${w}" height="${H}" role="img" aria-label="Elevation profile">${g}<path d="${path}L${X(pts.at(-1)[0])},${Y(y0 * fmt.unitE)}L${X(pts[0][0])},${Y(y0 * fmt.unitE)}Z" fill="${color}" opacity=".16"/><path d="${path}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>${dots}</svg>`, X, Y, L, R: w - Rt, T, B: H - B };
}
export function at(p, d) { const i = Math.round(d / p.pts.at(-1)[0] * (p.pts.length - 1)); return p.pts[Math.max(0, Math.min(p.pts.length - 1, i))]; }

export function profileChart(p, { fmt, color, marks, onScrub }) {
  const plot = h('div.plot', { tabindex: '0', role: 'slider', 'aria-label': 'Elevation along the hike. Use the arrow keys to move.', 'aria-valuemin': '0', 'aria-valuemax': '100' });
  const line = h('div.scrub', { hidden: true }), tip = h('div.tip', { hidden: true }), box = h('div.profile', plot);
  let c, d = null;
  const draw = () => { const w = box.clientWidth; if (!w) return; c = profileSVG(p, { w, h: 150, fmt, color, marks }); const t = document.createElement('template'); t.innerHTML = c.svg; plot.replaceChildren(t.content, line, tip); show(d); };
  const show = v => {
    d = v; line.hidden = tip.hidden = v == null; if (v == null) return onScrub(null);
    const q = at(p, v), i = p.pts.indexOf(q), a = p.pts[Math.max(0, i - 2)], b = p.pts[Math.min(p.pts.length - 1, i + 2)];
    const grade = a[3] != null && b[3] != null && b[0] > a[0] ? Math.round((b[3] - a[3]) / (b[0] - a[0]) * 100) : 0;
    const near = marks.find(m => Math.abs(m.along - v) < p.pts.at(-1)[0] / 50), x = c.X(q[0]);
    line.style.cssText = `left:${x}px;top:${c.T}px;height:${c.B - c.T}px`;
    tip.replaceChildren(...[near && h('b', near.name), h('span', `${fmt.ele(q[3])} at ${fmt.dist(q[0])}`), h('span', grade ? `${Math.abs(grade)}% ${grade > 0 ? 'up' : 'down'}` : 'Level')].filter(Boolean));
    tip.style.cssText = x > box.clientWidth / 2 ? `right:${box.clientWidth - x + 10}px` : `left:${x + 10}px`;
    plot.setAttribute('aria-valuenow', Math.round(v / p.pts.at(-1)[0] * 100)); plot.setAttribute('aria-valuetext', tip.innerText);
    onScrub([q[1], q[2]]);
  };
  const move = e => { const r = plot.getBoundingClientRect(); show(Math.max(0, Math.min(1, (e.clientX - r.left - c.L) / (c.R - c.L))) * p.pts.at(-1)[0]); };
  plot.addEventListener('pointerdown', move); plot.addEventListener('pointermove', move);
  plot.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') show(null); });
  plot.addEventListener('blur', () => show(null));
  plot.addEventListener('keydown', e => { const s = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!s) return; e.preventDefault(); const t = p.pts.at(-1)[0]; show(Math.max(0, Math.min(t, (d ?? 0) + s * t / 100))); });
  const ro = new ResizeObserver(draw); ro.observe(box);
  return box;
}
