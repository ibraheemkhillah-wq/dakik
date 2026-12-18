// Batch payments (Odoo: batch payments): pick the open supplier bills and invoices to pay, choose the bank
// account and date, and one action creates every payment. The batch prints as a payment order for the bank.
import { t } from './i18n.js';
import { db, upsert, remove, byId, today, rateOn, BASE } from './store.js';
import * as C from './calc.js';
import { h, money, fdate, toast, modal, table, badge } from './ui.js';

let rerender = () => {};
export function setBatchesRerender(f) { rerender = f; }

const n = v => Number(v) || 0;
const M = v => money(v, BASE);
const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);
const card = (title, ...body) => h('section', { class: 'card' }, title ? h('h2', null, title) : null, body);
const supName = id => (byId('suppliers', id) || {}).name || '—';

// Every supplier document with something left to pay (dollars), oldest due first.
export function openPayables() {
  const out = [];
  for (const b of db.bills) if (b.supplierId) {
    const left = C.billBase(b) - C.billPaid(b);
    if (left > 0.01) out.push({ key: 'b:' + b.id, bill: b, sup: b.supplierId, ref: b.ref || b.note || t('c_' + b.category), date: b.date, due: lastDue(b.date, C.billBase(b), b.termId, b.due || b.date), cur: b.cur || BASE, rate: C.rateOf(b), left });
  }
  for (const i of C.posted()) if (!C.isSale(i) && C.invSign(i) > 0) {
    const left = Math.abs(C.invBase(i)) - C.invoicePaid(i);
    if (left > 0.01) out.push({ key: 'i:' + i.id, inv: i, sup: i.partnerId, ref: i.no || i.ref || '', date: i.date, due: lastDue(i.date, C.invBase(i), i.termId, i.due || i.date), cur: i.cur || BASE, rate: C.rateOf(i), left });
  }
  return out.sort((a, b) => a.due < b.due ? -1 : 1);
}
const lastDue = (date, v, term, fb) => { const l = C.dueLines(date, v, term, fb); return l.length ? l[l.length - 1].due : fb; };

const bs = { picked: new Set(), accountId: '', date: '', ref: '', sup: '', upto: '' };
export function batches() {
  const accs = db.accounts.filter(a => a.type === 'bank' || a.type === 'cash');
  if (!bs.accountId || !byId('accounts', bs.accountId)) bs.accountId = (accs.find(a => a.type === 'bank') || accs[0] || {}).id || '';
  if (!bs.date) bs.date = today();
  const acc = byId('accounts', bs.accountId);
  const all = openPayables(), list = all.filter(x => (!bs.sup || x.sup === bs.sup) && (!bs.upto || x.due <= bs.upto));
  for (const k of [...bs.picked]) if (!all.some(x => x.key === k)) bs.picked.delete(k);
  const picked = all.filter(x => bs.picked.has(x.key));
  const inAcc = x => !acc ? 0 : acc.cur === x.cur ? +(x.left * x.rate).toFixed(2) : +(x.left * (acc.cur === BASE ? 1 : rateOn(acc.cur, bs.date) || 0)).toFixed(2);
  const toggle = (k, on) => { on ? bs.picked.add(k) : bs.picked.delete(k); rerender(); };
  const sel = (opts, val, set) => h('select', { onchange: e => { set(e.target.value); rerender(); } }, opts.map(([v, l]) => h('option', { value: v, selected: v === val }, l)));
  const suppliers = [...new Set(all.map(x => x.sup))];
  return h('div', { class: 'stack' },
    h('div', { class: 'toolbar' }, h('h1', null, t('nav_batches'))),
    card(t('b_new'),
      h('div', { class: 'row' },
        h('label', null, t('account'), sel(accs.map(a => [a.id, a.name + ' (' + a.cur + ')']), bs.accountId, v => bs.accountId = v)),
        h('label', null, t('date'), h('input', { type: 'date', value: bs.date, onchange: e => { bs.date = e.target.value; rerender(); } })),
        h('label', null, t('supplier'), sel([['', t('all')], ...suppliers.map(s => [s, supName(s)])], bs.sup, v => bs.sup = v)),
        h('label', null, t('b_dueUpto'), h('input', { type: 'date', value: bs.upto, onchange: e => { bs.upto = e.target.value; rerender(); } })),
        h('span', { class: 'grow' }),
        h('button', { onclick: () => { list.forEach(x => bs.picked.add(x.key)); rerender(); } }, t('b_selectAll')),
        bs.picked.size ? h('button', { onclick: () => { bs.picked.clear(); rerender(); } }, t('b_clear')) : null),
      table([{ label: '', nosort: 1, get: x => h('input', { type: 'checkbox', checked: bs.picked.has(x.key), onchange: e => toggle(x.key, e.target.checked), 'aria-label': x.ref }) },
        { label: t('supplier'), get: x => supName(x.sup) }, { label: t('reference'), get: x => x.ref }, { label: t('date'), get: x => fdate(x.date), sort: x => x.date },
        { label: t('q_due'), get: x => h('span', null, fdate(x.due), ' ', x.due < today() ? badge(t('late'), 'bad') : null), sort: x => x.due },
        { label: t('residual'), num: 1, get: x => M(x.left), sort: x => x.left },
        { label: acc ? t('b_inAccount') + ' ' + acc.cur : '', num: 1, get: x => acc ? money(inAcc(x), acc.cur) : '', nosort: 1 }], list,
        { onRow: x => toggle(x.key, !bs.picked.has(x.key)), empty: t('b_nothing') }),
      h('div', { class: 'row', style: 'margin-top:14px' },
        h('span', null, t('b_selected', { n: picked.length }) + ' · ', h('strong', null, M(sum(picked, x => x.left))), acc ? h('span', { class: 'muted' }, ' · ' + money(sum(picked, inAcc), acc.cur)) : null),
        h('span', { class: 'grow' }),
        h('input', { placeholder: t('reference'), value: bs.ref, oninput: e => { bs.ref = e.target.value; } }),
        h('button', { class: 'primary', disabled: !picked.length || !acc, onclick: () => createBatch(picked, acc, inAcc) }, '💸 ' + t('b_create')))),
    db.batches.length ? card(t('b_history'), table([{ label: t('date'), get: b => fdate(b.date), sort: b => b.date }, { label: t('reference'), get: b => b.ref || '—' },
      { label: t('account'), get: b => (byId('accounts', b.accountId) || {}).name || '—' }, { label: t('b_count'), num: 1, get: b => String((b.moveIds || []).length) },
      { label: t('amount'), num: 1, get: b => money(batchTotal(b), (byId('accounts', b.accountId) || {}).cur || BASE) }],
      db.batches.slice().sort((a, b) => a.date < b.date ? 1 : -1), { onRow: batchView })) : null,
    card(null, h('p', { class: 'muted', style: 'margin:0' }, t('b_help'))));
}
const batchMoves = b => (b.moveIds || []).map(id => byId('moves', id)).filter(Boolean);
const batchTotal = b => sum(batchMoves(b), m => n(m.amount));

