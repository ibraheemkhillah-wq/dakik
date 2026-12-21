// Genel Muhasebe — the screens of Eganis "Genel Muhasebe → İşlemler", kept in the same order and with the same inputs:
// monthly invoice run (Aylık Fatura Oluştur), sales invoices (Satış Faturası), expense invoices (Gider Faturası),
// e-document tracking (E-Belge Takibi) and accounting vouchers (Muhasebe Fişi).
// Everything is stored in the existing collections (invoices, moves, entries), so the rest of Dakik sees it.
import { t } from './i18n.js';
import { db, upsert, remove, byId, today, rateOn, BASE, CURS, SYM, BILL_CATS, sync } from './store.js';
import * as C from './calc.js';
import * as G from './gl.js';
import { h, num, money, fdate, toast, modal, form, table, badge } from './ui.js';
import { linesEditor, entryForm, nextEntryNo } from './acct.js';

let rerender = () => {};
export function setGenelRerender(f) { rerender = f; }

const n = v => Number(v) || 0;
const r2 = v => Math.round(v * 100) / 100;
const r4 = v => Math.round(v * 10000) / 10000;
const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);
const clone = o => JSON.parse(JSON.stringify(o || {}));
const card = (title, ...body) => h('section', { class: 'card' }, title ? h('h2', null, title) : null, body);
const toolbar = (...items) => h('div', { class: 'toolbar' }, items);
const sel = (options, value, onchange, attrs = {}) => h('select', Object.assign({ onchange: e => onchange(e.target.value) }, attrs), options.map(([v, l]) => h('option', { value: v, selected: String(v) === String(value ?? '') }, l)));
const optLabel = (opts, v) => (opts.find(o => String(o[0]) === String(v ?? '')) || ['', ''])[1];
const firstOfMonth = () => today().slice(0, 7) + '-01';
const firstOfYear = () => today().slice(0, 4) + '-01-01';
const who = () => sync.user ? sync.user.email : 'local';
const whoTxt = v => v === 'local' ? t('gm_local') : v || '';
// Texts written onto the documents themselves stay in Turkish, as on Eganis' invoices.
const RENT_INV = 'Araç Kiralama Faturası', LEASE_INV = 'Araç Kira Alış Faturası';
const stamp = (d) => d ? fdate(d.slice(0, 10)) + ' ' + d.slice(11, 16) : '';
const tick = v => v ? '✓' : '';

// Eganis shows rates as liras per unit of the document currency ("$ 51.2318").
export const tlKur = (cur, date) => {
  if ((cur || BASE) === 'TRY') return 1;
  const tr = rateOn('TRY', date), r = (cur || BASE) === BASE ? 1 : rateOn(cur, date);
  return tr && r ? r4(tr / r) : 0;
};
// Units per dollar for a document, from its currency and its lira rate.
export function rateFor(rec) {
  const c = rec.cur || BASE, tr = rateOn('TRY', rec.date);
  if (c === BASE) return 1;
  if (c === 'TRY') return tr;
  return n(rec.tlKur) && tr ? tr / n(rec.tlKur) : rateOn(c, rec.date);
}

const UNITS = ['pc', 'day', 'month', 'km', 'hour', 'lt'];
const PAY = ['cash', 'card', 'transfer', 'cheque', 'senet', 'open'];
const DOC_TYPES = ['general', 'invoice', 'receipt', 'smm', 'gp', 'other'];
const HT_MANUAL = ['mahsup', 'tahsilat', 'tediye', 'dekont', 'havaleIn', 'havaleOut', 'virman', 'acilis', 'kapanis'];
const unitOpts = () => UNITS.map(u => [u, t('gm_u_' + u)]);
const payOpts = () => PAY.map(p => [p, t('gm_pm_' + p)]);
const docTypeOpts = () => DOC_TYPES.map(p => [p, t('gm_dt_' + p)]);
const curOpts = () => CURS.map(c => [c, SYM[c] + ' ' + t(c)]);
const carOpts = () => [['', '—'], ...db.cars.map(c => [c.id, c.plate + (c.model ? ' · ' + c.model : '')])];
const anOpts = () => [['', '—'], ...db.analytic.map(a => [a.id, (a.code ? a.code + ' ' : '') + a.name])];
const accOpts = (filter = () => true) => [['', '—'], ...G.allAccounts().filter(a => !a.deprecated && filter(a)).map(a => [a.id, a.code + ' - ' + G.accName(a)])];
const moneyAccOpts = () => [['', '—'], ...db.accounts.map(a => [a.id, a.name + ' (' + a.cur + ')'])];
const partnerOpts = () => [['', '—'],
  ...db.customers.map(x => ['cu:' + x.id, '👤 ' + x.name]), ...db.suppliers.map(x => ['su:' + x.id, '🏭 ' + x.name]),
  ...db.investors.map(x => ['iv:' + x.id, '◔ ' + x.name]), ...db.loans.map(x => ['ln:' + x.id, '🏦 ' + x.name])];
// Taxes offered on a line: with "Tevkifatlı Fatura" ticked, the withholding rates; otherwise the plain ones.
const taxOpts = (scope, tevk, keep) => [['', '—'], ...db.taxes.filter(x => x.id === keep || (x.active !== false && x.scope === scope && (x.kind === 'stopaj' ? !tevk : !!n(x.tevk) === !!tevk))).map(x => [x.id, x.name])];
const values = k => [...new Set(db.invoices.map(i => i[k]).filter(Boolean))];

function period(st) {
  return h('div', { class: 'period' },
    h('label', null, t('from'), h('input', { type: 'date', value: st.from, onchange: e => { st.from = e.target.value; } })),
    h('label', null, t('to'), h('input', { type: 'date', value: st.to, onchange: e => { st.to = e.target.value; } })),
    h('button', { class: 'small', onclick: () => rerender() }, '⌕ ' + t('gm_filter')));
}
function xlsx(name, cols, rows) {
  return h('button', { class: 'ghost', onclick: () => {
    if (!window.XLSX) { toast('XLSX ✕', true); return; }
    const txt = v => v && v.textContent !== undefined ? v.textContent : v;
    const ws = XLSX.utils.aoa_to_sheet([cols.map(c => c.label), ...rows.map(r => cols.map(c => { const v = c.x ? c.x(r) : txt(c.get(r)); return typeof v === 'number' ? r2(v) : v ?? ''; }))]);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Dakik'); XLSX.writeFile(wb, name + '-' + today() + '.xlsx');
  } }, '⬇ Excel');
}

// =====================================================================
// Invoice amounts as Eganis shows them: gross, discount, VAT base, VAT, withholding, net — in the currency and in TL.
// =====================================================================
const lineGross = l => n(l.qty === '' || l.qty === undefined ? 1 : l.qty) * n(l.price);
function totals(rec) {
  const x = C.invTotals(rec), brut = sum(rec.lines || [], lineGross);
  return { brut, disc: brut - sum(rec.lines || [], C.lineAmount), base: x.base, tax: x.tax, wh: x.wh, net: x.gross };
}
const nextNo = (type, date) => {
  const pre = (type === 'out_invoice' ? 'INV' : type === 'in_invoice' ? 'BILL' : type === 'out_refund' ? 'RINV' : 'RBILL') + '/' + date.slice(0, 4) + '/';
  const max = db.invoices.filter(i => (i.no || '').startsWith(pre)).reduce((m, i) => Math.max(m, +i.no.slice(pre.length) || 0), 0);
  return pre + String(max + 1).padStart(4, '0');
};
const partnerOf = i => byId(i.type.startsWith('out') ? 'customers' : 'suppliers', i.partnerId) || {};
const dueOf = i => i.due || (n(i.dueDays) ? C.addDays(i.date, n(i.dueDays)) : i.date);

