// Accounting screens (Odoo-style): invoices & bills, journal entries, chart of accounts, taxes,
// payment terms, assets, loans, budgets, the accounting reports and period closing.
import { t, getLang } from './i18n.js';
import { db, save, upsert, remove, byId, uid, today, rateOn, BASE, CURS, SYM, BILL_CATS, logAudit, setGuard } from './store.js';
import * as C from './calc.js';
import * as G from './gl.js';
import { h, num, money, pct, fdate, toast, modal, form, table, badge } from './ui.js';
import { ACC_TYPES } from './coa.js';
import { mizanDialog } from './mizan.js';

let rerender = () => {};
export function setAcctRerender(f) { rerender = f; }

// Refuse changes inside locked periods (lock dates), everywhere in the app.
setGuard((coll, rec, old) => {
  const d = G.checkLock(coll, rec, old);
  if (d) toast(t('lockedPeriod', { date: fdate(d) }), true);
  return d;
});

const LI = () => ({ ar: 0, tr: 1, en: 2 }[getLang()] || 0);
const nm = x => { if (!x) return ''; const v = x.names || x.name; return Array.isArray(v) ? v[LI()] : v || ''; };
const M = v => money(v, BASE);
const r2 = G.r2;
const n = v => Number(v) || 0;
const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);
const firstOfYear = () => today().slice(0, 4) + '-01-01';
const firstOfMonth = () => today().slice(0, 7) + '-01';
const card = (title, ...body) => h('section', { class: 'card' }, title ? h('h2', null, title) : null, body);
const toolbar = (...items) => h('div', { class: 'toolbar' }, items);
const curOpts = () => CURS.map(c => [c, SYM[c] + ' ' + t(c)]);
const carOpts = (none = true) => [...(none ? [['', '—']] : []), ...db.cars.map(c => [c.id, c.plate + (c.model ? ' · ' + c.model : '')])];
const anOpts = () => [['', '—'], ...db.analytic.map(a => [a.id, (a.code ? a.code + ' ' : '') + a.name])];
const accOpts = (filter = () => true, none) => [...(none ? [['', none]] : []), ...G.allAccounts().filter(a => !a.deprecated && filter(a)).map(a => [a.id, a.code + ' ' + G.accName(a)])];
const taxOpts = scope => [['', '—'], ...db.taxes.filter(x => x.active !== false && (!scope || x.scope === scope)).map(x => [x.id, x.name])];
const termOpts = () => [['', '—'], ...db.terms.map(x => [x.id, nm(x)])];
const partnerOpts = () => [['', '—'],
  ...db.customers.map(x => ['cu:' + x.id, '👤 ' + x.name]), ...db.suppliers.map(x => ['su:' + x.id, '🏭 ' + x.name]),
  ...db.investors.map(x => ['iv:' + x.id, '◔ ' + x.name]), ...db.loans.map(x => ['ln:' + x.id, '🏦 ' + x.name])];
const sel = (options, value, onchange, attrs = {}) => h('select', Object.assign({ onchange: e => onchange(e.target.value) }, attrs), options.map(([v, l]) => h('option', { value: v, selected: String(v) === String(value ?? '') }, l)));
const tabsBar = (tabs, cur, set) => h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([k, l]) => h('button', { role: 'tab', 'aria-selected': cur === k, class: cur === k ? 'on' : '', onclick: () => set(k) }, l)));
function period(st, onChange, single) {
  return h('div', { class: 'period' },
    single ? null : h('label', null, t('from'), h('input', { type: 'date', value: st.from, onchange: e => { st.from = e.target.value; onChange(); } })),
    h('label', null, single ? t('asOf') : t('to'), h('input', { type: 'date', value: st.to, onchange: e => { st.to = e.target.value; onChange(); } })));
}
function needRate(cur, typed, date) {
  if (cur === BASE) return 1;
  const r = Number(typed) || rateOn(cur, date);
  if (!r) toast(t('noRate'), true);
  return r;
}
// Excel export of a report (array of rows).
function xlsxBtn(name, rows) {
  return h('button', { class: 'ghost', onclick: () => {
    if (!window.XLSX) { toast('XLSX ✕', true); return; }
    const ws = XLSX.utils.aoa_to_sheet(rows().map(r => r.map(c => typeof c === 'number' ? Math.round(c * 100) / 100 : c)));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Dakik');
    XLSX.writeFile(wb, name + '-' + today() + '.xlsx');
  } }, '⬇ Excel');
}
const printBtn = () => h('button', { class: 'ghost', onclick: () => window.print() }, '🖨 ' + t('print'));
const head = (title, sub) => h('div', { class: 'st-head' }, h('div', null, h('h2', null, db.settings.company), h('div', null, title)), h('div', null, sub, h('div', { class: 'muted' }, t('inUSD'))));

// =====================================================================
// Invoices, credit notes, vendor bills and refunds
// =====================================================================
const TYPES = ['out_invoice', 'out_refund', 'in_invoice', 'in_refund'];
const PREFIX = { out_invoice: 'INV', out_refund: 'RINV', in_invoice: 'BILL', in_refund: 'RBILL' };
const iState = { type: 'out_invoice', state: '' };
const partnerList = type => type.startsWith('out') ? db.customers : db.suppliers;
export function payState(i) {
  if (i.state !== 'posted') return { key: i.state, cls: i.state === 'cancel' ? 'bad' : '' };
  if (!C.bookLines(i).length) return { key: 'linked', cls: 'info', total: 0, residual: 0 };
  const total = Math.abs(C.invBase(i));
  if (C.invSign(i) < 0) return { key: i.contractId || i.invoiceId || i.billId ? 'reversed' : 'posted', cls: 'info', total, residual: 0 };
  const paid = C.invoicePaid(i), residual = total - paid;
  return residual < 0.01 ? { key: 'paid', cls: 'ok', total, residual: 0 } : paid > 0.01 ? { key: 'partial', cls: 'warn', total, residual } : { key: 'notPaid', cls: 'warn', total, residual };
}
export function invoices(param) {
  if (param && byId('invoices', param)) setTimeout(() => invoiceForm(byId('invoices', param)), 0);
  const list = db.invoices.filter(i => i.type === iState.type && (!iState.state || i.state === iState.state)).sort((a, b) => (a.date + (a.no || '') < b.date + (b.no || '') ? 1 : -1));
  const pn = i => (byId(i.type.startsWith('out') ? 'customers' : 'suppliers', i.partnerId) || {}).name || '';
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t('nav_invoices')), h('span', { class: 'grow' }),
      sel([['', t('all')], ['draft', t('st_draft')], ['posted', t('st_posted')], ['cancel', t('st_cancel')]], iState.state, v => { iState.state = v; rerender(); }),
      h('button', { class: 'primary', onclick: () => invoiceForm({ type: iState.type }) }, '+ ' + t('it_' + iState.type))),
    tabsBar(TYPES.map(x => [x, t('its_' + x) + ` (${db.invoices.filter(i => i.type === x).length})`]), iState.type, v => { iState.type = v; rerender(); }),
    card(null, table([
      { label: t('number'), get: i => i.no || t('st_draft'), sort: i => i.no || '' },
      { label: t('date'), get: i => fdate(i.date), sort: i => i.date, text: i => pn(i) + ' ' + (i.ref || '') },
      { label: iState.type.startsWith('out') ? t('customer') : t('supplier'), get: pn },
      { label: t('dueDate'), get: i => fdate(dueOf(i)), sort: dueOf },
      { label: t('total'), num: 1, get: i => money(C.invTotals(i).gross * C.invSign(i), i.cur || BASE), sort: i => C.invBase(i) },
      { label: t('residual'), num: 1, get: i => { const s = payState(i); return s.residual > 0.01 ? h('span', { class: 'warn' }, M(s.residual)) : '—'; } },
      { label: t('status'), get: i => { const s = payState(i); return badge(t('ps_' + s.key), s.cls); } }],
    list, { onRow: invoiceForm, search: true, foot: [t('total'), '', '', '', M(sum(list.filter(i => i.state === 'posted'), C.invBase)), M(sum(list, i => payState(i).residual || 0)), ''] })));
}
const dueOf = i => C.dueLines(i.date, 0, i.termId, i.due || i.date).slice(-1)[0].due;
function nextNo(type, date) {
  const pre = PREFIX[type] + '/' + date.slice(0, 4) + '/';
  const max = db.invoices.filter(i => (i.no || '').startsWith(pre)).reduce((m, i) => Math.max(m, +i.no.slice(pre.length) || 0), 0);
  return pre + String(max + 1).padStart(4, '0');
}

// Editable lines grid shared by invoices, journal entries and budgets.
export function linesEditor(cols, lines, onChange) {
  const wrap = h('div', { class: 'lines' });
  const draw = () => {
    wrap.replaceChildren(h('div', { class: 'table-wrap' }, h('table', { class: 'data lines-t' },
      h('thead', null, h('tr', null, cols.map(c => h('th', { class: c.num ? 'num' : '' }, c.label)), h('th'))),
      h('tbody', null, lines.map((l, i) => { const views = []; const refresh = () => views.forEach(([td, c]) => td.replaceChildren(c.view(l))); return h('tr', null, cols.map(c => { const td = h('td', { class: (c.num ? 'num ' : '') + (c.k ? 'f-' + c.k : '') }, c.view ? c.view(l) : c.options
        ? sel(typeof c.options === 'function' ? c.options(l) : c.options, l[c.k], v => { l[c.k] = v; if (c.after) { c.after(l, v); onChange(); draw(); } else { onChange(); refresh(); } }, { 'aria-label': c.label })
        : h('input', { type: c.type || 'text', value: l[c.k] ?? '', step: c.type === 'number' ? 'any' : null, inputmode: c.type === 'number' ? 'decimal' : null, 'aria-label': c.label,
          oninput: e => { l[c.k] = c.type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value; onChange(); refresh(); },
          onchange: () => { if (c.after) { c.after(l); draw(); } } })); if (c.view) views.push([td, c]); return td; }),
        h('td', null, h('button', { type: 'button', class: 'small ghost', 'aria-label': t('del'), onclick: () => { lines.splice(i, 1); onChange(); draw(); } }, '✕'))); })))),
    h('button', { type: 'button', class: 'small', onclick: () => { lines.push(cols.newLine ? cols.newLine() : {}); onChange(); draw(); } }, '+ ' + t('addLine')));
  };
  draw();
  return wrap;
}

