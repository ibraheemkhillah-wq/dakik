// All screens of the app.
import { t } from './i18n.js';
import { db, save, upsert, remove, byId, uid, today, rateOn, setRate, fetchRates, loadDemo, replaceAll, reset, prefs, savePrefs,
  sync, cloudConfig, setCloudConfig, uploadLocal, signOut, updatePassword, BASE, CURS, SYM, BILL_CATS, EXTRAS, ACC_TYPES, MOVE_KINDS } from './store.js';
import * as C from './calc.js';
import { h, num, money, pct, fdate, monthName, monthShort, toast, modal, form, table, badge, barChart, readSheet, parseDate, parseAmount, download } from './ui.js';
import { registerPayment, invoiceForm } from './acct.js';
import { recurringDue } from './recurring.js';
import { carInfoFields, carStatus, dueBadges, fleetDue, carTabs, importEganisCars } from './fleet.js';
import * as G from './gl.js';

const disp = () => prefs.display || BASE;
const cv = (v, d) => C.conv(v, d, disp());
const M = (v, round) => money(v, disp(), round);
const name = (coll, id) => (byId(coll, id) || {}).name || (coll === 'cars' ? (byId('cars', id) || {}).plate : '') || '';
const carName = id => { const c = byId('cars', id); return c ? c.plate + (c.model ? ' · ' + c.model : '') : ''; };
const opts = (coll, label = x => x.name, none = true) => [...(none ? [['', t('none')]] : []), ...db[coll].map(x => [x.id, label(x)])];
const curOpts = () => CURS.map(c => [c, SYM[c] + ' ' + t(c)]);
const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);
const taxOpts = scope => [['', t('noTax')], ...db.taxes.filter(x => x.active !== false && x.scope === scope).map(x => [x.id, x.name])];
const termOpts = () => [['', '—'], ...db.terms.map(x => [x.id, x.names ? x.names[{ ar: 0, tr: 1, en: 2 }[prefs.lang] || 0] : x.name])];
const glOpts = (filter = () => true, none) => [...(none ? [['', none]] : []), ...G.allAccounts().filter(a => !a.deprecated && !a.money && filter(a)).map(a => [a.id, a.code + ' ' + G.accName(a)])];
const firstOfMonth = () => today().slice(0, 7) + '-01';
const firstOfYear = () => today().slice(0, 4) + '-01-01';
let rerender = () => {};
export function setRerender(f) { rerender = f; }

function del(coll, rec, close, usedCheck) {
  if (usedCheck && usedCheck(rec)) { toast(t('inUse'), true); return; }
  if (!confirm(t('confirmDelete'))) return;
  remove(coll, rec.id); close(); rerender();
}
function toolbar(...items) { return h('div', { class: 'toolbar' }, items); }
function card(title, ...body) { return h('section', { class: 'card' }, title ? h('h2', null, title) : null, body); }
function rateFields(rec) {
  // keeps rate synced with date + currency unless edited
  return { k: 'rate', label: t('rate'), type: 'number', help: t('rateHint') };
}
function syncRate(dateKey = 'date', curKey = 'cur') {
  return (vals, inputs) => {
    const r = rateOn(vals[curKey] || BASE, vals[dateKey] || today());
    inputs.rate.value = r || '';
    if (!r) toast(t('noRate'), true);
  };
}
// Rate to store on a document: the one typed in, else the day's rate. Returns 0 (and warns) if unknown.
function needRate(cur, typed, date) {
  if (cur === BASE) return 1;
  const r = Number(typed) || rateOn(cur, date);
  if (!r) toast(t('noRate'), true);
  return r;
}
function printable(el) { return h('div', { class: 'print-area' }, el); }
function printBtn() { return h('button', { class: 'ghost', onclick: () => window.print() }, '🖨 ' + t('print')); }
function periodPicker(state, onChange) {
  return h('div', { class: 'period' },
    h('label', null, t('from'), h('input', { type: 'date', value: state.from, onchange: e => { state.from = e.target.value; onChange(); } })),
    h('label', null, t('to'), h('input', { type: 'date', value: state.to, onchange: e => { state.to = e.target.value; onChange(); } })));
}
function displayToggle() {
  return h('div', { class: 'row tight' }, h('div', { class: 'seg', role: 'group', 'aria-label': t('showIn') }, CURS.map(c =>
    h('button', { class: disp() === c ? 'on' : '', onclick: () => { prefs.display = c; savePrefs(); rerender(); } }, SYM[c] + ' ' + c))),
  disp() !== BASE ? h('label', { class: 'check', title: t('fx_atTodayHelp') }, h('input', { type: 'checkbox', checked: !!prefs.atToday, onchange: e => { prefs.atToday = e.target.checked; savePrefs(); rerender(); } }), ' ' + t('fx_atToday')) : null);
}

// =====================================================================
// Dashboard
// =====================================================================
export function dashboard() {
  if (!db.contracts.length && !db.accounts.length && !db.cars.length) {
    return card(t('welcome'), h('p', null, t('welcomeText')),
      h('div', { class: 'row' },
        h('button', { class: 'primary', onclick: () => { loadDemo(); toast(t('demoLoaded')); rerender(); } }, t('loadDemo')),
        h('a', { class: 'btn', href: '#cash' }, t('nav_cash')), h('a', { class: 'btn', href: '#cars' }, t('nav_cars'))));
  }
  const [mFrom, mTo] = C.monthRange(today().slice(0, 7));
  const recDue = recurringDue();
  const p = C.pnl(mFrom, mTo, disp());
  const cash = sum(db.accounts, a => cv(C.accountBase(a), today()));
  const recv = sum(C.aging(), r => r.total);
  const invOwed = sum(db.investors, i => C.investorBalance(i));
  const kpi = (label, val, sub) => h('div', { class: 'kpi' }, h('span', null, label), h('strong', null, val), sub ? h('small', null, sub) : null);
  const months = C.lastMonths(12);
  const rev = [], exp = [];
  for (const m of months) { const [a, b] = C.monthRange(m); const x = C.pnl(a, b, disp()); rev.push(x.revenue); exp.push(x.expenses); }
  const yearFrom = db.settings.startDate > firstOfYear() ? db.settings.startDate : firstOfYear();
  const carRows = db.cars.map(c => ({ c, r: C.carCard(c, null, today(), cv) })).sort((a, b) => b.r.profit - a.r.profit);
  const invRows = db.investors.map(i => {
    const ls = C.investorLines(i, null, today(), cv);
    const net = sum(ls, l => l.net), invested = sum(ls, l => l.invested);
    return { i, net, invested, ret: invested ? net / invested : 0, bal: cv(C.investorBalance(i), today()) };
  });
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t('nav_dashboard')), h('span', { class: 'grow' }), displayToggle()),
    recDue ? h('a', { class: 'banner', href: '#recurring' }, '⏰ ' + t('r_dueBanner', { n: recDue })) : null,
    fleetDue() ? h('a', { class: 'banner', href: '#cars' }, '🚗 ' + t('v_dueBanner', { n: fleetDue() })) : null,
    h('div', { class: 'kpis' },
      kpi(t('kpi_revenue'), M(p.revenue, 1), monthName(today().slice(0, 7))),
      kpi(t('kpi_profit'), M(p.company, 1), t('companyNet')),
      kpi(t('kpi_cash'), M(cash, 1)),
      kpi(t('kpi_receivables'), M(cv(recv, today()), 1)),
      kpi(t('kpi_investors'), M(cv(invOwed, today()), 1)),
      kpi(t('kpi_openContracts'), String(db.contracts.filter(k => k.status !== 'closed').length))),
    card(t('chart_monthly'), barChart(months.map(monthShort), [
      { label: t('revenue'), color: '--series-1', values: rev },
      { label: t('expenses'), color: '--series-2', values: exp }], v => M(v, 1)),
      h('details', null, h('summary', null, t('details')), table([
        { label: t('month'), get: r => monthName(r.m) }, { label: t('revenue'), num: 1, get: r => M(r.rev, 1) },
        { label: t('expenses'), num: 1, get: r => M(r.exp, 1) }, { label: t('profit'), num: 1, get: r => M(r.rev - r.exp, 1) }],
        months.map((m, i) => ({ m, rev: rev[i], exp: exp[i] })).reverse()))),
    h('div', { class: 'two' },
      card(t('fleetPerf'), table([
        { label: t('car'), get: r => r.c.plate, text: r => r.c.plate }, { label: t('revenue'), num: 1, get: r => M(r.r.revenue, 1), sort: r => r.r.revenue },
        { label: t('profit'), num: 1, get: r => M(r.r.profit, 1), sort: r => r.r.profit }, { label: t('roi'), num: 1, get: r => pct(r.r.roi), sort: r => r.r.roi }],
        carRows, { onRow: r => location.hash = 'cars/' + r.c.id })),
      card(t('investorPerf'), table([
        { label: t('investor'), get: r => r.i.name }, { label: t('investorNet'), num: 1, get: r => M(r.net, 1), sort: r => r.net },
        { label: t('returnRate'), num: 1, get: r => pct(r.ret), sort: r => r.ret }, { label: t('balance'), num: 1, get: r => M(r.bal, 1), sort: r => r.bal }],
        invRows, { onRow: r => location.hash = 'investors/' + r.i.id }))),
    card(t('accountsBal'), accountsGrid()));
}

function accountsGrid() {
  return h('div', { class: 'acc-grid' }, db.accounts.map(a => h('a', { class: 'acc', href: '#cash/' + a.id },
    h('span', null, t('a_' + a.type)), h('strong', null, a.name), h('b', null, money(C.accountBalance(a), a.cur)))));
}

// =====================================================================
// Contracts
// =====================================================================
const cState = { status: '', q: '' };
export function contracts(param) {
  if (param === 'new') setTimeout(() => contractForm({}), 0);
  else if (param) { const k = byId('contracts', param); if (k) setTimeout(() => contractForm(k), 0); }
  let list = db.contracts.filter(k => !cState.status || k.status === cState.status).sort((a, b) => a.date < b.date ? 1 : -1);
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t('nav_contracts')), h('span', { class: 'grow' }),
      h('select', { onchange: e => { cState.status = e.target.value; rerender(); } },
        [['', t('all')], ['open', t('open')], ['closed', t('closed')]].map(([v, l]) => h('option', { value: v, selected: cState.status === v }, l))),
      h('button', { onclick: importContracts }, '⬆ ' + t('importFile')),
      h('button', { class: 'primary', onclick: () => contractForm({}) }, '+ ' + t('add'))),
    card(null, table([
      { label: t('contractNo'), get: k => k.no, text: k => k.no + ' ' + name('customers', k.customerId) + ' ' + carName(k.carId) },
      { label: t('startDate'), get: k => fdate(k.date), sort: k => k.date },
      { label: t('endDate'), get: k => fdate(k.end), sort: k => k.end },
      { label: t('customer'), get: k => name('customers', k.customerId) },
      { label: t('car'), get: k => (byId('cars', k.carId) || {}).plate || '' },
      { label: t('contractTotal'), num: 1, get: k => money(C.contractTotal(k), k.cur), sort: C.contractBase },
      { label: t('due'), num: 1, get: k => { const d = C.contractBase(k) - C.contractPaid(k); return d > 0.01 ? h('span', { class: 'warn' }, money(d)) : '—'; } },
      { label: t('status'), get: k => badge(t(k.status || 'open'), k.status === 'closed' ? 'ok' : 'info') },
      { label: t('source'), get: k => t('src_' + (k.src || 'manual')) }],
      list, { onRow: contractForm, search: true })));
}