// =====================================================================
// Satış Faturası / Gider Faturası — lists
// =====================================================================
const lst = { sale: { from: '', to: '' }, exp: { from: '', to: '' } };
function docList(sale) {
  const st = lst[sale ? 'sale' : 'exp'];
  if (!st.from) { st.from = firstOfYear(); st.to = today(); }
  const type = sale ? 'out_invoice' : 'in_invoice';
  const list = db.invoices.filter(i => i.type === type && i.date >= st.from && i.date <= st.to)
    .sort((a, b) => (a.date + (a.no || '') < b.date + (b.no || '') ? 1 : -1));
  const kur = i => n(i.tlKur) || tlKur(i.cur, i.date);
  const cols = [
    { label: t('gm_recNo'), get: i => i.no || '—', sort: i => i.no || '' },
    { label: t('status'), get: i => i.state === 'cancel' ? badge(t('gm_cancelled'), 'bad') : i.state === 'draft' ? badge(t('st_draft')) : C.bookLines(i).length ? badge(t('st_posted'), 'ok') : badge(t('ps_linked'), 'info'), x: i => t('st_' + i.state) },
    { label: t('gm_txDate'), get: i => fdate(i.txDate || i.date), sort: i => i.txDate || i.date },
    { label: t('gm_docNo'), get: i => i.docNo || '', text: i => (i.docNo || '') + ' ' + (i.no || '') + ' ' + (partnerOf(i).name || '') + ' ' + (i.desc || '') },
    { label: t('gm_docDate'), get: i => fdate(i.date), sort: i => i.date },
    { label: sale ? t('gm_customer') : t('gm_seller'), get: i => partnerOf(i).name || '' },
    { label: t('gm_dueDate'), get: i => fdate(dueOf(i)), sort: dueOf },
    ...(!sale ? [{ label: t('gm_docType'), get: i => i.docType ? t('gm_dt_' + i.docType) : '' }, { label: t('gm_docSub'), get: i => i.docSub || '' }] : []),
    { label: t('gm_payMethod'), get: i => i.payMethod ? t('gm_pm_' + i.payMethod) : '' },
    ...(sale ? [{ label: t('gm_inst'), num: 1, get: i => i.inst ? String(i.inst) : '' }] : []),
    { label: t('gm_total'), num: 1, get: i => num(totals(i).net), sort: i => totals(i).net / (C.rateOf(i) || 1), x: i => totals(i).net },
    { label: t('gm_cur'), get: i => SYM[i.cur || BASE] + ' ' + (i.cur || BASE) },
    { label: t('gm_kur'), num: 1, get: i => String(kur(i)), x: kur },
    { label: t('gm_payRec'), get: i => tick(i.payNow) },
    { label: t('gm_payAcc'), get: i => (byId('accounts', i.payAcc) || {}).name || '' },
    { label: t('v_branch'), get: i => i.branch || '' },
    { label: t('gm_desc'), get: i => i.desc || '', cls: 'nowrap' },
    { label: t('gm_tevk'), get: i => tick(i.tevk) },
    { label: t('gm_notes'), get: i => i.note || '' },
    { label: t('gm_addr'), get: i => i.addr || '' },
    { label: t('gm_tevkAmt'), num: 1, get: i => totals(i).wh ? num(totals(i).wh) : '', x: i => totals(i).wh },
    { label: t('gm_cancelled'), get: i => tick(i.state === 'cancel') },
    { label: t('gm_cancelReason'), get: i => i.cancelReason || '' },
    { label: t('gm_createdAt'), get: i => stamp(i.createdAt), sort: i => i.createdAt || '' },
    { label: t('gm_createdBy'), get: i => whoTxt(i.createdBy) },
    { label: t('gm_updatedAt'), get: i => stamp(i.updatedAt), sort: i => i.updatedAt || '' },
    { label: t('gm_updatedBy'), get: i => whoTxt(i.updatedBy) }];
  const live = list.filter(i => i.state !== 'cancel');
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t(sale ? 'nav_gmSales' : 'nav_gmExpense')), h('span', { class: 'grow' }),
      h('span', { class: 'muted' }, t('gm_docDate') + ':'), period(st),
      xlsx(sale ? 'satis-faturasi' : 'gider-faturasi', cols, list),
      h('button', { class: 'primary', onclick: () => gmInvoice({ type }) }, '+ ' + t('gm_new'))),
    h('section', { class: 'card gm-list' }, h('h2', null, t('gm_records', { n: list.length })), table(cols, list, { onRow: gmInvoice, search: true,
      foot: cols.map((c, k) => k === 0 ? t('total') : c.label === t('gm_total') ? '≈ ' + money(sum(live, i => totals(i).net / (C.rateOf(i) || 1)), BASE) : '') })));
}
export const gmSales = () => docList(true);
export const gmExpense = () => docList(false);

