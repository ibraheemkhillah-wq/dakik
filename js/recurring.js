// Recurring documents (Odoo: recurring bills and entries): office rent, salaries, insurance instalments,
// monthly accruals. A template creates its bill or journal entry for every period up to today.
// Generated ids are fixed (template + date), so two devices can never create the same one twice.
import { t, getLang } from './i18n.js';
import { db, save, upsert, remove, byId, today, rateOn, BASE, CURS, SYM, BILL_CATS } from './store.js';
import * as C from './calc.js';
import * as G from './gl.js';
import { h, money, fdate, toast, modal, form, table, badge } from './ui.js';
import { nextEntryNo } from './acct.js';

let rerender = () => {};
export function setRecurringRerender(f) { rerender = f; }

const n = v => Number(v) || 0;
const card = (title, ...body) => h('section', { class: 'card' }, title ? h('h2', null, title) : null, body);
const curOpts = () => CURS.map(c => [c, SYM[c] + ' ' + t(c)]);
const EVERY = [[1, 'r_m1'], [2, 'r_m2'], [3, 'r_m3'], [6, 'r_m6'], [12, 'r_m12']];
const everyLabel = k => t((EVERY.find(e => e[0] === n(k)) || EVERY[0])[1]);
const accOpts = (filter = () => true) => [['', '—'], ...G.allAccounts().filter(a => !a.deprecated && !a.money && filter(a)).map(a => [a.id, a.code + ' ' + G.accName(a)])];

// Dates of every period of a template from its start until `until` (day clamped to month end).
export function occurrences(r, until = today()) {
  const out = []; if (!r.start) return out;
  const end = r.end && r.end < until ? r.end : until;
  const day = Math.min(31, Math.max(1, n(r.day) || +r.start.slice(8)));
  for (let i = 0; i < 600; i += Math.max(1, n(r.every) || 1)) {
    const base = C.addMonths(r.start.slice(0, 7) + '-01', i);
    const d = C.addDays(base, Math.min(day, +C.monthEnd(base).slice(8)) - 1);
    if (d > end) break;
    if (d >= r.start) out.push(d);
  }
  return out;
}
const docId = (r, d) => 'rc_' + r.id + '_' + d.replace(/-/g, '');
const made = (r, d) => !!byId(r.kind === 'entry' ? 'entries' : 'bills', docId(r, d));
const skipped = (r, d) => (r.skip || []).includes(d);
export const pendingOf = r => r.active === false ? [] : occurrences(r).filter(d => !made(r, d) && !skipped(r, d));
export const recurringDue = () => db.recurring.reduce((s, r) => s + pendingOf(r).length, 0);
export function nextDate(r) {
  const far = C.addMonths(today(), 13 * Math.max(1, n(r.every) || 1));
  return occurrences(r, far).find(d => d > today() || (!made(r, d) && !skipped(r, d))) || '';
}

// Create the document of one period. Returns false (with a message) when the rate is missing.
function create(r, d) {
  const cur = r.cur || BASE, rate = cur === BASE ? 1 : rateOn(cur, d);
  if (!rate) { toast(t('noRate') + ' · ' + fdate(d), true); return false; }
  const id = docId(r, d), note = r.note || r.name;
  if (r.kind === 'entry') {
    const amt = n(r.amount);
    upsert('entries', { id, state: 'posted', date: d, j: 'MISC', no: nextEntryNo(d), ref: r.name, cur, rate, recurringId: r.id,
      lines: [{ acc: r.drAcc, dr: amt, cr: 0, lb: note, car: r.carId || '' }, { acc: r.crAcc, dr: 0, cr: amt, lb: note }] });
    return true;
  }
  const b = upsert('bills', { id, date: d, category: r.category || 'other', supplierId: r.supplierId || '', carId: r.carId || '', amount: n(r.amount), cur, rate,
    taxId: r.taxId || '', accountId: r.accountId || '', termId: r.termId || '', note, recurringId: r.id });
  db.moves = db.moves.filter(x => x.billId !== b.id);
  if (b.accountId) {
    const acc = byId('accounts', b.accountId), gross = +C.billGross(b).toFixed(2);
    const accRate = acc.cur === cur ? rate : (acc.cur === BASE ? 1 : rateOn(acc.cur, d));
    if (!accRate) { toast(t('noRate') + ' · ' + acc.cur, true); return true; }
    db.moves.push({ id: 'rcm_' + id.slice(3), date: d, accountId: acc.id, dir: 'out', amount: acc.cur === cur ? gross : +(gross / rate * accRate).toFixed(2), rate: accRate,
      kind: b.supplierId ? 'supplier' : 'expense', partyId: b.supplierId || '', billId: b.id, note });
    save();
  }
  return true;
}
function runAll(list) {
  let k = 0;
  try { for (const r of list) for (const d of pendingOf(r)) { if (!create(r, d)) return k; k++; } }
  catch (err) { if (!err.locked) throw err; }
  return k;
}