function contractForm(k) {
  const rec = Object.assign({ date: today(), cur: BASE, rate: 1, status: 'open', extras: {}, taxId: k.id ? '' : db.settings.defSaleTax || '', termId: k.id ? '' : db.settings.defTerm || '' }, k);
  for (const x of EXTRAS) rec['x_' + x] = (rec.extras || {})[x] || '';
  const fields = [
    { k: 'no', label: t('contractNo'), req: 1 },
    { k: 'customerId', label: t('customer'), type: 'select', options: opts('customers', x => x.name), req: 1 },
    { k: 'carId', label: t('car'), type: 'select', options: opts('cars', x => x.plate + ' · ' + (x.model || '')), req: 1 },
    { k: 'date', label: t('startDate'), type: 'date', req: 1, onchange: syncRate() },
    { k: 'end', label: t('endDate'), type: 'date' },
    { k: 'amount', label: t('rentAmount'), type: 'number', req: 1 },
    { k: 'cur', label: t('currency'), type: 'select', options: curOpts(), onchange: syncRate() },
    rateFields(),
    { k: 'taxId', label: t('tax'), type: 'select', options: taxOpts('sale') },
    { k: 'termId', label: t('paymentTerms'), type: 'select', options: termOpts() },
    { k: 'status', label: t('status'), type: 'select', options: [['open', t('open')], ['closed', t('closed')]] },
    { k: 'closeDate', label: t('closeDate'), type: 'date' },
    { type: 'section', label: t('extras') },
    ...EXTRAS.map(x => ({ k: 'x_' + x, label: t('x_' + x), type: 'number' })),
    { k: 'note', label: t('note'), type: 'textarea', full: 1 },
  ];
  let m;
  const f = form(fields, rec, vals => {
    if (db.contracts.some(x => x.no === vals.no && x.id !== k.id)) { toast(t('contractNo') + ' ' + vals.no + ' ✕', true); return; }
    const out = Object.assign({}, k, vals, { extras: {} });
    for (const x of EXTRAS) { if (vals['x_' + x]) out.extras[x] = vals['x_' + x]; delete out['x_' + x]; }
    out.rate = needRate(out.cur, out.rate, out.date); if (!out.rate) return;
    if (out.status === 'closed' && !out.closeDate) out.closeDate = out.end || today();
    out.src = k.src || 'manual';
    upsert('contracts', out); toast(t('saved')); m.close(); rerender();
  });
  const extra = k.id ? h('div', { class: 'row' },
    h('button', { class: 'primary', onclick: () => { m.close(); registerPayment({ k }); } }, '💵 ' + t('registerPayment')),
    h('button', { onclick: () => { m.close(); invoiceForm({ type: 'out_refund', partnerId: k.customerId, contractId: k.id, cur: k.cur, rate: k.rate, ref: k.no,
      lines: [{ desc: t('contractNo') + ' ' + k.no, acc: C.roleAcc('rent'), car: k.carId, qty: 1, price: '', tax: k.taxId || '' }] }); } }, '↩ ' + t('creditNote')),
    h('span', { class: 'grow' }),
    h('button', { class: 'danger', onclick: () => del('contracts', k, m.close, r => db.moves.some(x => x.contractId === r.id)) }, t('del'))) : null;
  m = modal(k.id ? t('contractNo') + ' ' + k.no : t('add') + ' — ' + t('nav_contracts'), [f, extra], { wide: 1, onClose: () => { if (location.hash.split('/')[1]) history.replaceState(null, '', '#contracts'); } });
}

// Column guessing for imports (Turkish / English / Arabic header names).
const GUESS = {
  no: ['sözleşme', 'sozlesme', 'contract', 'no', 'رقم', 'kira no', 'rez'],
  customer: ['müşteri', 'musteri', 'customer', 'ad soyad', 'unvan', 'عميل'],
  phone: ['telefon', 'phone', 'gsm', 'tel', 'هاتف'],
  plate: ['plaka', 'plate', 'لوحة'],
  model: ['model', 'marka', 'araç', 'vehicle'],
  start: ['başlangıç', 'baslangic', 'çıkış', 'cikis', 'start', 'from', 'teslim', 'بداية'],
  end: ['bitiş', 'bitis', 'dönüş', 'donus', 'iade', 'end', 'return', 'نهاية'],
  amount: ['tutar', 'kira', 'amount', 'total', 'toplam', 'ücret', 'مبلغ'],
  currency: ['döviz', 'doviz', 'para birimi', 'currency', 'cur', 'عملة'],
  status: ['durum', 'status', 'حالة'],
  close: ['kapanış', 'kapanis', 'close', 'إغلاق'],
  hgs: ['hgs', 'ogs', 'köprü'], cleaning: ['temizlik', 'yıkama', 'cleaning'], km: ['km', 'kilometre', 'aşım'], insurance: ['sigorta', 'kasko', 'insurance'],
  date: ['tarih', 'date', 'işlem', 'valör', 'تاريخ'], desc: ['açıklama', 'aciklama', 'description', 'detay', 'bilgi', 'بيان'],
  debit: ['borç', 'borc', 'debit', 'çıkan', 'giden'], credit: ['alacak', 'credit', 'gelen', 'giren'],
};
function guess(headers, key, used) {
  const keys = GUESS[key] || [];
  const hit = headers.find(hd => !used.has(hd) && keys.some(k => hd.toLowerCase().includes(k)));
  if (hit) used.add(hit);
  return hit || '';
}

function mappingDialog(title, help, fieldsDef, onImport) {
  const fileIn = h('input', { type: 'file', accept: '.xlsx,.xls,.csv' });
  const area = h('div');
  const m = modal(title, [h('p', { class: 'muted' }, help), fileIn, area], { wide: 1 });
  fileIn.addEventListener('change', async () => {
    const file = fileIn.files[0]; if (!file) return;
    let rows;
    try { rows = await readSheet(file); } catch (e) { toast(e.message, true); return; }
    if (!rows.length) { toast(t('empty'), true); return; }
    const headers = Object.keys(rows[0]); const used = new Set();
    const sels = {};
    const grid = h('div', { class: 'grid' }, fieldsDef.map(fd => {
      const g = guess(headers, fd.k, used);
      sels[fd.k] = h('select', null, h('option', { value: '' }, t('none')), headers.map(hd => h('option', { value: hd, selected: hd === g }, hd)));
      return h('div', { class: 'field' }, h('label', null, fd.label, fd.req ? ' *' : ''), sels[fd.k]);
    }));
    const preview = table(headers.slice(0, 8).map(hd => ({ label: hd, get: r => String(r[hd] instanceof Date ? fdate(parseDate(r[hd])) : r[hd]) })), rows.slice(0, 5));
    area.replaceChildren(h('h3', null, t('mapColumns')), grid, h('p', { class: 'muted' }, rows.length + ' rows'), preview,
      h('div', { class: 'form-actions' }, h('button', { class: 'primary', onclick: () => {
        const map = {}; for (const k in sels) map[k] = sels[k].value;
        for (const fd of fieldsDef) if (fd.req && !map[fd.k]) { toast(t('required') + ': ' + fd.label, true); return; }
        const res = onImport(rows, map, area);
        if (res) { toast(t('imported', res)); m.close(); rerender(); }
      } }, t('doImport'))));
  });
}

function importContracts() {
  const F = [
    { k: 'no', label: t('contractNo'), req: 1 }, { k: 'customer', label: t('customer'), req: 1 }, { k: 'phone', label: t('phone') },
    { k: 'plate', label: t('plate'), req: 1 }, { k: 'model', label: t('model') }, { k: 'start', label: t('startDate'), req: 1 },
    { k: 'end', label: t('endDate') }, { k: 'amount', label: t('rentAmount'), req: 1 }, { k: 'currency', label: t('currency') },
    { k: 'status', label: t('status') }, { k: 'close', label: t('closeDate') },
    { k: 'hgs', label: t('x_hgs') }, { k: 'cleaning', label: t('x_cleaning') }, { k: 'km', label: t('x_km') }, { k: 'insurance', label: t('x_insurance') },
  ];
  mappingDialog(t('importFile') + ' — ' + t('nav_contracts'), t('contractImportHelp'), F, (rows, map) => {
    let n = 0, u = 0, s = 0;
    const get = (r, k) => map[k] ? r[map[k]] : '';
    for (const r of rows) {
      const no = String(get(r, 'no') || '').trim(); const date = parseDate(get(r, 'start'));
      if (!no || !date) { s++; continue; }
      // customer: match by phone, then by name
      const cname = String(get(r, 'customer') || '').trim(), phone = String(get(r, 'phone') || '').trim();
      let cu = db.customers.find(x => phone && x.phone && x.phone.replace(/\D/g, '').endsWith(phone.replace(/\D/g, '').slice(-10)))
        || db.customers.find(x => x.name.toLowerCase() === cname.toLowerCase());
      if (!cu) { cu = { id: uid(), name: cname || '?', phone }; db.customers.push(cu); }
      const plate = String(get(r, 'plate') || '').toUpperCase().replace(/\s+/g, ' ').trim();
      const norm = p => p.replace(/\s/g, '');
      let car = db.cars.find(x => norm(x.plate) === norm(plate));
      if (!car) { car = { id: uid(), plate, model: String(get(r, 'model') || ''), cur: BASE, share: 0, ruleMaint: 'share', ruleIns: 'share', ruleOther: 'share', lifeYears: 5 }; db.cars.push(car); }
      let cur = String(get(r, 'currency') || 'TRY').toUpperCase();
      cur = /USD|\$|DOLAR|DOLLAR/.test(cur) ? 'USD' : /EUR|€|AVRO|EURO/.test(cur) ? 'EUR' : 'TRY';
      const st = String(get(r, 'status') || '').toLowerCase();
      const closeDate = parseDate(get(r, 'close'));
      const closed = /kapal|closed|close|tamam|bitt|مغلق/.test(st) || !!closeDate;
      const extras = {};
      for (const x of ['hgs', 'cleaning', 'km', 'insurance']) { const v = parseAmount(get(r, x)); if (v) extras[x] = v; }
      const ex = db.contracts.find(x => x.no === no);
      const rec = Object.assign(ex || { id: uid(), src: 'import' }, {
        no, customerId: cu.id, carId: car.id, date, end: parseDate(get(r, 'end')), amount: parseAmount(get(r, 'amount')), cur,
        status: closed ? 'closed' : 'open', closeDate: closed ? (closeDate || parseDate(get(r, 'end')) || today()) : '',
      });
      rec.extras = Object.assign({}, ex && ex.extras, extras);
      if (!ex || !rec.rate || ex.cur !== cur) rec.rate = rateOn(cur, date) || 0;
      if (ex) u++; else { db.contracts.push(rec); n++; }
    }
    save();
    return { n, u, s };
  });
}