export function invoiceForm(inv) {
  const sale = (inv.type || 'out_invoice').startsWith('out');
  const rec = Object.assign({ type: 'out_invoice', state: 'draft', date: today(), cur: BASE, rate: 1, lines: [] }, JSON.parse(JSON.stringify(inv)));
  if (!rec.lines.length) rec.lines.push({ qty: 1, acc: C.roleAcc(sale ? 'otherSales' : 'exp_other'), tax: sale ? db.settings.defSaleTax || '' : db.settings.defPurchTax || '' });
  const locked = rec.state !== 'draft';
  const totalsBox = h('div', { class: 'totals' });
  const drawTotals = () => {
    const x = C.invTotals(rec), c = rec.cur || BASE;
    totalsBox.replaceChildren(h('table', { class: 'kv' }, h('tbody', null,
      h('tr', null, h('th', null, t('untaxed')), h('td', { class: 'num' }, money(x.base, c))),
      h('tr', null, h('th', null, t('taxAmount')), h('td', { class: 'num' }, money(x.tax, c))),
      x.wh ? h('tr', null, h('th', null, t('withheld')), h('td', { class: 'num' }, money(-x.wh, c))) : null,
      h('tr', { class: 'total' }, h('th', null, t('total')), h('td', { class: 'num' }, money(x.gross, c))),
      c !== BASE ? h('tr', null, h('th', null, t('inBase')), h('td', { class: 'num' }, M(x.gross / (n(rec.rate) || 1)))) : null)));
  };
  const accFilter = a => sale ? (G.isIncome(a) || a.type === 'liability_current' || a.type === 'asset_current') : !G.isIncome(a);
  const cols = [
    { k: 'desc', label: t('description') },
    { k: 'acc', label: t('account'), options: accOpts(accFilter) },
    { k: 'car', label: t('car'), options: carOpts() },
    ...(db.analytic.length ? [{ k: 'an', label: t('analytic'), options: anOpts() }] : []),
    ...(!sale ? [{ k: 'cat', label: t('category'), options: [['', '—'], ...BILL_CATS.map(c => [c, t('c_' + c)])], after: (l, v) => { if (v) l.acc = C.roleAcc('exp_' + v) || l.acc; } }] : []),
    { k: 'qty', label: t('qty'), type: 'number', num: 1 }, { k: 'price', label: t('price'), type: 'number', num: 1 }, { k: 'disc', label: t('discPct'), type: 'number', num: 1 },
    { k: 'tax', label: t('tax'), options: taxOpts(sale ? 'sale' : 'purchase') },
    { label: t('subtotal'), num: 1, view: l => money(C.lineAmount(l), rec.cur || BASE) }];
  cols.newLine = () => ({ qty: 1, acc: C.roleAcc(sale ? 'otherSales' : 'exp_other'), tax: sale ? db.settings.defSaleTax || '' : db.settings.defPurchTax || '' });
  const editor = locked ? table(cols.filter(c => c.k !== 'an' || db.analytic.length).map(c => ({ label: c.label, num: c.num, nosort: 1,
    get: l => c.view ? c.view(l) : c.options ? ((typeof c.options === 'function' ? c.options(l) : c.options).find(o => String(o[0]) === String(l[c.k] ?? '')) || ['', ''])[1] : String(l[c.k] ?? '') })), rec.lines)
    : linesEditor(cols, rec.lines, drawTotals);
  drawTotals();
  const pOpts = [['', '—'], ...partnerList(rec.type).map(x => [x.id, x.name])];
  const fields = [
    { k: 'partnerId', label: sale ? t('customer') : t('supplier'), type: 'select', options: pOpts, req: 1 },
    { k: 'date', label: sale ? t('invoiceDate') : t('billDate'), type: 'date', req: 1, onchange: (v, i) => { i.rate.value = rateOn(v.cur, v.date) || ''; } },
    { k: 'termId', label: t('paymentTerms'), type: 'select', options: termOpts() },
    { k: 'due', label: t('dueDate'), type: 'date', help: t('dueHelp') },
    { k: 'cur', label: t('currency'), type: 'select', options: curOpts(), onchange: (v, i) => { i.rate.value = rateOn(v.cur, v.date) || ''; rec.cur = v.cur; drawTotals(); } },
    { k: 'rate', label: t('rate'), type: 'number', onchange: (v) => { rec.rate = v.rate; drawTotals(); } },
    { k: 'ref', label: sale ? t('payRef') : t('vendorRef') },
    ...(rec.type === 'out_refund' ? [{ k: 'contractId', label: t('contractNo'), type: 'select', options: [['', '—'], ...db.contracts.filter(k => !rec.partnerId || k.customerId === rec.partnerId).map(k => [k.id, k.no])] }] : []),
    ...(rec.type === 'in_refund' ? [{ k: 'billId', label: t('bill'), type: 'select', options: [['', '—'], ...db.bills.filter(b => !rec.partnerId || b.supplierId === rec.partnerId).map(b => [b.id, fdate(b.date) + ' · ' + (b.note || t('c_' + b.category))])] }] : []),
    ...(rec.type.endsWith('refund') ? [{ k: 'invoiceId', label: t('origInvoice'), type: 'select', options: [['', '—'], ...db.invoices.filter(i => i.state === 'posted' && i.type === (sale ? 'out_invoice' : 'in_invoice')).map(i => [i.id, i.no])] }] : []),
    { k: 'note', label: t('termsConditions'), type: 'textarea', full: 1 }];
  let m;
  const collect = () => {
    const v = f.read(); const out = Object.assign(rec, v);
    out.lines = rec.lines.filter(l => n(l.price) || l.desc);
    return out;
  };
  const store = (state) => {
    const out = collect();
    if (!out.partnerId) { toast((sale ? t('customer') : t('supplier')) + ': ' + t('required'), true); return; }
    if (!out.lines.length) { toast(t('addLine'), true); return; }
    if (out.lines.some(l => !l.acc)) { toast(t('account') + ': ' + t('required'), true); return; }
    if (state === 'posted' && C.invTotals(out).gross <= 0) { toast(t('amount') + ': ' + t('required'), true); return; }
    out.rate = needRate(out.cur, out.rate, out.date); if (!out.rate) return;
    if (state) out.state = state;
    if (out.state === 'posted' && !out.no) out.no = nextNo(out.type, out.date);
    upsert('invoices', out); toast(t('saved')); m.close(); rerender();
  };
  const f = form(locked ? fields.map(x => Object.assign({}, x, { onchange: null })) : fields, rec, () => store(), { submitLabel: t('saveDraft') });
  if (locked) { f.querySelectorAll('input,select,textarea').forEach(x => x.disabled = true); f.querySelector('.form-actions').remove(); }
  const ps = payState(rec);
  const actions = h('div', { class: 'row' },
    !locked ? h('button', { class: 'primary', onclick: () => store('posted') }, '✔ ' + t('post')) : null,
    rec.state === 'posted' && ps.residual > 0.01 ? h('button', { class: 'primary', onclick: () => { m.close(); registerPayment({ inv: rec }); } }, '💵 ' + t('registerPayment')) : null,
    rec.state === 'posted' && C.invSign(rec) > 0 ? h('button', { onclick: () => { m.close(); invoiceForm(reverseOf(rec)); } }, '↩ ' + t(sale ? 'creditNote' : 'refund')) : null,
    rec.state === 'posted' && C.invSign(rec) > 0 ? h('button', { onclick: () => { m.close(); invoiceForm({ type: rec.type, partnerId: rec.partnerId, cur: rec.cur, rate: rec.rate, ref: rec.no, lines: [] }); } }, '+ ' + t('debitNote')) : null,
    rec.state !== 'draft' ? h('button', { onclick: () => { if (!confirm(t('confirmResetDraft'))) return; rec.state = 'draft'; upsert('invoices', rec); m.close(); rerender(); } }, t('resetDraft')) : null,
    rec.state === 'draft' && rec.id ? h('button', { onclick: () => { rec.state = 'cancel'; upsert('invoices', rec); m.close(); rerender(); } }, t('cancelDoc')) : null,
    rec.id && rec.state === 'posted' ? h('button', { class: 'ghost', onclick: () => printInvoice(rec) }, '🖨 ' + t('print')) : null,
    h('span', { class: 'grow' }),
    rec.id && rec.state !== 'posted' && !rec.no ? h('button', { class: 'danger', onclick: () => { if (!confirm(t('confirmDelete'))) return; remove('invoices', rec.id); m.close(); rerender(); } }, t('del')) : null);
  const payInfo = rec.state === 'posted' && ps.total ? h('p', null, badge(t('ps_' + ps.key), ps.cls), ' ', t('residual') + ': ', h('strong', null, M(ps.residual || 0))) : null;
  m = modal((rec.no || t('it_' + rec.type)) + (rec.state !== 'posted' ? ' · ' + t('st_' + rec.state) : ''), [payInfo, f, h('h3', null, t('lines')), editor, totalsBox, actions], { wide: 1 });
}
function reverseOf(i) {
  return { type: i.type === 'out_invoice' ? 'out_refund' : 'in_refund', partnerId: i.partnerId, cur: i.cur, rate: i.rate, invoiceId: i.id, ref: i.no, date: today(),
    lines: JSON.parse(JSON.stringify(i.lines)) };
}
function printInvoice(i) {
  const x = C.invTotals(i), c = i.cur || BASE, partner = byId(i.type.startsWith('out') ? 'customers' : 'suppliers', i.partnerId) || {};
  const body = h('div', { class: 'print-area invoice' },
    h('div', { class: 'st-head' }, h('div', null, h('h2', null, db.settings.company), h('div', null, t('it_' + i.type) + ' ' + (i.no || ''))),
      h('div', null, h('div', null, h('strong', null, partner.name || '')), h('div', null, t('date') + ': ' + fdate(i.date)), h('div', null, t('dueDate') + ': ' + fdate(dueOf(i))))),
    table([{ label: t('description'), get: l => l.desc || G.accName(G.acct(l.acc)), nosort: 1 }, { label: t('qty'), num: 1, get: l => String(l.qty ?? 1), nosort: 1 },
      { label: t('price'), num: 1, get: l => money(l.price, c), nosort: 1 }, { label: t('tax'), get: l => (C.taxOf(l.tax) || {}).name || '', nosort: 1 },
      { label: t('subtotal'), num: 1, get: l => money(C.lineAmount(l), c), nosort: 1 }], i.lines),
    h('table', { class: 'kv' }, h('tbody', null, h('tr', null, h('th', null, t('untaxed')), h('td', { class: 'num' }, money(x.base, c))), h('tr', null, h('th', null, t('taxAmount')), h('td', { class: 'num' }, money(x.tax, c))),
      x.wh ? h('tr', null, h('th', null, t('withheld')), h('td', { class: 'num' }, money(-x.wh, c))) : null, h('tr', { class: 'total' }, h('th', null, t('total')), h('td', { class: 'num' }, money(x.gross, c))))),
    i.note ? h('p', null, i.note) : null, i.ref ? h('p', { class: 'muted' }, t('payRef') + ': ' + i.ref) : null);
  modal(i.no, [h('div', { class: 'row no-print' }, h('span', { class: 'grow' }), printBtn()), body], { wide: 1 });
}

