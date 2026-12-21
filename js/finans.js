// Finans — the screens of Eganis "Finans": collections (Tahsilat Girişi), payments (Ödeme Çıkışı)
// and the collection / payment analysis reports (Tahsilat / Ödeme Analiz Raporu).
// Collections and payments are ordinary money moves, so balances, contracts and the ledger all see them.
import { t } from './i18n.js';
import { db, upsert, remove, byId, today, BASE, CURS, SYM, BILL_CATS, sync } from './store.js';
import * as C from './calc.js';
import * as G from './gl.js';
import { h, num, money, fdate, toast, modal, form, table, badge } from './ui.js';
import { tlKur, rateFor } from './genel.js';

let rerender = () => {};
export function setFinansRerender(f) { rerender = f; }

const n = v => Number(v) || 0;
const r2 = v => Math.round(v * 100) / 100;
const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);
const toolbar = (...items) => h('div', { class: 'toolbar' }, items);
const who = () => sync.user ? sync.user.email : 'local';
const whoTxt = v => v === 'local' ? t('gm_local') : v || '';
const stamp = d => d ? fdate(d.slice(0, 10)) + ' ' + d.slice(11, 16) : '';
const curName = c => SYM[c] + ' - ' + t(c);
const sel = (options, value, onchange, attrs = {}) => h('select', Object.assign({ onchange: e => onchange(e.target.value) }, attrs), options.map(([v, l]) => h('option', { value: v, selected: String(v) === String(value ?? '') }, l)));

const PTYPES = ['cash', 'card', 'transfer', 'cheque', 'senet'];
const ACC_FOR = { cash: 'cash', card: 'card', transfer: 'bank', cheque: 'bank', senet: 'cash' };
// The partner ("Cari") of a move, as one value: cu:… / su:… / iv:…
const KIND_OF = { cu: 'receipt', su: 'supplier', iv: 'investor' };
const PFX_OF = { receipt: 'cu', supplier: 'su', investor: 'iv' };
const cariOf = m => PFX_OF[m.kind] && m.partyId ? PFX_OF[m.kind] + ':' + m.partyId : '';
const COLL = { cu: 'customers', su: 'suppliers', iv: 'investors' };
const cariRec = v => { const [p, id] = (v || '').split(':'); return COLL[p] ? byId(COLL[p], id) : null; };
const cariName = m => (cariRec(cariOf(m)) || {}).name || '';
const cariOpts = () => [['', '—'],
  ...db.customers.map(x => ['cu:' + x.id, '👤 ' + x.name]), ...db.suppliers.map(x => ['su:' + x.id, '🏭 ' + x.name]), ...db.investors.map(x => ['iv:' + x.id, '◔ ' + x.name])];
const SHOWN = new Set(['receipt', 'supplier', 'investor', 'expense', 'other']);
const accName = id => (byId('accounts', id) || {}).name || '';
const plate = id => (byId('cars', id) || {}).plate || '';
const prodName = id => id ? G.accLabel(id) : '';
const nextDoc = dir => String(db.moves.filter(m => m.dir === dir).reduce((mx, m) => Math.max(mx, /^\d+$/.test(m.docNo || '') ? +m.docNo : 0), 0) + 1);