// =====================================================================
// Customers & collections
// =====================================================================
export function customers(param) {
  if (param) { const c = byId('customers', param); if (c) setTimeout(() => customerView(c), 0); }
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t('nav_customers')), h('span', { class: 'grow' }), h('button', { class: 'primary', onclick: () => customerEdit({}) }, '+ ' + t('add'))),
    card(null, table([
      { label: t('name'), get: c => c.name }, { label: t('phone'), get: c => h('span', { dir: 'ltr' }, c.phone || '') },
      { label: t('nav_contracts'), num: 1, get: c => String(db.contracts.filter(k => k.customerId === c.id).length) },
      { label: t('balance'), num: 1, get: c => money(C.customerBalance(c)), sort: C.customerBalance }],
      db.customers, { onRow: customerView, search: true })));
}
function customerEdit(c) {
  let m;
  const f = form([{ k: 'name', label: t('name'), req: 1 }, { k: 'phone', label: t('phone') }, { k: 'email', label: t('email') },
    { k: 'taxNo', label: t('taxNo') }, { k: 'opening', label: t('opening') + ' ($)', type: 'number' }, { k: 'note', label: t('note'), type: 'textarea', full: 1 }],
  c, v => { upsert('customers', Object.assign({}, c, v)); m.close(); rerender(); });
  m = modal(c.id ? c.name : t('add') + ' — ' + t('customer'), [f, c.id ? h('div', { class: 'row' }, h('span', { class: 'grow' }),
    h('button', { class: 'danger', onclick: () => del('customers', c, m.close, r => db.contracts.some(k => k.customerId === r.id) || db.moves.some(x => x.partyId === r.id)) }, t('del'))) : null]);
}
// Simple, non-accounting statement for the customer (R-26).
const chqText = l => t(l.form === 'senet' ? 'q_senet' : 'q_cek') + ' ' + l.no + ' · ' + t({ receive: 'q_receive', issue: 'q_issue', endorse: 'q_endorse', bounce: 'q_bounce', ret: 'q_ret', cancel: 'q_cancel' }[l.act] || 'q_receive');
function customerStatement(c) {
  const items = [];
  if (+c.opening) items.push({ date: db.settings.startDate, text: t('opening'), plus: cv(+c.opening, db.settings.startDate), minus: 0 });
  for (const k of db.contracts.filter(k => k.customerId === c.id)) {
    const car = byId('cars', k.carId);
    items.push({ date: k.date, text: t('rentalFor', { car: car ? '\u2066' + car.plate + '\u2069' : '', from: fdate(k.date), to: fdate(k.end) }) + (k.cur !== disp() ? ` (${money(C.contractTotal(k), k.cur)})` : ''), plus: cv(C.contractBase(k), k.date), minus: 0 });
  }
  for (const m of db.moves.filter(m => m.kind === 'receipt' && m.partyId === c.id)) items.push({ date: m.date, text: t('paymentThanks'), plus: 0, minus: cv(C.baseOf(m), m.date) * (m.dir === 'in' ? 1 : -1) });
  for (const l of C.chequeLines()) if (l.p === 'cu:' + c.id) items.push({ date: l.date, text: chqText(l), plus: l.v > 0 ? cv(l.v, l.date) : 0, minus: l.v < 0 ? cv(-l.v, l.date) : 0 });
  items.sort((a, b) => a.date < b.date ? -1 : 1);
  let bal = 0; for (const i of items) { bal += i.plus - i.minus; i.bal = bal; }
  return printable(h('div', { class: 'statement' },
    h('div', { class: 'st-head' }, h('div', null, h('h2', null, db.settings.company), h('div', null, t('simpleStatement'))),
      h('div', null, h('strong', null, c.name), h('div', { dir: 'ltr' }, c.phone || ''), h('div', null, fdate(today())))),
    table([{ label: t('date'), get: i => fdate(i.date), nosort: 1 }, { label: t('description'), get: i => i.text, nosort: 1 },
      { label: t('amount'), num: 1, get: i => i.plus ? M(i.plus) : '', nosort: 1 }, { label: t('paid'), num: 1, get: i => i.minus ? M(i.minus) : '', nosort: 1 },
      { label: t('balance'), num: 1, get: i => M(i.bal), nosort: 1 }], items),
    h('div', { class: 'st-total' }, t('youOwe') + ': ', h('strong', null, M(bal)))));
}
function customerView(c) {
  const body = h('div'); const draw = () => body.replaceChildren(customerStatement(c)); draw();
  const m = modal(c.name, [
    h('div', { class: 'row no-print' },
      h('button', { onclick: () => { m.close(); customerEdit(c); } }, t('edit')),
      h('button', { onclick: () => { m.close(); moveForm({ kind: 'receipt', partyId: c.id, dir: 'in' }); } }, '💵 ' + t('receivePayment')),
      displayToggleLocal(draw), h('span', { class: 'grow' }), printBtn()),
    body], { wide: 1, onClose: () => history.replaceState(null, '', '#' + location.hash.slice(1).split('/')[0]) });
}

export function collections() {
  const rows = C.aging();
  const tot = k => sum(rows, r => r[k]);
  const late = rows.filter(r => r.oldest > 0 && r.total > 0.01).sort((a, b) => b.oldest - a.oldest);
  const FL = db.settings.followup || [];
  const lvIdx = d => Math.max(0, FL.filter(x => d >= x.days).length - 1);
  const level = d => Math.min(3, lvIdx(d) + 1);
  const lvName = d => { const x = FL[lvIdx(d)], nn = x && (x.names || x.name); return Array.isArray(nn) ? nn[{ ar: 0, tr: 1, en: 2 }[prefs.lang] || 0] : nn || t('lvl' + level(d)); };
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t('nav_collections'))),
    card(t('aging'), table([
      { label: t('customer'), get: r => r.cu.name },
      { label: t('b_current'), num: 1, get: r => money(r.current, BASE, 1), sort: r => r.current },
      { label: t('b_30'), num: 1, get: r => money(r.d30, BASE, 1), sort: r => r.d30 },
      { label: t('b_60'), num: 1, get: r => money(r.d60, BASE, 1), sort: r => r.d60 },
      { label: t('b_90'), num: 1, get: r => money(r.d90, BASE, 1), sort: r => r.d90 },
      { label: t('b_90p'), num: 1, get: r => money(r.d90p, BASE, 1), sort: r => r.d90p },
      { label: t('total'), num: 1, get: r => h('strong', null, money(r.total, BASE, 1)), sort: r => r.total }],
      rows, { onRow: r => customerView(r.cu), foot: [t('total'), ...['current', 'd30', 'd60', 'd90', 'd90p', 'total'].map(k => money(tot(k), BASE, 1))] })),
    card(t('overdue'), table([
      { label: t('customer'), get: r => r.cu.name }, { label: t('phone'), get: r => h('span', { dir: 'ltr' }, r.cu.phone || '') },
      { label: t('daysLate'), num: 1, get: r => String(r.oldest), sort: r => r.oldest },
      { label: t('due'), num: 1, get: r => money(r.total), sort: r => r.total },
      { label: t('reminder'), get: r => badge(lvName(r.oldest), ['', 'info', 'warn', 'bad'][level(r.oldest)]), sort: r => r.oldest },
      { label: t('lastReminder'), get: r => { const l = (r.cu.reminders || []).slice(-1)[0]; return l ? fdate(l.date) + ' · ' + t('lvl' + l.level) : '—'; } },
      { label: '', nosort: 1, get: r => {
        const lv = level(r.oldest);
        const cc = C.customerCurrency(r.cu);
        const msg = t('msg_lvl' + lv, { name: r.cu.name, amount: money(C.conv(r.total, today(), cc), cc), company: db.settings.company, days: r.oldest });
        const phone = (r.cu.phone || '').replace(/\D/g, '');
        return h('div', { class: 'row tight' },
          phone ? h('a', { class: 'btn small', target: '_blank', rel: 'noopener', href: `https://wa.me/${phone}?text=${encodeURIComponent(msg)}` }, t('sendWhatsapp')) : null,
          h('button', { class: 'small', onclick: () => { r.cu.reminders = [...(r.cu.reminders || []), { date: today(), level: lv }]; save(); toast(t('saved')); rerender(); } }, t('logReminder')));
      } }], late)));
}

// =====================================================================
// Cars
// =====================================================================
const carsState = { active: true };
export function cars(param) {
  if (param) { const c = byId('cars', param); if (c) setTimeout(() => carView(c), 0); }
  const gone = c => c.saleDate || c.status === 'sold' || c.status === 'passive';
  const rows = db.cars.filter(c => !carsState.active || !gone(c)).map(c => ({ c, r: C.carCard(c, null, today(), cv) }));
  const hidden = db.cars.filter(gone).length;
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t('nav_cars')), h('span', { class: 'grow' }),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: carsState.active, onchange: e => { carsState.active = e.target.checked; rerender(); } }), ' ' + t('v_hideSold') + (hidden ? ' (' + hidden + ')' : '')),
      displayToggle(), h('button', { onclick: () => importEganisCars(rerender) }, '⇪ ' + t('v_importBtn')),
      h('button', { class: 'primary', onclick: () => carEdit({}) }, '+ ' + t('add'))),
    card(null, table([
      { label: t('plate'), cls: 'nowrap', get: x => x.c.plate, text: x => [x.c.plate, x.c.brand, x.c.model, x.c.group, x.c.branch, x.c.chassis, name('investors', x.c.investorId)].filter(Boolean).join(' ') },
      { label: t('model'), get: x => [x.c.brand, x.c.model, x.c.year].filter(Boolean).join(' ') },
      { label: t('v_status'), get: x => { const st = carStatus(x.c); return badge(st.txt, st.kind); }, sort: x => carStatus(x.c).txt },
      { label: t('v_km'), num: 1, get: x => Number(x.c.km) ? Number(x.c.km).toLocaleString('en-US') : '', sort: x => Number(x.c.km) || 0 },
      { label: t('investor'), get: x => x.c.investorId ? name('investors', x.c.investorId) + ' · ' + x.c.share + '%' : t('owned') },
      { label: t('revenue'), num: 1, get: x => M(x.r.revenue, 1), sort: x => x.r.revenue },
      { label: t('profit'), num: 1, get: x => M(x.r.profit, 1), sort: x => x.r.profit },
      { label: t('roi'), num: 1, get: x => pct(x.r.roi), sort: x => x.r.roi },
      { label: t('v_alerts'), get: x => h('span', { class: 'badges' }, dueBadges(x.c)), sort: x => dueBadges(x.c).length }],
      rows, { onRow: x => carView(x.c), search: true })));
}
function carEdit(c) {
  const rec = Object.assign({ cur: BASE, rate: 1, share: 70, ruleMaint: 'share', ruleIns: 'share', ruleOther: 'share', lifeYears: 5, purchaseDate: today(), status: 'rent', rentCur: 'TRY' }, c);
  const rules = [['share', t('r_share')], ['investor', t('r_investor')], ['company', t('r_company')]];
  const TB = t('v_tabBuy'), TP = t('v_tabPrices');
  let m;
  const f = form([...carInfoFields(), ...[
    { k: 'purchaseDate', label: t('purchaseDate'), type: 'date', onchange: syncRate('purchaseDate') },
    { k: 'purchasePrice', label: t('purchasePrice'), type: 'number' },
    { k: 'cur', label: t('currency'), type: 'select', options: curOpts(), onchange: syncRate('purchaseDate') }, rateFields(),
    { k: 'lifeYears', label: t('lifeYears'), type: 'number' }, { k: 'salvage', label: t('salvage'), type: 'number' },
    { k: 'deprMethod', label: t('method'), type: 'select', options: ['linear', 'degressive', 'degressive_linear'].map(x => [x, t('dm_' + x)]) },
    { k: 'deprFactor', label: t('declFactor'), type: 'number', help: t('declFactorHelp') },
    { k: 'fundAcc', label: t('fundAcc'), type: 'select', options: glOpts(a => !G.isPL(a), t('auto')), help: t('fundAccHelp') },
    { type: 'section', label: t('saleDate') },
    { k: 'saleDate', label: t('saleDate'), type: 'date' }, { k: 'salePrice', label: t('salePrice'), type: 'number' },
    { k: 'saleCur', label: t('currency'), type: 'select', options: curOpts() },
    { k: 'saleAcc', label: t('saleAcc'), type: 'select', options: glOpts(a => !G.isPL(a), t('auto')) }].map(x => Object.assign({ tab: TB }, x)),
    ...[{ type: 'section', label: t('v_owner') },
    { k: 'investorId', label: t('investor'), type: 'select', options: [['', t('owned')], ...db.investors.map(x => [x.id, x.name])] },
    { k: 'share', label: t('investorShare'), type: 'number' },
    { k: 'ruleMaint', label: t('ruleMaint'), type: 'select', options: rules },
    { k: 'ruleIns', label: t('ruleIns'), type: 'select', options: rules },
    { k: 'ruleOther', label: t('ruleOther'), type: 'select', options: rules }].map(x => Object.assign({ tab: TP }, x))], rec, v => {
    if (v.share < 0 || v.share > 100) { toast(t('investorShare') + ' 0–100', true); return; }
    const out = Object.assign({}, c, v);
    out.rate = needRate(out.cur, out.rate, out.purchaseDate); if (!out.rate) return;
    if (out.saleDate) { out.saleRate = needRate(out.saleCur || BASE, 0, out.saleDate); if (!out.saleRate) return; }
    if (db.cars.some(x => x.id !== out.id && x.plate.replace(/\s/g, '').toUpperCase() === out.plate.replace(/\s/g, '').toUpperCase())) { toast(t('plate') + ' ✕', true); return; }
    upsert('cars', out); m.close(); rerender();
  });
  m = modal(c.id ? c.plate : t('add') + ' — ' + t('car'), [f, c.id ? h('div', { class: 'row' },
    h('button', { onclick: () => { const cp = Object.assign({}, c, { plate: '', chassis: '', engineNo: '', licenseNo: '', km: '', saleDate: '', salePrice: '' }); delete cp.id; m.close(); carEdit(cp); } }, '⧉ ' + t('v_copy')),
    h('span', { class: 'grow' }),
    h('button', { class: 'danger', onclick: () => del('cars', c, m.close, r => db.contracts.some(k => k.carId === r.id) || db.bills.some(b => b.carId === r.id)) }, t('del'))) : null], { wide: 1 });
}
function carView(c) {
  const st = { from: '', to: today() };
  const body = h('div');
  let tabs;
  const fin = () => { draw(); return body; };
  const draw = () => {
    const r = C.carCard(c, st.from || null, st.to, cv);
    const line = (l, v, cls) => h('tr', { class: cls || '' }, h('th', null, l), h('td', { class: 'num' }, v));
    const bills = db.bills.filter(b => b.carId === c.id && (!st.from || b.date >= st.from) && b.date <= st.to).sort((a, b) => a.date < b.date ? 1 : -1);
    body.replaceChildren(printable(h('div', null,
      h('div', { class: 'st-head' }, h('div', null, h('h2', null, h('bdi', null, c.plate + ' · ' + (c.model || ''))), h('div', null, t('financialCard'))),
        h('div', null, c.investorId ? t('investor') + ': ' + name('investors', c.investorId) + ` (${c.share}% / ${100 - c.share}%)` : t('owned'))),
      h('table', { class: 'kv' }, h('tbody', null,
        line(t('purchasePrice'), M(r.cost)), line(t('revenue'), M(r.revenue), 'pos'), line(t('maintCosts'), M(-r.maint)), line(t('opCosts'), M(-r.op)),
        line(t('depreciation'), M(-r.depr)), c.saleDate ? line(t('salePrice'), M(r.sale)) : null, c.saleDate ? line(t('saleGain'), M(r.gain)) : line(t('bookValue'), M(r.book)),
        line(t('profit'), M(r.profit), 'total'), line(t('roi'), pct(r.roi)),
        c.investorId ? line(t('investorProfit'), M(r.investor)) : null, c.investorId ? line(t('companyProfit'), M(r.company)) : null)),
      h('h3', null, t('expenses')),
      table([{ label: t('date'), get: b => fdate(b.date), sort: b => b.date }, { label: t('category'), get: b => t('c_' + b.category) },
        { label: t('supplier'), get: b => name('suppliers', b.supplierId) }, { label: t('amount'), num: 1, get: b => money(b.amount, b.cur), sort: C.baseOf }], bills))));
  };
  const carBills = () => table([{ label: t('date'), get: b => fdate(b.date), sort: b => b.date }, { label: t('category'), get: b => t('c_' + b.category) },
    { label: t('supplier'), get: b => name('suppliers', b.supplierId) }, { label: t('amount'), num: 1, get: b => money(b.amount, b.cur), sort: C.baseOf }],
  db.bills.filter(b => b.carId === c.id).sort((a, b) => a.date < b.date ? 1 : -1));
  const st0 = carStatus(c);
  const facts = [c.brand, c.model, c.version, c.year, c.color, c.fuel, c.gear].filter(Boolean).join(' · ');
  tabs = carTabs(c, fin, { bills: carBills });
  modal(c.plate, [h('div', { class: 'row no-print' }, badge(st0.txt, st0.kind), facts ? h('span', { class: 'muted' }, facts) : null, ...dueBadges(c), h('span', { class: 'grow' }),
    h('button', { onclick: () => { carEdit(c); } }, t('edit')), periodPicker(st, draw), displayToggleLocal(draw), printBtn()), tabs],
    { wide: 1, onClose: () => history.replaceState(null, '', '#cars') });
}
function displayToggleLocal(draw) {
  const wrap = h('div', { class: 'seg' });
  const paint = () => wrap.replaceChildren(...CURS.map(c => h('button', { class: disp() === c ? 'on' : '', onclick: () => { prefs.display = c; savePrefs(); paint(); draw(); } }, SYM[c])));
  paint(); return wrap;
}