// Register a payment against a contract, an invoice or a bill; a difference can stay open or be written off.
export function registerPayment({ k, inv, bill }) {
  const sale = !!k || (inv && C.isSale(inv));
  const doc = k || inv || bill;
  const totalUSD = k ? C.contractBase(k) : inv ? Math.abs(C.invBase(inv)) : C.billBase(bill);
  const paidUSD = k ? C.contractPaid(k) : inv ? C.invoicePaid(inv) : C.billPaid(bill);
  const residual = Math.max(0, totalUSD - paidUSD);
  const term = C.termOf(doc.termId);
  const accs = db.accounts;
  if (!accs.length) { toast(t('accounts') + ': ' + t('empty'), true); return; }
  const pref = accs.find(a => a.cur === (doc.cur || BASE)) || accs[0];
  const amountIn = (acc, date) => { const r = acc.cur === (doc.cur || BASE) ? C.rateOf(doc) : rateOn(acc.cur, date); return +(residual * r).toFixed(2); };
  const rec = { date: today(), accountId: pref.id, amount: amountIn(pref, today()), mode: 'open', woAcc: C.roleAcc(sale ? 'discount' : 'otherIncome'), note: (k ? t('contractNo') + ' ' + k.no : inv ? inv.no : bill.note || '') };
  const disc = term && n(term.disc) && term.discDays && C.days(doc.date, today()) <= n(term.discDays) ? n(term.disc) : 0;
  if (disc) { rec.amount = +(rec.amount * (1 - disc / 100)).toFixed(2); rec.mode = 'writeoff'; }
  let m;
  const f = form([
    { k: 'date', label: t('date'), type: 'date', req: 1 },
    { k: 'accountId', label: t('account'), type: 'select', options: accs.map(a => [a.id, a.name + ' (' + a.cur + ')']), onchange: (v, i) => { i.amount.value = amountIn(byId('accounts', v.accountId), v.date); } },
    { k: 'amount', label: t('amount'), type: 'number', req: 1, help: t('residual') + ': ' + M(residual) + (disc ? ' · ' + t('earlyDiscount') + ' ' + disc + '%' : '') },
    { k: 'mode', label: t('paymentDifference'), type: 'select', options: [['open', t('keepOpen')], ['writeoff', t('markPaid')]] },
    { k: 'woAcc', label: t('writeoffAccount'), type: 'select', options: accOpts(a => G.isPL(a)) },
    { k: 'note', label: t('description'), full: 1 }], rec, v => {
    const acc = byId('accounts', v.accountId), rate = needRate(acc.cur, 0, v.date); if (!rate) return;
    const mv = { date: v.date, accountId: acc.id, dir: sale ? 'in' : 'out', amount: v.amount, rate, note: v.note,
      kind: sale ? 'receipt' : (bill && !bill.supplierId ? 'expense' : 'supplier'), partyId: k ? k.customerId : inv ? inv.partnerId : bill.supplierId || '' };
    if (k) mv.contractId = k.id; if (inv) mv.invoiceId = inv.id; if (bill) mv.billId = bill.id;
    upsert('moves', mv);
    const diff = residual - C.settleBase(mv);
    if (v.mode === 'writeoff' && Math.abs(diff) >= 0.01) {
      const p = (sale ? 'cu:' : 'su:') + mv.partyId, d = +diff.toFixed(2);
      const lines = sale ? [{ acc: v.woAcc, dr: d > 0 ? d : 0, cr: d < 0 ? -d : 0, lb: t('writeoff') }, { acc: C.roleAcc('receivable'), p, dr: d < 0 ? -d : 0, cr: d > 0 ? d : 0, lb: t('writeoff') }]
        : [{ acc: bill && !bill.supplierId ? C.roleAcc('directPay') : C.roleAcc('payable'), p: bill && !bill.supplierId ? '' : p, dr: d > 0 ? d : 0, cr: d < 0 ? -d : 0, lb: t('writeoff') }, { acc: v.woAcc, dr: d < 0 ? -d : 0, cr: d > 0 ? d : 0, lb: t('writeoff') }];
      upsert('entries', { date: v.date, j: 'MISC', state: 'posted', cur: BASE, rate: 1, kind: 'writeoff', docId: doc.id, ref: v.note, no: nextEntryNo(v.date), lines });
    }
    toast(t('saved')); m.close(); rerender();
  });
  m = modal(t('registerPayment') + ' — ' + rec.note, [f]);
}

// =====================================================================
// Journal entries
// =====================================================================
const jState = { j: '', from: '', to: '', show: 'all' };
export function nextEntryNo(date) {
  const pre = 'MISC/' + date.slice(0, 4) + '/';
  const max = db.entries.filter(e => (e.no || '').startsWith(pre)).reduce((m, e) => Math.max(m, +e.no.slice(pre.length) || 0), 0);
  return pre + String(max + 1).padStart(4, '0');
}
export function journal(param) {
  if (param && byId('entries', param)) setTimeout(() => entryForm(byId('entries', param)), 0);
  if (!jState.from) { jState.from = firstOfMonth(); jState.to = today(); }
  const drafts = db.entries.filter(e => e.state === 'draft');
  const list = jState.show === 'drafts' ? [] : G.entries().filter(e => (!jState.j || e.j === jState.j) && e.date >= jState.from && e.date <= jState.to && (jState.show !== 'manual' || e.src === 'entries')).slice().reverse();
  const tot = e => e.lines.reduce((s, l) => s + l.dr, 0);
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t('nav_journal')), h('span', { class: 'grow' }),
      sel([['', t('allJournals')], ...G.journals().map(j => [j.code, j.code + ' · ' + G.journalName(j.code)])], jState.j, v => { jState.j = v; rerender(); }),
      sel([['all', t('allEntries')], ['manual', t('manualEntries')], ['drafts', t('st_draft') + ` (${drafts.length})`]], jState.show, v => { jState.show = v; rerender(); }),
      period(jState, rerender),
      h('button', { class: 'primary', onclick: () => entryForm({}) }, '+ ' + t('newEntry'))),
    drafts.length && jState.show !== 'manual' ? card(t('st_draft'), table([{ label: t('date'), get: e => fdate(e.date) }, { label: t('reference'), get: e => e.ref || '' },
      { label: t('amount'), num: 1, get: e => money(sum(e.lines || [], l => n(l.dr)), e.cur || BASE) }], drafts, { onRow: entryForm })) : null,
    jState.show === 'drafts' ? null : card(t('entriesCount', { n: list.length }), table([
      { label: t('date'), get: e => fdate(e.date), sort: e => e.date, text: e => e.ref + ' ' + G.partnerName(e.p) },
      { label: t('reference'), get: e => e.src === 'entries' ? (byId('entries', e.doc) || {}).no || '' : e.ref || '' },
      { label: t('journal'), get: e => badge(e.j) },
      { label: t('partner'), get: e => G.partnerName(e.p || (e.lines.find(l => l.p) || {}).p) },
      { label: t('source'), get: e => t('src_' + e.src) },
      { label: t('amount'), num: 1, get: e => M(tot(e)), sort: tot },
      { label: t('status'), get: e => e.date > today() ? badge(t('scheduled'), 'info') : badge(t('st_posted'), 'ok') }],
    list.slice(0, 2000), { onRow: entryView, search: true })));
}
const SRC_PAGE = { contracts: 'contracts', bills: null, invoices: 'invoices', moves: null, cars: 'cars', assets: 'assets', loans: 'loans', entries: 'journal' };
export function entryView(e) {
  if (e.src === 'entries') { const rec = byId('entries', e.doc); if (rec) return entryForm(rec); }
  const tot = sum(e.lines, l => l.dr);
  const body = h('div', null,
    h('p', null, badge(e.j + ' · ' + G.journalName(e.j)), ' ', fdate(e.date), ' · ', h('bdi', null, e.ref || ''), ' · ', t('src_' + e.src)),
    table([{ label: t('account'), get: l => G.accLabel(l.a), nosort: 1 }, { label: t('partner'), get: l => G.partnerName(l.p), nosort: 1 },
      { label: t('analytic'), get: l => [l.car ? (byId('cars', l.car) || {}).plate : '', l.an ? (byId('analytic', l.an) || {}).name : ''].filter(Boolean).join(' · '), nosort: 1 },
      { label: t('label'), get: l => l.lb || ((C.taxOf(l.tx) || {}).name || ''), nosort: 1 },
      { label: t('debit'), num: 1, get: l => l.dr ? M(l.dr) : '', nosort: 1 }, { label: t('credit'), num: 1, get: l => l.cr ? M(l.cr) : '', nosort: 1 },
      { label: t('amountCur'), num: 1, get: l => l.cur && l.cur !== BASE ? money(l.ac, l.cur) : '', nosort: 1 }], e.lines,
    { foot: [t('total'), '', '', '', M(tot), M(sum(e.lines, l => l.cr)), ''] }));
  const page = SRC_PAGE[e.src];
  modal(e.ref || e.id, [body, page ? h('div', { class: 'row' }, h('a', { class: 'btn', href: '#' + page + '/' + e.doc, onclick: () => document.querySelectorAll('dialog').forEach(d => { d.close(); d.remove(); }) }, t('openSource') + ' ↗')) : null], { wide: 1 });
}
export function entryForm(e) {
  const rec = Object.assign({ date: today(), j: 'MISC', cur: BASE, rate: 1, state: 'draft', lines: [{}, {}] }, JSON.parse(JSON.stringify(e)));
  const locked = rec.state === 'posted';
  const tot = h('div', { class: 'totals' });
  const drawTot = () => { const d = sum(rec.lines, l => n(l.dr)), c = sum(rec.lines, l => n(l.cr)); tot.replaceChildren(h('p', null, t('debit') + ': ', h('strong', null, money(d, rec.cur)), ' · ', t('credit') + ': ', h('strong', null, money(c, rec.cur)), ' ', Math.abs(d - c) > 0.004 ? badge(t('unbalanced') + ' ' + num(d - c), 'bad') : badge(t('balanced'), 'ok'))); };
  const cols = [{ k: 'acc', label: t('account'), options: accOpts(() => true, '—') }, { k: 'p', label: t('partner'), options: partnerOpts() }, { k: 'car', label: t('car'), options: carOpts() },
    ...(db.analytic.length ? [{ k: 'an', label: t('analytic'), options: anOpts() }] : []),
    { k: 'lb', label: t('label') }, { k: 'dr', label: t('debit'), type: 'number', num: 1 }, { k: 'cr', label: t('credit'), type: 'number', num: 1 }];
  cols.newLine = () => ({});
  const editor = locked ? table(cols.map(c => ({ label: c.label, num: c.num, nosort: 1, get: l => c.options ? (c.options.find(o => String(o[0]) === String(l[c.k] ?? '')) || ['', ''])[1] : c.num ? (n(l[c.k]) ? money(l[c.k], rec.cur) : '') : String(l[c.k] ?? '') })), rec.lines)
    : linesEditor(cols, rec.lines, drawTot);
  drawTot();
  let m;
  const f = form([{ k: 'date', label: t('accDate'), type: 'date', req: 1, onchange: (v, i) => { i.rate.value = rateOn(v.cur, v.date) || ''; } },
    { k: 'j', label: t('journal'), type: 'select', options: G.journals().filter(j => !['SAL', 'PUR', 'OPEN'].includes(j.code)).map(j => [j.code, j.code + ' · ' + G.journalName(j.code)]) },
    { k: 'ref', label: t('reference') }, { k: 'cur', label: t('currency'), type: 'select', options: curOpts(), onchange: (v, i) => { i.rate.value = rateOn(v.cur, v.date) || ''; } },
    { k: 'rate', label: t('rate'), type: 'number' }, { k: 'reverseOn', label: t('autoReverse'), type: 'date', help: t('autoReverseHelp') }], rec, () => storeE('draft'), { submitLabel: t('saveDraft') });
  if (locked) { f.querySelectorAll('input,select,textarea').forEach(x => x.disabled = true); f.querySelector('.form-actions').remove(); }
  const storeE = state => {
    const out = Object.assign(rec, f.read(), { state });
    out.lines = rec.lines.filter(l => l.acc && (n(l.dr) || n(l.cr))).map(l => { const v = n(l.dr) - n(l.cr); return Object.assign(l, { dr: v > 0 ? v : '', cr: v < 0 ? -v : '' }); });
    const d = sum(out.lines, l => n(l.dr)), c = sum(out.lines, l => n(l.cr));
    if (state === 'posted' && (Math.abs(d - c) > 0.004 || !out.lines.length)) { toast(t('unbalanced'), true); return; }
    out.rate = needRate(out.cur, out.rate, out.date); if (!out.rate) return;
    if (state === 'posted' && !out.no) out.no = nextEntryNo(out.date);
    upsert('entries', out);
    if (state === 'posted' && out.reverseOn && !db.entries.some(x => x.reverseOf === out.id)) upsert('entries', reversal(out, out.reverseOn));
    toast(t('saved')); m.close(); rerender();
  };
  const actions = h('div', { class: 'row' },
    !locked ? h('button', { class: 'primary', onclick: () => storeE('posted') }, '✔ ' + t('post')) : null,
    locked ? h('button', { onclick: () => { const d = prompt(t('reverseDate'), today()); if (!d) return; const r = reversal(rec, d); upsert('entries', r); toast(t('saved')); m.close(); rerender(); } }, '↩ ' + t('reverse')) : null,
    locked ? h('button', { onclick: () => { if (!confirm(t('confirmResetDraft'))) return; rec.state = 'draft'; upsert('entries', rec); m.close(); rerender(); } }, t('resetDraft')) : null,
    h('span', { class: 'grow' }),
    !locked && rec.id ? h('button', { class: 'danger', onclick: () => { if (!confirm(t('confirmDelete'))) return; remove('entries', rec.id); m.close(); rerender(); } }, t('del')) : null);
  m = modal((rec.no || t('newEntry')) + (rec.kind ? ' · ' + t('ek_' + rec.kind) : ''), [rec.reverseOf ? h('p', { class: 'muted' }, t('reversalOf') + ' ' + ((byId('entries', rec.reverseOf) || {}).no || '')) : null, f, h('h3', null, t('lines')), editor, tot, actions], { wide: 1 });
}
function reversal(e, date) {
  return { date, j: e.j, cur: e.cur, rate: e.rate, state: 'posted', kind: e.kind || '', docId: e.docId || '', reverseOf: e.id, ref: t('reversalOf') + ' ' + (e.no || e.ref || ''), no: nextEntryNo(date),
    lines: e.lines.map(l => Object.assign({}, l, { dr: l.cr || '', cr: l.dr || '' })) };
}