// =====================================================================
// Satış Faturası / Gider Faturası — the editor
// =====================================================================
export function gmInvoice(inv) {
  const sale = (inv.type || 'out_invoice').startsWith('out');
  const rec = Object.assign({ type: sale ? 'out_invoice' : 'in_invoice', state: 'draft', date: today(), txDate: today(), cur: BASE,
    payMethod: sale ? 'open' : 'cash', docType: sale ? '' : 'general', lines: [] }, clone(inv));
  if (rec.tlKur === undefined || rec.tlKur === '') rec.tlKur = tlKur(rec.cur, rec.date);
  const newLine = () => sale ? { acc: C.roleAcc('rent'), qty: 1, unit: 'pc', tax: db.settings.defSaleTax || '' }
    : { cat: 'maintenance', acc: C.roleAcc('exp_maintenance') || C.roleAcc('exp_other'), qty: 1, unit: 'pc', tax: db.settings.defPurchTax || '' };
  if (!rec.lines.length) rec.lines.push(newLine());
  const cur = () => rec.cur || BASE, kur = () => n(rec.tlKur) || (cur() === 'TRY' ? 1 : 0);
  const M = v => money(v, cur()), TL = v => money(v * kur(), 'TRY');

  // ---- header (same order as Eganis)
  const pOpts = [['', '—'], ...(sale ? db.customers : db.suppliers).map(x => [x.id, x.name])];
  const fields = [
    { k: 'no', label: t('gm_recNo') },
    { k: 'txDate', label: t('gm_txDate'), type: 'date' },
    { k: 'docNo', label: sale ? t('gm_invNo') : t('gm_docNo') },
    { k: 'date', label: sale ? t('gm_invDate') : t('gm_docDate'), type: 'date', req: 1, onchange: (v, i) => {
      if (n(v.dueDays)) i.due.value = C.addDays(v.date, n(v.dueDays));
      i.tlKur.value = tlKur(v.cur, v.date) || ''; rec.date = v.date; rec.tlKur = Number(i.tlKur.value); redraw(); } },
    { k: 'partnerId', label: sale ? t('gm_customer') : t('gm_seller'), type: 'select', options: pOpts, req: 1 },
    { k: 'dueDays', label: t('gm_dueDays'), type: 'number', onchange: (v, i) => { i.due.value = n(v.dueDays) ? C.addDays(v.date, n(v.dueDays)) : ''; } },
    { k: 'due', label: t('gm_dueDate'), type: 'date' },
    ...(!sale ? [{ k: 'docType', label: t('gm_docType'), type: 'select', options: docTypeOpts() },
      { k: 'docSub', label: t('gm_docSub'), type: 'combo', options: values('docSub') }] : []),
    { k: 'payMethod', label: t('gm_payMethod'), type: 'select', options: payOpts() },
    ...(sale ? [{ k: 'inst', label: t('gm_inst'), type: 'number' }] : []),
    { k: 'cur', label: t('gm_cur'), type: 'select', options: curOpts(), onchange: (v, i) => { i.tlKur.value = tlKur(v.cur, v.date) || ''; rec.cur = v.cur; rec.tlKur = Number(i.tlKur.value); redraw(); } },
    { k: 'tlKur', label: t('gm_kur'), type: 'number', help: t('gm_kurHelp'), onchange: v => { rec.tlKur = v.tlKur; redraw(); } },
    { k: 'tevk', label: sale ? t('gm_tevkInv') : t('gm_tevk'), type: 'check', onchange: v => { rec.tevk = v.tevk; const scope = sale ? 'sale' : 'purchase', ok = taxOpts(scope, rec.tevk).slice(1);
      // switch each line to the tax of the same rate on the other side (KDV %20 ⇄ KDV %20 — tevkifat)
      for (const l of rec.lines) { const old = C.taxOf(l.tax); if (!old) continue; const nw = ok.map(([id]) => C.taxOf(id)).find(x => n(x.rate) === n(old.rate)); l.tax = nw ? nw.id : ''; }
      drawLines(); } },
    { k: 'oiv', label: t('gm_oiv'), type: 'check' },
    { k: 'payNow', label: t('gm_payNow'), type: 'check' },
    { k: 'payAcc', label: t('gm_payAcc'), type: 'select', options: moneyAccOpts() },
    { k: 'branch', label: t('v_branch'), type: 'combo', options: [...values('branch'), ...db.cars.map(c => c.branch)] },
    { k: 'desc', label: t('gm_desc'), full: 1 }];
  const f = form(fields, rec, () => store('posted'), { submitLabel: '💾 ' + t('gm_save') });
  f.inputs.no.disabled = true; f.inputs.no.placeholder = t('gm_auto');
  f.inputs.tlKur.step = '0.0001';
  f.querySelector('.form-actions').remove();
  // quick add of a customer / supplier, as Eganis' "+" next to the name
  const addP = h('button', { type: 'button', class: 'small ghost', title: t('gm_addPartner'), onclick: () => {
    const name = prompt(sale ? t('gm_customer') : t('gm_seller')); if (!name || !name.trim()) return;
    const p = upsert(sale ? 'customers' : 'suppliers', { name: name.trim() });
    f.inputs.partnerId.append(h('option', { value: p.id }, p.name)); f.inputs.partnerId.value = p.id;
  } }, '+');
  f.inputs.partnerId.parentNode.querySelector('label').append(' ', addP);
  if (sale) f.inputs.partnerId.addEventListener('change', () => { const c = byId('customers', f.inputs.partnerId.value); if (c && !f2.inputs.addr.value) f2.inputs.addr.value = c.address || c.addr || ''; drawLines(); });

  // ---- lines
  const linesBox = h('div');
  const lineTotal = l => { const s = C.lineSplit(l); return s.base + s.tax; };
  const views = [
    { label: t('gm_priceTL'), num: 1, view: l => TL(n(l.price)) },
    { k: 'disc', label: t('gm_discPct'), type: 'number', num: 1 },
    { label: t('gm_discAmt'), num: 1, view: l => M(lineGross(l) - C.lineAmount(l)) },
    { k: 'tax', label: t('gm_kdv'), options: l => taxOpts(sale ? 'sale' : 'purchase', rec.tevk, l.tax) },
    { label: t('gm_kdvAmt'), num: 1, view: l => M(C.lineSplit(l).tax) },
    { label: t('gm_total'), num: 1, view: l => M(lineTotal(l)) }];
  const cols = sale ? [
    { k: 'acc', label: t('gm_product'), options: accOpts(a => G.isIncome(a) || a.type === 'liability_current' || a.type === 'asset_current') },
    { k: 'qty', label: t('qty'), type: 'number', num: 1 },
    { k: 'unit', label: t('gm_unit'), options: unitOpts() },
    { k: 'price', label: t('gm_unitPrice'), type: 'number', num: 1 },
    ...views,
    { k: 'car', label: t('gm_car'), options: carOpts() },
    { k: 'contract', label: t('gm_contract'), options: () => [['', '—'], ...db.contracts.filter(k => !f.inputs.partnerId.value || k.customerId === f.inputs.partnerId.value).map(k => [k.id, k.no])],
      after: (l, v) => { const k = byId('contracts', v); if (k) { l.car = k.carId; if (!f.inputs.desc.value) f.inputs.desc.value = RENT_INV + ' ' + ((byId('cars', k.carId) || {}).plate || '').replace(/\s+/g, ''); } } }]
    : [
    { k: 'cat', label: t('gm_expType'), options: [['', '—'], ...BILL_CATS.map(c => [c, t('c_' + c)])], after: (l, v) => { if (v) l.acc = C.roleAcc('exp_' + v) || l.acc; } },
    { k: 'acc', label: t('gm_accCode'), options: accOpts(a => !G.isIncome(a)) },
    { k: 'an', label: t('gm_costCenter'), options: anOpts() },
    { k: 'qty', label: t('qty'), type: 'number', num: 1 },
    { k: 'price', label: t('gm_unitPrice'), type: 'number', num: 1 },
    ...views,
    { k: 'car', label: t('gm_car'), options: carOpts() }];
  cols.newLine = newLine;
  const drawLines = () => { linesBox.replaceChildren(linesEditor(cols, rec.lines, drawTotals)); drawTotals(); };

  // ---- footer: notes, address, totals in the currency and in TL
  const f2 = form([{ k: 'note', label: t('gm_notes'), type: 'textarea' }, { k: 'addr', label: t('gm_addr'), type: 'textarea' }], rec, () => {});
  f2.querySelector('.form-actions').remove();
  const totBox = h('div', { class: 'totals' });
  function drawTotals() {
    const x = totals(rec), fx = cur() !== 'TRY';
    const row = (lb, v, cls) => h('tr', { class: cls || '' }, h('th', null, lb), fx ? h('td', { class: 'num' }, M(v)) : null, h('td', { class: 'num' }, TL(v)));
    const linked = rec.lines.some(l => C.linkedLine(rec, l));
    totBox.replaceChildren(h('table', { class: 'kv gm-tot' }, h('thead', null, h('tr', null, h('th'), fx ? h('th', { class: 'num' }, t('gm_inCur')) : null, h('th', { class: 'num' }, 'TL'))),
      h('tbody', null, row(t('gm_brut'), x.brut), row(t('gm_discount'), x.disc), row(t('gm_base'), x.base), row(t('gm_kdvAmt'), x.tax),
        x.wh ? row(t('gm_tevkAmt'), -x.wh) : null, row(t('gm_net'), x.net, 'total'))),
      ...(linked ? [h('p', { class: 'muted' }, 'ⓘ ' + t('gm_linkedNote'))] : []));
  }
  const redraw = () => drawLines();
  drawLines();

  // ---- save, cancel, delete
  let m;
  const read = () => {
    Object.assign(rec, f.read(), f2.read());
    delete rec.no; if (inv.no) rec.no = inv.no;
    rec.lines = rec.lines.filter(l => n(l.price) || l.contract);
    return rec;
  };
  function store(state) {
    read();
    if (!rec.partnerId) { toast((sale ? t('gm_customer') : t('gm_seller')) + ': ' + t('required'), true); return; }
    if (!rec.lines.length) { toast(t('addLine'), true); return; }
    if (rec.lines.some(l => !l.acc)) { toast((sale ? t('gm_product') : t('gm_accCode')) + ': ' + t('required'), true); return; }
    if (state === 'posted' && totals(rec).net <= 0) { toast(t('amount') + ': ' + t('required'), true); return; }
    if (cur() === 'TRY') rec.tlKur = 1;
    rec.rate = rateFor(rec); if (!rec.rate) { toast(t('noRate'), true); return; }
    if (rec.payNow && !rec.payAcc) { toast(t('gm_payAcc') + ': ' + t('required'), true); return; }
    if (state) rec.state = state;
    if (rec.state === 'posted' && !rec.no) rec.no = nextNo(rec.type, rec.date);
    const now = new Date().toISOString();
    if (!rec.createdAt) { rec.createdAt = now; rec.createdBy = who(); }
    rec.updatedAt = now; rec.updatedBy = who();
    try { upsert('invoices', rec); syncPay(rec); } catch (e) { if (!e.locked) throw e; return; }
    toast(t('saved')); m.close(); rerender();
  }
  const paidByHand = () => db.moves.some(x => x.invoiceId === rec.id && x.autoOf !== rec.id);
  const actions = h('div', { class: 'row' },
    rec.state !== 'cancel' ? h('button', { class: 'primary', onclick: () => store('posted') }, '💾 ' + t('gm_save')) : null,
    rec.state === 'draft' ? h('button', { onclick: () => store('draft') }, t('saveDraft')) : null,
    rec.id && rec.state === 'posted' ? h('button', { onclick: () => { m.close(); preview(rec); } }, '👁 ' + t('gm_preview')) : null,
    rec.id && rec.state === 'posted' && C.invBase(rec) > 0 && C.invoicePaid(rec) < C.invBase(rec) - 0.01 && !rec.payNow ? h('button', { onclick: async () => { m.close(); const A = await import('./acct.js'); A.registerPayment({ inv: rec }); } }, '💵 ' + t('registerPayment')) : null,
    h('span', { class: 'grow' }),
    rec.id && rec.state !== 'cancel' ? h('button', { class: 'danger', onclick: () => {
      if (paidByHand()) { toast(t('gm_hasPay'), true); return; }
      const why = prompt(t('gm_cancelReason')); if (why === null) return;
      Object.assign(rec, inv, { state: 'cancel', cancelReason: why, updatedAt: new Date().toISOString(), updatedBy: who() });
      try { upsert('invoices', rec); syncPay(rec); } catch (e) { if (!e.locked) throw e; return; }
      m.close(); rerender(); } }, '⊘ ' + t('gm_cancel')) : null,
    rec.id && !inv.no ? h('button', { class: 'danger', onclick: () => { if (!confirm(t('confirmDelete'))) return; remove('invoices', rec.id); m.close(); rerender(); } }, t('del')) : null);
  const head = rec.state === 'cancel' ? h('p', null, badge(t('gm_cancelled'), 'bad'), ' ', rec.cancelReason || '') : null;
  m = modal((sale ? t('nav_gmSales') : t('nav_gmExpense')) + (rec.no ? ' · ' + rec.no : ''), [head, f, h('h3', null, sale ? t('gm_products') : t('gm_expenses')), linesBox,
    h('div', { class: 'gm-foot' }, f2, totBox), actions], { wide: 1 });
  m.dlg.classList.add('gm-modal');
}