// =====================================================================
// Investors
// =====================================================================
export function investors(param) {
  if (param) { const i = byId('investors', param); if (i) setTimeout(() => investorView(i), 0); }
  const rows = db.investors.map(i => {
    const ls = C.investorLines(i, null, today(), cv);
    return { i, cars: ls.length, invested: sum(ls, l => l.invested), net: sum(ls, l => l.net), bal: cv(C.investorBalance(i), today()) };
  });
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t('nav_investors')), h('span', { class: 'grow' }), displayToggle(), h('button', { class: 'primary', onclick: () => investorEdit({}) }, '+ ' + t('add'))),
    card(null, table([
      { label: t('name'), get: r => r.i.name, text: r => r.i.name }, { label: t('carsCount'), num: 1, get: r => String(r.cars) },
      { label: t('invested'), num: 1, get: r => M(r.invested, 1), sort: r => r.invested },
      { label: t('investorNet'), num: 1, get: r => M(r.net, 1), sort: r => r.net },
      { label: t('returnRate'), num: 1, get: r => pct(r.invested ? r.net / r.invested : 0) },
      { label: t('balance'), num: 1, get: r => h('strong', null, M(r.bal, 1)), sort: r => r.bal }],
      rows, { onRow: r => investorView(r.i), search: true })));
}
function investorEdit(i) {
  let m;
  const f = form([{ k: 'name', label: t('name'), req: 1 }, { k: 'phone', label: t('phone') }, { k: 'email', label: t('email') },
    { k: 'opening', label: t('opening') + ' ($)', type: 'number', help: t('investorPayables') }, { k: 'note', label: t('note'), type: 'textarea', full: 1 }],
  i, v => { upsert('investors', Object.assign({}, i, v)); m.close(); rerender(); });
  m = modal(i.id ? i.name : t('add') + ' — ' + t('investor'), [f, i.id ? h('div', { class: 'row' }, h('span', { class: 'grow' }),
    h('button', { class: 'danger', onclick: () => del('investors', i, m.close, r => db.cars.some(c => c.investorId === r.id) || db.moves.some(x => x.partyId === r.id)) }, t('del'))) : null]);
}
function investorView(inv) {
  const st = { month: today().slice(0, 7), from: db.settings.startDate, to: today() };
  const body = h('div');
  const months = () => { const out = []; let m = db.settings.startDate.slice(0, 7); const end = today().slice(0, 7); while (m <= end) { out.push(m); const d = new Date(m + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1); m = d.toISOString().slice(0, 7); } return out; };
  const draw = () => {
    const [a, b] = C.monthRange(st.month);
    const lines = C.investorLines(inv, a, b, cv);
    const pay = C.investorPayouts(inv, a, b, cv);
    // statement by month
    let bal = cv(+inv.opening || 0, db.settings.startDate);
    const stRows = months().map(m => { const [x, y] = C.monthRange(m); const net = sum(C.investorLines(inv, x, y, cv), l => l.net); const p = C.investorPayouts(inv, x, y, cv); bal += net - p; return { m, net, p, bal }; });
    // report for period
    const rl = C.investorLines(inv, st.from, st.to, cv);
    const rRev = sum(rl, l => l.share), rCost = sum(rl, l => l.costs), rNet = rRev - rCost, rInv = sum(rl, l => l.invested);
    body.replaceChildren(printable(h('div', null,
      h('div', { class: 'st-head' }, h('div', null, h('h2', null, db.settings.company), h('div', null, t('investorReport'))), h('div', null, h('strong', null, inv.name), h('div', { dir: 'ltr' }, inv.phone || ''))),
      h('h3', null, t('settlement') + ' — ', h('select', { class: 'no-print', onchange: e => { st.month = e.target.value; draw(); } }, months().reverse().map(m => h('option', { value: m, selected: m === st.month }, monthName(m)))), h('span', { class: 'print-only' }, monthName(st.month))),
      table([{ label: t('car'), get: l => l.car.plate + ' · ' + (l.car.model || ''), nosort: 1 }, { label: t('investorShare'), num: 1, get: l => l.car.share + '%', nosort: 1 },
        { label: t('revenue'), num: 1, get: l => M(l.rev), nosort: 1 }, { label: t('investorRevenue'), num: 1, get: l => M(l.share), nosort: 1 },
        { label: t('investorCosts'), num: 1, get: l => M(-l.costs), nosort: 1 }, { label: t('investorNet'), num: 1, get: l => h('strong', null, M(l.net)), nosort: 1 }],
      lines, { foot: [t('total'), '', M(sum(lines, l => l.rev)), M(sum(lines, l => l.share)), M(-sum(lines, l => l.costs)), M(sum(lines, l => l.net))] }),
      h('p', null, t('distributions') + ': ' + M(pay)),
      h('h3', null, t('statement')),
      table([{ label: t('month'), get: r => monthName(r.m), nosort: 1 }, { label: t('investorNet'), num: 1, get: r => M(r.net), nosort: 1 },
        { label: t('distributions'), num: 1, get: r => M(-r.p), nosort: 1 }, { label: t('balance'), num: 1, get: r => h('strong', null, M(r.bal)), nosort: 1 }], stRows),
      h('h3', null, t('investorReport') + ' ', h('span', { class: 'muted' }, fdate(st.from) + ' – ' + fdate(st.to))),
      h('div', { class: 'no-print' }, periodPicker(st, draw)),
      h('table', { class: 'kv' }, h('tbody', null,
        h('tr', null, h('th', null, t('invested')), h('td', { class: 'num' }, M(rInv))),
        h('tr', null, h('th', null, t('investorRevenue')), h('td', { class: 'num' }, M(rRev))),
        h('tr', null, h('th', null, t('investorCosts')), h('td', { class: 'num' }, M(-rCost))),
        h('tr', { class: 'total' }, h('th', null, t('netProfit')), h('td', { class: 'num' }, M(rNet))),
        h('tr', null, h('th', null, t('returnRate')), h('td', { class: 'num' }, pct(rInv ? rNet / rInv : 0))))))));
  };
  draw();
  const m = modal(inv.name, [h('div', { class: 'row no-print' },
    h('button', { onclick: () => { m.close(); investorEdit(inv); } }, t('edit')),
    h('button', { onclick: () => { m.close(); moveForm({ kind: 'investor', partyId: inv.id, dir: 'out', note: t('distributions') }); } }, '💵 ' + t('payInvestor')),
    displayToggleLocal(draw), h('span', { class: 'grow' }), printBtn()), body], { wide: 1, onClose: () => history.replaceState(null, '', '#investors') });
}