export function recurring() {
  const due = recurringDue();
  const amount = r => money(r.amount, r.cur || BASE);
  return h('div', { class: 'stack' },
    h('div', { class: 'toolbar' }, h('h1', null, t('nav_recurring')), h('span', { class: 'grow' }),
      due ? h('button', { onclick: () => { const k = runAll(db.recurring); toast(t('r_created', { n: k })); rerender(); } }, '⚡ ' + t('r_runAll', { n: due })) : null,
      h('button', { class: 'primary', onclick: () => recurringForm({}) }, '+ ' + t('r_new'))),
    due ? h('a', { class: 'banner', href: '#recurring', onclick: e => { e.preventDefault(); const k = runAll(db.recurring); toast(t('r_created', { n: k })); rerender(); } }, '⏰ ' + t('r_dueBanner', { n: due })) : null,
    card(null, table([{ label: t('name'), get: r => r.name }, { label: t('type'), get: r => r.kind === 'entry' ? t('r_entry') : t('r_bill') },
      { label: t('r_every'), get: r => everyLabel(r.every) }, { label: t('amount'), num: 1, get: amount, sort: r => n(r.amount) },
      { label: t('r_next'), get: r => fdate(nextDate(r)) || '—', sort: nextDate },
      { label: t('r_pending'), num: 1, get: r => { const k = pendingOf(r).length; return k ? badge(String(k), 'warn') : '—'; }, sort: r => pendingOf(r).length },
      { label: t('status'), get: r => r.active === false ? badge(t('r_paused')) : r.end && r.end < today() ? badge(t('r_ended')) : badge(t('r_active'), 'ok') }],
      db.recurring, { onRow: recurringView, empty: t('r_empty') })),
    card(null, h('p', { class: 'muted', style: 'margin:0' }, t('r_help'))));
}

function recurringView(r) {
  r = byId('recurring', r.id) || r;
  let m;
  const far = C.addMonths(today(), 3 * Math.max(1, n(r.every) || 1));
  const rows = occurrences(r, far).slice(-18).reverse().map(d => ({ d, st: made(r, d) ? 'made' : skipped(r, d) ? 'skipped' : d > today() ? 'future' : 'pending' }));
  const ST = { made: ['r_made', 'ok'], skipped: ['r_skipped', ''], future: ['r_future', 'info'], pending: ['r_due', 'warn'] };
  const setSkip = (d, on) => { upsert('recurring', Object.assign({}, r, { skip: on ? [...(r.skip || []), d] : (r.skip || []).filter(x => x !== d) })); m.close(); rerender(); recurringView(r); };
  const open = d => { m.close(); location.hash = r.kind === 'entry' ? '#journal' : '#bills'; };
  m = modal(r.name, [
    h('p', null, (r.kind === 'entry' ? t('r_entry') : t('r_bill')) + ' · ' + everyLabel(r.every) + ' · ', h('strong', null, money(r.amount, r.cur || BASE))),
    h('div', { class: 'row' },
      pendingOf(r).length ? h('button', { class: 'primary', onclick: () => { const k = runAll([r]); toast(t('r_created', { n: k })); m.close(); rerender(); } }, '⚡ ' + t('r_runAll', { n: pendingOf(r).length })) : null,
      h('button', { onclick: () => { m.close(); recurringForm(r); } }, t('edit')),
      h('button', { onclick: () => { upsert('recurring', Object.assign({}, r, { active: r.active === false })); m.close(); rerender(); } }, r.active === false ? '▶ ' + t('r_resume') : '⏸ ' + t('r_pause')),
      h('span', { class: 'grow' }),
      h('button', { class: 'danger', onclick: () => { if (!confirm(t('r_deleteConfirm'))) return; remove('recurring', r.id); m.close(); rerender(); } }, t('del'))),
    h('h3', null, t('r_schedule')),
    table([{ label: t('date'), get: x => fdate(x.d), nosort: 1 }, { label: t('status'), get: x => badge(t(ST[x.st][0]), ST[x.st][1]), nosort: 1 },
      { label: '', nosort: 1, get: x => x.st === 'pending' ? h('div', { class: 'row tight' },
          h('button', { class: 'small primary', onclick: () => { try { if (create(r, x.d)) { toast(t('saved')); m.close(); rerender(); recurringView(r); } } catch (err) { if (!err.locked) throw err; } } }, t('r_createOne')),
          h('button', { class: 'small', onclick: () => setSkip(x.d, true) }, t('r_skip')))
        : x.st === 'skipped' ? h('button', { class: 'small', onclick: () => setSkip(x.d, false) }, t('r_unskip'))
        : x.st === 'made' ? h('button', { class: 'small', onclick: () => open(x.d) }, t('r_open')) : '' }], rows)], { wide: 1 });
}