// =====================================================================
// Accounting setup: chart of accounts, journals, taxes, payment terms, follow-up, analytic, options
// =====================================================================
const sState = { tab: 'coa' };
export function accounting() {
  const tabs = [['coa', t('coa')], ['journals', t('journals')], ['taxes', t('taxes')], ['terms', t('paymentTerms')], ['followup', t('followup')], ['analytic', t('analyticAccounts')], ['options', t('options')]];
  let content;
  if (sState.tab === 'coa') {
    const bal = G.balances(null, today());
    content = h('div', null, h('div', { class: 'row' }, h('span', { class: 'grow' }), h('button', { onclick: () => mizanDialog(rerender) }, '⇪ ' + t('mz_btn')), h('button', { class: 'primary', onclick: () => accountForm({}) }, '+ ' + t('newAccount'))),
      table([{ label: t('code'), get: a => a.code, sort: a => a.code, text: a => a.code + ' ' + G.accName(a) }, { label: t('name'), get: a => G.accName(a) },
        { label: t('type'), get: a => t('at_' + a.type) }, { label: t('group'), get: a => a.grp || G.groupName(a.code) },
        { label: t('reconcile'), get: a => a.reconcile ? '✓' : '' },
        { label: t('balance'), num: 1, get: a => { const b = bal.get(a.id); return b ? M(b.end) : '—'; }, sort: a => (bal.get(a.id) || { end: 0 }).end },
        { label: '', get: a => a.money ? badge(t('moneyAcc'), 'info') : a.role ? badge(t('system')) : a.deprecated ? badge(t('deprecated'), 'warn') : '' }],
      G.allAccounts(), { onRow: a => a.money ? (location.hash = '#cash/' + a.money.id) : accountForm(a), search: true }));
  } else if (sState.tab === 'journals') {
    content = table([{ label: t('code'), get: j => j.code }, { label: t('name'), get: j => G.journalName(j.code) }, { label: t('type'), get: j => t('jt_' + j.type) },
      { label: t('entriesCount', { n: '' }), num: 1, get: j => String(G.entries().filter(e => e.j === j.code).length) }], G.journals());
  } else if (sState.tab === 'taxes') {
    content = h('div', null, h('div', { class: 'row' }, h('span', { class: 'grow' }), h('button', { class: 'primary', onclick: () => taxForm({}) }, '+ ' + t('newTax'))),
      table([{ label: t('name'), get: x => x.name }, { label: t('scope'), get: x => t('sc_' + x.scope) }, { label: t('type'), get: x => t('tk_' + x.kind) },
        { label: t('rateP'), num: 1, get: x => n(x.rate) + '%' }, { label: t('priceInclude'), get: x => x.include ? '✓' : '' },
        { label: t('tevkifat'), get: x => n(x.tevk) ? Math.round(n(x.tevk) * 10) + '/10' : '' }, { label: t('active'), get: x => x.active !== false ? '✓' : '✕' }], db.taxes, { onRow: taxForm }));
  } else if (sState.tab === 'terms') {
    content = h('div', null, h('div', { class: 'row' }, h('span', { class: 'grow' }), h('button', { class: 'primary', onclick: () => termForm({}) }, '+ ' + t('newTerm'))),
      table([{ label: t('name'), get: nm }, { label: t('instalments'), get: x => (x.lines || []).map(l => n(l.pct) + '% / ' + n(l.days) + (l.eom ? ' ' + t('eom') : '')).join(' · ') },
        { label: t('earlyDiscount'), get: x => n(x.disc) ? n(x.disc) + '% / ' + n(x.discDays) : '' }], db.terms, { onRow: termForm }));
  } else if (sState.tab === 'followup') {
    const lv = db.settings.followup || [];
    content = h('div', null, h('p', { class: 'muted' }, t('followupHelp')),
      table([{ label: '#', get: (x) => String(lv.indexOf(x) + 1), nosort: 1 }, { label: t('daysLate'), num: 1, get: x => String(x.days), nosort: 1 }, { label: t('name'), get: nm, nosort: 1 }, { label: t('action'), get: x => t('fa_' + x.action), nosort: 1 }], lv, { onRow: x => followForm(x) }),
      h('div', { class: 'row' }, h('button', { onclick: () => followForm(null) }, '+ ' + t('addLevel'))));
  } else if (sState.tab === 'analytic') {
    content = h('div', null, h('p', { class: 'muted' }, t('analyticHelp')), h('div', { class: 'row' }, h('span', { class: 'grow' }), h('button', { class: 'primary', onclick: () => analyticForm({}) }, '+ ' + t('add'))),
      table([{ label: t('code'), get: a => a.code || '' }, { label: t('name'), get: a => a.name }, { label: t('plan'), get: a => a.plan || '' }], db.analytic, { onRow: analyticForm }));
  } else {
    const s = db.settings;
    content = form([{ k: 'fyEnd', label: t('fyEnd'), help: 'MM-DD', req: 1 }, { k: 'deferRevenue', label: t('deferRevenue'), type: 'check', help: t('deferRevenueHelp') },
      { k: 'defSaleTax', label: t('defSaleTax'), type: 'select', options: taxOpts('sale') }, { k: 'defPurchTax', label: t('defPurchTax'), type: 'select', options: taxOpts('purchase') },
      { k: 'defTerm', label: t('defTerm'), type: 'select', options: termOpts() }],
    s, v => { if (!/^\d\d-\d\d$/.test(v.fyEnd)) { toast('MM-DD', true); return; } const before = Object.assign({}, s); Object.assign(s, v); logAudit('settings', 'settings', before, s); save(); toast(t('saved')); rerender(); });
  }
  return h('div', { class: 'stack' }, toolbar(h('h1', null, t('nav_accounting'))), tabsBar(tabs, sState.tab, v => { sState.tab = v; rerender(); }), card(null, content));
}
function accountForm(a) {
  const rec = Object.assign({ type: 'expense', reconcile: false }, a, { name: G.accName(a) });
  let m;
  const f = form([{ k: 'code', label: t('code'), req: 1 }, { k: 'name', label: t('name'), req: 1 },
    { k: 'type', label: t('type'), type: 'select', options: Object.keys(ACC_TYPES).map(k => [k, t('at_' + k)]) },
    { k: 'reconcile', label: t('reconcile'), type: 'check' }, { k: 'deprecated', label: t('deprecated'), type: 'check' }, { k: 'note', label: t('note'), type: 'textarea', full: 1 }], rec, v => {
    if (db.coa.some(x => x.code === v.code && x.id !== a.id)) { toast(t('code') + ' ✕', true); return; }
    const out = Object.assign({}, a, v);
    if (a.names) { out.names = a.names.slice(); out.names[LI()] = v.name; delete out.name; }
    if (a.role && a.type !== v.type) { toast(t('system'), true); out.type = a.type; }
    upsert('coa', out); m.close(); rerender();
  });
  const used = a.id && G.items().some(it => it.a === a.id);
  m = modal(a.id ? a.code : t('newAccount'), [a.role ? h('p', { class: 'muted' }, t('systemAccHelp')) : null, f, a.id && !a.role && !used ? h('div', { class: 'row' }, h('span', { class: 'grow' }),
    h('button', { class: 'danger', onclick: () => { if (!confirm(t('confirmDelete'))) return; remove('coa', a.id); m.close(); rerender(); } }, t('del'))) : null]);
}
function taxForm(x) {
  let m;
  const rec = Object.assign({ scope: 'sale', kind: 'vat', rate: 20, include: true, tevk: 0, active: true }, x, { tevk10: Math.round(n(x.tevk) * 10) });
  const f = form([{ k: 'name', label: t('name'), req: 1 }, { k: 'scope', label: t('scope'), type: 'select', options: [['sale', t('sc_sale')], ['purchase', t('sc_purchase')]] },
    { k: 'kind', label: t('type'), type: 'select', options: [['vat', t('tk_vat')], ['stopaj', t('tk_stopaj')]] }, { k: 'rate', label: t('rateP'), type: 'number', req: 1 },
    { k: 'include', label: t('priceInclude'), type: 'check' }, { k: 'tevk10', label: t('tevkifat') + ' (x/10)', type: 'number', help: t('tevkHelp') }, { k: 'active', label: t('active'), type: 'check' }], rec, v => {
    const out = Object.assign({}, x, v, { tevk: n(v.tevk10) / 10 }); delete out.tevk10;
    upsert('taxes', out); m.close(); rerender();
  });
  const used = x.id && (db.contracts.some(k => k.taxId === x.id) || db.bills.some(b => b.taxId === x.id) || db.invoices.some(i => (i.lines || []).some(l => l.tax === x.id)));
  m = modal(x.id ? x.name : t('newTax'), [f, x.id && !used ? h('div', { class: 'row' }, h('span', { class: 'grow' }), h('button', { class: 'danger', onclick: () => { remove('taxes', x.id); m.close(); rerender(); } }, t('del'))) : null]);
}
function termForm(x) {
  let m;
  const rec = Object.assign({}, x, { name: nm(x), spec: (x.lines || [{ pct: 100, days: 30 }]).map(l => n(l.pct) + '/' + n(l.days) + (l.eom ? '/eom' : '')).join('; ') });
  const f = form([{ k: 'name', label: t('name'), req: 1 }, { k: 'spec', label: t('instalments'), req: 1, help: t('termSpecHelp'), full: 1 },
    { k: 'disc', label: t('earlyDiscount') + ' %', type: 'number' }, { k: 'discDays', label: t('discDays'), type: 'number' }], rec, v => {
    const lines = v.spec.split(/[;\n]/).map(s => s.trim()).filter(Boolean).map(s => { const [p, d, e] = s.split('/'); return { pct: n(p), days: n(d), eom: /eom|ay|شهر/i.test(e || '') }; });
    if (Math.abs(sum(lines, l => l.pct) - 100) > 0.05) { toast(t('termSum100'), true); return; }
    const out = Object.assign({}, x, { lines, disc: v.disc, discDays: v.discDays });
    if (x.names) { out.names = x.names.slice(); out.names[LI()] = v.name; } else out.name = v.name;
    upsert('terms', out); m.close(); rerender();
  });
  m = modal(x.id ? nm(x) : t('newTerm'), [f, x.id ? h('div', { class: 'row' }, h('span', { class: 'grow' }), h('button', { class: 'danger', onclick: () => { remove('terms', x.id); m.close(); rerender(); } }, t('del'))) : null]);
}
function followForm(x) {
  const lv = db.settings.followup = (db.settings.followup || []).slice();
  let m;
  const rec = x ? Object.assign({}, x, { name: nm(x) }) : { days: 7, action: 'whatsapp' };
  const f = form([{ k: 'days', label: t('daysLate'), type: 'number', req: 1 }, { k: 'name', label: t('name'), req: 1 },
    { k: 'action', label: t('action'), type: 'select', options: ['whatsapp', 'letter', 'call', 'email'].map(a => [a, t('fa_' + a)]) }], rec, v => {
    const out = { days: v.days, action: v.action, names: x && x.names ? x.names.slice() : [v.name, v.name, v.name] }; out.names[LI()] = v.name;
    const i = x ? lv.indexOf(x) : -1; if (i >= 0) lv[i] = out; else lv.push(out);
    lv.sort((a, b) => a.days - b.days); save(); m.close(); rerender();
  });
  m = modal(t('followup'), [f, x ? h('div', { class: 'row' }, h('span', { class: 'grow' }), h('button', { class: 'danger', onclick: () => { lv.splice(lv.indexOf(x), 1); save(); m.close(); rerender(); } }, t('del'))) : null]);
}
function analyticForm(a) {
  let m;
  const f = form([{ k: 'code', label: t('code') }, { k: 'name', label: t('name'), req: 1 }, { k: 'plan', label: t('plan'), help: t('planHelp') }], a, v => { upsert('analytic', Object.assign({}, a, v)); m.close(); rerender(); });
  m = modal(a.id ? a.name : t('analyticAccounts'), [f, a.id ? h('div', { class: 'row' }, h('span', { class: 'grow' }), h('button', { class: 'danger', onclick: () => { remove('analytic', a.id); m.close(); rerender(); } }, t('del'))) : null]);
}

