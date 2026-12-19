// Small UI toolkit: element builder, formatting, dialogs, tables, forms, chart, file reading.
import { t, getLang } from './i18n.js';
import { SYM, CURS, BASE, rateOn, today } from './store.js';

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(Infinity)) if (k !== null && k !== undefined && k !== false) el.append(k.nodeType ? k : document.createTextNode(k));
  return el;
}

const nf = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
export const num = v => nf.format(Number(v) || 0);
export const num0 = v => nf0.format(Number(v) || 0);
export const money = (v, cur = 'USD', round) => {
  const s = (round ? num0 : num)(Math.abs(v)); const neg = v < -0.004 ? '-' : '';
  return '\u2066' + neg + SYM[cur] + ' ' + s + '\u2069';
};
export const pct = v => (Number(v) * 100).toFixed(1) + '%';
export function fdate(d) {
  if (!d) return '';
  const [y, m, dd] = d.split('-');
  return `${dd}.${m}.${y}`;
}
export function monthName(ym) { const [y, m] = ym.split('-'); return t('months')[+m - 1] + ' ' + y; }
export const monthShort = ym => getLang() === 'ar' ? (+ym.slice(5)) + '/' + ym.slice(2, 4) : t('months')[+ym.slice(5) - 1];

// ---------- toast ----------
export function toast(msg, bad) {
  document.querySelectorAll('.toast').forEach(x => x.remove());
  const el = h('div', { class: 'toast' + (bad ? ' bad' : ''), role: 'status' }, msg);
  document.body.append(el);
  setTimeout(() => el.remove(), 3200);
}

// ---------- modal ----------
export function modal(title, body, { wide, onClose } = {}) {
  const dlg = h('dialog', { class: 'modal' + (wide ? ' wide' : '') },
    h('header', null, h('h2', null, h('bdi', null, title)), h('button', { class: 'icon', 'aria-label': t('close'), onclick: () => close() }, '✕')),
    h('div', { class: 'modal-body' }, body));
  const close = () => { dlg.close(); dlg.remove(); onClose && onClose(); };
  dlg.addEventListener('cancel', e => { e.preventDefault(); close(); });
  document.body.append(dlg); dlg.showModal();
  return { dlg, close };
}

// ---------- forms ----------
// field: {k, label, type: text|number|date|select|textarea|check, options:[[value,label]], req, help, step, onchange, full}
export function form(fields, rec, onSubmit, { submitLabel } = {}) {
  const inputs = {};
  const rows = fields.map(f => {
    if (f.type === 'section') return h('h3', { class: 'form-section', 'data-tab': f.tab || null }, f.label);
    let input;
    const v = rec[f.k] ?? '';
    if (f.type === 'select') {
      input = h('select', { name: f.k }, (f.options || []).map(([val, lab]) => h('option', { value: val, selected: String(val) === String(v) }, lab)));
    } else if (f.type === 'textarea') input = h('textarea', { name: f.k, rows: 2 }, v);
    else if (f.type === 'check') input = h('input', { type: 'checkbox', name: f.k, checked: !!v });
    else if (f.type === 'combo') { // free text with suggestions
      const lid = 'dl_' + f.k + Math.random().toString(36).slice(2, 6);
      input = h('input', { name: f.k, type: 'text', value: v, list: lid, autocomplete: 'off' });
      input._dl = h('datalist', { id: lid }, [...new Set((f.options || []).filter(Boolean))].map(o => h('option', { value: o })));
    }
    else input = h('input', { name: f.k, type: f.type || 'text', value: v, step: f.type === 'number' ? (f.step || 'any') : undefined, required: f.req, inputmode: f.type === 'number' ? 'decimal' : undefined });
    if (f.req) input.required = true;
    inputs[f.k] = input;
    const id = 'f_' + f.k + Math.random().toString(36).slice(2, 6); input.id = id;
    return h('div', { class: 'field' + (f.full ? ' full' : ''), 'data-tab': f.tab || null }, h('label', { for: id }, f.label, f.req ? ' *' : ''), input, input._dl || null, f.help ? h('small', null, f.help) : null);
  });
  // Fields may carry `tab`: the form then shows a tab bar and one group at a time.
  const tabs = [...new Set(fields.map(f => f.tab).filter(Boolean))];
  let bar = null;
  if (tabs.length > 1) {
    const show = tb => { for (const r of rows) r.style.display = !r.dataset.tab || r.dataset.tab === tb ? '' : 'none'; for (const b of bar.children) b.classList.toggle('on', b.dataset.t === tb); };
    bar = h('div', { class: 'tabs form-tabs' }, tabs.map(tb => h('button', { type: 'button', 'data-t': tb, onclick: () => show(tb) }, tb)));
    show(tabs[0]);
  }
  const el = h('form', { class: 'form', novalidate: true }, bar,
    h('div', { class: 'grid' }, rows),
    h('div', { class: 'form-actions' }, h('button', { type: 'submit', class: 'primary' }, submitLabel || t('save'))));
  const read = () => {
    const out = {};
    for (const f of fields) if (inputs[f.k]) {
      const i = inputs[f.k];
      out[f.k] = f.type === 'check' ? i.checked : f.type === 'number' ? (i.value === '' ? '' : Number(i.value)) : i.value.trim();
    }
    return out;
  };
  for (const f of fields) if (f.onchange && inputs[f.k]) inputs[f.k].addEventListener('change', () => f.onchange(read(), inputs));
  el.addEventListener('submit', e => {
    e.preventDefault();
    for (const f of fields) if (f.req && inputs[f.k] && !inputs[f.k].value) { if (bar && f.tab) [...bar.children].find(b => b.dataset.t === f.tab).click(); inputs[f.k].focus(); toast(t('required') + ': ' + f.label, true); return; }
    try { onSubmit(read()); } catch (err) { if (!err.locked) throw err; }
  });
  // Forms with an amount and a currency show what it is worth in the other currencies.
  if (inputs.amount && inputs.cur) {
    const out = h('small', { class: 'equiv' });
    const paint = () => {
      const a = Number(inputs.amount.value), cur = inputs.cur.value || BASE;
      const date = (inputs.date || inputs.start || {}).value || today();
      const r = cur === BASE ? 1 : Number(inputs.rate && inputs.rate.value) || rateOn(cur, date);
      if (!a || !r) { out.textContent = ''; return; }
      const usd = a / r;
      out.textContent = '≈ ' + CURS.filter(c => c !== cur).map(c => { const rc = rateOn(c, date); return rc ? SYM[c] + ' ' + nf.format(usd * rc) : ''; }).filter(Boolean).join(' · ');
    };
    inputs.amount.parentNode.append(out);
    for (const k of ['amount', 'cur', 'rate', 'date', 'start']) if (inputs[k]) { inputs[k].addEventListener('input', paint); inputs[k].addEventListener('change', paint); }
    paint();
  }
  el.inputs = inputs; el.read = read;
  return el;
}