// =====================================================================
// Tahsilat Girişi / Ödeme Çıkışı — lists
// =====================================================================
const st = { in: { from: '', to: '' }, out: { from: '', to: '' } };
function moveList(dir) {
  const s = st[dir];
  if (!s.from) { s.from = C.addDays(today(), -90); s.to = today(); }
  const list = db.moves.filter(m => m.dir === dir && SHOWN.has(m.kind) && m.date >= s.from && m.date <= s.to)
    .sort((a, b) => (a.date + (a.createdAt || '') < b.date + (b.createdAt || '') ? 1 : -1));
  const kur = m => n(m.tlKur) || tlKur(C.moneyCur(m), m.date);
  const cols = [
    { label: '', nosort: 1, get: m => h('span', { class: 'row-acts' },
      h('button', { class: 'small ghost', title: t('edit'), 'aria-label': t('edit'), onclick: () => moveEditor(m, dir) }, '✎'),
      h('button', { class: 'small ghost', title: t('del'), 'aria-label': t('del'), onclick: () => del(m) }, '🗑')) },
    { label: t('gm_cari'), get: cariName, text: m => cariName(m) + ' ' + (m.docNo || '') + ' ' + (m.note || '') + ' ' + plate(m.carId) },
    { label: t('gm_txDate'), get: m => fdate(m.date), sort: m => m.date },
    { label: t('gm_docNo'), get: m => m.docNo || '', sort: m => n(m.docNo) },
    { label: t('fn_ptype'), get: m => t('fn_pt_' + (m.ptype || ptypeGuess(m))) },
    { label: t('amount'), num: 1, get: m => num(m.amount), sort: m => C.baseOf(m), x: m => n(m.amount) },
    { label: t('fn_cur'), get: m => curName(C.moneyCur(m)) },
    { label: t('gm_fxRate'), num: 1, get: m => num(kur(m)), x: kur },
    { label: t('fn_payAcc'), get: m => accName(m.accountId) },
    { label: t('gm_desc'), get: m => m.note || '' },
    { label: t('gm_car'), get: m => plate(m.carId) },
    { label: t('gm_contract'), get: m => (byId('contracts', m.contractId) || {}).no || '' },
    { label: t('fn_prod'), get: m => prodName(m.prod || (m.kind === 'expense' ? m.glAccount : '')) },
    { label: t('gm_createdAt'), get: m => stamp(m.createdAt), sort: m => m.createdAt || '' },
    { label: t('gm_createdBy'), get: m => whoTxt(m.createdBy) },
    { label: t('gm_updatedAt'), get: m => stamp(m.updatedAt), sort: m => m.updatedAt || '' },
    { label: t('gm_updatedBy'), get: m => whoTxt(m.updatedBy) }];
  const xlsx = h('button', { class: 'ghost', onclick: () => {
    if (!window.XLSX) { toast('XLSX ✕', true); return; }
    const c2 = cols.slice(1), txt = v => v && v.textContent !== undefined ? v.textContent : v;
    const ws = XLSX.utils.aoa_to_sheet([c2.map(c => c.label), ...list.map(r => c2.map(c => c.x ? r2(c.x(r)) : txt(c.get(r)) ?? ''))]);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Dakik'); XLSX.writeFile(wb, (dir === 'in' ? 'tahsilat' : 'odeme') + '-' + today() + '.xlsx');
  } }, '⬇ Excel');
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t(dir === 'in' ? 'nav_fnReceipt' : 'nav_fnPayment')), h('span', { class: 'grow' }),
      h('span', { class: 'muted' }, t('date') + ':'),
      h('div', { class: 'period' },
        h('label', null, t('from'), h('input', { type: 'date', value: s.from, onchange: e => { s.from = e.target.value; } })),
        h('label', null, t('to'), h('input', { type: 'date', value: s.to, onchange: e => { s.to = e.target.value; } })),
        h('button', { class: 'small', onclick: () => rerender() }, '⌕ ' + t('gm_filter'))),
      xlsx, h('button', { class: 'primary', onclick: () => moveEditor({}, dir) }, '+ ' + t('fn_newRec'))),
    h('section', { class: 'card gm-list' }, h('h2', null, t('gm_records', { n: list.length })),
      table(cols, list, { onRow: m => moveEditor(m, dir), search: true,
        foot: cols.map((c, i) => i === 1 ? t('total') : c.label === t('amount') ? '≈ ' + money(sum(list, C.baseOf), BASE) : '') })));
}
const ptypeGuess = m => { const a = byId('accounts', m.accountId) || {}; return m.checkId ? 'cheque' : a.type === 'bank' ? 'transfer' : a.type === 'card' ? 'card' : 'cash'; };
function del(m) {
  if (m.checkId || m.batchId) { toast(t('fn_linkedDel'), true); return; }
  if (!confirm(t('confirmDelete'))) return;
  try { remove('moves', m.id); } catch (e) { if (!e.locked) throw e; return; }
  rerender();
}
export const fnReceipt = () => moveList('in');
export const fnPayment = () => moveList('out');