// =====================================================================
// Suppliers & bills
// =====================================================================
export function suppliers(param) {
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t('nav_suppliers')), h('span', { class: 'grow' }), h('button', { class: 'primary', onclick: () => supplierEdit({}) }, '+ ' + t('add'))),
    card(null, table([
      { label: t('name'), get: s => s.name }, { label: t('category'), get: s => s.category ? t('c_' + s.category) : '' },
      { label: t('phone'), get: s => h('span', { dir: 'ltr' }, s.phone || '') }, { label: t('balance'), num: 1, get: s => money(C.supplierBalance(s)), sort: C.supplierBalance }],
      db.suppliers, { onRow: supplierView, search: true })));
}
function supplierEdit(s) {
  let m;
  const f = form([{ k: 'name', label: t('name'), req: 1 }, { k: 'category', label: t('category'), type: 'select', options: [['', t('none')], ...BILL_CATS.map(c => [c, t('c_' + c)])] },
    { k: 'phone', label: t('phone') }, { k: 'taxNo', label: t('taxNo') }, { k: 'iban', label: 'IBAN' }, { k: 'opening', label: t('opening') + ' ($)', type: 'number' }, { k: 'note', label: t('note'), type: 'textarea', full: 1 }],
  s, v => { upsert('suppliers', Object.assign({}, s, v)); m.close(); rerender(); });
  m = modal(s.id ? s.name : t('add') + ' — ' + t('supplier'), [f, s.id ? h('div', { class: 'row' }, h('span', { class: 'grow' }),
    h('button', { class: 'danger', onclick: () => del('suppliers', s, m.close, r => db.bills.some(b => b.supplierId === r.id) || db.moves.some(x => x.partyId === r.id)) }, t('del'))) : null]);
}
function supplierView(s) {
  const items = [];
  if (+s.opening) items.push({ date: db.settings.startDate, text: t('opening'), cr: +s.opening, dr: 0 });
  for (const b of db.bills.filter(b => b.supplierId === s.id)) items.push({ date: b.date, text: t('c_' + b.category) + (b.carId ? ' · ' + carName(b.carId) : '') + (b.note ? ' · ' + b.note : ''), cr: C.baseOf(b), dr: 0 });
  for (const m of db.moves.filter(m => m.kind === 'supplier' && m.partyId === s.id)) items.push({ date: m.date, text: t('k_supplier') + ' · ' + name('accounts', m.accountId), cr: 0, dr: C.baseOf(m) * (m.dir === 'out' ? 1 : -1) });
  for (const l of C.chequeLines()) if (l.p === 'su:' + s.id) items.push({ date: l.date, text: chqText(l), cr: l.v < 0 ? -l.v : 0, dr: l.v > 0 ? l.v : 0 });
  items.sort((a, b) => a.date < b.date ? -1 : 1);
  let bal = 0; for (const i of items) { bal += i.cr - i.dr; i.bal = bal; }
  const m = modal(s.name, [h('div', { class: 'row no-print' },
    h('button', { onclick: () => { m.close(); supplierEdit(s); } }, t('edit')),
    h('button', { onclick: () => { m.close(); billForm({ supplierId: s.id, category: s.category || 'maintenance' }); } }, '+ ' + t('bill')),
    h('button', { onclick: () => { m.close(); moveForm({ kind: 'supplier', partyId: s.id, dir: 'out' }); } }, '💵 ' + t('paySupplier')),
    h('span', { class: 'grow' }), printBtn()),
  printable(h('div', null, h('div', { class: 'st-head' }, h('h2', null, s.name), h('div', null, t('statement'))),
    table([{ label: t('date'), get: i => fdate(i.date), nosort: 1 }, { label: t('description'), get: i => i.text, nosort: 1 },
      { label: t('debit'), num: 1, get: i => i.dr ? money(i.dr) : '', nosort: 1 }, { label: t('credit'), num: 1, get: i => i.cr ? money(i.cr) : '', nosort: 1 },
      { label: t('balance'), num: 1, get: i => money(i.bal), nosort: 1 }], items)))], { wide: 1 });
}

const bState = { cat: '', from: '', to: '' };
export function bills() {
  const list = db.bills.filter(b => (!bState.cat || b.category === bState.cat) && (!bState.from || b.date >= bState.from) && (!bState.to || b.date <= bState.to))
    .sort((a, b) => a.date < b.date ? 1 : -1);
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t('nav_bills')), h('span', { class: 'grow' }),
      h('select', { onchange: e => { bState.cat = e.target.value; rerender(); } }, [['', t('all')], ...BILL_CATS.map(c => [c, t('c_' + c)])].map(([v, l]) => h('option', { value: v, selected: bState.cat === v }, l))),
      periodPicker(bState, rerender),
      h('button', { class: 'primary', onclick: () => billForm({}) }, '+ ' + t('add'))),
    card(null, table([
      { label: t('date'), get: b => fdate(b.date), sort: b => b.date, text: b => (b.note || '') + ' ' + name('suppliers', b.supplierId) + ' ' + carName(b.carId) },
      { label: t('category'), get: b => t('c_' + b.category) }, { label: t('supplier'), get: b => name('suppliers', b.supplierId) },
      { label: t('car'), get: b => (byId('cars', b.carId) || {}).plate || '' },
      { label: t('amount'), num: 1, get: b => money(b.amount, b.cur), sort: C.baseOf },
      { label: t('paidFrom'), get: b => b.accountId ? name('accounts', b.accountId) : (b.supplierId ? badge(t('onCredit'), 'info') : '') },
      { label: t('note'), get: b => b.note || '' }],
      list, { onRow: billForm, search: true, foot: [t('total'), '', '', '', money(sum(list, C.baseOf)), '', ''] })));
}
function billForm(b) {
  const rec = Object.assign({ date: today(), cur: 'TRY', category: 'maintenance', taxId: b.id ? '' : db.settings.defPurchTax || '' }, b);
  if (!rec.rate) rec.rate = rateOn(rec.cur, rec.date) || '';
  let m;
  const f = form([
    { k: 'date', label: t('date'), type: 'date', req: 1, onchange: syncRate() },
    { k: 'category', label: t('category'), type: 'select', options: BILL_CATS.map(c => [c, t('c_' + c)]) },
    { k: 'supplierId', label: t('supplier'), type: 'select', options: opts('suppliers') },
    { k: 'carId', label: t('car'), type: 'select', options: opts('cars', x => x.plate + ' · ' + (x.model || '')) },
    { k: 'amount', label: t('amount'), type: 'number', req: 1 },
    { k: 'cur', label: t('currency'), type: 'select', options: curOpts(), onchange: syncRate() }, rateFields(),
    { k: 'taxId', label: t('tax'), type: 'select', options: taxOpts('purchase') },
    { k: 'accountId', label: t('paidFrom'), type: 'select', options: [['', t('onCredit')], ...db.accounts.map(a => [a.id, a.name + ' (' + a.cur + ')'])] },
    { k: 'termId', label: t('paymentTerms'), type: 'select', options: termOpts() },
    { k: 'ref', label: t('vendorRef') },
    { k: 'deferStart', label: t('deferStart'), type: 'date', help: t('deferHelp') }, { k: 'deferEnd', label: t('deferEnd'), type: 'date' },
    { k: 'note', label: t('note'), type: 'textarea', full: 1 }], rec, v => {
    if (!v.accountId && !v.supplierId) { toast(t('paidFrom') + ' / ' + t('supplier') + ': ' + t('required'), true); return; }
    const rate = needRate(v.cur, v.rate, v.date); if (!rate) return;
    if ((v.deferStart && !v.deferEnd) || (v.deferEnd && v.deferEnd < v.deferStart)) { toast(t('deferEnd') + ' ✕', true); return; }
    const out = upsert('bills', Object.assign({}, b, v, { rate }));
    const gross = +C.billGross(out).toFixed(2);
    // keep the linked payment in step with the bill
    db.moves = db.moves.filter(x => x.billId !== out.id);
    if (out.accountId) {
      const acc = byId('accounts', out.accountId);
      const accRate = acc.cur === out.cur ? out.rate : (acc.cur === BASE ? 1 : rateOn(acc.cur, out.date));
      const amount = acc.cur === out.cur ? gross : +(gross / out.rate * accRate).toFixed(2);
      db.moves.push({ id: uid(), date: out.date, accountId: acc.id, dir: 'out', amount, rate: accRate,
        kind: out.supplierId ? 'supplier' : 'expense', partyId: out.supplierId || '', billId: out.id, note: out.note || t('c_' + out.category) });
    }
    save(); m.close(); rerender();
  });
  const residual = b.id ? C.billBase(b) - C.billPaid(b) : 0;
  m = modal(b.id ? t('bill') : t('add') + ' — ' + t('bill'), [b.id && !b.accountId ? h('p', null, t('residual') + ': ', h('strong', null, money(residual))) : null, f, b.id ? h('div', { class: 'row' },
    !b.accountId && residual > 0.01 ? h('button', { class: 'primary', onclick: () => { m.close(); registerPayment({ bill: b }); } }, '💵 ' + t('registerPayment')) : null,
    b.supplierId ? h('button', { onclick: () => { m.close(); invoiceForm({ type: 'in_refund', partnerId: b.supplierId, billId: b.id, cur: b.cur, rate: b.rate, ref: b.ref || '',
      lines: [{ desc: b.note || t('c_' + b.category), acc: C.roleAcc('exp_' + b.category) || C.roleAcc('exp_other'), cat: b.category, car: b.carId || '', qty: 1, price: '', tax: b.taxId || '' }] }); } }, '↩ ' + t('refund')) : null,
    h('span', { class: 'grow' }),
    h('button', { class: 'danger', onclick: () => { if (!confirm(t('confirmDelete'))) return; remove('bills', b.id); db.moves = db.moves.filter(x => x.billId !== b.id); save(); m.close(); rerender(); } }, t('del'))) : null], { wide: 1 });
}

