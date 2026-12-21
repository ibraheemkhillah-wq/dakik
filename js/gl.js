// General ledger. Every document of the app (contracts, invoices, bills, payments, cars, assets,
// loans, manual entries) is turned into a balanced double-entry journal entry, the way Odoo does it.
// All amounts are in US dollars; lines in another currency keep the currency amount too (cur, ac).
import { db, today, BASE, rateOn } from './store.js';
import { getLang } from './i18n.js';
import * as C from './calc.js';
import { ACC_TYPES, GROUPS } from './coa.js';

const n = v => Number(v) || 0;
const div = (a, r) => r ? a / r : 0;
const R = role => C.roleAcc(role);
const LI = () => ({ ar: 0, tr: 1, en: 2 }[getLang()] || 0);
export const r2 = v => Math.round(v * 100) / 100;

// ------------------------------------------------------------ accounts & journals
const MONEY = { cash: ['100', 'asset_cash'], employee: ['100', 'asset_cash'], bank: ['102', 'asset_cash'], card: ['309', 'liability_credit_card'] };
export function moneyAccounts() {
  return C.memo('gl:money', () => {
    const seq = {};
    return db.accounts.map(a => {
      const [pre, type] = MONEY[a.type] || MONEY.cash;
      seq[pre] = (seq[pre] || 0) + 1;
      return { id: 'm:' + a.id, code: a.glCode || pre + '.' + String(seq[pre]).padStart(2, '0'), name: a.name, type, money: a, reconcile: false };
    });
  });
}
export function allAccounts() {
  return C.memo('gl:all', () => [...db.coa, ...moneyAccounts()].sort((a, b) => a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
}
export const acct = id => id && id.startsWith('m:') ? moneyAccounts().find(x => x.id === id) : C.accOf(id);
export const accName = a => a ? (a.names ? a.names[LI()] : a.name) : '';
export const accLabel = id => { const a = acct(id); return a ? a.code + ' ' + accName(a) : '?'; };
export const groupName = code => (GROUPS[String(code)[0]] || ['', '', ''])[LI()];
export const sideOf = a => (ACC_TYPES[a && a.type] || {}).side;
export const isPL = a => sideOf(a) === 'pl';
export const isIncome = a => !!(ACC_TYPES[a && a.type] || {}).inc;

export function partnerName(p) {
  if (!p) return '';
  const [k, id] = p.split(':');
  const coll = { cu: 'customers', su: 'suppliers', iv: 'investors', ln: 'loans' }[k];
  const x = coll && C.get(coll, id);
  return x ? (x.name || '') : '';
}

export function moneyJournal(accountId) {
  return C.memo('gl:jcodes', () => {
    const m = new Map(), seq = {};
    for (const a of db.accounts) { const p = { cash: 'CSH', employee: 'CSH', bank: 'BNK', card: 'CC' }[a.type] || 'BNK'; seq[p] = (seq[p] || 0) + 1; m.set(a.id, a.jcode || p + seq[p]); }
    return m;
  }).get(accountId) || 'BNK';
}
export function journals() {
  return [
    { code: 'SAL', type: 'sale', names: ['المبيعات', 'Satışlar', 'Sales'] },
    { code: 'PUR', type: 'purchase', names: ['المشتريات', 'Alışlar', 'Purchases'] },
    ...db.accounts.map(a => ({ code: moneyJournal(a.id), type: a.type === 'bank' ? 'bank' : a.type === 'card' ? 'card' : 'cash', name: a.name, accountId: a.id })),
    { code: 'CHQ', type: 'general', names: ['الشيكات والسندات', 'Çek ve senetler', 'Cheques & notes'] },
    { code: 'MISC', type: 'general', names: ['قيود متنوعة', 'Muhtelif', 'Miscellaneous'] },
    { code: 'DEF', type: 'general', names: ['التأجيلات', 'Tahakkuklar', 'Deferrals'] },
    { code: 'AST', type: 'general', names: ['الأصول والإهلاك', 'Varlıklar ve amortisman', 'Assets & depreciation'] },
    { code: 'LOAN', type: 'general', names: ['القروض', 'Krediler', 'Loans'] },
    { code: 'EXCH', type: 'general', names: ['فروق الصرف', 'Kur farkları', 'Exchange differences'] },
    { code: 'OPEN', type: 'general', names: ['الأرصدة الافتتاحية', 'Açılış', 'Opening balances'] },
  ];
}
export const journalName = code => { const j = journals().find(x => x.code === code); return j ? (j.names ? j.names[LI()] : j.name) : code; };
const jType = code => (journals().find(x => x.code === code) || {}).type || 'general';

// ------------------------------------------------------------ entry builders
// v: signed dollars (+ debit, − credit)
const L = (a, v, o) => Object.assign({ a, dr: v > 0 ? v : 0, cr: v < 0 ? -v : 0 }, o);
const E = (id, date, j, ref, src, doc, lines, extra) => Object.assign({ id, date, j, jt: jType(j), ref, src, doc, lines: lines.filter(l => l.a && (l.dr || l.cr || l.tx)) }, extra);

// Tax lines of a split (document currency, rate r, sign sg). The line holding the tax also holds the base (tb) for the tax report.
function taxLines(scope, tax, s, r, sg, o = {}) {
  if (!tax) return [];
  const tag = { tx: tax.id, tg: scope, tb: sg * div(s.base, r) };
  if (tax.kind === 'stopaj') {
    const w = sg * div(s.wh, r);
    return [scope === 'sale' ? L(R('prepaidTax'), w, Object.assign({}, o, tag, { tt: w })) : L(R('taxPay'), -w, Object.assign({}, o, tag, { tt: w }))];
  }
  const full = sg * div(s.tax, r), wh = sg * div(s.wh, r);
  if (scope === 'sale') return [L(R('vatOut'), -(full - wh), Object.assign({}, o, tag, { tt: full }))];
  const out = [L(R('vatIn'), full, Object.assign({}, o, tag, { tt: full }))];
  if (wh) out.push(L(R('taxPay'), -wh, o));
  return out;
}
const expAcc = cat => R('exp_' + cat) || R('exp_other');
const investorOf = carId => { const c = C.get('cars', carId); return c && c.investorId && n(c.share) ? c : null; };
// Investors' share of revenue (v = net revenue in dollars) and the part of a cost charged to them.
function shareLines(carId, v) {
  const c = investorOf(carId); if (!c || !v) return [];
  const s = v * n(c.share) / 100;
  return [L(R('invShare'), s, { car: carId }), L(R('investor'), -s, { car: carId, p: 'iv:' + c.investorId })];
}
function chargeLines(carId, cat, v) {
  const c = C.get('cars', carId); const k = C.investorPortion({ category: cat }, c); if (!k || !v) return [];
  return [L(R('investor'), v * k, { car: carId, p: 'iv:' + c.investorId }), L(R('invShare'), -v * k, { car: carId })];
}

function genOpening() {
  const d = db.settings.startDate || today(), lines = [];
  for (const a of db.accounts) if (n(a.opening)) {
    const v = div(n(a.opening), rateOn(a.cur, d));
    lines.push(L('m:' + a.id, v, { cur: a.cur, ac: n(a.opening) }));
  }
  for (const c of db.customers) if (n(c.opening)) lines.push(L(R('receivable'), n(c.opening), { p: 'cu:' + c.id }));
  for (const s of db.suppliers) if (n(s.opening)) lines.push(L(R('payable'), -n(s.opening), { p: 'su:' + s.id }));
  for (const i of db.investors) if (n(i.opening)) lines.push(L(R('investor'), -n(i.opening), { p: 'iv:' + i.id }));
  if (!lines.length) return [];
  const t = lines.reduce((s, l) => s + l.dr - l.cr, 0);
  lines.push(L(R('opening'), -t));
  return [E('open', d, 'OPEN', 'OPEN', 'settings', 'settings', lines)];
}

function genContract(k) {
  const r = C.rateOf(k), cu = 'cu:' + k.customerId, tax = C.taxOf(k.taxId), out = [];
  const part = (s, date, role, sfx, deferred) => {
    const net = div(s.base, r);
    const lines = [L(R('receivable'), div(s.gross, r), { p: cu, cur: k.cur, ac: s.gross }),
      L(deferred ? R('deferredRev') : R(role), -net, { car: k.carId }), ...taxLines('sale', tax, s, r, 1, { car: k.carId })];
    if (!deferred) lines.push(...shareLines(k.carId, net));
    out.push(E('k:' + k.id + sfx, date, 'SAL', k.no, 'contracts', k.id, lines, { p: cu }));
  };
  const rs = C.rentSplit(k), def = C.deferring(k);
  part(rs, k.date, 'rent', '', def);
  if (def) C.monthSlices(k.date, C.addDays(k.end, -1), div(rs.base, r)).forEach((s, i) =>
    out.push(E('k:' + k.id + ':d' + i, s.date, 'DEF', k.no, 'contracts', k.id, [L(R('deferredRev'), s.v, { car: k.carId }), L(R('rent'), -s.v, { car: k.carId }), ...shareLines(k.carId, s.v)])));
  if (C.extrasSum(k)) part(C.extrasSplit(k), k.closeDate || k.end || k.date, 'extras', ':x', false);
  return out;
}

function genBill(b) {
  const r = C.rateOf(b), s = C.billSplit(b), tax = C.taxOf(b.taxId), net = div(s.base, r), car = b.carId || '';
  const deferred = b.deferStart && b.deferEnd;
  const lines = [b.supplierId ? L(R('payable'), -div(s.gross, r), { p: 'su:' + b.supplierId, cur: b.cur, ac: -s.gross }) : L(R('directPay'), -div(s.gross, r), { cur: b.cur, ac: -s.gross }),
    L(deferred ? R('prepaid') : expAcc(b.category), net, { car }), ...taxLines('purchase', tax, s, r, 1, { car })];
  if (!deferred && car) lines.push(...chargeLines(car, b.category, net));
  const out = [E('b:' + b.id, b.date, 'PUR', b.ref || b.note || '', 'bills', b.id, lines, { p: b.supplierId ? 'su:' + b.supplierId : '' })];
  if (deferred) C.monthSlices(b.deferStart, b.deferEnd, net).forEach((x, i) =>
    out.push(E('b:' + b.id + ':d' + i, x.date, 'DEF', b.ref || b.note || '', 'bills', b.id, [L(expAcc(b.category), x.v, { car }), L(R('prepaid'), -x.v, { car }), ...(car ? chargeLines(car, b.category, x.v) : [])])));
  return out;
}

function genInvoice(i) {
  if (i.state !== 'posted') return [];
  const book = C.bookLines(i); if (!book.length) return [];
  const r = C.rateOf(i), sg = C.invSign(i), sale = C.isSale(i), t = C.invTotals(i, book), p = (sale ? 'cu:' : 'su:') + i.partnerId;
  const lines = [sale ? L(R('receivable'), sg * div(t.gross, r), { p, cur: i.cur, ac: sg * t.gross }) : L(R('payable'), -sg * div(t.gross, r), { p, cur: i.cur, ac: -sg * t.gross })];
  for (const l of book) {
    const s = C.lineSplit(l), v = sg * div(s.base, r), a = C.accOf(l.acc), o = { car: l.car || '', an: l.an || '', lb: l.desc || '' };
    lines.push(L(l.acc, sale ? -v : v, o), ...taxLines(sale ? 'sale' : 'purchase', C.taxOf(l.tax), s, r, sg, o));
    if (l.car && a) {
      if (sale && isIncome(a)) lines.push(...shareLines(l.car, v));
      if (!sale && /^expense/.test(a.type) && a.role !== 'depr' && a.role !== 'invShare') lines.push(...chargeLines(l.car, l.cat || (a.role && a.role.startsWith('exp_') ? a.role.slice(4) : 'other'), v));
    }
  }
  return [E('i:' + i.id, i.date, sale ? 'SAL' : 'PUR', i.no || '', 'invoices', i.id, lines, { p })];
}

function counterpart(m) {
  switch (m.kind) {
    case 'receipt': return [R('receivable'), m.partyId ? 'cu:' + m.partyId : ''];
    case 'supplier': return [R('payable'), m.partyId ? 'su:' + m.partyId : ''];
    case 'expense': return [m.billId ? R('directPay') : (m.glAccount || R('exp_other')), ''];
    case 'investor': return [R('investor'), m.partyId ? 'iv:' + m.partyId : ''];
    case 'transfer': return [R('transfer'), ''];
    case 'capital': return [m.glAccount || R('capital'), ''];
    case 'loan': return [m.dir === 'in' ? R('loanLong') : R('loanShort'), 'ln:' + m.partyId];
    case 'unassigned': return [R('suspense'), ''];
    default: return [m.glAccount || (m.dir === 'in' ? R('otherIncome') : R('otherExpense')), ''];
  }
}
function genMove(m) {
  const cur = C.moneyCur(m), sg = m.dir === 'in' ? 1 : -1, vM = C.baseOf(m), doc = C.linkedDoc(m);
  const settle = doc ? C.settleBase(m) : vM, [acc, p] = counterpart(m);
  const lines = [L('m:' + m.accountId, sg * vM, { cur, ac: sg * n(m.amount), lb: m.note || '' }),
    L(acc, -sg * settle, { p, car: m.carId || '', cur: doc ? (doc.cur || BASE) : cur, ac: -sg * n(m.amount), lb: m.note || '' })];
  const diff = sg * (settle - vM);
  if (Math.abs(diff) > 1e-9) lines.push(L(diff > 0 ? R('fxLoss') : R('fxGain'), diff, { lb: 'FX' }));
  return [E('m:' + m.id, m.date, moneyJournal(m.accountId), m.note || '', 'moves', m.id, lines, { p })];
}

function assetEntries(prefix, id, src, a, acc, fund, saleAcc, sale, ref, car) {
  if (!a.start || a.cost <= 0) return [];
  const o = { car: car || '' };
  const out = [E(prefix + id, a.start, 'AST', ref, src, id, [L(acc, a.cost, o), L(fund || R('capital'), -a.cost)])];
  C.deprSchedule(a).forEach((x, i) => out.push(E(prefix + id + ':' + i, x.date, 'AST', ref, src, id, [L(R('depr'), x.v, o), L(R('accDepr'), -x.v, o)])));
  if (sale) {
    const cum = C.deprSchedule(a).reduce((s, x) => s + (x.date <= sale.date ? x.v : 0), 0), gain = sale.value - (a.cost - cum);
    out.push(E(prefix + id + ':sale', sale.date, 'AST', ref, src, id, [L(saleAcc || R('otherRec'), sale.value), L(R('accDepr'), cum, o), L(acc, -a.cost, o),
      L(gain >= 0 ? R('otherIncome') : R('otherExpense'), -gain, o)]));
  }
  return out;
}
function genCar(c) {
  const sale = c.saleDate && n(c.salePrice) ? { date: c.saleDate, value: C.saleValue(c) } : null;
  return assetEntries('c:', c.id, 'cars', C.carAsset(c), R('vehicles'), c.fundAcc, c.saleAcc, sale, c.plate, c.id);
}
function genAsset(a) {
  const sale = a.disposeDate ? { date: a.disposeDate, value: C.assetSaleValue(a) } : null;
  return assetEntries('s:', a.id, 'assets', C.assetAsset(a), a.acc || R('equipment'), a.fundAcc, a.saleAcc, sale, a.name, a.car);
}

function genLoan(l) {
  const r = C.loanRate(l), p = 'ln:' + l.id, sch = C.loanSchedule(l), out = [];
  const reclass = (date, i) => {
    const lim = C.addDays(date, 365), v = div(sch.filter(x => x.date > date && x.date <= lim).reduce((s, x) => s + n(x.principal), 0), r);
    const next = sch.find(x => x.date > date);
    if (!v) return;
    out.push(E('l:' + l.id + ':r' + i, date, 'LOAN', l.name, 'loans', l.id, [L(R('loanLong'), v, { p }), L(R('loanShort'), -v, { p })]));
    if (next) out.push(E('l:' + l.id + ':v' + i, next.date, 'LOAN', l.name, 'loans', l.id, [L(R('loanShort'), v, { p }), L(R('loanLong'), -v, { p })]));
  };
  if (l.date) reclass(l.date, 's');
  sch.forEach((x, i) => {
    const pr = div(n(x.principal), r), int = div(n(x.interest), r);
    out.push(E('l:' + l.id + ':' + i, x.date, 'LOAN', l.name, 'loans', l.id, [L(R('loanLong'), pr, { p }), L(R('interest'), int), L(R('loanShort'), -(pr + int), { p })]));
    reclass(x.date, i);
  });
  return out;
}

function genEntry(e) {
  if (e.state !== 'posted') return [];
  const r = C.rateOf(e), cur = e.cur || BASE;
  return [E('e:' + e.id, e.date, e.j || 'MISC', e.no || e.ref || '', 'entries', e.id,
    (e.lines || []).map(l => L(l.acc, div(n(l.dr) - n(l.cr), r), { p: l.p || '', car: l.car || '', an: l.an || '', lb: l.lb || '',
      // Vouchers (Muhasebe Fişi) are kept in TL; a line may carry its own currency amount (fc / fdr / fcr).
      cur: l.fc || cur, ac: l.fc ? n(l.fdr) - n(l.fcr) : n(l.dr) - n(l.cr) })), { kind: e.kind || '' })];
}

// Cheques and notes: the events that move the paper between accounts (collect / pay are money moves).
function genCheck(c) {
  const v = C.chequeBase(c), cur = c.cur || BASE, o = { cur, lb: (c.form === 'senet' ? 'Senet ' : 'Çek ') + (c.no || '') };
  const party = c.partyId ? (c.type === 'out' ? 'su:' : 'cu:') + c.partyId : '';
  const out = [];
  C.chequeEvents(c).forEach((e, i) => {
    const hold = R(C.chequeHold(c, i - 1)), now = R(C.chequeHold(c, i));
    const x = (lines) => out.push(E('q:' + c.id + ':' + i, e.date, 'CHQ', c.no || '', 'checks', c.id, lines, { p: party }));
    const P = (acc, sg, p) => L(acc, sg * v, Object.assign({ p, ac: sg * n(c.amount) }, o));
    switch (e.act) {
      case 'receive': x([P(now, 1), P(party ? R('receivable') : R('suspense'), -1, party)]); break;
      case 'deposit': x([P(now, 1), P(hold, -1)]); break;
      case 'endorse': x([P(R('payable'), 1, 'su:' + e.to), P(hold, -1)]); break;
      case 'bounce': case 'ret': x([P(party ? R('receivable') : R('suspense'), 1, party), P(hold, -1)]); break;
      case 'issue': x([P(party ? R('payable') : R('suspense'), 1, party), P(now, -1)]); break;
      case 'cancel': x([P(hold, 1), P(party ? R('payable') : R('suspense'), -1, party)]); break;
    }
  });
  return out;
}

const GEN = { checks: genCheck, contracts: genContract, bills: genBill, invoices: genInvoice, moves: genMove, cars: genCar, assets: genAsset, loans: genLoan, entries: genEntry };
export const docEntries = (coll, rec) => rec && GEN[coll] ? GEN[coll](rec) : [];

// Every journal entry, oldest first.
export function entries() {
  return C.memo('gl:entries', () => {
    const out = genOpening();
    for (const coll of Object.keys(GEN)) for (const r of db[coll]) out.push(...GEN[coll](r));
    return out.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1);
  });
}
export function items() {
  return C.memo('gl:items', () => entries().flatMap(e => e.lines.map(l => Object.assign({ e, date: e.date }, l))));
}
export const entryBalance = e => e.lines.reduce((s, l) => s + l.dr - l.cr, 0);

// ------------------------------------------------------------ reports
// Balances per account: opening (before `from`; for P&L accounts only since the start of that fiscal year), movements, closing.
export function balances(from, to) {
  return C.memo('gl:bal:' + from + to, () => {
    const fy = from ? C.fiscalYear(from)[0] : null, m = new Map();
    for (const it of items()) {
      if (to && it.date > to) continue;
      let b = m.get(it.a); if (!b) { b = { open: 0, dr: 0, cr: 0 }; m.set(it.a, b); }
      if (from && it.date < from) { if (!isPL(acct(it.a)) || it.date >= fy) b.open += it.dr - it.cr; }
      else { b.dr += it.dr; b.cr += it.cr; }
    }
    for (const b of m.values()) b.end = b.open + b.dr - b.cr;
    return m;
  });
}
export function trialBalance(from, to) {
  const m = balances(from, to);
  return allAccounts().filter(a => m.has(a.id)).map(a => Object.assign({ a }, m.get(a.id)))
    .filter(r => Math.abs(r.open) > 0.004 || r.dr > 0.004 || r.cr > 0.004);
}
export function ledger(accId, from, to, partner) {
  let open = 0; const rows = [];
  const fy = from ? C.fiscalYear(from)[0] : null, pl = isPL(acct(accId));
  for (const it of items()) {
    if (it.a !== accId || (partner && it.p !== partner) || (to && it.date > to)) continue;
    if (from && it.date < from) { if (!pl || it.date >= fy) open += it.dr - it.cr; continue; }
    rows.push(it);
  }
  let b = open; for (const r of rows) { b += r.dr - r.cr; r.bal = b; }
  return { open, rows, end: b };
}
const PKIND = { cu: 'receivable', su: 'payable', iv: 'investor', ln: null };
export function partnerLedger(kind, from, to) {
  const accs = kind === 'ln' ? [R('loanLong'), R('loanShort')] : kind === 'su' ? [R('payable'), R('directPay')] : [R(PKIND[kind])];
  const m = new Map();
  for (const it of items()) {
    if (!it.p || !it.p.startsWith(kind + ':') || !accs.includes(it.a) || (to && it.date > to)) continue;
    let r = m.get(it.p); if (!r) { r = { p: it.p, open: 0, dr: 0, cr: 0, rows: [] }; m.set(it.p, r); }
    if (from && it.date < from) r.open += it.dr - it.cr; else { r.dr += it.dr; r.cr += it.cr; r.rows.push(it); }
  }
  const out = [...m.values()]; for (const r of out) { r.end = r.open + r.dr - r.cr; let b = r.open; for (const x of r.rows) x.bal = (b += x.dr - x.cr); }
  return out.filter(r => Math.abs(r.end) > 0.004 || r.dr > 0.004 || r.cr > 0.004);
}

// Profit and loss by account sections, Odoo layout.
export function profitLoss(from, to) {
  const m = balances(from, to), sec = { income: [], cost: [], other: [], expense: [], depr: [] };
  for (const a of allAccounts()) {
    const b = m.get(a.id); if (!b || !isPL(a)) continue;
    const v = isIncome(a) ? b.cr - b.dr : b.dr - b.cr; if (Math.abs(v) < 0.005) continue;
    const k = a.type === 'income' ? 'income' : a.type === 'income_other' ? 'other' : a.type === 'expense_direct_cost' ? 'cost' : a.type === 'expense_depreciation' ? 'depr' : 'expense';
    sec[k].push({ a, v });
  }
  const t = k => sec[k].reduce((s, x) => s + x.v, 0);
  const r = { sec, income: t('income'), cost: t('cost'), other: t('other'), expense: t('expense'), depr: t('depr') };
  r.gross = r.income - r.cost; r.operating = r.gross - r.expense - r.depr; r.net = r.operating + r.other;
  return r;
}
// Net profit of the income and expense accounts between two dates (no fiscal-year reset).
function plNet(from, to) {
  let s = 0;
  for (const it of items()) if ((!from || it.date >= from) && it.date <= to) { const a = acct(it.a); if (isPL(a)) s += it.cr - it.dr; }
  return s;
}

export function balanceSheet(date) {
  const m = balances(null, date), S = { ac: [], an: [], lc: [], ln: [], eq: [] };
  for (const a of allAccounts()) {
    const b = m.get(a.id); if (!b) continue;
    const side = sideOf(a), cur = (ACC_TYPES[a.type] || {}).cur;
    if (Math.abs(b.end) < 1e-9) continue;
    if (side === 'asset') S[cur ? 'ac' : 'an'].push({ a, v: b.end });
    else if (side === 'liab') S[cur ? 'lc' : 'ln'].push({ a, v: -b.end });
    else if (side === 'equity' && a.type !== 'equity_unaffected') S.eq.push({ a, v: -b.end });
  }
  const fy = C.fiscalYear(date)[0];
  let alloc = 0, allocPrev = 0;        // undistributed profit accounts (590) take the closing entries
  for (const a of db.coa.filter(a => a.type === 'equity_unaffected')) for (const it of items()) if (it.a === a.id && it.date <= date) { alloc += it.cr - it.dr; if (it.date < fy) allocPrev += it.cr - it.dr; }
  const cye = plNet(fy, date) + (alloc - allocPrev), prev = plNet(null, C.addDays(fy, -1)) + allocPrev;
  const t = k => S[k].reduce((s, x) => s + x.v, 0);
  const r = { S, cye, prev, ac: t('ac'), an: t('an'), lc: t('lc'), ln: t('ln'), eq: t('eq') + cye + prev };
  r.assets = r.ac + r.an; r.liab = r.lc + r.ln; r.diff = r.assets - r.liab - r.eq;
  for (const k in S) S[k] = S[k].filter(x => Math.abs(x.v) >= 0.005);      // hide rounding dust (totals keep it)
  return r;
}

// Cash flow statement (direct method) from the entries that touch cash and bank accounts.
export function cashFlow(from, to) {
  const isMoney = a => a.startsWith('m:');
  const cashAt = d => { let s = 0; for (const it of items()) if (isMoney(it.a) && it.date <= d) s += it.dr - it.cr; return s; };
  let open = cashAt(C.addDays(from, -1)); const close = cashAt(to);
  const cat = { customers: 0, suppliers: 0, investors: 0, expenses: 0, taxes: 0, otherOp: 0, investing: 0, loans: 0, equity: 0, internal: 0, fx: 0, unclassified: 0 };
  for (const e of entries()) {
    if (e.date < from || e.date > to) continue;
    const cash = e.lines.filter(l => isMoney(l.a)).reduce((s, l) => s + l.dr - l.cr, 0);
    if (Math.abs(cash) < 1e-9) continue;
    if (e.j === 'OPEN') { open += cash; continue; }
    const other = e.lines.find(l => !isMoney(l.a) && l.a !== R('fxGain') && l.a !== R('fxLoss'));
    const a = other ? acct(other.a) : null, role = a && a.role, type = a && a.type;
    let k = 'otherOp';
    if (!a) k = e.kind === 'fxadj' ? 'fx' : 'internal';
    else if (e.kind === 'fxadj') k = 'fx';
    else if (role === 'transfer') k = 'internal';
    else if (role === 'suspense') k = 'unclassified';
    else if (role === 'receivable' || isIncome(a)) k = 'customers';
    else if (role === 'payable' || role === 'directPay') k = 'suppliers';
    else if (role === 'investor' || role === 'invShare') k = 'investors';
    else if (['taxPay', 'vatIn', 'vatOut', 'vatCarry', 'prepaidTax'].includes(role)) k = 'taxes';
    else if (type === 'asset_fixed' || type === 'asset_non_current' || role === 'otherRec') k = 'investing';
    else if (role === 'loanShort' || role === 'loanLong') k = 'loans';
    else if (type === 'equity') k = 'equity';
    else if (/^expense/.test(type)) k = 'expenses';
    cat[k] += cash;
  }
  const operating = cat.customers + cat.suppliers + cat.investors + cat.expenses + cat.taxes + cat.otherOp + cat.unclassified;
  return { open, close, cat, operating, investing: cat.investing, financing: cat.loans + cat.equity, internal: cat.internal + cat.fx };
}

// Executive summary (Odoo): performance and position indicators.
export function executive(from, to) {
  const pl = profitLoss(from, to), bs = balanceSheet(to), cf = cashFlow(from, to);
  const span = Math.max(1, C.days(from, to) + 1);
  const bal = role => { const b = balances(null, to).get(R(role)); return b ? b.end : 0; };
  const revenue = pl.income, purchases = pl.cost + pl.expense;
  const recv = bal('receivable'), pay = -(bal('payable') + bal('directPay'));
  let received = 0, paid = 0;
  for (const it of items()) if (it.a.startsWith('m:') && it.date >= from && it.date <= to && it.e.lines.every(l => l.a.startsWith('m:') || acct(l.a).role !== 'transfer')) { received += it.dr; paid += it.cr; }
  return {
    revenue, cost: pl.cost, gross: pl.gross, net: pl.net,
    grossMargin: revenue ? pl.gross / revenue : 0, netMargin: revenue ? pl.net / revenue : 0,
    roi: bs.assets ? pl.net / bs.assets * 365 / span : 0,
    debtorDays: revenue ? recv / revenue * span : 0, creditorDays: purchases ? pay / purchases * span : 0,
    currentRatio: bs.lc ? bs.ac / bs.lc : 0, cashOpen: cf.open, cashClose: cf.close, received, paid,
    recv, pay, assets: bs.assets, liab: bs.liab, equity: bs.eq,
  };
}

// Tax report: base and tax per tax, sales and purchases.
export function taxReport(from, to) {
  const m = new Map();
  for (const it of items()) {
    if (!it.tx || it.date < from || it.date > to || (it.e.kind === 'taxclose')) continue;
    let r = m.get(it.tx); if (!r) { r = { tax: C.taxOf(it.tx) || { id: it.tx, name: it.tx }, scope: it.tg, base: 0, amount: 0 }; m.set(it.tx, r); }
    r.base += it.tb || 0; r.amount += it.tt || 0;
  }
  const rows = [...m.values()].sort((a, b) => (a.scope + a.tax.name < b.scope + b.tax.name ? -1 : 1));
  const bal = role => { const b = balances(null, to).get(R(role)); return b ? b.end : 0; };
  return { rows, vatOut: -bal('vatOut'), vatIn: bal('vatIn'), carry: bal('vatCarry'), taxPay: -bal('taxPay') };
}
// Closing entry of a tax return: clears output and input VAT into "taxes payable" or "VAT carried forward".
export function taxClosingLines(to) {
  const t = taxReport(to, to), lines = [];
  if (t.vatOut) lines.push({ acc: R('vatOut'), dr: r2(t.vatOut), cr: 0 });
  if (t.vatIn) lines.push({ acc: R('vatIn'), dr: 0, cr: r2(t.vatIn) });
  if (t.carry) lines.push({ acc: R('vatCarry'), dr: 0, cr: r2(t.carry) });
  const net = r2(r2(t.vatOut) - r2(t.vatIn) - r2(t.carry));
  if (net > 0) lines.push({ acc: R('taxPay'), dr: 0, cr: net }); else if (net < 0) lines.push({ acc: R('vatCarry'), dr: -net, cr: 0 });
  return { lines, net };
}

// Unrealised exchange differences: foreign-currency balances of cash, bank, customer and supplier
// accounts revalued at the rate of `date`. Partners are revalued only when all their items are in one currency.
export function unrealized(date) {
  const types = new Set(['asset_cash', 'liability_credit_card', 'asset_receivable', 'liability_payable']);
  const g = new Map(), partnerCurs = new Map();
  for (const it of items()) {
    if (it.date > date) continue;
    const a = acct(it.a); if (!a || !types.has(a.type)) continue;
    if (it.p) { const s = partnerCurs.get(it.a + it.p) || new Set(); s.add(it.cur || BASE); partnerCurs.set(it.a + it.p, s); }
    if (!it.cur || it.cur === BASE) continue;
    const k = it.a + '|' + (it.p || '') + '|' + it.cur;
    let r = g.get(k); if (!r) { r = { a: it.a, p: it.p || '', cur: it.cur, ac: 0, book: 0 }; g.set(k, r); }
    r.ac += n(it.ac); r.book += it.dr - it.cr;
  }
  const rows = [];
  for (const r of g.values()) {
    if (r.p && partnerCurs.get(r.a + r.p).size > 1) continue;
    const rate = rateOn(r.cur, date); if (!rate) continue;
    r.rate = rate; r.now = r.ac / rate; r.diff = r.now - r.book;
    if (Math.abs(r.diff) >= 0.01) rows.push(r);
  }
  return rows.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
}

// Analytic accounting: income and costs per car (fleet plan) and per custom analytic account.
export function analyticReport(from, to) {
  const m = new Map();
  for (const it of items()) {
    if (it.date < from || it.date > to) continue;
    const a = acct(it.a); if (!isPL(a)) continue;
    for (const key of [it.car ? 'car:' + it.car : '', it.an ? 'an:' + it.an : ''].filter(Boolean)) {
      let r = m.get(key); if (!r) { r = { key, income: 0, cost: 0 }; m.set(key, r); }
      if (isIncome(a)) r.income += it.cr - it.dr; else r.cost += it.dr - it.cr;
    }
  }
  return [...m.values()].map(r => Object.assign(r, { net: r.income - r.cost }));
}

// Budget vs actual (achieved) and theoretical amount for the time elapsed.
export function budgetReport(b, asOf = today()) {
  const span = Math.max(1, C.days(b.from, b.to) + 1), el = Math.min(span, Math.max(0, C.days(b.from, asOf < b.to ? asOf : b.to) + 1));
  return (b.lines || []).map(l => {
    const a = acct(l.acc); let actual = 0;
    for (const it of items()) if (it.a === l.acc && it.date >= b.from && it.date <= b.to && (!l.car || it.car === l.car)) actual += isIncome(a) || sideOf(a) === 'liab' || sideOf(a) === 'equity' ? it.cr - it.dr : it.dr - it.cr;
    const theo = n(l.amount) * el / span;
    return { l, a, budget: n(l.amount), actual, theo, pct: n(l.amount) ? actual / n(l.amount) : 0 };
  });
}

// ------------------------------------------------------------ lock dates & inalterability
const maxD = (...d) => d.filter(Boolean).sort().pop() || '';
export function lockDates() {
  const s = db.settings, all = maxD(s.lockAll, s.hardLock);
  return { all, sales: maxD(all, s.lockSales), purchase: maxD(all, s.lockPurch), tax: s.lockTax || '' };
}
// Refuse a change that would alter an entry inside a locked period. Returns a message or ''.
export function checkLock(coll, rec, old) {
  if (!GEN[coll]) return '';
  const L = lockDates();
  if (!L.all && !L.sales && !L.purchase && !L.tax) return '';
  const limit = e => e.jt === 'sale' ? L.sales : e.jt === 'purchase' ? L.purchase : L.all;
  const locked = e => (limit(e) && e.date <= limit(e)) || (L.tax && e.date <= L.tax && e.lines.some(l => l.tx));
  const fp = r => JSON.stringify(docEntries(coll, r).filter(locked).map(e => [e.id, e.date, e.lines.map(l => [l.a, r2(l.dr), r2(l.cr), l.p || ''])]).sort());
  let before, after;
  try { before = fp(old); after = fp(rec); } catch (e) { return ''; }
  if (before === after) return '';
  return maxD(L.all, L.sales, L.purchase, L.tax);
}

async function sha(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
// Hash chain over every entry up to a date (Odoo's data inalterability check).
export async function chainHash(upto) {
  let h = '', count = 0;
  for (const e of entries()) {
    if (e.date > upto) continue;
    h = await sha(h + '|' + e.id + '|' + e.date + '|' + e.j + '|' + e.lines.map(l => l.a + ':' + r2(l.dr).toFixed(2) + ':' + r2(l.cr).toFixed(2) + ':' + (l.p || '')).join(','));
    count++;
  }
  return { hash: h, count };
}