// ---------- tables ----------
// cols: {label, get(row) -> node|string, num, cls, sort(row) -> value}
export function table(cols, rows, { onRow, foot, empty, search } = {}) {
  const wrap = h('div', { class: 'table-wrap' });
  let sortIdx = -1, dir = 1, q = '';
  const render = () => {
    let list = rows;
    if (q) list = list.filter(r => cols.some(c => String(c.text ? c.text(r) : (typeof c.get(r) === 'string' || typeof c.get(r) === 'number' ? c.get(r) : '')).toLowerCase().includes(q)));
    if (sortIdx >= 0) { const c = cols[sortIdx]; const key = c.sort || c.get; list = [...list].sort((a, b) => { const x = key(a), y = key(b); return (x > y ? 1 : x < y ? -1 : 0) * dir; }); }
    const tb = h('table', { class: 'data' },
      h('thead', null, h('tr', null, cols.map((c, i) => h('th', { class: (c.num ? 'num ' : '') + (c.cls || ''), scope: 'col',
        onclick: c.nosort ? null : () => { dir = sortIdx === i ? -dir : 1; sortIdx = i; render(); } }, c.label, sortIdx === i ? (dir > 0 ? ' ▲' : ' ▼') : '')))),
      h('tbody', null, list.length ? list.map(r => h('tr', { class: onRow ? 'click' : '', onclick: onRow ? (e) => { if (!e.target.closest('button,a')) onRow(r); } : null },
        cols.map(c => { const v = c.get(r); return h('td', { class: (c.num ? 'num ' : '') + (c.cls || '') }, typeof v === 'string' ? h('bdi', null, v) : v); }))) :
        h('tr', null, h('td', { colspan: cols.length, class: 'empty' }, empty || t('empty')))),
      foot ? h('tfoot', null, h('tr', null, foot.map((f, i) => h('td', { class: cols[i] && cols[i].num ? 'num' : '' }, f)))) : null);
    wrap.replaceChildren(tb);
  };
  render();
  if (search) {
    const s = h('input', { type: 'search', class: 'search', placeholder: t('search'), oninput: e => { q = e.target.value.toLowerCase(); render(); } });
    return h('div', null, s, wrap);
  }
  return wrap;
}

export const badge = (txt, kind) => h('span', { class: 'badge ' + (kind || '') }, txt);