// "Ödeme Kaydı Oluştur": the invoice's payment, kept in step with it (one move, removed when unticked or cancelled).
function syncPay(rec) {
  const sale = C.isSale(rec);
  const auto = db.moves.find(x => x.autoOf === rec.id);
  const acc = rec.payNow && rec.state === 'posted' && byId('accounts', rec.payAcc);
  if (!acc) { if (auto) remove('moves', auto.id); return; }
  const book = C.bookLines(rec), linked = !book.length ? (rec.lines.find(l => l.contract) || {}).contract : '';
  const usd = C.invTotals(rec, book.length ? book : rec.lines).gross / (rec.rate || 1);
  const ar = acc.cur === BASE ? 1 : acc.cur === (rec.cur || BASE) ? rec.rate : rateOn(acc.cur, rec.date);
  const mv = Object.assign(auto || {}, { date: rec.date, accountId: acc.id, dir: sale ? 'in' : 'out', amount: r2(usd * ar), rate: ar,
    note: [rec.docNo || rec.no, rec.desc].filter(Boolean).join(' · '), kind: sale ? 'receipt' : 'supplier', partyId: rec.partnerId, autoOf: rec.id });
  if (linked) { mv.contractId = linked; delete mv.invoiceId; } else { mv.invoiceId = rec.id; delete mv.contractId; }
  upsert('moves', mv);
}

// Invoice preview (as the e-Arşiv / e-Fatura print).
function preview(i) {
  const x = totals(i), c = i.cur || BASE, k = n(i.tlKur) || tlKur(c, i.date) || 1, p = partnerOf(i);
  const M = v => money(v, c), TL = v => money(v * k, 'TRY');
  const ed = eDoc(i);
  const body = h('div', { class: 'print-area invoice' },
    h('div', { class: 'st-head' }, h('div', null, h('h2', null, db.settings.company), h('div', null, t('gm_et_' + ed.type) + ' · ' + t('gm_ep_' + ed.profile))),
      h('div', null, h('div', null, h('strong', null, p.name || '')), p.taxNo ? h('div', null, 'VKN/TCKN: ' + p.taxNo) : null, i.addr ? h('div', null, i.addr) : null,
        h('div', null, t('gm_invNo') + ': ' + (i.eNo || i.docNo || i.no || '')), h('div', null, t('gm_invDate') + ': ' + fdate(i.date)), h('div', null, t('gm_dueDate') + ': ' + fdate(dueOf(i))))),
    table([{ label: t('gm_product'), get: l => G.accName(G.acct(l.acc)) + (l.car ? ' · ' + ((byId('cars', l.car) || {}).plate || '') : ''), nosort: 1 },
      { label: t('qty'), num: 1, get: l => String(l.qty ?? 1) + ' ' + t('gm_u_' + (l.unit || 'pc')), nosort: 1 },
      { label: t('gm_unitPrice'), num: 1, get: l => M(l.price), nosort: 1 }, { label: t('gm_discPct'), num: 1, get: l => n(l.disc) ? l.disc + '%' : '', nosort: 1 },
      { label: t('gm_kdv'), get: l => (C.taxOf(l.tax) || {}).name || '', nosort: 1 },
      { label: t('gm_total'), num: 1, get: l => M(C.lineAmount(l)), nosort: 1 }], i.lines),
    h('table', { class: 'kv gm-tot' }, h('tbody', null, [[t('gm_brut'), x.brut], [t('gm_discount'), x.disc], [t('gm_base'), x.base], [t('gm_kdvAmt'), x.tax], ...(x.wh ? [[t('gm_tevkAmt'), -x.wh]] : []), [t('gm_net'), x.net]]
      .map(([lb, v], j, a) => h('tr', { class: j === a.length - 1 ? 'total' : '' }, h('th', null, lb), c !== 'TRY' ? h('td', { class: 'num' }, M(v)) : null, h('td', { class: 'num' }, TL(v)))))),
    c !== 'TRY' ? h('p', { class: 'muted' }, t('gm_kur') + ': ' + SYM[c] + ' ' + k) : null,
    i.desc ? h('p', null, i.desc) : null, i.note ? h('p', null, i.note) : null);
  modal((i.docNo || i.no || ''), [h('div', { class: 'row no-print' }, h('span', { class: 'grow' }), h('button', { class: 'ghost', onclick: () => window.print() }, '🖨 ' + t('print'))), body], { wide: 1 });
}

