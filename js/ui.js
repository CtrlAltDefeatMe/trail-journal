// Small DOM helpers. Text always goes in as text nodes, so names and notes can never become markup.
import { icon } from './icons.js';
export const $ = s => document.querySelector(s);
export function h(sel, props, ...kids) {
  const [tag, ...cls] = sel.split('.'), el = document.createElement(tag || 'div');
  if (cls.length) el.className = cls.join(' ');
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) { kids.unshift(props); props = null; }
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && !/^(list|form|type|role|for)$/.test(k) && typeof v !== 'string') el[k] = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(3).filter(k => k != null && k !== false));
  return el;
}
export const ic = (name, size) => { const t = document.createElement('template'); t.innerHTML = icon(name, size); return t.content.firstChild; };
export const btn = (cls, iconName, label, onclick, props = {}) => h('button.' + cls, { type: 'button', onclick, ...props }, iconName && ic(iconName), label && h('span', label));

let toastT;
export function toast(msg, action) {
  const t = $('#toast'); t.replaceChildren(h('span', msg), ...(action ? [h('button', { type: 'button', onclick: () => { t.hidden = true; action.fn(); } }, action.label)] : []));
  t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, action ? 9000 : 5000);
}
// Opens a dialog; the builder gets a close function. Resolves with whatever close() was given.
export function dialog(title, build, { wide } = {}) {
  return new Promise(res => {
    const d = h('dialog' + (wide ? '.wide' : '')), close = v => { d.returnValue = ''; d._v = v; d.close(); };
    d.append(h('header', h('h2', title), btn('iconbtn', 'x', null, () => close(), { 'aria-label': 'Close' })), h('div.dbody', build(close)));
    d.addEventListener('close', () => { d.remove(); res(d._v); });
    d.addEventListener('pointerdown', e => { if (e.target === d) close(); });
    document.body.append(d); d.showModal();
  });
}
export const confirmBox = (title, text, yes, danger = true) => dialog(title, close => [h('p', text), h('div.row.end', btn('btn', null, 'Cancel', () => close(false)), btn(danger ? 'btn.danger' : 'btn.primary', null, yes, () => close(true)))]);
export const field = (label, el, hint) => h('label.field', h('span', label), el, hint && h('small', hint));
export function download(blob, name) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
export const fileName = (s, ext) => (s || 'hike').normalize('NFKD').replace(/[^\w -]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60).toLowerCase() + '.' + ext;
export const debounce = (fn, ms) => { let t; const f = (...a) => { clearTimeout(t); t = setTimeout(fn, ms, ...a); }; return f; };

// ---- formatting ----
export function makeFmt(units) {
  const mi = units === 'mi';
  return {
    mi, unitD: mi ? 1609.344 : 1000, unitE: mi ? 0.3048 : 1, dName: mi ? 'mi' : 'km', eName: mi ? 'ft' : 'm',
    dist: m => { const v = m / (mi ? 1609.344 : 1000); return `${v.toFixed(v < 100 ? (v < 10 ? 2 : 1) : 0)} ${mi ? 'mi' : 'km'}`; },
    short: m => mi ? (m < 300 ? `${Math.round(m / 0.3048 / 10) * 10} ft` : `${(m / 1609.344).toFixed(1)} mi`) : m < 950 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`,
    ele: m => m == null ? 'n/a' : `${Math.round(m / (mi ? 0.3048 : 1)).toLocaleString('en-US')} ${mi ? 'ft' : 'm'}`,
    pace: (m, s) => { if (m < 50 || !s) return 'n/a'; const p = Math.round(s / (m / (mi ? 1609.344 : 1000))); return p > 7200 ? 'n/a' : `${Math.floor(p / 60)}:${String(p % 60).padStart(2, '0')} /${mi ? 'mi' : 'km'}`; },
    vol: l => mi ? `${(l * 33.814 / 32).toFixed(1)} qt (${l.toFixed(1)} L)` : `${l.toFixed(1)} L`,
  };
}
export const dur = s => { const m = Math.round(s / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`; };
export const clock = s => { s = Math.max(0, Math.floor(s)); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
export const time = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const dateText = (d, o = { year: 'numeric', month: 'short', day: 'numeric' }) => d ? new Date(d + 'T12:00').toLocaleDateString([], o) : 'No date';