// ---------- grouped bar chart (SVG) with tooltip ----------
// series: [{label, color var, values[]}], labels[] ; values in display currency
export function barChart(labels, series, fmt) {
  const W = 760, H = 260, padL = 64, padB = 28, padT = 12, padR = 8;
  const max = Math.max(1, ...series.flatMap(s => s.values));
  const nice = niceMax(max);
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const groupW = plotW / labels.length, barW = Math.min(18, (groupW - 10) / series.length - 2);
  const rtl = document.documentElement.dir === 'rtl';
  const svgNS = 'http://www.w3.org/2000/svg';
  const S = (tag, a) => { const e = document.createElementNS(svgNS, tag); for (const k in a) e.setAttribute(k, a[k]); return e; };
  const svg = S('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img' });
  for (let i = 0; i <= 4; i++) {
    const y = padT + plotH - (plotH * i / 4);
    svg.append(S('line', { x1: padL, x2: W - padR, y1: y, y2: y, class: 'grid' }));
    const tx = S('text', { x: padL - 8, y: y + 4, class: 'axis', 'text-anchor': 'end' }); tx.textContent = short(nice * i / 4); svg.append(tx);
  }
  const tip = h('div', { class: 'tip', hidden: true });
  labels.forEach((lab, gi) => {
    const idx = rtl ? labels.length - 1 - gi : gi;
    const gx = padL + idx * groupW + (groupW - series.length * (barW + 2)) / 2;
    series.forEach((s, si) => {
      const v = Math.max(0, s.values[gi]); const bh = plotH * v / nice;
      const x = gx + si * (barW + 2), y = padT + plotH - bh;
      if (bh > 0) svg.append(S('path', { d: roundTop(x, y, barW, bh, Math.min(4, bh)), fill: `var(${s.color})` }));
    });
    const tx = S('text', { x: padL + idx * groupW + groupW / 2, y: H - 8, class: 'axis', 'text-anchor': 'middle' }); tx.textContent = lab; svg.append(tx);
    const hit = S('rect', { x: padL + idx * groupW, y: padT, width: groupW, height: plotH, class: 'hit' });
    hit.addEventListener('mouseenter', () => {
      tip.replaceChildren(h('strong', null, lab), ...series.map(s => h('div', null, h('i', { class: 'sw', style: `background:var(${s.color})` }), s.label + ': ' + fmt(s.values[gi]))));
      tip.hidden = false;
      const r = hit.getBoundingClientRect(), pr = svg.getBoundingClientRect();
      tip.style.insetInlineStart = ''; tip.style.left = Math.min(pr.width - 180, Math.max(0, r.left - pr.left + r.width / 2 - 90)) + 'px';
    });
    hit.addEventListener('mouseleave', () => { tip.hidden = true; });
    svg.append(hit);
  });
  const legend = h('div', { class: 'legend' }, series.map(s => h('span', null, h('i', { class: 'sw', style: `background:var(${s.color})` }), s.label)));
  return h('div', { class: 'chart-box' }, legend, h('div', { class: 'chart-holder' }, svg, tip));
}
function roundTop(x, y, w, hgt, r) { return `M${x},${y + hgt}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + hgt}Z`; }
function niceMax(v) { const p = Math.pow(10, Math.floor(Math.log10(v))); for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p; return 10 * p; }
function short(v) { return v >= 1e6 ? (v / 1e6).toFixed(v >= 1e7 ? 0 : 1) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(0) + 'K' : String(Math.round(v)); }

// ---------- reading Excel / CSV files into rows of objects ----------
export async function readSheet(file) {
  const buf = await file.arrayBuffer();
  if (/\.(csv|txt)$/i.test(file.name)) {
    let text = new TextDecoder('utf-8').decode(buf);
    if (text.includes('\uFFFD')) text = new TextDecoder('windows-1254').decode(buf); // Turkish Windows encoding
    return parseCSV(text.replace(/^\uFEFF/, ''));
  }
  const wb = window.XLSX.read(buf, { type: 'array', cellDates: true, raw: false });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = window.XLSX.utils.sheet_to_json(ws, { defval: '', raw: true });
  return rows;
}

// CSV with quoted fields; the delimiter (, ; or tab) is detected from the header line.
export function parseCSV(text) {
  const first = text.split(/\r?\n/)[0] || '';
  const delim = [';', '\t', ','].map(d => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = (rows.shift() || []).map((x, i) => x.trim() || 'col' + (i + 1));
  return rows.filter(r => r.some(c => c.trim())).map(r => Object.fromEntries(head.map((hd, i) => [hd, (r[i] || '').trim()])));
}

// Parse dates like 31.12.2026, 31/12/2026, 2026-12-31, Excel serials, Date objects.
export function parseDate(v) {
  if (!v && v !== 0) return '';
  if (v instanceof Date && !isNaN(v)) return new Date(v.getTime() - v.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  if (typeof v === 'number') { const d = new Date(Math.round((v - 25569) * 864e5)); return d.toISOString().slice(0, 10); }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/);
  if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  return '';
}
// Parse amounts like 1.234,56 (Turkish), 1,234.56, -500, "₺ 1.200".
export function parseAmount(v) {
  if (typeof v === 'number') return v;
  let s = String(v || '').replace(/[^\d,.\-]/g, '');
  if (!s) return 0;
  const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
  if (lc > ld) s = s.replace(/\./g, '').replace(',', '.'); else s = s.replace(/,/g, '');
  return Number(s) || 0;
}

export function download(name, text, type = 'application/json') {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a); a.click(); a.remove();
}

export const lang = () => getLang();