// =====================================================================
// E-Belge Takibi — e-Arşiv / e-Fatura status of each sales invoice (sending itself needs a GİB integrator).
// =====================================================================
const E_STATUS = ['', 'queue', 'sent', 'skip', 'cancel', 'error'];
function eDoc(i) {
  const p = byId('customers', i.partnerId) || {};
  const type = i.eType || (p.eFatura ? 'efatura' : 'earsiv');
  return { type, profile: i.eProfile || (type === 'efatura' ? 'temel' : 'earsiv'), status: i.eStatus || '' };
}
const ebState = { from: '', to: '', picked: new Set() };
export function gmEdoc() {
  if (!ebState.from) { ebState.from = firstOfMonth(); ebState.to = today(); }
  const list = db.invoices.filter(i => i.type === 'out_invoice' && i.state === 'posted' && i.date >= ebState.from && i.date <= ebState.to)
    .sort((a, b) => (a.date + (a.no || '') < b.date + (b.no || '') ? 1 : -1));
  const picked = () => list.filter(i => ebState.picked.has(i.id));
  const one = () => { const p = picked(); if (!p.length) { toast(t('gm_pickOne'), true); return null; } return p[0]; };
  const setStatus = (s, filter = () => true) => {
    const p = picked(); if (!p.length) { toast(t('gm_pickOne'), true); return; }
    let k = 0;
    for (const i of p) if (filter(i)) { upsert('invoices', Object.assign(i, { eStatus: s, eAt: new Date().toISOString() })); k++; }
    toast(t('gm_updatedN', { n: k })); rerender();
  };
  const all = h('input', { type: 'checkbox', 'aria-label': t('all'), checked: list.length && list.every(i => ebState.picked.has(i.id)),
    onchange: e => { for (const i of list) e.target.checked ? ebState.picked.add(i.id) : ebState.picked.delete(i.id); rerender(); } });
  const stBadge = s => badge(t('gm_es_' + (s || 'none')), s === 'sent' ? 'ok' : s === 'queue' ? 'info' : s === 'cancel' || s === 'error' ? 'bad' : s === 'skip' ? '' : 'warn');
  const cols = [
    { label: all, nosort: 1, get: i => h('input', { type: 'checkbox', checked: ebState.picked.has(i.id), 'aria-label': i.no, onchange: e => { e.target.checked ? ebState.picked.add(i.id) : ebState.picked.delete(i.id); } }) },
    { label: t('gm_recNo'), get: i => i.no || '', sort: i => i.no || '' },
    { label: t('gm_eType'), get: i => t('gm_et_' + eDoc(i).type) },
    { label: t('gm_eProfile'), get: i => t('gm_ep_' + eDoc(i).profile) },
    { label: t('gm_invDate'), get: i => fdate(i.date), sort: i => i.date },
    { label: t('gm_custName'), get: i => partnerOf(i).name || '', text: i => (partnerOf(i).name || '') + ' ' + (i.no || '') + ' ' + (i.eNo || '') },
    { label: t('gm_invAmount'), num: 1, get: i => num(totals(i).net), sort: i => totals(i).net / (C.rateOf(i) || 1) },
    { label: t('gm_taxCol'), num: 1, get: i => num(totals(i).tax) },
    { label: t('gm_cur'), get: i => SYM[i.cur || BASE] },
    { label: t('gm_eNo'), get: i => i.eNo || '' },
    { label: t('gm_integration'), get: i => stBadge(eDoc(i).status), sort: i => eDoc(i).status }];
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t('nav_gmEdoc')), h('span', { class: 'grow' }), h('span', { class: 'muted' }, t('gm_invDate') + ':'), period(ebState)),
    h('div', { class: 'row wrap' },
      h('button', { onclick: () => { const i = one(); if (i) gmInvoice(i); } }, '👁 ' + t('gm_view')),
      h('button', { class: 'primary', onclick: () => setStatus('queue', i => !['sent', 'cancel'].includes(i.eStatus)) }, '📤 ' + t('gm_toQueue')),
      h('button', { onclick: () => { const i = one(); if (i) preview(i); } }, '🔍 ' + t('gm_preview')),
      h('button', { onclick: () => { const i = one(); if (i) eDocForm(i); } }, '🧾 ' + t('gm_eView')),
      h('button', { onclick: () => setStatus('skip', i => i.eStatus !== 'sent') }, '⊘ ' + t('gm_noSend')),
      h('button', { class: 'danger', onclick: () => { if (confirm(t('gm_eCancelQ'))) setStatus('cancel'); } }, '✕ ' + t('gm_eCancel'))),
    h('p', { class: 'muted' }, 'ⓘ ' + t('gm_eNote')),
    h('section', { class: 'card gm-list' }, h('h2', null, t('gm_records', { n: list.length })), table(cols, list, { search: true,
      foot: ['', t('total'), '', '', '', '', '≈ ' + money(sum(list, i => totals(i).net / (C.rateOf(i) || 1)), BASE), '≈ ' + money(sum(list, i => totals(i).tax / (C.rateOf(i) || 1)), BASE), '', '', ''] })));
}
function eDocForm(i) {
  const d = eDoc(i), rec = { eType: d.type, eProfile: d.profile, eStatus: d.status, eNo: i.eNo || '', eUuid: i.eUuid || '' };
  let m;
  const f = form([
    { k: 'eType', label: t('gm_eType'), type: 'select', options: ['earsiv', 'efatura'].map(x => [x, t('gm_et_' + x)]) },
    { k: 'eProfile', label: t('gm_eProfile'), type: 'select', options: ['temel', 'ticari', 'earsiv'].map(x => [x, t('gm_ep_' + x)]) },
    { k: 'eNo', label: t('gm_eNo'), help: t('gm_eNoHelp') }, { k: 'eUuid', label: 'ETTN (UUID)' },
    { k: 'eStatus', label: t('gm_integration'), type: 'select', options: E_STATUS.map(s => [s, t('gm_es_' + (s || 'none'))]) }], rec, v => {
    if (v.eNo && v.eStatus !== 'cancel') v.eStatus = 'sent';
    upsert('invoices', Object.assign(i, v)); toast(t('saved')); m.close(); rerender();
  });
  m = modal(t('gm_eView') + ' · ' + (i.no || ''), [f]);
}