// =====================================================================
// The entry form (same fields and order as Eganis), with "Muhasebe Boyutları": vehicle, contract, product / expense.
// =====================================================================
export function moveEditor(mv, dir) {
  const isIn = dir === 'in';
  const rec = Object.assign({ date: today(), ptype: 'cash', docNo: nextDoc(dir), cur: 'TRY' }, JSON.parse(JSON.stringify(mv)));
  if (mv.id) { rec.cur = C.moneyCur(mv); rec.cari = cariOf(mv); rec.ptype = mv.ptype || ptypeGuess(mv); if (mv.kind === 'expense' && !rec.prod) rec.prod = mv.glAccount || ''; }
  if (rec.tlKur === undefined || rec.tlKur === '') rec.tlKur = tlKur(rec.cur, rec.date);
  const accOpts = (cur, pt) => {
    const all = db.accounts.filter(a => a.cur === cur), pref = all.filter(a => a.type === ACC_FOR[pt]);
    return [['', t('fn_choose')], ...(pref.length ? [...pref, ...all.filter(a => !pref.includes(a))] : all).map(a => [a.id, a.name])];
  };
  const contractOpts = cari => [['', '—'], ...db.contracts.filter(k => !cari || 'cu:' + k.customerId === cari).sort((a, b) => a.date < b.date ? 1 : -1).map(k => [k.id, k.no + ' · ' + plate(k.carId)])];
  const prodOpts = () => [['', '—'], ...G.allAccounts().filter(a => !a.deprecated && !a.id.startsWith('m:') && (isIn ? (G.isIncome(a) || a.role === 'deposit' || a.type === 'liability_current') : !G.isIncome(a))).map(a => [a.id, a.code + ' - ' + G.accName(a)])];
  const setOpts = (el, opts, keep) => { const v = el.value; el.replaceChildren(...opts.map(([a, b]) => h('option', { value: a }, b))); el.value = keep && opts.some(o => String(o[0]) === v) ? v : !keep && opts.length > 1 ? opts[1][0] : ''; };
  let m;
  const f = form([
    { k: 'cari', label: t('gm_cari'), type: 'select', options: cariOpts(), full: 1, onchange: (v, i) => { setOpts(i.contractId, contractOpts(v.cari), true); } },
    { k: 'date', label: t('gm_txDate'), type: 'date', req: 1, onchange: (v, i) => { i.tlKur.value = tlKur(v.cur, v.date) || ''; } },
    { k: 'docNo', label: t('gm_docNo') },
    { k: 'amount', label: t('amount'), type: 'number', req: 1 },
    { k: 'cur', label: t('fn_cur'), type: 'select', options: CURS.map(c => [c, curName(c)]), onchange: (v, i) => { i.tlKur.value = tlKur(v.cur, v.date) || ''; setOpts(i.accountId, accOpts(v.cur, v.ptype)); } },
    { k: 'tlKur', label: t('gm_fxRate'), type: 'number' },
    { k: 'ptype', label: t('fn_ptype'), type: 'select', options: PTYPES.map(p => [p, t('fn_pt_' + p)]), onchange: (v, i) => setOpts(i.accountId, accOpts(v.cur, v.ptype)) },
    { k: 'accountId', label: t('fn_cashAcc'), type: 'select', options: accOpts(rec.cur, rec.ptype), full: 1 },
    { k: 'note', label: t('gm_desc'), full: 1 },
    { type: 'section', label: t('fn_dims') },
    { k: 'carId', label: t('gm_car'), type: 'select', options: [['', '—'], ...db.cars.map(c => [c.id, c.plate])] },
    { k: 'contractId', label: t('gm_contract'), type: 'select', options: contractOpts(rec.cari), onchange: (v, i) => { const k = byId('contracts', v.contractId); if (k) { i.carId.value = k.carId; if (!i.cari.value) i.cari.value = 'cu:' + k.customerId; } } },
    { k: 'prod', label: isIn ? t('fn_prod') : t('fn_prodExp'), type: 'select', options: prodOpts() }], rec, v => store(v), { submitLabel: '💾 ' + t('gm_save') });
  f.inputs.tlKur.step = '0.00001';
  if (!mv.id && !rec.accountId) setOpts(f.inputs.accountId, accOpts(rec.cur, rec.ptype));
  else f.inputs.accountId.value = rec.accountId || '';
  function store(v) {
    const acc = byId('accounts', v.accountId);
    if (!acc) { toast(t('fn_cashAcc') + ': ' + t('required'), true); return; }
    if (acc.cur !== v.cur) { toast(t('fn_curMismatch'), true); return; }
    if (n(v.amount) <= 0) { toast(t('amount') + ': ' + t('required'), true); return; }
    if (!v.cari && v.contractId) v.cari = 'cu:' + byId('contracts', v.contractId).customerId;
    const [pfx, pid] = (v.cari || '').split(':');
    const kind = KIND_OF[pfx] || (isIn ? 'other' : 'expense');
    const out = Object.assign({}, mv, {
      date: v.date, dir, docNo: v.docNo, amount: n(v.amount), accountId: acc.id, ptype: v.ptype, note: v.note, carId: v.carId || '',
      prod: v.prod || '', kind, partyId: KIND_OF[pfx] ? pid : '' });
    out.contractId = kind === 'receipt' && v.contractId ? v.contractId : '';
    if (kind === 'expense' || kind === 'other') out.glAccount = v.prod || ''; else if (!mv.glAccount) delete out.glAccount;
    if (!out.contractId) delete out.contractId;
    out.tlKur = acc.cur === 'TRY' ? 1 : n(v.tlKur);
    out.rate = rateFor({ cur: acc.cur, date: v.date, tlKur: out.tlKur });
    if (!out.rate) { toast(t('noRate'), true); return; }
    const now = new Date().toISOString();
    if (!out.createdAt) { out.createdAt = now; out.createdBy = who(); }
    out.updatedAt = now; out.updatedBy = who();
    try { upsert('moves', out); } catch (e) { if (!e.locked) throw e; return; }
    toast(t('saved')); m.close(); rerender();
  }
  const extra = h('div', { class: 'row' },
    h('button', { class: 'ghost', onclick: () => { m.close(); moveEditor({}, dir); } }, '+ ' + t('gm_new')),
    h('span', { class: 'grow' }),
    mv.id ? h('button', { class: 'danger', onclick: () => { m.close(); del(mv); } }, t('del')) : null);
  m = modal(t(isIn ? 'nav_fnReceipt' : 'nav_fnPayment'), [f, extra], { wide: 1 });
  m.dlg.classList.add('fn-modal');
}