// =====================================================================
// Cash, banks and transactions
// =====================================================================
const mState = { tab: 'moves', acc: '', from: '', to: '' };
export function cash(param) {
  if (param && byId('accounts', param)) { mState.acc = param; mState.tab = 'moves'; }
  const unmatched = db.moves.filter(m => m.kind === 'unassigned');
  const tabs = [['moves', t('moves')], ['unmatched', t('unmatched') + (unmatched.length ? ` (${unmatched.length})` : '')], ['reconcile', t('bankRec')], ['liquidity', t('liquidity')], ['rules', t('rules')]];
  let content;
  if (mState.tab === 'moves') {
    const list = db.moves.filter(m => (!mState.acc || m.accountId === mState.acc) && (!mState.from || m.date >= mState.from) && (!mState.to || m.date <= mState.to))
      .sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
    content = h('div', null, h('div', { class: 'row' },
      h('select', { onchange: e => { mState.acc = e.target.value; rerender(); } }, [['', t('all')], ...db.accounts.map(a => [a.id, a.name])].map(([v, l]) => h('option', { value: v, selected: mState.acc === v }, l))),
      periodPicker(mState, rerender)),
    movesTable(list));
  } else if (mState.tab === 'unmatched') {
    content = h('div', null, h('div', { class: 'row' }, h('button', { onclick: () => { const n = applyRules(); toast(String(n)); rerender(); } }, t('applyRules'))), movesTable(unmatched));
  } else if (mState.tab === 'reconcile') content = reconcileView();
  else if (mState.tab === 'liquidity') content = liquidity();
  else content = rulesView();
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t('nav_cash')), h('span', { class: 'grow' }),
      h('button', { onclick: () => accountEdit({}) }, '+ ' + t('account')),
      h('button', { onclick: transferForm }, '⇄ ' + t('transfer')),
      h('button', { onclick: importStatement }, '⬆ ' + t('importStatement')),
      h('button', { class: 'primary', onclick: () => moveForm({}) }, '+ ' + t('newMove'))),
    card(t('accounts'), h('div', { class: 'acc-grid' }, db.accounts.map(a => h('button', { class: 'acc' + (mState.acc === a.id ? ' on' : ''), onclick: () => { mState.acc = mState.acc === a.id ? '' : a.id; mState.tab = 'moves'; rerender(); }, ondblclick: () => accountEdit(a) },
      h('span', null, t('a_' + a.type) + ' · ' + a.cur), h('strong', null, a.name), h('b', null, money(C.accountBalance(a), a.cur)))),
      db.accounts.length ? h('div', { class: 'acc total' }, h('span', null, t('total') + ' ' + t('inBase')), h('b', null, money(sum(db.accounts, a => C.accountBase(a))))) : null),
      mState.acc ? h('div', { class: 'row' }, h('button', { class: 'small', onclick: () => accountEdit(byId('accounts', mState.acc)) }, t('edit') + ': ' + name('accounts', mState.acc))) : null),
    h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([k, l]) => h('button', { role: 'tab', 'aria-selected': mState.tab === k, class: mState.tab === k ? 'on' : '', onclick: () => { mState.tab = k; rerender(); } }, l))),
    card(null, content));
}
function partyName(m) {
  if (m.kind === 'loan') return name('loans', m.partyId);
  if ((m.kind === 'other' || m.kind === 'expense' || m.kind === 'capital') && m.glAccount) return G.accLabel(m.glAccount);
  if (m.kind === 'receipt') return name('customers', m.partyId);
  if (m.kind === 'supplier') return name('suppliers', m.partyId);
  if (m.kind === 'investor') return name('investors', m.partyId);
  if (m.kind === 'transfer') { const o = db.moves.find(x => x.transferId === m.transferId && x.id !== m.id); return o ? '⇄ ' + name('accounts', o.accountId) : ''; }
  return '';
}
function movesTable(list) {
  const acc = mState.acc && byId('accounts', mState.acc);
  let running = null;
  if (acc && mState.tab === 'moves' && !mState.from && !mState.to) {
    // running balance (oldest first)
    running = new Map(); let b = +acc.opening || 0;
    for (const m of [...list].reverse()) { b += (+m.amount) * (m.dir === 'in' ? 1 : -1); running.set(m.id, b); }
  }
  return table([
    { label: t('date'), get: m => fdate(m.date), sort: m => m.date, text: m => (m.note || '') + ' ' + partyName(m) },
    { label: t('account'), get: m => name('accounts', m.accountId) },
    { label: t('type'), get: m => badge(t('k_' + m.kind), m.kind === 'unassigned' ? 'warn' : '') },
    { label: t('party'), get: m => partyName(m) },
    { label: t('description'), get: m => m.note || '' },
    { label: t('in'), num: 1, get: m => m.dir === 'in' ? h('span', { class: 'pos' }, money(m.amount, (byId('accounts', m.accountId) || {}).cur || BASE)) : '', sort: m => m.dir === 'in' ? +m.amount : 0 },
    { label: t('out'), num: 1, get: m => m.dir === 'out' ? h('span', { class: 'neg' }, money(m.amount, (byId('accounts', m.accountId) || {}).cur || BASE)) : '', sort: m => m.dir === 'out' ? +m.amount : 0 },
    ...(running ? [{ label: t('balance'), num: 1, get: m => money(running.get(m.id), acc.cur), nosort: 1 }] : [])],
  list, { onRow: m => m.billId ? billForm(byId('bills', m.billId)) : m.kind === 'transfer' ? transferForm(m) : moveForm(m), search: true });
}
function accountEdit(a) {
  let m;
  const f = form([{ k: 'name', label: t('name'), req: 1 }, { k: 'type', label: t('type'), type: 'select', options: ACC_TYPES.map(x => [x, t('a_' + x)]) },
    { k: 'cur', label: t('currency'), type: 'select', options: curOpts() }, { k: 'opening', label: t('opening'), type: 'number' }, { k: 'note', label: t('note'), type: 'textarea', full: 1 }],
  Object.assign({ type: 'cash', cur: BASE }, a), v => { upsert('accounts', Object.assign({}, a, v)); m.close(); rerender(); });
  m = modal(a.id ? a.name : t('add') + ' — ' + t('account'), [f, a.id ? h('div', { class: 'row' }, h('span', { class: 'grow' }),
    h('button', { class: 'danger', onclick: () => del('accounts', a, m.close, r => db.moves.some(x => x.accountId === r.id) || db.bills.some(b => b.accountId === r.id)) }, t('del'))) : null]);
}
function partyOptions(kind) {
  if (kind === 'receipt') return opts('customers');
  if (kind === 'supplier') return opts('suppliers');
  if (kind === 'investor') return opts('investors');
  if (kind === 'loan') return opts('loans');
  return [['', t('none')]];
}
export function moveForm(mv) {
  if (mv.checkId) { toast(t('q_movedByCheque')); location.hash = '#checks/' + mv.checkId; return; }
  const rec = Object.assign({ date: today(), dir: 'in', kind: 'other' }, mv);
  if (!rec.accountId && db.accounts[0]) rec.accountId = db.accounts[0].id;
  const accCur = id => (byId('accounts', id) || {}).cur || BASE;
  if (!rec.rate) rec.rate = rateOn(accCur(rec.accountId), rec.date) || '';
  const contractOpts = cid => [['', t('none')], ...db.contracts.filter(k => k.customerId === cid).sort((a, b) => a.date < b.date ? 1 : -1)
    .map(k => [k.id, k.no + ' · ' + fdate(k.date) + ' · ' + money(C.contractTotal(k), k.cur)])];
  const setOpts = (sel, list, val) => sel.replaceChildren(...list.map(([v, l]) => h('option', { value: v, selected: v === val }, l)));
  const invOpts = (kind, pid) => [['', t('none')], ...db.invoices.filter(i => i.state === 'posted' && i.partnerId === pid && C.invSign(i) > 0 && (kind === 'receipt' ? C.isSale(i) : kind === 'supplier' ? !C.isSale(i) : false))
    .map(i => [i.id, i.no + ' · ' + money(C.invTotals(i).gross, i.cur || BASE)])];
  let m;
  const fields = [
    { k: 'date', label: t('date'), type: 'date', req: 1, onchange: (v, i) => { i.rate.value = rateOn(accCur(v.accountId), v.date) || ''; } },
    { k: 'accountId', label: t('account'), type: 'select', options: db.accounts.map(a => [a.id, a.name + ' (' + a.cur + ')']), req: 1, onchange: (v, i) => { i.rate.value = rateOn(accCur(v.accountId), v.date) || ''; } },
    { k: 'dir', label: t('direction'), type: 'select', options: [['in', t('in')], ['out', t('out')]] },
    { k: 'amount', label: t('amount'), type: 'number', req: 1 },
    { k: 'rate', label: t('rate'), type: 'number', help: t('rateHint') },
    { k: 'kind', label: t('type'), type: 'select', options: MOVE_KINDS.filter(k => k !== 'transfer').map(k => [k, t('k_' + k)]),
      onchange: (v, i) => { setOpts(i.partyId, partyOptions(v.kind), ''); i.dir.value = v.kind === 'receipt' ? 'in' : ['supplier', 'investor', 'expense'].includes(v.kind) ? 'out' : i.dir.value; setOpts(i.contractId, [['', t('none')]], ''); setOpts(i.invoiceId, [['', t('none')]], ''); } },
    { k: 'partyId', label: t('party'), type: 'select', options: partyOptions(rec.kind), onchange: (v, i) => { if (v.kind === 'receipt') setOpts(i.contractId, contractOpts(v.partyId), ''); setOpts(i.invoiceId, invOpts(v.kind, v.partyId), ''); } },
    { k: 'contractId', label: t('contractNo'), type: 'select', options: rec.kind === 'receipt' ? contractOpts(rec.partyId) : [['', t('none')]] },
    { k: 'invoiceId', label: t('invoice'), type: 'select', options: invOpts(rec.kind, rec.partyId) },
    { k: 'glAccount', label: t('glAccount'), type: 'select', options: glOpts(a => a.role !== 'receivable' && a.role !== 'payable', t('auto')), help: t('glAccountHelp') },
    { k: 'reconciled', label: t('reconciled'), type: 'check' },
    { k: 'note', label: t('description'), type: 'textarea', full: 1 }];
  const f = form(fields, rec, v => {
    if (!db.accounts.length) { toast(t('account') + ': ' + t('required'), true); return; }
    const rate = needRate(accCur(v.accountId), v.rate, v.date); if (!rate) return;
    const out = Object.assign({}, mv, v, { rate });
    if (out.kind === 'receipt' && out.contractId) { const k = byId('contracts', out.contractId); if (k && k.customerId !== out.partyId) out.contractId = ''; }
    if (out.invoiceId) { const i = byId('invoices', out.invoiceId); if (!i || i.partnerId !== out.partyId) out.invoiceId = ''; }
    if (!['other', 'expense', 'capital'].includes(out.kind)) out.glAccount = '';
    upsert('moves', out); toast(t('saved')); m.close(); rerender();
  });
  m = modal(mv.id ? t('edit') : t('newMove'), [!db.accounts.length ? h('p', { class: 'warn' }, t('accounts') + ': ' + t('empty')) : null, f,
    mv.id ? h('div', { class: 'row' }, h('span', { class: 'grow' }), h('button', { class: 'danger', onclick: () => del('moves', mv, m.close) }, t('del'))) : null], { wide: 1 });
}
function transferForm(existing) {
  const pair = existing && existing.transferId ? db.moves.filter(x => x.transferId === existing.transferId) : [];
  const outM = pair.find(x => x.dir === 'out') || {}, inM = pair.find(x => x.dir === 'in') || {};
  const rec = { date: outM.date || today(), from: outM.accountId || (db.accounts[0] || {}).id, to: inM.accountId || (db.accounts[1] || {}).id, amount: outM.amount || '', amountIn: inM.amount || '', note: outM.note || '' };
  const accOpts = db.accounts.map(a => [a.id, a.name + ' (' + a.cur + ')']);
  let m;
  const f = form([{ k: 'date', label: t('date'), type: 'date', req: 1 }, { k: 'from', label: t('fromAccount'), type: 'select', options: accOpts },
    { k: 'to', label: t('toAccount'), type: 'select', options: accOpts }, { k: 'amount', label: t('amount'), type: 'number', req: 1 },
    { k: 'amountIn', label: t('amountReceived'), type: 'number', help: t('currency') + ' ≠' }, { k: 'note', label: t('description'), type: 'textarea', full: 1 }],
  rec, v => {
    if (v.from === v.to) { toast(t('toAccount') + ' ✕', true); return; }
    const a = byId('accounts', v.from), b = byId('accounts', v.to);
    const ra = needRate(a.cur, 0, v.date), rb = needRate(b.cur, 0, v.date); if (!ra || !rb) return;
    const amountIn = v.amountIn || (a.cur === b.cur ? v.amount : +(v.amount / ra * rb).toFixed(2));
    const tid = existing && existing.transferId || uid();
    db.moves = db.moves.filter(x => x.transferId !== tid);
    db.moves.push({ id: uid(), date: v.date, accountId: a.id, dir: 'out', amount: v.amount, rate: ra, kind: 'transfer', transferId: tid, note: v.note });
    db.moves.push({ id: uid(), date: v.date, accountId: b.id, dir: 'in', amount: amountIn, rate: amountIn / (v.amount / ra), kind: 'transfer', transferId: tid, note: v.note });
    save(); m.close(); rerender();
  });
  m = modal(t('transfer'), [f, pair.length ? h('div', { class: 'row' }, h('span', { class: 'grow' }), h('button', { class: 'danger', onclick: () => {
    if (!confirm(t('confirmDelete'))) return; db.moves = db.moves.filter(x => x.transferId !== existing.transferId); save(); m.close(); rerender(); } }, t('del'))) : null]);
}
function applyRules(list = db.moves.filter(m => m.kind === 'unassigned')) {
  let n = 0;
  for (const m of list) {
    const r = db.rules.find(r => r.keyword && (m.note || '').toLowerCase().includes(r.keyword.toLowerCase()));
    if (r) { m.kind = r.kind; m.partyId = r.partyId || ''; if (r.glAccount) m.glAccount = r.glAccount; n++; continue; }
    // match a contract or an invoice whose number appears in the bank label (Odoo "match invoice" model)
    if (m.dir === 'in') {
      const note = (m.note || '').toUpperCase();
      const k = db.contracts.find(k => k.no && k.no.length >= 4 && note.includes(String(k.no).toUpperCase()));
      const i = !k && db.invoices.find(i => i.state === 'posted' && C.isSale(i) && i.no && note.includes(i.no.toUpperCase()));
      if (k) { m.kind = 'receipt'; m.partyId = k.customerId; m.contractId = k.id; n++; }
      else if (i) { m.kind = 'receipt'; m.partyId = i.partnerId; m.invoiceId = i.id; n++; }
    }
  }
  save(); return n;
}
function importStatement() {
  if (!db.accounts.length) { toast(t('accounts') + ': ' + t('empty'), true); return; }
  const accSel = h('select', null, db.accounts.map(a => h('option', { value: a.id }, a.name + ' (' + a.cur + ')')));
  const F = [{ k: 'date', label: t('col_date'), req: 1 }, { k: 'desc', label: t('col_desc') }, { k: 'amount', label: t('col_amount') },
    { k: 'debit', label: t('col_debit') }, { k: 'credit', label: t('col_credit') }];
  mappingDialog(t('importStatement'), '', F, (rows, map) => {
    if (!map.amount && !map.debit && !map.credit) { toast(t('col_amount') + ': ' + t('required'), true); return null; }
    const acc = byId('accounts', accSel.value);
    const seen = new Set(db.moves.filter(m => m.accountId === acc.id).map(m => m.date + '|' + m.dir + '|' + (+m.amount).toFixed(2) + '|' + (m.note || '')));
    let n = 0, s = 0; const added = [];
    for (const r of rows) {
      const date = parseDate(r[map.date]); if (!date) { s++; continue; }
      let amt = map.amount ? parseAmount(r[map.amount]) : parseAmount(r[map.credit]) - parseAmount(r[map.debit]);
      if (!amt) { s++; continue; }
      const note = String(map.desc ? r[map.desc] : '').trim();
      const mv = { id: uid(), date, accountId: acc.id, dir: amt > 0 ? 'in' : 'out', amount: Math.abs(amt), rate: rateOn(acc.cur, date) || 0, kind: 'unassigned', note, imported: true };
      const key = mv.date + '|' + mv.dir + '|' + mv.amount.toFixed(2) + '|' + note;
      if (seen.has(key)) { s++; continue; }
      seen.add(key); db.moves.push(mv); added.push(mv); n++;
    }
    applyRules(added); save(); mState.tab = 'unmatched';
    return { n, u: 0, s };
  });
  // put the account selector at the top of the dialog
  setTimeout(() => { const body = document.querySelector('dialog.modal:last-of-type .modal-body'); if (body) body.prepend(h('div', { class: 'field' }, h('label', null, t('account')), accSel)); }, 0);
}
// Bank reconciliation: tick the book lines that appear on the bank statement until the difference is zero.
const recState = { acc: '', date: '', bal: '', picked: new Set() };
function reconcileView() {
  const acc = byId('accounts', recState.acc) || db.accounts.find(a => a.type === 'bank') || db.accounts[0];
  if (!acc) return h('p', null, t('empty'));
  recState.acc = acc.id;
  if (!recState.date) recState.date = today();
  const last = acc.lastStatement || null;
  if (recState.bal === '') recState.bal = last ? last.balance : '';
  const moves = db.moves.filter(m => m.accountId === acc.id && m.date <= recState.date).sort((a, b) => a.date < b.date ? -1 : 1);
  const open = moves.filter(m => !m.reconciled);
  const picked = recState.picked;
  const recBal = () => (+acc.opening || 0) + sum(moves.filter(m => m.reconciled || picked.has(m.id)), m => (+m.amount) * (m.dir === 'in' ? 1 : -1));
  const book = C.accountBalance(acc, recState.date);
  const info = h('div', { class: 'kpis' });
  const draw = () => {
    const rb = recBal(), diff = (+recState.bal || 0) - rb;
    info.replaceChildren(
      h('div', { class: 'kpi' }, h('span', null, t('bookBalance')), h('strong', null, money(book, acc.cur))),
      h('div', { class: 'kpi' }, h('span', null, t('reconciledBalance')), h('strong', null, money(rb, acc.cur))),
      h('div', { class: 'kpi' }, h('span', null, t('difference')), h('strong', { class: Math.abs(diff) < 0.01 ? 'pos' : 'neg' }, money(diff, acc.cur))));
  };
  draw();
  return h('div', null, h('p', { class: 'muted' }, t('recHelp')),
    h('div', { class: 'row' }, h('select', { onchange: e => { recState.acc = e.target.value; recState.bal = ''; recState.picked.clear(); rerender(); } }, db.accounts.map(a => h('option', { value: a.id, selected: a.id === acc.id }, a.name))),
      h('label', null, t('statementDate'), h('input', { type: 'date', value: recState.date, onchange: e => { recState.date = e.target.value; rerender(); } })),
      h('label', null, t('statementBalance'), h('input', { type: 'number', step: 'any', value: recState.bal, oninput: e => { recState.bal = e.target.value; draw(); } })),
      last ? h('span', { class: 'muted' }, t('lastStatement') + ': ' + fdate(last.date) + ' · ' + money(last.balance, acc.cur)) : null),
    info,
    table([{ label: '', nosort: 1, get: m => h('input', { type: 'checkbox', checked: picked.has(m.id), 'aria-label': t('reconciled'), onchange: e => { if (e.target.checked) picked.add(m.id); else picked.delete(m.id); draw(); } }) },
      { label: t('date'), get: m => fdate(m.date), sort: m => m.date }, { label: t('type'), get: m => t('k_' + m.kind) }, { label: t('party'), get: m => partyName(m) }, { label: t('description'), get: m => m.note || '' },
      { label: t('in'), num: 1, get: m => m.dir === 'in' ? money(m.amount, acc.cur) : '' }, { label: t('out'), num: 1, get: m => m.dir === 'out' ? money(m.amount, acc.cur) : '' }], open, { search: true }),
    h('div', { class: 'row' }, h('button', { onclick: () => { open.forEach(m => picked.add(m.id)); rerender(); } }, t('selectAll')), h('span', { class: 'grow' }),
      h('button', { class: 'primary', onclick: () => {
        const diff = (+recState.bal || 0) - recBal();
        if (Math.abs(diff) >= 0.01 && !confirm(t('recDiffConfirm', { diff: money(diff, acc.cur) }))) return;
        for (const m of open) if (picked.has(m.id)) m.reconciled = true;
        acc.lastStatement = { date: recState.date, balance: +recState.bal || 0 };
        picked.clear(); save(); toast(t('saved')); rerender();
      } }, '✔ ' + t('validateRec'))));
}
function liquidity() {
  const days = []; for (let i = 13; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); days.push(d.toISOString().slice(0, 10)); }
  const rows = days.map(d => {
    const ins = sum(db.moves.filter(m => m.date === d && m.dir === 'in' && m.kind !== 'transfer'), C.baseOf);
    const outs = sum(db.moves.filter(m => m.date === d && m.dir === 'out' && m.kind !== 'transfer'), C.baseOf);
    return { d, ins, outs, bal: sum(db.accounts, a => C.accountBase(a, d)) };
  }).reverse();
  return table([{ label: t('date'), get: r => fdate(r.d), nosort: 1 }, { label: t('inflow'), num: 1, get: r => money(r.ins), nosort: 1 },
    { label: t('outflow'), num: 1, get: r => money(r.outs), nosort: 1 }, { label: t('netFlow'), num: 1, get: r => h('span', { class: r.ins - r.outs >= 0 ? 'pos' : 'neg' }, money(r.ins - r.outs)), nosort: 1 },
    { label: t('balance') + ' ' + t('inBase'), num: 1, get: r => h('strong', null, money(r.bal)), nosort: 1 }], rows);
}
function rulesView() {
  const kinds = ['receipt', 'supplier', 'investor', 'expense', 'capital', 'other'];
  const kindSel = h('select', null, kinds.map(k => h('option', { value: k }, t('k_' + k))));
  const partySel = h('select', null);
  const fill = () => partySel.replaceChildren(...partyOptions(kindSel.value).map(([v, l]) => h('option', { value: v }, l)));
  kindSel.onchange = fill; fill();
  const kw = h('input', { placeholder: 'SHELL, FAST GELEN …' });
  const glSel = h('select', null, glOpts(a => G.isPL(a) || a.type === 'equity', t('auto')).map(([v, l]) => h('option', { value: v }, l)));
  return h('div', null, h('p', { class: 'muted' }, t('rulesHelp')),
    h('div', { class: 'row' }, h('label', null, t('keyword'), kw), h('label', null, t('type'), kindSel), h('label', null, t('party'), partySel), h('label', null, t('glAccount'), glSel),
      h('button', { class: 'primary', onclick: () => { if (!kw.value.trim()) return; upsert('rules', { keyword: kw.value.trim(), kind: kindSel.value, partyId: partySel.value, glAccount: ['other', 'expense', 'capital'].includes(kindSel.value) ? glSel.value : '' }); rerender(); } }, '+ ' + t('add'))),
    h('p', { class: 'muted' }, t('refMatchHelp')),
    table([{ label: t('keyword'), get: r => r.keyword }, { label: t('type'), get: r => t('k_' + r.kind) }, { label: t('party'), get: r => r.glAccount ? G.accLabel(r.glAccount) : partyName(r) },
      { label: '', nosort: 1, get: r => h('button', { class: 'small danger', onclick: () => { remove('rules', r.id); rerender(); } }, t('del')) }], db.rules));
}