// =====================================================================
// Assets (non-current assets other than the fleet) and depreciation boards
// =====================================================================
export function assets(param) {
  if (param && byId('assets', param)) setTimeout(() => assetForm(byId('assets', param)), 0);
  const d = today();
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t('nav_assets')), h('span', { class: 'grow' }), h('button', { class: 'primary', onclick: () => assetForm({}) }, '+ ' + t('newAsset'))),
    card(t('otherAssets'), table([{ label: t('name'), get: a => a.name }, { label: t('account'), get: a => G.accLabel(a.acc || C.roleAcc('equipment')) },
      { label: t('acqDate'), get: a => fdate(a.date), sort: a => a.date }, { label: t('cost'), num: 1, get: a => money(a.cost, a.cur || BASE), sort: a => C.assetAsset(a).cost },
      { label: t('method'), get: a => t('dm_' + (a.method || 'linear')) + ' · ' + n(a.years) + ' ' + t('years') },
      { label: t('bookValue'), num: 1, get: a => M(a.disposeDate && a.disposeDate <= d ? 0 : C.assetBook(a, d)) },
      { label: t('status'), get: a => a.disposeDate ? badge(t('disposed'), 'info') : badge(t('running'), 'ok') }], db.assets, { onRow: assetForm })),
    card(t('fleetAssets'), table([{ label: t('car'), get: c => c.plate + (c.model ? ' · ' + c.model : '') }, { label: t('acqDate'), get: c => fdate(c.purchaseDate), sort: c => c.purchaseDate || '' },
      { label: t('cost'), num: 1, get: c => M(C.carCost(c)), sort: C.carCost }, { label: t('method'), get: c => t('dm_' + (c.deprMethod || 'linear')) + ' · ' + n(c.lifeYears) + ' ' + t('years') },
      { label: t('bookValue'), num: 1, get: c => M(c.saleDate && c.saleDate <= d ? 0 : C.bookValue(c, d)) },
      { label: '', nosort: 1, get: c => h('button', { class: 'small', onclick: () => deprBoard(c.plate, C.carAsset(c)) }, t('deprBoard')) }], db.cars, { onRow: c => { location.hash = '#cars/' + c.id; } })));
}
function deprBoard(title, a) {
  const rows = C.deprSchedule(a);
  modal(t('deprBoard') + ' — ' + title, [table([{ label: t('date'), get: x => fdate(x.date), nosort: 1 }, { label: t('depreciation'), num: 1, get: x => M(x.v), nosort: 1 },
    { label: t('cumulative'), num: 1, get: x => M(x.cum), nosort: 1 }, { label: t('bookValue'), num: 1, get: x => M(x.book), nosort: 1 },
    { label: t('status'), get: x => x.date <= today() ? badge(t('st_posted'), 'ok') : badge(t('scheduled'), 'info'), nosort: 1 }], rows,
  { foot: [t('total'), M(sum(rows, x => x.v)), '', '', ''] })], { wide: 1 });
}
function assetForm(a) {
  let m;
  const rec = Object.assign({ date: today(), cur: BASE, rate: 1, years: 5, method: 'linear', factor: 40, acc: C.roleAcc('equipment'), fundAcc: C.roleAcc('capital') }, a);
  const f = form([{ k: 'name', label: t('name'), req: 1 }, { k: 'acc', label: t('assetAccount'), type: 'select', options: accOpts(x => x.type === 'asset_fixed' || x.type === 'asset_non_current') },
    { k: 'date', label: t('acqDate'), type: 'date', req: 1, onchange: (v, i) => { i.rate.value = rateOn(v.cur, v.date) || ''; } }, { k: 'cost', label: t('cost'), type: 'number', req: 1 },
    { k: 'cur', label: t('currency'), type: 'select', options: curOpts(), onchange: (v, i) => { i.rate.value = rateOn(v.cur, v.date) || ''; } }, { k: 'rate', label: t('rate'), type: 'number' },
    { k: 'salvage', label: t('salvage'), type: 'number' }, { k: 'years', label: t('lifeYears'), type: 'number', req: 1 },
    { k: 'method', label: t('method'), type: 'select', options: ['linear', 'degressive', 'degressive_linear'].map(x => [x, t('dm_' + x)]) },
    { k: 'factor', label: t('declFactor'), type: 'number', help: t('declFactorHelp') },
    { k: 'fundAcc', label: t('fundAcc'), type: 'select', options: accOpts(x => !G.isPL(x)), help: t('fundAccHelp') },
    { k: 'car', label: t('car'), type: 'select', options: carOpts() },
    { type: 'section', label: t('dispose') }, { k: 'disposeDate', label: t('date'), type: 'date' }, { k: 'disposeAmount', label: t('salePrice'), type: 'number' },
    { k: 'disposeCur', label: t('currency'), type: 'select', options: curOpts() }, { k: 'saleAcc', label: t('saleAcc'), type: 'select', options: accOpts(x => !G.isPL(x), '—') }], rec, v => {
    const out = Object.assign({}, a, v);
    out.rate = needRate(out.cur, out.rate, out.date); if (!out.rate) return;
    if (out.disposeDate) { out.disposeRate = needRate(out.disposeCur || BASE, 0, out.disposeDate); if (!out.disposeRate) return; }
    upsert('assets', out); m.close(); rerender();
  });
  m = modal(a.id ? a.name : t('newAsset'), [f, h('div', { class: 'row' }, a.id ? h('button', { onclick: () => deprBoard(a.name, C.assetAsset(a)) }, t('deprBoard')) : null, h('span', { class: 'grow' }),
    a.id ? h('button', { class: 'danger', onclick: () => { if (!confirm(t('confirmDelete'))) return; remove('assets', a.id); m.close(); rerender(); } }, t('del')) : null)], { wide: 1 });
}

// =====================================================================
// Loans
// =====================================================================
function loanPaid(l) { return db.moves.filter(m => m.kind === 'loan' && m.partyId === l.id && m.dir === 'out').reduce((s, m) => s + n(m.amount) * ((byId('accounts', m.accountId) || {}).cur === l.cur ? 1 : C.loanRate(l) / (n(m.rate) || 1)), 0); }
function loanState(l) {
  let paid = loanPaid(l), out = 0; const rows = C.loanSchedule(l).map(x => { const due = n(x.principal) + n(x.interest); const ok = paid >= due - 0.01; paid -= Math.min(paid, due); return Object.assign({ due, ok }, x); });
  for (const r of rows) if (!r.ok) out += n(r.principal);
  return { rows, outstanding: out, next: rows.find(r => !r.ok) };
}
export function loans() {
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t('nav_loans')), h('span', { class: 'grow' }), h('button', { class: 'primary', onclick: () => loanForm({}) }, '+ ' + t('newLoan'))),
    card(null, table([{ label: t('name'), get: l => l.name }, { label: t('lender'), get: l => l.lender || '' }, { label: t('date'), get: l => fdate(l.date) },
      { label: t('amount'), num: 1, get: l => money(l.amount, l.cur || BASE) }, { label: t('interestRate'), num: 1, get: l => n(l.interest) + '%' }, { label: t('nMonths'), num: 1, get: l => String(n(l.months)) },
      { label: t('outstanding'), num: 1, get: l => money(loanState(l).outstanding, l.cur || BASE) },
      { label: t('nextPayment'), get: l => { const x = loanState(l).next; return x ? fdate(x.date) + ' · ' + money(x.due, l.cur || BASE) : badge(t('closedLoan'), 'ok'); } }], db.loans, { onRow: loanView })),
    db.loans.length ? card(t('loansAnalysis'), loansAnalysis()) : null);
}
function loansAnalysis() {
  const by = {};
  for (const l of db.loans) for (const x of C.loanSchedule(l)) { const y = x.date.slice(0, 4); const r = by[y] = by[y] || { y, p: 0, i: 0 }; r.p += n(x.principal) / C.loanRate(l); r.i += n(x.interest) / C.loanRate(l); }
  const rows = Object.values(by).sort((a, b) => a.y < b.y ? -1 : 1);
  return table([{ label: t('year'), get: r => r.y, nosort: 1 }, { label: t('principal'), num: 1, get: r => M(r.p), nosort: 1 }, { label: t('interest'), num: 1, get: r => M(r.i), nosort: 1 }, { label: t('total'), num: 1, get: r => M(r.p + r.i), nosort: 1 }], rows);
}
function loanForm(l) {
  let m;
  const rec = Object.assign({ date: today(), cur: 'TRY', months: 12, interest: 0, accountId: (db.accounts.find(a => a.type === 'bank') || db.accounts[0] || {}).id }, l);
  if (!rec.rate) rec.rate = rateOn(rec.cur, rec.date) || '';
  const f = form([{ k: 'name', label: t('name'), req: 1 }, { k: 'lender', label: t('lender') }, { k: 'date', label: t('date'), type: 'date', req: 1, onchange: (v, i) => { i.rate.value = rateOn(v.cur, v.date) || ''; } },
    { k: 'amount', label: t('amountBorrowed'), type: 'number', req: 1 }, { k: 'cur', label: t('currency'), type: 'select', options: curOpts(), onchange: (v, i) => { i.rate.value = rateOn(v.cur, v.date) || ''; } },
    { k: 'rate', label: t('rate'), type: 'number' }, { k: 'interest', label: t('interestRate') + ' (%/' + t('year') + ')', type: 'number' }, { k: 'months', label: t('nMonths'), type: 'number', req: 1 },
    { k: 'firstDate', label: t('firstPayment'), type: 'date' }, { k: 'accountId', label: t('account'), type: 'select', options: db.accounts.map(a => [a.id, a.name + ' (' + a.cur + ')']) }], rec, v => {
    const out = Object.assign({}, l, v); delete out.lines;
    out.rate = needRate(out.cur, out.rate, out.date); if (!out.rate) return;
    out.lines = C.loanSchedule(out);
    upsert('loans', out); m.close(); rerender(); loanView(out);
  });
  m = modal(l.id ? l.name : t('newLoan'), [f]);
}
function loanView(l) {
  const st = loanState(l), c = l.cur || BASE;
  const received = db.moves.some(m => m.kind === 'loan' && m.partyId === l.id && m.dir === 'in');
  let m;
  const pay = (dir, amount, date, note) => {
    const acc = byId('accounts', l.accountId) || db.accounts[0]; if (!acc) return;
    const rate = needRate(acc.cur, 0, date); if (!rate) return;
    const amt = acc.cur === c ? amount : +(amount / C.loanRate(l) * rate).toFixed(2);
    upsert('moves', { date, accountId: acc.id, dir, amount: amt, rate, kind: 'loan', partyId: l.id, note }); toast(t('saved')); m.close(); rerender();
  };
  m = modal(l.name, [h('p', null, t('outstanding') + ': ', h('strong', null, money(st.outstanding, c)), ' · ', t('lender') + ': ' + (l.lender || '—')),
    h('div', { class: 'row' }, !received ? h('button', { class: 'primary', onclick: () => pay('in', n(l.amount), l.date, l.name) }, '⬇ ' + t('recordLoan')) : null,
      st.next ? h('button', { class: 'primary', onclick: () => pay('out', st.next.due, st.next.date <= today() ? st.next.date : today(), l.name + ' · ' + fdate(st.next.date)) }, '💵 ' + t('payInstalment')) : null,
      h('button', { onclick: () => { m.close(); loanForm(l); } }, t('edit')), h('span', { class: 'grow' }),
      h('button', { class: 'danger', onclick: () => { if (db.moves.some(x => x.kind === 'loan' && x.partyId === l.id)) { toast(t('inUse'), true); return; } if (!confirm(t('confirmDelete'))) return; remove('loans', l.id); m.close(); rerender(); } }, t('del'))),
    h('p', { class: 'muted' }, t('loanHelp')),
    table([{ label: t('date'), get: r => fdate(r.date), nosort: 1 }, { label: t('principal'), num: 1, get: r => money(r.principal, c), nosort: 1 }, { label: t('interest'), num: 1, get: r => money(r.interest, c), nosort: 1 },
      { label: t('total'), num: 1, get: r => money(r.due, c), nosort: 1 }, { label: t('status'), get: r => r.ok ? badge(t('ps_paid'), 'ok') : r.date < today() ? badge(t('late'), 'bad') : badge(t('scheduled'), 'info'), nosort: 1 }], st.rows,
    { foot: [t('total'), money(sum(st.rows, r => n(r.principal)), c), money(sum(st.rows, r => n(r.interest)), c), money(sum(st.rows, r => r.due), c), ''] })], { wide: 1 });
}