function recurringForm(r) {
  let m;
  const rec = Object.assign({ kind: 'bill', every: 1, start: today().slice(0, 8) + '01', day: 1, cur: 'TRY', category: 'rent', active: true }, r);
  const kind = rec.kind;
  const common = [
    { k: 'name', label: t('name'), req: 1 },
    { k: 'kind', label: t('type'), type: 'select', options: [['bill', t('r_bill')], ['entry', t('r_entry')]], onchange: v => { m.close(); recurringForm(Object.assign({}, r, f.read(), { kind: v.kind })); } },
    { k: 'every', label: t('r_every'), type: 'select', options: EVERY.map(([k, l]) => [k, t(l)]) },
    { k: 'day', label: t('r_day'), type: 'number', help: t('r_dayHelp') },
    { k: 'start', label: t('r_start'), type: 'date', req: 1 }, { k: 'end', label: t('r_end'), type: 'date', help: t('r_endHelp') },
    { k: 'amount', label: t('amount'), type: 'number', req: 1 }, { k: 'cur', label: t('currency'), type: 'select', options: curOpts() }];
  const bill = [
    { k: 'category', label: t('category'), type: 'select', options: BILL_CATS.map(c => [c, t('c_' + c)]) },
    { k: 'supplierId', label: t('supplier'), type: 'select', options: [['', '—'], ...db.suppliers.map(x => [x.id, x.name])] },
    { k: 'carId', label: t('car'), type: 'select', options: [['', '—'], ...db.cars.map(x => [x.id, x.plate + ' · ' + (x.model || '')])] },
    { k: 'taxId', label: t('tax'), type: 'select', options: [['', '—'], ...db.taxes.filter(x => x.active !== false && x.scope === 'purchase').map(x => [x.id, x.name])] },
    { k: 'accountId', label: t('paidFrom'), type: 'select', options: [['', t('onCredit')], ...db.accounts.map(a => [a.id, a.name + ' (' + a.cur + ')'])] },
    { k: 'termId', label: t('paymentTerms'), type: 'select', options: [['', '—'], ...db.terms.map(x => [x.id, Array.isArray(x.names) ? x.names[{ ar: 0, tr: 1, en: 2 }[getLang()] || 0] : x.name])] }];
  const entry = [
    { k: 'drAcc', label: t('r_drAcc'), type: 'select', options: accOpts(), req: 1 },
    { k: 'crAcc', label: t('r_crAcc'), type: 'select', options: accOpts(), req: 1 },
    { k: 'carId', label: t('car'), type: 'select', options: [['', '—'], ...db.cars.map(x => [x.id, x.plate])] }];
  const f = form([...common, ...(kind === 'entry' ? entry : bill), { k: 'note', label: t('description'), type: 'textarea', full: 1 }], rec, v => {
    if (n(v.amount) <= 0) { toast(t('amount') + ': ' + t('required'), true); return; }
    if (v.end && v.end < v.start) { toast(t('r_end') + ' ✕', true); return; }
    if (v.kind === 'bill' && !v.accountId && !v.supplierId) { toast(t('paidFrom') + ' / ' + t('supplier') + ': ' + t('required'), true); return; }
    if (v.kind === 'entry' && (!v.drAcc || !v.crAcc || v.drAcc === v.crAcc)) { toast(t('r_drAcc') + ' / ' + t('r_crAcc') + ' ✕', true); return; }
    v.day = Math.min(31, Math.max(1, n(v.day) || 1)); v.every = n(v.every) || 1;
    const out = upsert('recurring', Object.assign({}, r, v, { kind }));
    m.close(); rerender(); recurringView(out);
  });
  m = modal(r.id ? r.name : t('r_new'), [f], { wide: 1 });
}