// =====================================================================
// Reports
// =====================================================================
const rState = { tab: 'pnl', from: '', to: '', acc: '' };
export function reports() {
  if (!rState.from) { rState.from = db.settings.startDate > firstOfYear() ? db.settings.startDate : firstOfYear(); rState.to = today(); }
  if (rState.tab === 'bs') rState.tab = 'pnl';
  const tabs = [['pnl', t('pnlMgmt')], ['ledger', t('ledger')], ['cf', t('cashflow')], ['cars', t('carCosts')]];
  let content;
  const D = disp();
  if (rState.tab === 'pnl') {
    const p = C.pnl(rState.from, rState.to, D);
    const row = (l, v, cls) => h('tr', { class: cls || '' }, h('th', null, l), h('td', { class: 'num' }, money(v, D)));
    content = h('table', { class: 'kv report' }, h('tbody', null,
      h('tr', { class: 'head' }, h('th', { colspan: 2 }, t('revenue'))),
      row(t('r_rent'), p.rent), row(t('r_extras'), p.extras), p.other ? row(t('r_other'), p.other) : null, p.gain ? row(t('r_sale'), p.gain) : null, row(t('total'), p.revenue, 'sub'),
      h('tr', { class: 'head' }, h('th', { colspan: 2 }, t('expenses'))),
      ...Object.entries(p.cats).sort((a, b) => b[1] - a[1]).map(([k, v]) => row(t('c_' + k), -v)), row(t('depreciation'), -p.depr), row(t('total'), -p.expenses, 'sub'),
      p.fx ? row(t('fxRealised'), p.fx) : null, p.adj ? row(t('adjustments'), p.adj) : null,
      row(t('netProfit'), p.net, 'total'), row(t('investorShareExp'), -p.investors), row(t('companyNet'), p.company, 'total')),
      h('caption', { class: 'no-print' }, h('a', { href: '#ledger' }, t('accReportsLink') + ' →')));
  } else if (rState.tab === 'bs') {
    const d = rState.to;
    const cashB = sum(db.accounts, a => C.accountBase(a, d));
    const recv = sum(db.customers, c => C.customerBalance(c));
    const carsB = sum(db.cars.filter(c => !c.saleDate || c.saleDate > d), c => C.bookValue(c, d));
    const pay = sum(db.suppliers, s => C.supplierBalance(s));
    const invP = sum(db.investors, i => C.investorBalance(i, d));
    const c = v => C.conv(v, d, D);
    const row = (l, v, cls) => h('tr', { class: cls || '' }, h('th', null, l), h('td', { class: 'num' }, money(c(v), D)));
    content = h('table', { class: 'kv report' }, h('tbody', null,
      h('tr', { class: 'head' }, h('th', { colspan: 2 }, t('assets'))), row(t('cashBanks'), cashB), row(t('kpi_receivables'), recv), row(t('carsNet'), carsB), row(t('total'), cashB + recv + carsB, 'sub'),
      h('tr', { class: 'head' }, h('th', { colspan: 2 }, t('liabilities'))), row(t('payables'), pay), row(t('investorPayables'), invP), row(t('total'), pay + invP, 'sub'),
      row(t('equity'), cashB + recv + carsB - pay - invP, 'total')));
  } else if (rState.tab === 'ledger') {
    const acc = byId('accounts', rState.acc) || db.accounts[0];
    if (!acc) content = h('p', null, t('empty'));
    else {
      const open = C.accountBalance(acc, prevDay(rState.from));
      let b = open;
      const list = db.moves.filter(m => m.accountId === acc.id && m.date >= rState.from && m.date <= rState.to).sort((x, y) => x.date < y.date ? -1 : 1)
        .map(m => { b += (+m.amount) * (m.dir === 'in' ? 1 : -1); return { m, b }; });
      content = h('div', null, h('select', { class: 'no-print', onchange: e => { rState.acc = e.target.value; rerender(); } }, db.accounts.map(a => h('option', { value: a.id, selected: a.id === acc.id }, a.name))),
        h('h3', null, acc.name + ' · ' + acc.cur),
        table([{ label: t('date'), get: r => fdate(r.m.date), nosort: 1 }, { label: t('type'), get: r => t('k_' + r.m.kind), nosort: 1 }, { label: t('party'), get: r => partyName(r.m), nosort: 1 },
          { label: t('description'), get: r => r.m.note || '', nosort: 1 },
          { label: t('debit'), num: 1, get: r => r.m.dir === 'in' ? money(r.m.amount, acc.cur) : '', nosort: 1 }, { label: t('credit'), num: 1, get: r => r.m.dir === 'out' ? money(r.m.amount, acc.cur) : '', nosort: 1 },
          { label: t('balance'), num: 1, get: r => money(r.b, acc.cur), nosort: 1 }],
        [{ m: { date: rState.from, kind: 'other', note: t('opening'), amount: 0 }, b: open }, ...list]));
    }
  } else if (rState.tab === 'cf') {
    const months = C.monthsBetween(rState.from, rState.to);
    const rows = months.map(mm => {
      const [a, b] = C.monthRange(mm);
      const ms = db.moves.filter(x => x.date >= a && x.date <= b && x.kind !== 'transfer');
      const by = k => sum(ms.filter(x => x.kind === k), x => C.conv(C.baseOf(x), x.date, D) * (x.dir === 'in' ? 1 : -1));
      const inflow = sum(ms.filter(x => x.dir === 'in'), x => C.conv(C.baseOf(x), x.date, D)), outflow = sum(ms.filter(x => x.dir === 'out'), x => C.conv(C.baseOf(x), x.date, D));
      return { mm, receipt: by('receipt'), supplier: by('supplier'), expense: by('expense'), investor: by('investor'), other: by('other') + by('capital') + by('unassigned'), inflow, outflow };
    });
    content = table([{ label: t('month'), get: r => monthName(r.mm), nosort: 1 },
      ...['receipt', 'supplier', 'expense', 'investor', 'other'].map(k => ({ label: t('k_' + k), num: 1, get: r => money(r[k], D, 1), nosort: 1 })),
      { label: t('netFlow'), num: 1, get: r => h('strong', null, money(r.inflow - r.outflow, D, 1)), nosort: 1 }], rows);
  } else {
    const rows = db.cars.map(c => {
      const bs = db.bills.filter(b => b.carId === c.id && b.date >= rState.from && b.date <= rState.to);
      const o = { c, total: 0 }; for (const b of bs) { const v = C.conv(C.baseOf(b), b.date, D); o[b.category] = (o[b.category] || 0) + v; o.total += v; }
      return o;
    });
    const cats = ['maintenance', 'insurance', 'fuel', 'hgs', 'cleaning', 'tax', 'other'];
    content = table([{ label: t('car'), get: r => r.c.plate }, ...cats.map(k => ({ label: t('c_' + k), num: 1, get: r => r[k] ? money(r[k], D, 1) : '—', sort: r => r[k] || 0 })),
      { label: t('total'), num: 1, get: r => h('strong', null, money(r.total, D, 1)), sort: r => r.total }], rows,
    { foot: [t('total'), ...cats.map(k => money(sum(rows, r => r[k] || 0), D, 1)), money(sum(rows, r => r.total), D, 1)] });
  }
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t('nav_reports')), h('span', { class: 'grow' }), h('a', { class: 'btn', href: '#ledger' }, t('nav_ledger') + ' →'), displayToggle(), printBtn()),
    h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([k, l]) => h('button', { role: 'tab', 'aria-selected': rState.tab === k, class: rState.tab === k ? 'on' : '', onclick: () => { rState.tab = k; rerender(); } }, l))),
    card(null, h('div', { class: 'row no-print' }, rState.tab === 'bs' ? h('label', null, t('asOf'), h('input', { type: 'date', value: rState.to, onchange: e => { rState.to = e.target.value; rerender(); } })) : periodPicker(rState, rerender)),
      printable(h('div', null, h('div', { class: 'st-head' }, h('div', null, h('h2', null, db.settings.company), h('div', null, tabs.find(x => x[0] === rState.tab)[1])),
        h('div', null, rState.tab === 'bs' ? t('asOf') + ' ' + fdate(rState.to) : fdate(rState.from) + ' – ' + fdate(rState.to), D !== BASE ? h('div', { class: 'muted' }, t('usdNote')) : null)), content))));
}
function prevDay(d) { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); }