// =====================================================================
// Budgets
// =====================================================================
export function budgets() {
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t('nav_budgets')), h('span', { class: 'grow' }), h('button', { class: 'primary', onclick: () => budgetForm({}) }, '+ ' + t('newBudget'))),
    db.budgets.length ? null : card(null, h('p', { class: 'muted' }, t('budgetHelp'))),
    ...db.budgets.map(b => {
      const rows = G.budgetReport(b);
      return card(b.name + ' · ' + fdate(b.from) + ' – ' + fdate(b.to), h('div', { class: 'row no-print' }, h('button', { class: 'small', onclick: () => budgetForm(b) }, t('edit'))),
        table([{ label: t('account'), get: r => G.accLabel(r.l.acc) }, { label: t('car'), get: r => r.l.car ? (byId('cars', r.l.car) || {}).plate || '' : '' },
          { label: t('budget'), num: 1, get: r => M(r.budget), sort: r => r.budget }, { label: t('theoretical'), num: 1, get: r => M(r.theo) },
          { label: t('achieved'), num: 1, get: r => M(r.actual), sort: r => r.actual },
          { label: '%', num: 1, get: r => h('span', { class: r.pct > 1 && !G.isIncome(r.a) ? 'neg' : '' }, pct(r.pct)), sort: r => r.pct },
          { label: '', nosort: 1, get: r => h('span', { class: 'meter', title: pct(r.pct) }, h('i', { style: `width:${Math.min(100, Math.max(0, r.pct * 100))}%` })) }], rows));
    }));
}
function budgetForm(b) {
  let m;
  const rec = Object.assign({ from: firstOfYear(), to: today().slice(0, 4) + '-12-31', lines: [{}] }, JSON.parse(JSON.stringify(b)));
  const cols = [{ k: 'acc', label: t('account'), options: accOpts(G.isPL, '—') }, { k: 'car', label: t('car'), options: carOpts() }, { k: 'amount', label: t('budget') + ' ($)', type: 'number', num: 1 }];
  cols.newLine = () => ({});
  const editor = linesEditor(cols, rec.lines, () => {});
  const f = form([{ k: 'name', label: t('name'), req: 1 }, { k: 'from', label: t('from'), type: 'date', req: 1 }, { k: 'to', label: t('to'), type: 'date', req: 1 }], rec, v => {
    const out = Object.assign(rec, v); out.lines = rec.lines.filter(l => l.acc && n(l.amount));
    upsert('budgets', out); m.close(); rerender();
  });
  m = modal(b.id ? b.name : t('newBudget'), [f, h('h3', null, t('lines')), editor, h('p', { class: 'muted' }, t('budgetSaveHint')),
    b.id ? h('div', { class: 'row' }, h('button', { onclick: () => { const c = JSON.parse(JSON.stringify(b)); delete c.id; c.name += ' (rev.)'; upsert('budgets', c); m.close(); rerender(); } }, t('revision')), h('span', { class: 'grow' }),
      h('button', { class: 'danger', onclick: () => { if (!confirm(t('confirmDelete'))) return; remove('budgets', b.id); m.close(); rerender(); } }, t('del'))) : null], { wide: 1 });
}