function createBatch(picked, acc, inAcc) {
  const rate = acc.cur === BASE ? 1 : rateOn(acc.cur, bs.date);
  if (!rate) { toast(t('noRate'), true); return; }
  if (!confirm(t('b_confirm', { n: picked.length }))) return;
  const ids = [];
  const no = 'BATCH/' + bs.date.slice(0, 4) + '/' + String(db.batches.filter(b => (b.no || '').startsWith('BATCH/' + bs.date.slice(0, 4))).length + 1).padStart(4, '0');
  try {
    for (const x of picked) {
      const mv = { date: bs.date, accountId: acc.id, dir: 'out', amount: inAcc(x), rate, kind: 'supplier', partyId: x.sup, note: no + ' · ' + x.ref };
      if (x.bill) mv.billId = x.bill.id; else mv.invoiceId = x.inv.id;
      ids.push(upsert('moves', mv).id);
    }
  } catch (err) { if (!err.locked) throw err; }
  if (!ids.length) return;
  const b = upsert('batches', { no, date: bs.date, accountId: acc.id, ref: bs.ref || no, moveIds: ids });
  bs.picked.clear(); bs.ref = '';
  toast(t('saved')); rerender(); batchView(b);
}

function batchView(b) {
  const acc = byId('accounts', b.accountId) || {}, mv = batchMoves(b), cur = acc.cur || BASE;
  let m;
  m = modal(b.no || b.ref, [
    h('div', { class: 'row no-print' }, h('button', { onclick: () => window.print() }, '🖨 ' + t('print')), h('span', { class: 'grow' }),
      h('button', { class: 'danger', onclick: () => {
        if (!confirm(t('b_deleteConfirm'))) return;
        try { for (const x of mv) remove('moves', x.id); remove('batches', b.id); } catch (err) { if (!err.locked) throw err; return; }
        m.close(); rerender();
      } }, t('b_delete'))),
    h('div', { class: 'statement' },
      h('div', { class: 'st-head' }, h('div', null, h('h2', null, db.settings.company), h('div', null, t('b_order'))),
        h('div', null, h('strong', null, b.no || ''), h('div', null, acc.name || ''), h('div', null, fdate(b.date)))),
      table([{ label: '#', get: (x) => String(mv.indexOf(x) + 1), nosort: 1 }, { label: t('supplier'), get: x => supName(x.partyId), nosort: 1 },
        { label: 'IBAN', get: x => h('span', { dir: 'ltr' }, (byId('suppliers', x.partyId) || {}).iban || '—'), nosort: 1 },
        { label: t('description'), get: x => x.note || '', nosort: 1 }, { label: t('amount'), num: 1, get: x => money(x.amount, cur), nosort: 1 }], mv,
        { foot: [t('total'), '', '', '', money(batchTotal(b), cur)] }))], { wide: 1 });
}