// =====================================================================
// Muhasebe Fişi — every journal entry Eganis-style, and manual vouchers kept in TL with per-line currency.
// =====================================================================
const vState = { from: '', to: '', ht: '' };
function moveType(e) {
  switch (e.src) {
    case 'contracts': return 'contract';
    case 'invoices': { const i = byId('invoices', e.doc); return i ? i.type : 'out_invoice'; }
    case 'bills': return 'bill';
    case 'moves': {
      const m = byId('moves', e.doc); if (!m) return 'dekont';
      if (m.kind === 'transfer') return 'virman';
      const a = byId('accounts', m.accountId) || {};
      if (a.type === 'bank') return m.dir === 'in' ? 'havaleIn' : 'havaleOut';
      if (a.type === 'cash') return m.dir === 'in' ? 'tahsilat' : 'tediye';
      return 'dekont';
    }
    case 'checks': return 'cek';
    case 'cars': return 'car';
    case 'assets': return 'amort';
    case 'loans': return 'kredi';
    case 'entries': { const r = byId('entries', e.doc) || {}; return r.ht || (r.kind === 'writeoff' ? 'dekont' : 'mahsup'); }
    default: return e.j === 'OPEN' || e.src === 'settings' ? 'acilis' : 'mahsup';
  }
}
function docInfo(e) {
  const src = e.doc && db[e.src] ? byId(e.src, e.doc) : null;
  const plate = id => ((byId('cars', id) || {}).plate || '');
  if (!src) return { no: e.ref || '', date: e.date, type: '', sub: '', desc: e.ref || '' };
  switch (e.src) {
    case 'invoices': return { no: src.docNo || src.no || '', date: src.date, type: src.docType ? t('gm_dt_' + src.docType) : t('gm_dt_invoice'), sub: src.docSub || '', desc: src.desc || (src.lines || []).map(l => l.desc).filter(Boolean).join(', ') };
    case 'contracts': return { no: src.no || '', date: src.date, type: t('gm_ht_contract'), sub: '', desc: t('gm_rentInv') + ' ' + plate(src.carId) };
    case 'bills': return { no: src.ref || '', date: src.date, type: t('gm_dt_invoice'), sub: t('c_' + src.category), desc: src.note || (src.carId ? plate(src.carId) : '') };
    case 'moves': return { no: src.ref || '', date: src.date, type: t('gm_dt_receipt'), sub: '', desc: src.note || '' };
    case 'entries': return { no: src.docNo || src.no || '', date: src.docDate || src.date, type: src.docType ? t('gm_dt_' + src.docType) : '', sub: src.docSub || '', desc: src.desc || src.ref || '' };
    default: return { no: src.no || src.ref || '', date: e.date, type: '', sub: '', desc: e.ref || src.name || src.plate || '' };
  }
}
export function gmVoucher() {
  if (!vState.from) { vState.from = firstOfMonth(); vState.to = today(); }
  const all = G.entries(), idx = new Map(all.map((e, k) => [e.id, k + 1]));
  const rows = all.filter(e => e.date >= vState.from && e.date <= vState.to).map(e => ({ e, ht: moveType(e), d: docInfo(e) }))
    .filter(r => !vState.ht || r.ht === vState.ht).reverse();
  const tot = r => sum(r.e.lines, l => l.dr);
  const hts = [...new Set(['mahsup', 'tahsilat', 'tediye', 'havaleIn', 'havaleOut', 'virman', 'dekont', 'out_invoice', 'out_refund', 'in_invoice', 'in_refund', 'bill', 'contract', 'cek', 'car', 'amort', 'kredi', 'acilis', 'kapanis'])];
  const cols = [
    { label: t('gm_recNo'), num: 1, get: r => String(idx.get(r.e.id)), sort: r => idx.get(r.e.id) },
    { label: t('gm_recDate'), get: r => fdate(r.e.date), sort: r => r.e.date },
    { label: t('gm_moveType'), get: r => t('gm_ht_' + r.ht), text: r => t('gm_ht_' + r.ht) + ' ' + r.d.no + ' ' + r.d.desc },
    { label: t('gm_docNo'), get: r => r.d.no },
    { label: t('gm_docDate'), get: r => fdate(r.d.date), sort: r => r.d.date },
    { label: t('gm_docType'), get: r => r.d.type },
    { label: t('gm_docSub'), get: r => r.d.sub },
    { label: t('gm_desc'), get: r => r.d.desc },
    { label: t('gm_amountUSD'), num: 1, get: r => money(tot(r), BASE), sort: tot, x: tot }];
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t('nav_gmVoucher')), h('span', { class: 'grow' }),
      sel([['', t('gm_allTypes')], ...hts.map(x => [x, t('gm_ht_' + x)])], vState.ht, v => { vState.ht = v; rerender(); }),
      h('span', { class: 'muted' }, t('gm_recDate') + ':'), period(vState),
      xlsx('muhasebe-fisi', cols, rows),
      h('button', { class: 'primary', onclick: () => gmFis({}) }, '+ ' + t('gm_new'))),
    h('section', { class: 'card gm-list' }, h('h2', null, t('gm_records', { n: rows.length })), table(cols, rows.slice(0, 3000), { search: true, onRow: r => {
      if (r.e.src === 'entries') { const x = byId('entries', r.e.doc); if (x) return x.gm ? gmFis(x) : entryForm(x); }
      fisView(r.e, idx.get(r.e.id), r);
    } })));
}
// A generated entry shown as Eganis' voucher lines (read only), with TL columns at the day's rate.
function fisView(e, no, r) {
  const tr = rateOn('TRY', e.date) || 0;
  const fxOf = l => l.cur && l.cur !== BASE && n(l.ac) ? l.cur : BASE;
  const fxAmt = l => fxOf(l) === BASE ? l.dr - l.cr : n(l.ac);
  const kurOf = l => { const c = fxOf(l); if (c === 'TRY') return 1; const a = Math.abs(fxAmt(l)); return a ? r4(Math.abs(l.dr - l.cr) * tr / a) : 0; };
  const anName = l => [(byId('analytic', l.an) || {}).name].filter(Boolean).join('');
  const body = h('div', null,
    h('table', { class: 'kv' }, h('tbody', null, [[t('gm_recNo'), no], [t('gm_recDate'), fdate(e.date)], [t('gm_moveType'), t('gm_ht_' + r.ht)], [t('gm_docNo'), r.d.no],
      [t('gm_docDate'), fdate(r.d.date)], [t('gm_docType'), r.d.type], [t('gm_docSub'), r.d.sub], [t('gm_desc'), r.d.desc]].map(([a, b]) => h('tr', null, h('th', null, a), h('td', null, h('bdi', null, String(b ?? ''))))))),
    table([
      { label: t('gm_accCodeName'), get: l => G.accLabel(l.a) + (l.p ? ' · ' + G.partnerName(l.p) : ''), nosort: 1 },
      { label: t('gm_cur'), get: l => fxOf(l), nosort: 1 },
      { label: t('gm_fxRate'), num: 1, get: l => String(kurOf(l)), nosort: 1 },
      { label: t('debit'), num: 1, get: l => fxAmt(l) > 0 ? num(fxAmt(l)) : '', nosort: 1 },
      { label: t('credit'), num: 1, get: l => fxAmt(l) < 0 ? num(-fxAmt(l)) : '', nosort: 1 },
      { label: t('gm_debitTL'), num: 1, get: l => l.dr ? num(l.dr * tr) : '', nosort: 1 },
      { label: t('gm_creditTL'), num: 1, get: l => l.cr ? num(l.cr * tr) : '', nosort: 1 },
      { label: t('gm_desc'), get: l => l.lb || '', nosort: 1 },
      { label: t('gm_costCenter'), get: anName, nosort: 1 },
      { label: t('gm_car'), get: l => l.car ? (byId('cars', l.car) || {}).plate || '' : '', nosort: 1 }], e.lines,
    { foot: [t('total'), '', '', '', '', num(sum(e.lines, l => l.dr) * tr), num(sum(e.lines, l => l.cr) * tr), '', '', ''] }));
  const page = { contracts: 'contracts', invoices: e.doc && (byId('invoices', e.doc) || {}).type === 'in_invoice' ? 'gmExpense' : 'gmSales', cars: 'cars', assets: 'assets', loans: 'loans' }[e.src];
  modal(t('nav_gmVoucher') + ' · ' + no, [body, e.src === 'invoices' ? h('div', { class: 'row' }, h('button', { onclick: () => { const i = byId('invoices', e.doc); if (i) gmInvoice(i); } }, t('openSource') + ' ↗'))
    : page ? h('div', { class: 'row' }, h('a', { class: 'btn', href: '#' + page + '/' + e.doc, onclick: () => document.querySelectorAll('dialog').forEach(d => { d.close(); d.remove(); }) }, t('openSource') + ' ↗')) : null], { wide: 1 });
}
// Manual voucher: stored in TL (entry currency TRY at the day's TCMB rate); each line may be in USD / EUR with its own rate.
export function gmFis(e) {
  const rec = Object.assign({ date: today(), ht: 'mahsup', docType: 'general', state: 'draft', lines: [] }, clone(e));
  if (!rec.lines.length) rec.lines.push({ fc: 'TRY', fk: 1 }, { fc: 'TRY', fk: 1 });
  for (const l of rec.lines) if (!l.fc) { l.fc = 'TRY'; l.fk = 1; l.fdr = l.dr; l.fcr = l.cr; }
  const tlD = l => r2(n(l.fdr) * (n(l.fk) || (l.fc === 'TRY' ? 1 : 0))), tlC = l => r2(n(l.fcr) * (n(l.fk) || (l.fc === 'TRY' ? 1 : 0)));
  const tot = h('div', { class: 'totals' });
  const drawTot = () => {
    const d = sum(rec.lines, tlD), c = sum(rec.lines, tlC);
    tot.replaceChildren(h('p', null, t('gm_debitTL') + ': ', h('strong', null, money(d, 'TRY')), ' · ', t('gm_creditTL') + ': ', h('strong', null, money(c, 'TRY')), ' ',
      Math.abs(d - c) > 0.004 ? badge(t('unbalanced') + ' ' + num(d - c), 'bad') : badge(t('balanced'), 'ok')));
  };
  const cols = [
    { k: 'acc', label: t('gm_accCodeName'), options: accOpts() },
    { k: 'p', label: t('gm_cari'), options: partnerOpts() },
    { k: 'fc', label: t('gm_cur'), options: curOpts(), after: (l, v) => { l.fk = tlKur(v, f.inputs.date.value || today()); } },
    { k: 'fk', label: t('gm_fxRate'), type: 'number', num: 1 },
    { k: 'fdr', label: t('debit'), type: 'number', num: 1 },
    { k: 'fcr', label: t('credit'), type: 'number', num: 1 },
    { label: t('gm_debitTL'), num: 1, view: l => tlD(l) ? num(tlD(l)) : '' },
    { label: t('gm_creditTL'), num: 1, view: l => tlC(l) ? num(tlC(l)) : '' },
    { k: 'lb', label: t('gm_desc') },
    { k: 'an', label: t('gm_costCenter'), options: anOpts() },
    { k: 'car', label: t('gm_car'), options: carOpts() }];
  cols.newLine = () => ({ fc: 'TRY', fk: 1, lb: f.inputs.desc.value || '' });
  let m;
  const f = form([
    { k: 'no', label: t('gm_recNo') },
    { k: 'date', label: t('gm_recDate'), type: 'date', req: 1, onchange: v => { for (const l of rec.lines) if (l.fc && l.fc !== 'TRY') l.fk = tlKur(l.fc, v.date); linesBox.replaceChildren(linesEditor(cols, rec.lines, drawTot)); drawTot(); } },
    { k: 'fisNo', label: t('gm_fisNo') },
    { k: 'itemNo', label: t('gm_itemNo') },
    { k: 'ht', label: t('gm_moveType'), type: 'select', options: HT_MANUAL.map(x => [x, t('gm_ht_' + x)]) },
    { k: 'docNo', label: t('gm_docNo') },
    { k: 'docDate', label: t('gm_docDate'), type: 'date' },
    { k: 'docType', label: t('gm_docType'), type: 'select', options: docTypeOpts() },
    { k: 'docSub', label: t('gm_docSub'), type: 'combo', options: [...new Set(db.entries.map(x => x.docSub).filter(Boolean))] },
    { k: 'desc', label: t('gm_desc'), full: 1 }], rec, () => store('posted'));
  f.inputs.no.disabled = true; f.inputs.no.placeholder = t('gm_auto');
  f.querySelector('.form-actions').remove();
  const linesBox = h('div', null, linesEditor(cols, rec.lines, drawTot));
  drawTot();
  function store(state) {
    const v = f.read(); delete v.no;
    Object.assign(rec, v, { state, gm: 1, j: rec.j || 'MISC', cur: 'TRY' });
    rec.rate = rateOn('TRY', rec.date); if (!rec.rate) { toast(t('noRate'), true); return; }
    rec.ref = rec.desc || rec.docNo || '';
    rec.lines = rec.lines.filter(l => l.acc && (n(l.fdr) || n(l.fcr))).map(l => {
      if (l.fc === 'TRY') l.fk = 1;
      if (!n(l.fk)) l.fk = tlKur(l.fc, rec.date);
      const v2 = tlD(l) - tlC(l);
      return Object.assign(l, { dr: v2 > 0 ? r2(v2) : '', cr: v2 < 0 ? r2(-v2) : '' });
    });
    if (rec.lines.some(l => !n(l.fk))) { toast(t('noRate'), true); return; }
    const d = sum(rec.lines, l => n(l.dr)), c = sum(rec.lines, l => n(l.cr));
    if (state === 'posted' && (Math.abs(d - c) > 0.004 || !rec.lines.length)) { toast(t('unbalanced'), true); return; }
    if (state === 'posted' && !rec.no) rec.no = nextEntryNo(rec.date);
    const now = new Date().toISOString();
    if (!rec.createdAt) { rec.createdAt = now; rec.createdBy = who(); }
    rec.updatedAt = now; rec.updatedBy = who();
    try { upsert('entries', rec); } catch (err) { if (!err.locked) throw err; return; }
    toast(t('saved')); m.close(); rerender();
  }
  const actions = h('div', { class: 'row' },
    h('button', { class: 'primary', onclick: () => store('posted') }, '💾 ' + t('gm_save')),
    rec.state !== 'posted' ? h('button', { onclick: () => store('draft') }, t('saveDraft')) : null,
    h('span', { class: 'grow' }),
    rec.id ? h('button', { class: 'danger', onclick: () => { if (!confirm(t('confirmDelete'))) return; try { remove('entries', rec.id); } catch (err) { if (!err.locked) throw err; return; } m.close(); rerender(); } }, t('del')) : null);
  m = modal(t('nav_gmVoucher') + (rec.no ? ' · ' + rec.no : ''), [f, h('h3', null, t('lines')), linesBox, tot, actions], { wide: 1 });
}