// =====================================================================
// Accounting reports
// =====================================================================
const rS = { tab: 'bs', from: '', to: '', cmp: false, acc: '', pk: 'cu' };
const prevPeriod = (from, to) => { const d = C.days(from, to) + 1; return [C.addDays(from, -d), C.addDays(from, -1)]; };
const sameDayLastYear = d => (+d.slice(0, 4) - 1) + d.slice(4);
export function ledger(param) {
  if (param) { rS.tab = 'gl'; rS.acc = param; }
  if (!rS.from) { const fy = C.fiscalYear(today()); rS.from = fy[0] < db.settings.startDate ? db.settings.startDate : fy[0]; rS.to = today(); }
  const tabs = [['bs', t('balanceSheet')], ['pl', t('pnlAcc')], ['cf', t('cashflowSt')], ['exec', t('execSummary')], ['tb', t('trialBalance')], ['gl', t('generalLedger')],
    ['partner', t('partnerLedger')], ['ar', t('agedRec')], ['ap', t('agedPay')], ['tax', t('taxReport')], ['analytic', t('analyticReport')]];
  let content, rows = () => [];
  const line = (l, v, cls, cmp) => h('tr', { class: cls || '' }, h('th', null, l), h('td', { class: 'num' }, M(v)), rS.cmp && cmp !== undefined ? h('td', { class: 'num muted' }, M(cmp)) : rS.cmp ? h('td') : null);
  const acLine = (x, cmpMap, sign = 1) => h('tr', { class: 'click', onclick: () => { rS.tab = 'gl'; rS.acc = x.a.id; rerender(); } }, h('th', null, h('bdi', null, x.a.code + ' ' + G.accName(x.a))), h('td', { class: 'num' }, M(x.v)),
    rS.cmp ? h('td', { class: 'num muted' }, M(sign * (cmpMap.get(x.a.id) || 0))) : null);
  const hd = (l) => h('tr', { class: 'head' }, h('th', { colspan: rS.cmp ? 3 : 2 }, l));
  const cmpHead = (a, b) => rS.cmp ? h('thead', null, h('tr', null, h('th'), h('th', { class: 'num' }, a), h('th', { class: 'num' }, b))) : null;
  if (rS.tab === 'bs') {
    const b = G.balanceSheet(rS.to), cd = sameDayLastYear(rS.to), pb = rS.cmp ? G.balanceSheet(cd) : null;
    const pm = new Map(); if (pb) for (const k of ['ac', 'an', 'lc', 'ln', 'eq']) for (const x of pb.S[k]) pm.set(x.a.id, x.v);
    content = h('table', { class: 'kv report' }, cmpHead(fdate(rS.to), fdate(cd)), h('tbody', null,
      hd(t('assets')), h('tr', { class: 'sub2' }, h('th', { colspan: 3 }, t('currentAssets'))), b.S.ac.map(x => acLine(x, pm)), line(t('total') + ' ' + t('currentAssets'), b.ac, 'sub', pb && pb.ac),
      h('tr', { class: 'sub2' }, h('th', { colspan: 3 }, t('nonCurrentAssets'))), b.S.an.map(x => acLine(x, pm)), line(t('total') + ' ' + t('nonCurrentAssets'), b.an, 'sub', pb && pb.an),
      line(t('totalAssets'), b.assets, 'total', pb && pb.assets),
      hd(t('liabilities')), h('tr', { class: 'sub2' }, h('th', { colspan: 3 }, t('currentLiab'))), b.S.lc.map(x => acLine(x, pm)), line(t('total') + ' ' + t('currentLiab'), b.lc, 'sub', pb && pb.lc),
      h('tr', { class: 'sub2' }, h('th', { colspan: 3 }, t('nonCurrentLiab'))), b.S.ln.map(x => acLine(x, pm)), line(t('total') + ' ' + t('nonCurrentLiab'), b.ln, 'sub', pb && pb.ln),
      hd(t('equity')), b.S.eq.map(x => acLine(x, pm)), line(t('cyEarnings'), b.cye, '', pb && pb.cye), line(t('prevEarnings'), b.prev, '', pb && pb.prev), line(t('total') + ' ' + t('equity'), b.eq, 'sub', pb && pb.eq),
      line(t('totalLiabEq'), b.liab + b.eq, 'total', pb && pb.liab + pb.eq),
      Math.abs(b.diff) > 0.01 ? line('⚠ ' + t('difference'), b.diff, 'warn') : null));
    rows = () => [[t('balanceSheet'), fdate(rS.to)], ...['ac', 'an', 'lc', 'ln', 'eq'].flatMap(k => b.S[k].map(x => [x.a.code, G.accName(x.a), x.v])), ['', t('cyEarnings'), b.cye], ['', t('prevEarnings'), b.prev],
      ['', t('totalAssets'), b.assets], ['', t('liabilities'), b.liab], ['', t('equity'), b.eq]];
  } else if (rS.tab === 'pl') {
    const p = G.profitLoss(rS.from, rS.to), [cf, ct] = prevPeriod(rS.from, rS.to), pp = rS.cmp ? G.profitLoss(cf, ct) : null;
    const pm = new Map(); if (pp) for (const k in pp.sec) for (const x of pp.sec[k]) pm.set(x.a.id, x.v);
    content = h('table', { class: 'kv report' }, cmpHead(fdate(rS.from) + ' – ' + fdate(rS.to), fdate(cf) + ' – ' + fdate(ct)), h('tbody', null,
      hd(t('revenue')), p.sec.income.map(x => acLine(x, pm)), line(t('total'), p.income, 'sub', pp && pp.income),
      hd(t('costOfRevenue')), p.sec.cost.map(x => acLine(x, pm)), line(t('total'), p.cost, 'sub', pp && pp.cost),
      line(t('grossProfit'), p.gross, 'total', pp && pp.gross),
      hd(t('opExpenses')), p.sec.expense.map(x => acLine(x, pm)), p.sec.depr.map(x => acLine(x, pm)), line(t('total'), p.expense + p.depr, 'sub', pp && pp.expense + pp.depr),
      line(t('operatingProfit'), p.operating, 'sub', pp && pp.operating),
      hd(t('otherIncome')), p.sec.other.map(x => acLine(x, pm)), line(t('total'), p.other, 'sub', pp && pp.other),
      line(t('netProfit'), p.net, 'total', pp && pp.net)));
    rows = () => [[t('pnlAcc'), fdate(rS.from) + ' – ' + fdate(rS.to)], ...Object.values(p.sec).flat().map(x => [x.a.code, G.accName(x.a), x.v]), ['', t('grossProfit'), p.gross], ['', t('netProfit'), p.net]];
  } else if (rS.tab === 'cf') {
    const c = G.cashFlow(rS.from, rS.to), k = c.cat;
    content = h('table', { class: 'kv report' }, h('tbody', null, line(t('cashOpen'), c.open, 'sub'),
      hd(t('cfOperating')), line(t('cf_customers'), k.customers), line(t('cf_suppliers'), k.suppliers), line(t('cf_investors'), k.investors), line(t('cf_expenses'), k.expenses), line(t('cf_taxes'), k.taxes),
      line(t('cf_otherOp'), k.otherOp), k.unclassified ? line(t('cf_unclassified'), k.unclassified, 'warn') : null, line(t('total'), c.operating, 'sub'),
      hd(t('cfInvesting')), line(t('cf_assets'), k.investing), hd(t('cfFinancing')), line(t('cf_loans'), k.loans), line(t('cf_equity'), k.equity), line(t('total'), c.financing, 'sub'),
      k.internal || k.fx ? line(t('cf_fx'), k.internal + k.fx) : null,
      line(t('cashClose'), c.close, 'total')));
    rows = () => [[t('cashflowSt')], [t('cashOpen'), c.open], ...Object.entries(k).map(([a, v]) => [t('cf_' + a), v]), [t('cashClose'), c.close]];
  } else if (rS.tab === 'exec') {
    const x = G.executive(rS.from, rS.to);
    const kpi = (l, v) => h('div', { class: 'kpi' }, h('span', null, l), h('strong', null, v));
    content = h('div', null, h('h3', null, t('performance')), h('div', { class: 'kpis' }, kpi(t('revenue'), M(x.revenue)), kpi(t('grossProfit'), M(x.gross)), kpi(t('netProfit'), M(x.net)),
      kpi(t('grossMargin'), pct(x.grossMargin)), kpi(t('netMargin'), pct(x.netMargin)), kpi(t('roi'), pct(x.roi))),
    h('h3', null, t('position')), h('div', { class: 'kpis' }, kpi(t('debtorDays'), x.debtorDays.toFixed(0)), kpi(t('creditorDays'), x.creditorDays.toFixed(0)), kpi(t('currentRatio'), x.currentRatio.toFixed(2)),
      kpi(t('kpi_receivables'), M(x.recv)), kpi(t('payables'), M(x.pay))),
    h('h3', null, t('cash')), h('div', { class: 'kpis' }, kpi(t('cashOpen'), M(x.cashOpen)), kpi(t('received'), M(x.received)), kpi(t('paid'), M(x.paid)), kpi(t('cashClose'), M(x.cashClose))));
    rows = () => Object.entries(x).map(([a, v]) => [a, v]);
  } else if (rS.tab === 'tb') {
    const list = G.trialBalance(rS.from, rS.to);
    const cols = [{ label: t('code'), get: r => r.a.code, sort: r => r.a.code }, { label: t('account'), get: r => G.accName(r.a) },
      { label: t('initialBal'), num: 1, get: r => M(r.open), sort: r => r.open }, { label: t('debit'), num: 1, get: r => M(r.dr), sort: r => r.dr }, { label: t('credit'), num: 1, get: r => M(r.cr), sort: r => r.cr },
      { label: t('endBal'), num: 1, get: r => h('strong', null, M(r.end)), sort: r => r.end }];
    content = table(cols, list, { onRow: r => { rS.tab = 'gl'; rS.acc = r.a.id; rerender(); }, foot: [t('total'), '', M(sum(list, r => r.open)), M(sum(list, r => r.dr)), M(sum(list, r => r.cr)), M(sum(list, r => r.end))] });
    rows = () => [[t('code'), t('account'), t('initialBal'), t('debit'), t('credit'), t('endBal')], ...list.map(r => [r.a.code, G.accName(r.a), r.open, r.dr, r.cr, r.end])];
  } else if (rS.tab === 'gl') {
    const acc = rS.acc || (G.allAccounts()[0] || {}).id;
    const L = G.ledger(acc, rS.from, rS.to);
    content = h('div', null, h('div', { class: 'row no-print' }, sel(accOpts(), acc, v => { rS.acc = v; rerender(); })),
      h('h3', null, G.accLabel(acc)),
      table([{ label: t('date'), get: r => fdate(r.date), nosort: 1 }, { label: t('journal'), get: r => r.e ? r.e.j : '', nosort: 1 }, { label: t('reference'), get: r => r.e ? r.e.ref || '' : t('initialBal'), nosort: 1 },
        { label: t('partner'), get: r => G.partnerName(r.p), nosort: 1 }, { label: t('label'), get: r => r.lb || '', nosort: 1 },
        { label: t('debit'), num: 1, get: r => r.dr ? M(r.dr) : '', nosort: 1 }, { label: t('credit'), num: 1, get: r => r.cr ? M(r.cr) : '', nosort: 1 },
        { label: t('amountCur'), num: 1, get: r => r.cur && r.cur !== BASE && r.ac ? money(r.ac, r.cur) : '', nosort: 1 },
        { label: t('balance'), num: 1, get: r => M(r.bal), nosort: 1 }], [{ date: rS.from, dr: 0, cr: 0, bal: L.open }, ...L.rows], { onRow: r => r.e && entryView(r.e),
        foot: [t('total'), '', '', '', '', M(sum(L.rows, r => r.dr)), M(sum(L.rows, r => r.cr)), '', M(L.end)] }));
    rows = () => [[G.accLabel(acc)], [t('date'), t('journal'), t('reference'), t('partner'), t('label'), t('debit'), t('credit'), t('balance')], ['', '', t('initialBal'), '', '', '', '', L.open],
      ...L.rows.map(r => [r.date, r.e.j, r.e.ref || '', G.partnerName(r.p), r.lb || '', r.dr, r.cr, r.bal])];
  } else if (rS.tab === 'partner') {
    const list = G.partnerLedger(rS.pk, rS.from, rS.to);
    content = h('div', null, h('div', { class: 'row no-print' }, sel([['cu', t('nav_customers')], ['su', t('nav_suppliers')], ['iv', t('nav_investors')], ['ln', t('nav_loans')]], rS.pk, v => { rS.pk = v; rerender(); })),
      table([{ label: t('partner'), get: r => G.partnerName(r.p) }, { label: t('initialBal'), num: 1, get: r => M(r.open), sort: r => r.open }, { label: t('debit'), num: 1, get: r => M(r.dr), sort: r => r.dr },
        { label: t('credit'), num: 1, get: r => M(r.cr), sort: r => r.cr }, { label: t('endBal'), num: 1, get: r => h('strong', null, M(r.end)), sort: r => r.end }], list,
      { onRow: r => modal(G.partnerName(r.p), [table([{ label: t('date'), get: x => fdate(x.date), nosort: 1 }, { label: t('journal'), get: x => x.e.j, nosort: 1 }, { label: t('reference'), get: x => x.e.ref || '', nosort: 1 },
        { label: t('debit'), num: 1, get: x => x.dr ? M(x.dr) : '', nosort: 1 }, { label: t('credit'), num: 1, get: x => x.cr ? M(x.cr) : '', nosort: 1 }, { label: t('balance'), num: 1, get: x => M(x.bal), nosort: 1 }], r.rows, { onRow: x => entryView(x.e) })], { wide: 1 }),
      search: true, foot: [t('total'), M(sum(list, r => r.open)), M(sum(list, r => r.dr)), M(sum(list, r => r.cr)), M(sum(list, r => r.end))] }));
    rows = () => [[t('partner'), t('initialBal'), t('debit'), t('credit'), t('endBal')], ...list.map(r => [G.partnerName(r.p), r.open, r.dr, r.cr, r.end])];
  } else if (rS.tab === 'ar' || rS.tab === 'ap') {
    const list = rS.tab === 'ar' ? C.aging(rS.to) : C.agingPayable(rS.to), who = r => (r.cu || r.su).name, ks = ['current', 'd30', 'd60', 'd90', 'd90p', 'total'];
    content = table([{ label: t('partner'), get: who }, ...ks.map(k => ({ label: t(k === 'total' ? 'total' : 'b_' + (k === 'current' ? 'current' : k.slice(1))), num: 1, get: r => M(r[k]), sort: r => r[k] }))], list,
      { onRow: r => modal(who(r), [table([{ label: t('reference'), get: d => d.ref || '', nosort: 1 }, { label: t('dueDate'), get: d => fdate(d.due), nosort: 1 }, { label: t('daysLate'), num: 1, get: d => String(d.late), nosort: 1 },
        { label: t('residual'), num: 1, get: d => M(d.left), nosort: 1 }], r.docs)], { wide: 1 }), foot: [t('total'), ...ks.map(k => M(sum(list, r => r[k])))] });
    rows = () => [[t('partner'), ...ks], ...list.map(r => [who(r), ...ks.map(k => r[k])])];
  } else if (rS.tab === 'tax') {
    const x = G.taxReport(rS.from, rS.to);
    content = h('div', null, table([{ label: t('tax'), get: r => r.tax.name, nosort: 1 }, { label: t('scope'), get: r => t('sc_' + r.scope), nosort: 1 }, { label: t('netBase'), num: 1, get: r => M(r.base), nosort: 1 },
      { label: t('taxAmount'), num: 1, get: r => M(r.amount), nosort: 1 }], x.rows),
    h('table', { class: 'kv report' }, h('tbody', null, line(t('vatOutBal'), x.vatOut), line(t('vatInBal'), x.vatIn), line(t('vatCarryBal'), x.carry), line(t('vatNet'), x.vatOut - x.vatIn - x.carry, 'total'), line(t('taxPayBal'), x.taxPay))),
    h('p', null, h('a', { href: '#closing', onclick: () => { cState.tab = 'tax'; } }, t('taxReturn') + ' →')));
    rows = () => [[t('tax'), t('scope'), t('netBase'), t('taxAmount')], ...x.rows.map(r => [r.tax.name, r.scope, r.base, r.amount])];
  } else {
    const list = G.analyticReport(rS.from, rS.to);
    const nameOf = k => { const [p, id] = k.split(':'); return p === 'car' ? '🚗 ' + ((byId('cars', id) || {}).plate || id) : '◈ ' + ((byId('analytic', id) || {}).name || id); };
    content = table([{ label: t('analytic'), get: r => nameOf(r.key) }, { label: t('revenue'), num: 1, get: r => M(r.income), sort: r => r.income }, { label: t('costs'), num: 1, get: r => M(r.cost), sort: r => r.cost },
      { label: t('net'), num: 1, get: r => h('strong', { class: r.net < 0 ? 'neg' : '' }, M(r.net)), sort: r => r.net }, { label: t('margin'), num: 1, get: r => r.income ? pct(r.net / r.income) : '—', sort: r => r.income ? r.net / r.income : 0 }], list,
    { foot: [t('total'), M(sum(list, r => r.income)), M(sum(list, r => r.cost)), M(sum(list, r => r.net)), ''] });
    rows = () => [[t('analytic'), t('revenue'), t('costs'), t('net')], ...list.map(r => [nameOf(r.key), r.income, r.cost, r.net])];
  }
  const single = ['bs', 'ar', 'ap'].includes(rS.tab);
  const title = tabs.find(x => x[0] === rS.tab)[1];
  return h('div', { class: 'stack' },
    toolbar(h('h1', null, t('nav_ledger')), h('span', { class: 'grow' }), xlsxBtn(rS.tab, rows), printBtn()),
    tabsBar(tabs, rS.tab, v => { rS.tab = v; rerender(); }),
    card(null, h('div', { class: 'row no-print' }, period(rS, rerender, single),
      ['bs', 'pl'].includes(rS.tab) ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: rS.cmp, onchange: e => { rS.cmp = e.target.checked; rerender(); } }), ' ' + t('comparison')) : null),
    h('div', { class: 'print-area' }, head(title, single ? t('asOf') + ' ' + fdate(rS.to) : fdate(rS.from) + ' – ' + fdate(rS.to)), content)));
}