// =====================================================================
// Tahsilat / Ödeme Analiz Raporu — per partner: cash, bank, cheque, promissory note, total.
// =====================================================================
const rs = { in: { cur: 'TRY', cari: '', name: '', code: '', from: '', to: '' }, out: { cur: 'TRY', cari: '', name: '', code: '', from: '', to: '' } };
const codeOf = v => { const r = cariRec(v) || {}; return r.mzCode || r.code || ''; };
function analysis(dir) {
  const s = rs[dir], rows = new Map();
  const inRange = d => (!s.from || d >= s.from) && (!s.to || d <= s.to);
  const row = cari => { if (!rows.has(cari)) rows.set(cari, { cari, cash: 0, bank: 0, cek: 0, senet: 0 }); return rows.get(cari); };
  for (const m of db.moves) {
    if (m.dir !== dir || !SHOWN.has(m.kind) || m.checkId || !inRange(m.date) || C.moneyCur(m) !== s.cur) continue;
    const c = cariOf(m); if (!c) continue;
    const a = byId('accounts', m.accountId) || {};
    row(c)[m.ptype === 'senet' ? 'senet' : m.ptype === 'cheque' ? 'cek' : a.type === 'cash' ? 'cash' : 'bank'] += n(m.amount);
  }
  // cheques and notes received (in) / given (out) count when they change hands
  for (const q of db.checks) {
    if (q.type !== dir || !q.partyId || !inRange(q.date) || (q.cur || BASE) !== s.cur) continue;
    row((dir === 'in' ? 'cu:' : 'su:') + q.partyId)[q.form === 'senet' ? 'senet' : 'cek'] += n(q.amount);
  }
  const name = s.name.trim().toLocaleLowerCase();
  return [...rows.values()].filter(r => (!s.cari || r.cari === s.cari) && (!name || ((cariRec(r.cari) || {}).name || '').toLocaleLowerCase().includes(name)) && (!s.code || codeOf(r.cari).startsWith(s.code)))
    .map(r => Object.assign(r, { total: r.cash + r.bank + r.cek + r.senet })).filter(r => Math.abs(r.total) > 0.004).sort((a, b) => b.total - a.total);
}
function analysisPage(dir) {
  const s = rs[dir], list = analysis(dir);
  const lbl = r => { const c = codeOf(r.cari), nm = (cariRec(r.cari) || {}).name || '?'; return c ? c + ' - ' + nm : nm; };
  const field = (label, input) => h('div', { class: 'field' }, h('label', null, label), input);
  const filters = h('div', { class: 'form' }, h('div', { class: 'grid' },
    field(t('fn_curType'), sel(CURS.map(c => [c, t(c)]), s.cur, v => { s.cur = v; })),
    field(t('fn_accCode'), sel(cariOpts().map(([v, l]) => [v, v ? (codeOf(v) ? codeOf(v) + ' - ' : '') + l.replace(/^\S+ /, '') : t('fn_choose')]), s.cari, v => { s.cari = v; })),
    field(t('fn_accName'), h('input', { value: s.name, oninput: e => { s.name = e.target.value; } })),
    field(t('fn_codeFilter'), h('input', { value: s.code, dir: 'ltr', placeholder: '120.01', oninput: e => { s.code = e.target.value.trim(); } })),
    field(t('fn_firstDate'), h('input', { type: 'date', value: s.from, onchange: e => { s.from = e.target.value; } })),
    field(t('fn_lastDate'), h('input', { type: 'date', value: s.to, onchange: e => { s.to = e.target.value; } }))),
    h('div', { class: 'form-actions' }, h('button', { class: 'primary', onclick: () => rerender() }, '⌕ ' + t('gm_filter'))));
  const M = v => num(v);
  const cols = [
    { label: t('gm_accCodeName'), get: lbl, sort: r => codeOf(r.cari) },
    { label: t('fn_kasa'), num: 1, get: r => M(r.cash), sort: r => r.cash, x: r => r.cash },
    { label: t('fn_banka'), num: 1, get: r => M(r.bank), sort: r => r.bank, x: r => r.bank },
    { label: t('fn_cek'), num: 1, get: r => M(r.cek), sort: r => r.cek, x: r => r.cek },
    { label: t('fn_senet'), num: 1, get: r => M(r.senet), sort: r => r.senet, x: r => r.senet },
    { label: t('total'), num: 1, get: r => h('strong', null, M(r.total)), sort: r => r.total, x: r => r.total }];
  const xlsx = h('button', { class: 'ghost', onclick: () => {
    if (!window.XLSX) { toast('XLSX ✕', true); return; }
    const ws = XLSX.utils.aoa_to_sheet([cols.map(c => c.label), ...list.map(r => cols.map((c, i) => i ? r2(c.x(r)) : lbl(r)))]);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Dakik'); XLSX.writeFile(wb, (dir === 'in' ? 'tahsilat-analiz' : 'odeme-analiz') + '-' + today() + '.xlsx');
  } }, '⬇ Excel');
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t(dir === 'in' ? 'nav_fnReceiptRep' : 'nav_fnPaymentRep')), h('span', { class: 'grow' }), xlsx),
    h('section', { class: 'card' }, filters),
    h('section', { class: 'card gm-list' }, h('h2', null, t('gm_records', { n: list.length }) + ' · ' + SYM[s.cur]),
      table(cols, list, { search: true, foot: [t('total'), ...['cash', 'bank', 'cek', 'senet', 'total'].map(k => M(sum(list, r => r[k])))] })));
}
export const fnReceiptRep = () => analysisPage('in');
export const fnPaymentRep = () => analysisPage('out');