// =====================================================================
// Exchange rates (dollar is the main currency)
// =====================================================================
export function rates() {
  const ds = Object.keys(db.rates).sort().reverse().slice(0, 120);
  const d = h('input', { type: 'date', value: today() });
  const tr = h('input', { type: 'number', step: 'any', placeholder: '42.50' }), eu = h('input', { type: 'number', step: 'any', placeholder: '0.86' });
  const last = ds[0] ? db.rates[ds[0]] : null;
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t('nav_rates')), h('span', { class: 'grow' }),
      h('button', { class: 'primary', onclick: async (ev) => { ev.target.disabled = true; try { const n = await fetchRates(); toast(t('ratesUpdated', { n })); } catch (err) { toast(t('ratesFailed'), true); } rerender(); } }, '↻ ' + t('updateRates'))),
    last ? h('div', { class: 'kpis' },
      h('div', { class: 'kpi' }, h('span', null, '1 $ = ₺'), h('strong', null, num(last.TRY || 0)), h('small', null, fdate(ds[0]))),
      h('div', { class: 'kpi' }, h('span', null, '1 $ = €'), h('strong', null, (last.EUR || 0).toFixed(4)), h('small', null, fdate(ds[0]))),
      h('div', { class: 'kpi' }, h('span', null, '1 € = ₺'), h('strong', null, num(last.EUR ? last.TRY / last.EUR : 0)), h('small', null, fdate(ds[0])))) : null,
    card(null, h('p', null, badge(t('fx_source') + ': ' + t('fx_src_' + (last ? last.src || (last.manual ? 'manual' : 'ecb') : 'none')), last && last.src === 'tcmb' ? 'ok' : 'warn')),
      h('p', { class: 'muted' }, t('fx_help')),
      h('div', { class: 'row' }, h('strong', null, t('fx_type') + ':'), h('div', { class: 'seg' }, ['buy', 'sell'].map(k => h('button', { class: (db.settings.rateType || 'buy') === k ? 'on' : '',
        onclick: async () => { db.settings.rateType = k; for (const d in db.rates) if (db.rates[d].src === 'tcmb') delete db.rates[d]; save(); try { await fetchRates('2000-01-01'); } catch (e) { toast(t('ratesFailed'), true); } rerender(); } }, t('fx_' + k)))))),
    card(null, h('p', { class: 'muted' }, t('ratesHelp')),
      h('div', { class: 'row' }, h('strong', null, t('addRate') + ':'), h('label', null, t('date'), d), h('label', null, '1 $ = ₺', tr), h('label', null, '1 $ = €', eu),
        h('button', { onclick: () => {
          const v = {}; if (+tr.value) v.TRY = +tr.value; if (+eu.value) v.EUR = +eu.value;
          if (!Object.keys(v).length) return;
          setRate(d.value, v); toast(t('saved')); rerender();
        } }, t('save')))),
    card(null, table([{ label: t('date'), get: x => fdate(x), sort: x => x }, { label: '1 $ = ₺', num: 1, get: x => num(db.rates[x].TRY || 0) },
      { label: '1 $ = €', num: 1, get: x => (db.rates[x].EUR || 0).toFixed(4) }, { label: '1 € = ₺', num: 1, get: x => num(db.rates[x].EUR ? db.rates[x].TRY / db.rates[x].EUR : 0) },
      { label: t('fx_source'), get: x => db.rates[x].manual ? badge(t('fx_src_manual'), 'warn') : badge(t('fx_src_' + (db.rates[x].src || 'ecb')), db.rates[x].src === 'tcmb' ? 'ok' : '') }], ds)));
}

// =====================================================================
// Settings: company, cloud storage, backup
// =====================================================================
export function settings() {
  const f = form([{ k: 'company', label: t('company'), req: 1 }, { k: 'startDate', label: t('startDateSetting'), type: 'date', req: 1 }],
    db.settings, v => { Object.assign(db.settings, v); save(); toast(t('saved')); rerender(); });
  const fileIn = h('input', { type: 'file', accept: '.json', hidden: true, onchange: async () => {
    const file = fileIn.files[0]; if (!file) return;
    try { const data = JSON.parse(await file.text()); if (!confirm(t('confirmRestore'))) return; replaceAll(data); toast(t('saved')); rerender(); } catch (e) { toast(e.message, true); }
  } });
  const cfg = cloudConfig() || { url: '', key: '' };
  let cloud;
  if (sync.mode === 'cloud' && sync.user) {
    cloud = h('div', null,
      h('p', null, badge(t('s_' + sync.state), sync.state === 'synced' ? 'ok' : sync.state === 'error' ? 'bad' : 'info'), ' ', t('connectedAs') + ': ', h('strong', { dir: 'ltr' }, sync.user.email)),
      sync.error ? h('p', { class: 'warn' }, sync.error) : null,
      h('div', { class: 'row' },
        localStorage.getItem('dakik.local') ? h('button', { onclick: () => { if (!confirm(t('confirmUpload'))) return; toast(t('uploaded', { n: uploadLocal() })); rerender(); } }, '☁ ' + t('uploadLocal')) : null,
        h('button', { onclick: () => {
          const p = prompt(t('newPassword')); if (!p) return;
          updatePassword(p).then(() => toast(t('saved')), e => toast(e.message, true));
        } }, t('setPassword')),
        h('span', { class: 'grow' }),
        h('button', { onclick: async () => { await signOut(); location.reload(); } }, t('signOut'))));
  } else {
    const fc = form([{ k: 'url', label: t('cloudUrl'), req: 1 }, { k: 'key', label: t('cloudKey'), type: 'textarea', req: 1, full: 1 }], cfg,
      v => { setCloudConfig({ url: v.url.replace(/\/+$/, ''), key: v.key.replace(/\s+/g, '') }); location.reload(); }, { submitLabel: t('connect') });
    cloud = h('div', null, h('p', null, t('cloudHelp') + ' '), h('p', null, h('a', { href: 'https://github.com/ibraheemkhillah-wq/dakik/blob/main/docs/CLOUD-SETUP.md', target: '_blank', rel: 'noopener' }, 'CLOUD-SETUP.md ↗')), fc);
  }
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t('nav_settings'))),
    card(t('nav_settings'), h('p', null, badge(t('mainCurrency'), 'info')), f),
    card('☁ ' + t('cloudTitle'), cloud,
      sync.mode === 'cloud' && localStorage.getItem('dakik.cloud') ? h('div', { class: 'row' }, h('button', { class: 'small ghost', onclick: () => { setCloudConfig(null); location.reload(); } }, t('disconnect'))) : null),
    card(t('backup'), h('p', { class: 'muted' }, sync.mode === 'cloud' ? '' : t('storageNote')), h('div', { class: 'row' },
      h('button', { class: 'primary', onclick: () => download('dakik-backup-' + today() + '.json', JSON.stringify(db, null, 1)) }, '⬇ ' + t('exportData')),
      h('button', { onclick: () => fileIn.click() }, '⬆ ' + t('importData')), fileIn,
      h('button', { onclick: () => { if (confirm(t('confirmDemo'))) { loadDemo(); toast(t('demoLoaded')); rerender(); } } }, t('loadDemo')),
      h('span', { class: 'grow' }),
      h('button', { class: 'danger', onclick: () => { if (confirm(t('confirmReset'))) { reset(); rerender(); } } }, t('resetData')))),
    card(t('nav_accounting'), h('p', null, t('accSetupHelp')), h('a', { class: 'btn', href: '#accounting' }, t('nav_accounting') + ' →')),
    card(t('eganice'), h('p', null, t('eganiceNote'))),
    card(t('brandGuide'), h('a', { class: 'btn', href: 'brand.html', target: '_blank' }, t('brandGuide') + ' ↗')));
}