// =====================================================================
// Closing: lock dates, tax return, exchange revaluation, year end, audit trail, inalterability
// =====================================================================
const cState = { tab: 'lock', from: '', to: '', fx: '', fy: '' };
export function closing() {
  const tabs = [['lock', t('lockDates')], ['tax', t('taxReturn')], ['fx', t('fxReval')], ['year', t('yearEnd')], ['audit', t('auditTrail')], ['hash', t('inalterability')]];
  const s = db.settings;
  let content;
  if (cState.tab === 'lock') {
    content = h('div', null, h('p', { class: 'muted' }, t('lockHelp')),
      form([{ k: 'lockSales', label: t('lockSales'), type: 'date' }, { k: 'lockPurch', label: t('lockPurch'), type: 'date' }, { k: 'lockTax', label: t('lockTax'), type: 'date' },
        { k: 'lockAll', label: t('lockAll'), type: 'date' }, { k: 'hardLock', label: t('hardLock'), type: 'date', help: t('hardLockHelp') }], s, v => {
        if (s.hardLock && (!v.hardLock || v.hardLock < s.hardLock)) { toast(t('hardLockNoUndo'), true); return; }
        if (v.hardLock && v.hardLock !== s.hardLock && !confirm(t('hardLockConfirm', { date: fdate(v.hardLock) }))) return;
        const before = Object.assign({}, s); Object.assign(s, v); logAudit('settings', 'settings', before, s); save(); toast(t('saved')); rerender();
      }));
  } else if (cState.tab === 'tax') {
    if (!cState.from) { const d = new Date(); d.setUTCDate(0); cState.to = d.toISOString().slice(0, 10); cState.from = cState.to.slice(0, 8) + '01'; }
    const x = G.taxReport(cState.from, cState.to), cl = G.taxClosingLines(cState.to);
    const done = db.entries.find(e => e.kind === 'taxclose' && e.date === cState.to && e.state === 'posted');
    content = h('div', null, h('div', { class: 'row' }, period(cState, rerender)),
      table([{ label: t('tax'), get: r => r.tax.name, nosort: 1 }, { label: t('scope'), get: r => t('sc_' + r.scope), nosort: 1 }, { label: t('netBase'), num: 1, get: r => M(r.base), nosort: 1 }, { label: t('taxAmount'), num: 1, get: r => M(r.amount), nosort: 1 }], x.rows),
      h('h3', null, t('closingEntry')),
      table([{ label: t('account'), get: l => G.accLabel(l.acc), nosort: 1 }, { label: t('debit'), num: 1, get: l => l.dr ? M(l.dr) : '', nosort: 1 }, { label: t('credit'), num: 1, get: l => l.cr ? M(l.cr) : '', nosort: 1 }], cl.lines),
      h('p', null, cl.net >= 0 ? t('vatToPay') : t('vatCarried'), ': ', h('strong', null, M(Math.abs(cl.net)))),
      done ? h('p', null, badge(t('taxReturnDone'), 'ok'), ' ', done.no) :
        h('button', { class: 'primary', disabled: !cl.lines.length, onclick: () => {
          if (!confirm(t('taxCloseConfirm', { date: fdate(cState.to) }))) return;
          upsert('entries', { date: cState.to, j: 'MISC', state: 'posted', cur: BASE, rate: 1, kind: 'taxclose', ref: t('taxReturn') + ' ' + fdate(cState.from) + ' – ' + fdate(cState.to), no: nextEntryNo(cState.to), lines: cl.lines.map(l => Object.assign({ lb: t('taxReturn') }, l)) });
          const before = Object.assign({}, s); s.lockTax = cState.to; logAudit('settings', 'settings', before, s); save(); toast(t('saved')); rerender();
        } }, '✔ ' + t('postTaxClose')));
  } else if (cState.tab === 'fx') {
    if (!cState.fx) cState.fx = today();
    const list = G.unrealized(cState.fx), tot = sum(list, r => r.diff);
    content = h('div', null, h('p', { class: 'muted' }, t('fxHelp')), h('label', null, t('asOf') + ' ', h('input', { type: 'date', value: cState.fx, onchange: e => { cState.fx = e.target.value; rerender(); } })),
      table([{ label: t('account'), get: r => G.accLabel(r.a) }, { label: t('partner'), get: r => G.partnerName(r.p) }, { label: t('balanceCur'), num: 1, get: r => money(r.ac, r.cur) },
        { label: t('bookUSD'), num: 1, get: r => M(r.book) }, { label: t('rate'), num: 1, get: r => num(r.rate) }, { label: t('revalued'), num: 1, get: r => M(r.now) },
        { label: t('difference'), num: 1, get: r => h('span', { class: r.diff < 0 ? 'neg' : 'pos' }, M(r.diff)), sort: r => r.diff }], list, { foot: [t('total'), '', '', '', '', '', M(tot)] }),
      list.length ? h('button', { class: 'primary', onclick: () => {
        const lines = list.map(r => ({ acc: r.a, p: r.p, dr: r.diff > 0 ? +r.diff.toFixed(2) : '', cr: r.diff < 0 ? +(-r.diff).toFixed(2) : '', lb: t('fxReval') + ' ' + r.cur }));
        const d = r2(sum(lines, l => n(l.dr) - n(l.cr))); lines.push(d > 0 ? { acc: C.roleAcc('fxGain'), cr: d, lb: t('fxReval') } : { acc: C.roleAcc('fxLoss'), dr: -d, lb: t('fxReval') });
        const e = upsert('entries', { date: cState.fx, j: 'EXCH', state: 'posted', cur: BASE, rate: 1, kind: 'fxadj', ref: t('fxReval') + ' ' + fdate(cState.fx), no: nextEntryNo(cState.fx), lines });
        upsert('entries', reversal(e, C.addDays(cState.fx, 1)));
        toast(t('saved')); rerender();
      } }, '✔ ' + t('postAdjustment')) : null);
  } else if (cState.tab === 'year') {
    const fyNow = C.fiscalYear(today()), prev = C.fiscalYear(C.addDays(fyNow[0], -1));
    if (!cState.fy) cState.fy = prev[1] >= db.settings.startDate ? prev[1] : fyNow[1];
    const [fyFrom, fyTo] = C.fiscalYear(cState.fy), p = G.profitLoss(fyFrom, fyTo);
    const done = db.entries.find(e => e.kind === 'yearclose' && e.date === fyTo && e.state === 'posted');
    const susp = (G.balances(null, fyTo).get(C.roleAcc('suspense')) || { end: 0 }).end;
    const chk = (ok, l) => h('li', null, ok ? '✅ ' : '⚠️ ', l);
    content = h('div', null, h('label', null, t('fiscalYear') + ' ', sel([...new Set([fyNow[1], prev[1], C.fiscalYear(db.settings.startDate)[1]])].map(d => [d, fdate(C.fiscalYear(d)[0]) + ' – ' + fdate(d)]), cState.fy, v => { cState.fy = v; rerender(); })),
      h('h3', null, t('checklist')), h('ul', { class: 'checklist' },
        chk(!db.moves.some(m => m.kind === 'unassigned' && m.date <= fyTo), t('chkUnmatched')), chk(!db.moves.some(m => !m.reconciled && m.date <= fyTo && (byId('accounts', m.accountId) || {}).type === 'bank'), t('chkReconciled')),
        chk(!db.invoices.some(i => i.state === 'draft' && i.date <= fyTo), t('chkDraftInv')), chk(!db.entries.some(e => e.state === 'draft' && e.date <= fyTo), t('chkDraftEntries')),
        chk(Math.abs(susp) < 0.01, t('chkSuspense')), chk(db.entries.some(e => e.kind === 'taxclose' && e.date >= C.addDays(fyTo, -31) && e.date <= fyTo), t('chkTax'))),
      h('table', { class: 'kv report' }, h('tbody', null, h('tr', { class: 'total' }, h('th', null, t('netProfit') + ' ' + fdate(fyFrom) + ' – ' + fdate(fyTo)), h('td', { class: 'num' }, M(p.net))))),
      done ? h('p', null, badge(t('yearClosed'), 'ok'), ' ', done.no) : h('button', { class: 'primary', onclick: () => {
        if (!confirm(t('yearCloseConfirm', { date: fdate(fyTo) }))) return;
        const v = +p.net.toFixed(2);
        upsert('entries', { date: fyTo, j: 'MISC', state: 'posted', cur: BASE, rate: 1, kind: 'yearclose', ref: t('yearEnd') + ' ' + fyTo.slice(0, 4), no: nextEntryNo(fyTo),
          lines: [{ acc: C.roleAcc('cye'), dr: v > 0 ? v : '', cr: v < 0 ? -v : '', lb: t('yearEnd') }, { acc: C.roleAcc('retained'), dr: v < 0 ? -v : '', cr: v > 0 ? v : '', lb: t('yearEnd') }] });
        const before = Object.assign({}, s); if (!s.lockAll || s.lockAll < fyTo) s.lockAll = fyTo; logAudit('settings', 'settings', before, s); save(); toast(t('saved')); rerender();
      } }, '✔ ' + t('postYearClose')));
  } else if (cState.tab === 'audit') {
    const list = db.audit.slice().reverse().slice(0, 1500);
    const short = v => { const s = typeof v === 'object' ? JSON.stringify(v) : String(v ?? ''); return s.length > 40 ? s.slice(0, 40) + '…' : s; };
    content = table([{ label: t('dateTime'), get: a => a.at.slice(0, 16).replace('T', ' '), sort: a => a.at }, { label: t('user'), get: a => h('span', { dir: 'ltr' }, a.user) },
      { label: t('document'), get: a => t('src_' + a.coll) + ' · ' + (a.label || '') }, { label: t('action'), get: a => badge(t('aa_' + a.act), a.act === 'delete' ? 'bad' : a.act === 'create' ? 'ok' : 'info') },
      { label: t('changes'), get: a => Object.entries(a.ch || {}).filter(([k]) => k !== '_').slice(0, 4).map(([k, [o, nv]]) => k + ': ' + short(o) + ' → ' + short(nv)).join(' | ') }], list, { search: true });
  } else {
    const seals = s.seals || [];
    const upto = s.hardLock || s.lockAll;
    const out = h('div');
    content = h('div', null, h('p', { class: 'muted' }, t('hashHelp')),
      h('div', { class: 'row' }, h('button', { class: 'primary', disabled: !upto, onclick: async () => {
        const r = await G.chainHash(upto); s.seals = [...seals, { upto, at: new Date().toISOString(), hash: r.hash, count: r.count }]; save(); toast(t('saved')); rerender();
      } }, '🔒 ' + t('sealUpTo') + ' ' + (upto ? fdate(upto) : '—')),
      h('button', { disabled: !seals.length, onclick: async () => {
        const res = []; for (const x of seals) { const r = await G.chainHash(x.upto); res.push({ x, ok: r.hash === x.hash && r.count === x.count }); }
        out.replaceChildren(...res.map(r => h('p', null, r.ok ? badge('✓ ' + t('intact'), 'ok') : badge('✕ ' + t('altered'), 'bad'), ' ', fdate(r.x.upto), ' · ', r.x.count + ' ' + t('entriesWord'))));
      } }, t('verify'))), out,
      table([{ label: t('upTo'), get: x => fdate(x.upto) }, { label: t('dateTime'), get: x => x.at.slice(0, 16).replace('T', ' ') }, { label: t('entriesWord'), num: 1, get: x => String(x.count) },
        { label: 'SHA-256', get: x => h('code', { dir: 'ltr' }, x.hash.slice(0, 24) + '…') }], seals));
  }
  return h('div', { class: 'stack' }, toolbar(h('h1', null, t('nav_closing'))), tabsBar(tabs, cState.tab, v => { cState.tab = v; rerender(); }), card(null, content));
}