// =====================================================================
// Aylık Fatura Oluştur — the monthly run: rental-contract invoices, or the month's rent of cars hired from suppliers.
// =====================================================================
const mState = { kind: 'contract', y: '', m: '', d1: 1, d2: 31, post: false };
function planContracts(ym, d1, d2) {
  const first = ym + '-01', endEx = C.addDays(C.monthEnd(first), 1), out = [];
  for (const k of db.contracts) {
    if (!k.date || !k.end || !n(k.amount) || k.end <= first || k.date >= endEx) continue;
    const day = +k.date.slice(8); if (day < d1 || day > d2) continue;
    const total = C.days(k.date, k.end); if (!total) continue;
    const s = k.date > first ? k.date : first, e = k.end < endEx ? k.end : endEx, dd = Math.round(C.days(s, e));
    if (dd <= 0) continue;
    const exists = db.invoices.some(i => i.state !== 'cancel' && i.period === ym && (i.lines || []).some(l => l.contract === k.id));
    out.push({ k, days: dd, price: r4(n(k.amount) / total), amount: n(k.amount) * dd / total, cur: k.cur || BASE, exists, date: e < endEx ? C.addDays(e, -1) : C.monthEnd(first) });
  }
  return out;
}
function planCarRent(ym) {
  const first = ym + '-01', last = C.monthEnd(first), groups = new Map();
  for (const c of db.cars) {
    if (!c.supplierId || !n(c.leaseCost) || c.status === 'passive' || (c.saleDate && c.saleDate < first) || (c.purchaseDate && c.purchaseDate > last)) continue;
    const cur = c.leaseCur || BASE, key = c.supplierId + '|' + cur;
    const exists = db.invoices.some(i => i.state !== 'cancel' && i.period === ym && i.gen === 'carRent' && (i.lines || []).some(l => l.car === c.id));
    if (!groups.has(key)) groups.set(key, { su: byId('suppliers', c.supplierId) || { name: '?' }, supplierId: c.supplierId, cur, cars: [], amount: 0, date: last });
    const g = groups.get(key); g.cars.push({ c, exists }); if (!exists) g.amount += n(c.leaseCost);
  }
  return [...groups.values()];
}
export function gmMonthly() {
  if (!mState.y) { mState.y = today().slice(0, 4); mState.m = today().slice(5, 7); }
  const ym = mState.y + '-' + mState.m, months = t('months');
  const radio = (v, lb) => h('label', { class: 'radio' }, h('input', { type: 'radio', name: 'gmkind', value: v, checked: mState.kind === v, onchange: () => { mState.kind = v; rerender(); } }), ' ', lb);
  const yNow = +today().slice(0, 4);
  const dayInput = k => h('input', { type: 'number', min: 1, max: 31, value: mState[k], style: 'width:5em', onchange: e => { mState[k] = Math.min(31, Math.max(1, +e.target.value || 1)); rerender(); } });
  const plate = id => (byId('cars', id) || {}).plate || '';
  let preview, create;
  if (mState.kind === 'contract') {
    const plan = planContracts(ym, mState.d1, mState.d2), fresh = plan.filter(p => !p.exists);
    preview = table([
      { label: t('gm_contract'), get: p => p.k.no || '' },
      { label: t('gm_customer'), get: p => (byId('customers', p.k.customerId) || {}).name || '' },
      { label: t('gm_car'), get: p => plate(p.k.carId), cls: 'nowrap' },
      { label: t('gm_period'), get: p => fdate(p.k.date) + ' → ' + fdate(p.k.end) },
      { label: t('gm_days'), num: 1, get: p => String(p.days) },
      { label: t('gm_total'), num: 1, get: p => money(p.amount, p.cur), sort: p => p.amount },
      { label: t('status'), get: p => p.exists ? badge(t('gm_exists'), 'ok') : badge(t('gm_toCreate'), 'warn') }], plan, { empty: t('gm_noneMonth') });
    create = () => {
      let k = 0;
      for (const p of fresh) {
        const cu = byId('customers', p.k.customerId) || {};
        const inv = { type: 'out_invoice', state: mState.post ? 'posted' : 'draft', date: p.date, txDate: today(), partnerId: p.k.customerId, cur: p.cur, rate: C.rateOf(p.k),
          tlKur: tlKur(p.cur, p.date), payMethod: 'open', period: ym, gen: 'contract', addr: cu.address || '',
          desc: RENT_INV + ' ' + plate(p.k.carId).replace(/\s+/g, ''),
          lines: [{ acc: C.roleAcc('rent'), qty: p.days, unit: 'day', price: p.price, tax: p.k.taxId || '', car: p.k.carId, contract: p.k.id }],
          createdAt: new Date().toISOString(), createdBy: who() };
        if (inv.state === 'posted') inv.no = nextNo('out_invoice', inv.date);
        try { upsert('invoices', inv); k++; } catch (e) { if (!e.locked) throw e; break; }
      }
      return k;
    };
  } else {
    const plan = planCarRent(ym), fresh = plan.filter(g => g.amount > 0);
    preview = table([
      { label: t('gm_seller'), get: g => g.su.name },
      { label: t('gm_cars'), get: g => h('span', null, g.cars.map(x => h('span', { class: 'badge ' + (x.exists ? 'ok' : '') }, x.c.plate))) },
      { label: t('gm_total'), num: 1, get: g => money(g.amount, g.cur), sort: g => g.amount },
      { label: t('status'), get: g => g.amount > 0 ? badge(t('gm_toCreate'), 'warn') : badge(t('gm_exists'), 'ok') }], plan, { empty: t('gm_noLease') });
    create = () => {
      let k = 0;
      for (const g of fresh) {
        const inv = { type: 'in_invoice', state: mState.post ? 'posted' : 'draft', date: g.date, txDate: today(), partnerId: g.supplierId, cur: g.cur, payMethod: 'open', docType: 'invoice',
          period: ym, gen: 'carRent', desc: LEASE_INV + ' ' + mState.m + '/' + mState.y,
          lines: g.cars.filter(x => !x.exists).map(x => ({ cat: 'rent', acc: C.roleAcc('exp_rent'), qty: 1, unit: 'month', price: n(x.c.leaseCost), tax: db.settings.defPurchTax || '', car: x.c.id })),
          createdAt: new Date().toISOString(), createdBy: who() };
        inv.tlKur = tlKur(inv.cur, inv.date); inv.rate = rateFor(inv);
        if (!inv.rate) { toast(t('noRate'), true); break; }
        if (inv.state === 'posted') inv.no = nextNo('in_invoice', inv.date);
        try { upsert('invoices', inv); k++; } catch (e) { if (!e.locked) throw e; break; }
      }
      return k;
    };
  }
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t('nav_gmMonthly'))),
    card(null,
      h('div', { class: 'gm-monthly' },
        h('fieldset', null, h('legend', null, t('gm_invKind')), radio('contract', t('gm_kindContract')), radio('carRent', t('gm_kindCarRent'))),
        h('fieldset', null, h('legend', null, t('gm_invDate')),
          h('label', null, t('gm_year') + ' ', sel([yNow - 2, yNow - 1, yNow, yNow + 1].map(y => [String(y), String(y)]), mState.y, v => { mState.y = v; rerender(); })),
          h('label', null, ' ' + t('gm_month') + ' ', sel(months.map((x, k) => [String(k + 1).padStart(2, '0'), x]), mState.m, v => { mState.m = v; rerender(); }))),
        mState.kind === 'contract' ? h('fieldset', null, h('legend', null, t('gm_dayCrit')),
          h('label', null, t('gm_dayStart') + ' ', dayInput('d1')), h('label', null, ' ' + t('gm_dayEnd') + ' ', dayInput('d2')), h('small', { class: 'muted' }, ' ' + t('gm_dayHelp'))) : null,
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: mState.post, onchange: e => { mState.post = e.target.checked; } }), ' ', t('gm_postNow')),
        h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => { const k = create(); toast(t('gm_createdN', { n: k }), !k); rerender(); } }, '⚙ ' + t('gm_create')))),
      mState.kind === 'contract' ? h('p', { class: 'muted' }, 'ⓘ ' + t('gm_linkedNote')) : h('p', { class: 'muted' }, 'ⓘ ' + t('gm_leaseHelp'))),
    card(t('gm_previewList') + ' — ' + months[+mState.m - 1] + ' ' + mState.y, preview));
}
