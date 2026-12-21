// Financial calculations. The company currency is the US dollar: every document is
// valued in dollars at its own rate (amount / rate). Other currencies are shown by
// converting each dollar value at the rate of its own date.
import { db, rateOn, today, EXTRAS, BASE, ver, prefs } from './store.js';

const n = v => Number(v) || 0;
export const rateOf = (doc, date) => n(doc.rate) || rateOn(doc.cur || BASE, date || doc.date);
const div = (a, r) => r ? a / r : 0;
export const baseOf = doc => div(n(doc.amount), rateOf(doc));

// Results derived from the data are cached until the data changes.
let memoVer = -1, memoMap = new Map();
export function memo(key, f) {
  if (memoVer !== ver) { memoVer = ver; memoMap = new Map(); }
  if (!memoMap.has(key)) memoMap.set(key, f());
  return memoMap.get(key);
}
const index = coll => memo('idx:' + coll, () => new Map(db[coll].map(x => [x.id, x])));
export const get = (coll, id) => id ? index(coll).get(id) : undefined;

// Convert a dollar value dated `date` into the display currency.
export function conv(v, date, display) {
  if (!display || display === BASE) return v;
  // prefs.atToday: show every amount at today's rate instead of the rate of its own day
  return v * (rateOn(display, prefs.atToday ? today() : (date || today())) || 0);
}

// ---------- dates ----------
export const days = (a, b) => Math.max(0, (new Date(b) - new Date(a)) / 864e5);
export function addDays(d, k) { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + k); return x.toISOString().slice(0, 10); }
export function monthEnd(d) { const x = new Date(d.slice(0, 7) + '-01T00:00:00Z'); x.setUTCMonth(x.getUTCMonth() + 1); x.setUTCDate(0); return x.toISOString().slice(0, 10); }
// Same day k months later, kept inside the month (31.08 → 30.09 → 31.10 …).
export function addMonths(d, k) {
  const [y, m, dd] = d.split('-').map(Number);
  const x = new Date(Date.UTC(y, m - 1 + k, 1)), last = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate();
  x.setUTCDate(Math.min(dd, last)); return x.toISOString().slice(0, 10);
}
function addYears(d, y) { const x = new Date(d); x.setFullYear(x.getFullYear() + y); return x.toISOString().slice(0, 10); }
const inRange = (d, from, to) => (!from || d >= from) && (!to || d <= to);
// Fiscal year containing `d` (settings.fyEnd = 'MM-DD', default 12-31) → [first day, last day].
export function fiscalYear(d) {
  const end = db.settings.fyEnd || '12-31';
  let y = +d.slice(0, 4); if (d.slice(5) > end) y++;
  const last = y + '-' + end;
  return [addDays(addYears(last, -1), 1), last];
}

// ---------- chart of accounts & taxes ----------
export const accOf = id => get('coa', id);
export const roleAcc = role => memo('role:' + role, () => (db.coa.find(a => a.role === role) || {}).id || '');
export const taxOf = id => get('taxes', id) || null;
export const moneyCur = m => (get('accounts', m.accountId) || {}).cur || BASE;

// Split an amount (document currency) by a tax.
// base: revenue/cost · tax: VAT on the base · wh: part kept back by the other side (tevkifat, stopaj) · gross: what the partner pays/is paid.
export function taxSplit(amount, tax) {
  const a = n(amount);
  if (!tax) return { base: a, tax: 0, wh: 0, gross: a };
  const r = n(tax.rate) / 100;
  if (tax.kind === 'stopaj') { const w = a * r; return { base: a, tax: 0, wh: w, gross: a - w }; }
  const base = tax.include ? a / (1 + r) : a, tx = base * r, wh = tx * n(tax.tevk);
  return { base, tax: tx, wh, gross: base + tx - wh };
}

// ---------- payment terms ----------
export function termOf(id) { return id ? get('terms', id) : null; }
// Instalments [{due, amt}] of a document total under its payment terms.
export function dueLines(date, total, termId, fallback) {
  const term = termOf(termId);
  if (!term || !term.lines || !term.lines.length) return [{ due: fallback || date, amt: total }];
  let left = total; const out = [];
  term.lines.forEach((l, i) => {
    const amt = i === term.lines.length - 1 ? left : total * n(l.pct) / 100; left -= amt;
    let d = addDays(date, n(l.days)); if (l.eom) d = monthEnd(d);
    out.push({ due: d, amt });
  });
  return out;
}

// Spread `total` over the days start..end (inclusive) by calendar month; each slice is dated at the month end (or `end`).
export function monthSlices(start, end, total) {
  if (!start || !end || end < start) return [{ date: start, v: total }];
  const all = days(start, end) + 1; const out = []; let s = start;
  while (s <= end) { const me = monthEnd(s); const e = me < end ? me : end; out.push({ date: e, v: total * (days(s, e) + 1) / all }); s = addDays(e, 1); }
  return out;
}

// ---------- contracts ----------
export const extrasSum = k => EXTRAS.reduce((s, x) => s + n(k.extras && k.extras[x]), 0);
export const rentSplit = k => taxSplit(k.amount, taxOf(k.taxId));
export const extrasSplit = k => taxSplit(extrasSum(k), taxOf(k.taxId));
export const contractTotal = k => rentSplit(k).gross + (extrasSum(k) ? extrasSplit(k).gross : 0);   // owed by the customer, contract currency
export const contractBase = k => div(contractTotal(k), rateOf(k));
export const contractDue = k => k.end || k.date;
export const deferring = k => !!db.settings.deferRevenue && !!k.end && k.end > k.date && k.end.slice(0, 7) !== k.date.slice(0, 7);

// ---------- invoices (customer invoices, credit notes, vendor bills, refunds) ----------
export const invSign = i => i.type === 'out_refund' || i.type === 'in_refund' ? -1 : 1;
export const isSale = i => (i.type || '').startsWith('out');
export const lineAmount = l => n(l.qty === '' || l.qty === undefined ? 1 : l.qty) * n(l.price) * (1 - n(l.disc) / 100);
export const lineSplit = l => taxSplit(lineAmount(l), taxOf(l.tax));
export function invTotals(i, lines = i.lines) {
  const t = { base: 0, tax: 0, wh: 0, gross: 0 };
  for (const l of lines || []) { const s = lineSplit(l); for (const k in t) t[k] += s[k]; }
  return t;
}
// A sales-invoice line tied to a rental contract is the fiscal document of revenue the contract already books:
// it is printed and sent, but posts nothing again. Only the other lines are booked.
export const linkedLine = (i, l) => !!(l.contract && isSale(i) && db.contracts.some(k => k.id === l.contract));
export const bookLines = i => (i.lines || []).filter(l => !linkedLine(i, l));
export const invBase = i => div(invTotals(i, bookLines(i)).gross, rateOf(i)) * invSign(i);      // signed, dollars (booked part)
export const posted = () => memo('posted', () => db.invoices.filter(i => i.state === 'posted'));
const accKind = a => a ? (a.type || '') : '';
const catOfAcc = a => a && a.role && a.role.startsWith('exp_') ? a.role.slice(4) : 'other';

// ---------- bills ----------
export const billSplit = b => taxSplit(b.amount, taxOf(b.taxId));
export const billGross = b => billSplit(b).gross;                  // owed to the supplier, bill currency
export const billBase = b => div(billGross(b), rateOf(b));
export const billNet = b => div(billSplit(b).base, rateOf(b));      // the cost

// Revenue lines (net of tax): the rental on the start date (or spread over the rental days when
// deferred revenue is on), the after-return extras on the close date, and posted invoice lines.
export function revenueItems() {
  return memo('rev', () => {
    const out = [];
    for (const k of db.contracts) {
      const r = rateOf(k), net = rentSplit(k).base;
      if (deferring(k)) for (const s of monthSlices(k.date, addDays(k.end, -1), net)) out.push({ date: s.date, carId: k.carId, kind: 'rent', v: div(s.v, r), k, def: 1 });
      else out.push({ date: k.date, carId: k.carId, kind: 'rent', v: div(net, r), k });
      const ex = extrasSum(k);
      if (ex) out.push({ date: k.closeDate || k.end || k.date, carId: k.carId, kind: 'extras', v: div(extrasSplit(k).base, r), k, ex: 1 });
    }
    for (const i of posted()) if (isSale(i)) {
      const r = rateOf(i), sg = invSign(i);
      (i.lines || []).forEach((l, li) => {
        const a = accOf(l.acc); if (!a || !/^income/.test(accKind(a)) || linkedLine(i, l)) return;
        out.push({ date: i.date, carId: l.car || '', kind: a.role === 'rent' ? 'rent' : a.role === 'extras' ? 'extras' : 'other', v: sg * div(lineSplit(l).base, r), inv: i, li });
      });
    }
    return out;
  });
}

// Cost lines (net of recoverable tax): bills (spread when they cover a period) and posted vendor-bill lines.
export function costItems() {
  return memo('cost', () => {
    const out = [];
    for (const b of db.bills) {
      const v = billNet(b);
      if (b.deferStart && b.deferEnd) for (const s of monthSlices(b.deferStart, b.deferEnd, v)) out.push({ date: s.date, carId: b.carId || '', cat: b.category, v: s.v, b, def: 1 });
      else out.push({ date: b.date, carId: b.carId || '', cat: b.category, v, b });
    }
    for (const i of posted()) if (!isSale(i)) {
      const r = rateOf(i), sg = invSign(i);
      (i.lines || []).forEach((l, li) => {
        const a = accOf(l.acc); if (!a || !/^expense/.test(accKind(a)) || a.role === 'depr' || a.role === 'invShare') return;
        out.push({ date: i.date, carId: l.car || '', cat: l.cat || catOfAcc(a), v: sg * div(lineSplit(l).base, r), inv: i, li });
      });
    }
    return out;
  });
}

// ---------- assets & depreciation ----------
const carRate = c => n(c.rate) || rateOn(c.cur || BASE, c.purchaseDate);
export const carCost = c => div(n(c.purchasePrice), carRate(c));
export const carSalvage = c => div(n(c.salvage), carRate(c));
export const carAsset = c => ({ start: c.purchaseDate, cost: carCost(c), salvage: carSalvage(c), years: n(c.lifeYears), method: c.deprMethod || 'linear', factor: n(c.deprFactor) || 40, end: c.saleDate || '' });
export const assetRate = a => n(a.rate) || rateOn(a.cur || BASE, a.date);
export const assetAsset = a => ({ start: a.date, cost: div(n(a.cost), assetRate(a)), salvage: div(n(a.salvage), assetRate(a)), years: n(a.years), method: a.method || 'linear', factor: n(a.factor) || 40, end: a.disposeDate || '' });

// Depreciation board: one line per month, dated at the month end (or the disposal date).
// linear = equal amounts per day · degressive = remaining value × yearly rate · degressive_linear = the larger of the two.
export function deprSchedule(a) {
  if (!a.start || !a.years || a.cost <= 0) return [];
  return memo('dep:' + JSON.stringify(a), () => {
    const lifeEnd = addYears(a.start, a.years), stop = a.end && a.end < lifeEnd ? a.end : lifeEnd;
    const depreciable = Math.max(0, a.cost - a.salvage), perDay = depreciable / (a.years * 365);
    const out = []; let prev = a.start, cum = 0;
    while (prev < stop) {
      let d = monthEnd(prev); if (d === prev) d = monthEnd(addDays(prev, 1));
      if (d > stop) d = stop;
      const dd = days(prev, d), lin = perDay * dd;
      let v = lin;
      if (a.method !== 'linear') {
        const dec = (a.cost - cum) * (a.factor / 100) * dd / 365;
        v = a.method === 'degressive_linear' ? Math.max(dec, lin) : dec;
      }
      if (d === lifeEnd || cum + v > depreciable) v = depreciable - cum;    // the last line brings the value to the salvage value
      v = Math.max(0, v); cum += v;
      if (v > 0.000001) out.push({ date: d, v, cum, book: a.cost - cum });
      prev = d;
    }
    return out;
  });
}
const deprSum = (a, from, to) => deprSchedule(a).reduce((s, x) => s + (inRange(x.date, from, to) ? x.v : 0), 0);
// Depreciation booked between two dates (dollars).
export function deprBetween(c, from, to) { return deprSum(carAsset(c), from, to); }
export const bookValue = (c, date) => carCost(c) - deprSum(carAsset(c), null, date);
export const saleValue = c => div(n(c.salePrice), n(c.saleRate) || rateOn(c.saleCur || c.cur || BASE, c.saleDate));
export const saleGain = c => (c.saleDate && n(c.salePrice)) ? saleValue(c) - bookValue(c, c.saleDate) : 0;
export const assetBook = (a, date) => assetAsset(a).cost - deprSum(assetAsset(a), null, date);
export const assetSaleValue = a => div(n(a.disposeAmount), n(a.disposeRate) || rateOn(a.disposeCur || a.cur || BASE, a.disposeDate));
export const assetGain = a => a.disposeDate ? assetSaleValue(a) - assetBook(a, a.disposeDate) : 0;
export const assetDepr = (a, from, to) => deprSum(assetAsset(a), from, to);

// ---------- loans ----------
// Amortisation schedule in the loan currency: [{date, principal, interest}].
export function loanSchedule(l) {
  if (l.lines && l.lines.length) return l.lines;
  const P = n(l.amount), N = Math.max(1, n(l.months)), r = n(l.interest) / 100 / 12;
  const pay = r ? P * r / (1 - Math.pow(1 + r, -N)) : P / N;
  const out = []; let left = P;
  const first = l.firstDate || addDays(l.date, 30);
  for (let i = 0; i < N; i++) {
    const int = left * r; let pr = pay - int; if (i === N - 1) pr = left;
    left -= pr; out.push({ date: addMonths(first, i), principal: +pr.toFixed(2), interest: +int.toFixed(2) });
  }
  return out;
}
export const loanRate = l => n(l.rate) || rateOn(l.cur || BASE, l.date);

// Portion of a cost charged to the car's investor (0..1), per the car's agreement.
export function investorPortion(bill, car) {
  if (!car || !car.investorId) return 0;
  const rule = bill.category === 'maintenance' ? car.ruleMaint : bill.category === 'insurance' ? car.ruleIns : car.ruleOther;
  if (rule === 'investor') return 1;
  if (rule === 'company') return 0;
  return n(car.share) / 100;
}

// Financial card of one car for a period; cv converts dollars to the display currency.
export function carCard(c, from, to, cv = v => v) {
  const r = { revenue: 0, maint: 0, op: 0, depr: 0, gain: 0 };
  for (const it of revenueItems()) if (it.carId === c.id && inRange(it.date, from, to)) r.revenue += cv(it.v, it.date);
  let invCosts = 0;
  for (const it of costItems()) if (it.carId === c.id && inRange(it.date, from, to)) {
    const v = cv(it.v, it.date);
    if (it.cat === 'maintenance') r.maint += v; else r.op += v;
    invCosts += v * investorPortion({ category: it.cat }, c);
  }
  const f = from || c.purchaseDate || '1900-01-01', tt = to || today();
  r.depr = cv(deprBetween(c, f, tt), tt);
  if (c.saleDate && inRange(c.saleDate, from, to)) r.gain = cv(saleGain(c), c.saleDate);
  r.cost = cv(carCost(c), c.purchaseDate);
  r.sale = c.saleDate ? cv(saleValue(c), c.saleDate) : 0;
  r.book = cv(bookValue(c, tt), tt);
  r.profit = r.revenue - r.maint - r.op - r.depr + r.gain;
  r.roi = r.cost ? r.profit / r.cost : 0;
  const sh = c.investorId ? n(c.share) / 100 : 0;
  r.investor = r.revenue * sh - invCosts;
  r.company = r.profit - r.investor;
  return r;
}

// ---------- investors ----------
export function investorLines(inv, from, to, cv = v => v) {
  const lines = [];
  for (const c of db.cars.filter(c => c.investorId === inv.id)) {
    const sh = n(c.share) / 100;
    let rev = 0, costs = 0;
    for (const it of revenueItems()) if (it.carId === c.id && inRange(it.date, from, to)) rev += cv(it.v, it.date);
    for (const it of costItems()) if (it.carId === c.id && inRange(it.date, from, to)) costs += cv(it.v, it.date) * investorPortion({ category: it.cat }, c);
    lines.push({ car: c, rev, share: rev * sh, costs, net: rev * sh - costs, invested: cv(carCost(c), c.purchaseDate) * sh });
  }
  return lines;
}
export function investorPayouts(inv, from, to, cv = v => v) {
  return db.moves.filter(m => m.kind === 'investor' && m.partyId === inv.id && inRange(m.date, from, to))
    .reduce((s, m) => s + cv(baseOf(m), m.date) * (m.dir === 'out' ? 1 : -1), 0);
}
export function investorBalance(inv, to) {
  return n(inv.opening) + investorLines(inv, null, to).reduce((s, l) => s + l.net, 0) - investorPayouts(inv, null, to) - partnerAdj('iv:' + inv.id, to);
}

// ---------- partners ----------
// Dollar value a payment settles on its partner balance: at the linked document's rate when paid
// in the document's currency (the difference is a realised exchange gain or loss).
export function linkedDoc(m) {
  if (m.checkId) return get('checks', m.checkId);
  if (m.contractId) return get('contracts', m.contractId);
  if (m.invoiceId) return get('invoices', m.invoiceId);
  if (m.billId) return get('bills', m.billId);
  if (m.kind === 'loan') return get('loans', m.partyId);
  return null;
}
export function settleBase(m) {
  const doc = linkedDoc(m);
  if (m.checkId && doc) return chequeBase(doc);   // a cheque is settled at the value it was booked at
  if (doc && (doc.cur || BASE) === moneyCur(m)) { const r = rateOf(doc); if (r) return div(n(m.amount), r); }
  return baseOf(m);
}
// Realised exchange difference of a payment (dollars, + = gain).
export const fxRealised = m => (baseOf(m) - settleBase(m)) * (m.dir === 'in' ? 1 : -1);

// Net effect of posted journal entries on a partner (debit − credit, dollars), e.g. write-offs.
export function partnerAdj(key, to, docId) {
  let s = 0;
  for (const l of chequeLines()) if (l.p === key && (!to || l.date <= to) && (!docId || l.docId === docId)) s += l.v;
  for (const e of db.entries) if (e.state === 'posted' && (!to || e.date <= to) && (!docId || e.docId === docId)) {
    const r = rateOf(e);
    for (const l of e.lines || []) if (l.p === key) s += div(n(l.dr) - n(l.cr), r);
  }
  return s;
}

// ---------- cheques and notes (çek / senet) ----------
// A cheque document keeps its own currency and rate; its life is the list of events in `log`.
// Received (type 'in'): receive → [deposit] → collect | endorse | bounce | return.
// Issued (type 'out'): issue → pay | cancel. Collect and pay are real money moves (m.checkId).
export const chequeBase = c => div(n(c.amount), rateOf(c));
export const chequeEvents = c => [{ date: c.date, act: c.type === 'out' ? 'issue' : 'receive' }, ...(c.log || [])];
export function chequeState(c) {
  const ev = chequeEvents(c), last = ev[ev.length - 1];
  const st = { receive: 'portfolio', issue: 'issued', deposit: 'deposited', collect: 'collected', endorse: 'endorsed', bounce: 'bounced', ret: 'returned', pay: 'paid', cancel: 'cancelled' }[last.act];
  const open = ['portfolio', 'deposited', 'issued'].includes(st);
  return { st, open, last, ev };
}
// Where the cheque sits in the books after each event (account role).
export function chequeHold(c, upto = Infinity) {
  let hold = c.type === 'out' ? (c.form === 'senet' ? 'noteOut' : 'chqOut') : (c.form === 'senet' ? 'noteIn' : 'chqIn');
  chequeEvents(c).forEach((e, i) => { if (i <= upto && e.act === 'deposit') hold = 'chqBank'; });
  return hold;
}
// Partner effects of the cheque events that are not money moves (dollars, debit − credit on the partner).
export function chequeLines() {
  return memo('chqLines', () => {
    const out = [];
    for (const c of db.checks) {
      if (!c.partyId) continue;
      const v = chequeBase(c), own = (c.type === 'out' ? 'su:' : 'cu:') + c.partyId;
      const add = (e, p, docId, sv) => out.push({ date: e.date, p, docId: docId || '', v: sv, act: e.act, form: c.form || 'cek', no: c.no || '', chq: c.id });
      for (const e of chequeEvents(c)) {
        if (e.act === 'receive' || e.act === 'cancel') add(e, own, c.docId, -v);
        else if (e.act === 'bounce' || e.act === 'ret' || e.act === 'issue') add(e, own, c.docId, v);
        else if (e.act === 'endorse' && e.to) add(e, 'su:' + e.to, e.docId, v);
      }
    }
    return out;
  });
}

const receiptsOf = cuId => db.moves.filter(m => m.kind === 'receipt' && m.partyId === cuId);
export function customerBalance(cu) {
  let b = n(cu.opening);
  for (const k of db.contracts) if (k.customerId === cu.id) b += contractBase(k);
  for (const i of posted()) if (isSale(i) && i.partnerId === cu.id) b += invBase(i);
  for (const m of receiptsOf(cu.id)) b -= settleBase(m) * (m.dir === 'in' ? 1 : -1);
  return b + partnerAdj('cu:' + cu.id);
}
const refundsFor = (key, id) => posted().filter(i => i[key] === id && invSign(i) < 0).reduce((s, i) => s - invBase(i), 0);
export function contractPaid(k) {
  return db.moves.filter(m => m.kind === 'receipt' && m.contractId === k.id).reduce((s, m) => s + settleBase(m) * (m.dir === 'in' ? 1 : -1), 0)
    + refundsFor('contractId', k.id) - partnerAdj('cu:' + k.customerId, null, k.id);
}
export function invoicePaid(i) {
  const sg = isSale(i) ? 1 : -1;
  return db.moves.filter(m => m.invoiceId === i.id).reduce((s, m) => s + settleBase(m) * (m.dir === 'in' ? sg : -sg), 0)
    - sg * partnerAdj((isSale(i) ? 'cu:' : 'su:') + i.partnerId, null, i.id);
}
export function billPaid(b) {
  return db.moves.filter(m => m.billId === b.id).reduce((s, m) => s + settleBase(m) * (m.dir === 'out' ? 1 : -1), 0)
    + refundsFor('billId', b.id) + partnerAdj('su:' + (b.supplierId || ''), null, b.id);
}
export function supplierBalance(s) {
  let b = n(s.opening);
  for (const x of db.bills) if (x.supplierId === s.id) b += billBase(x);
  for (const i of posted()) if (!isSale(i) && i.partnerId === s.id) b += invBase(i);
  for (const m of db.moves) if (m.kind === 'supplier' && m.partyId === s.id) b -= settleBase(m) * (m.dir === 'out' ? 1 : -1);
  return b - partnerAdj('su:' + s.id);
}
// The currency a customer usually rents in (for reminders written in their currency).
export function customerCurrency(cu) {
  const ks = db.contracts.filter(k => k.customerId === cu.id).sort((a, b) => a.date < b.date ? 1 : -1);
  return ks[0] ? ks[0].cur : BASE;
}

// Aging (dollars). Payments and credits are applied to the oldest instalments first.
function agingRow(docs, credit, asOf) {
  docs.sort((a, b) => a.due < b.due ? -1 : 1);
  let paid = credit;
  const b = { current: 0, d30: 0, d60: 0, d90: 0, d90p: 0, total: 0, oldest: 0, docs: [] };
  for (const d of docs) {
    const use = Math.min(Math.max(paid, 0), d.amt); paid -= use;
    const left = d.amt - use; if (left < 0.01) continue;
    const late = d.due <= asOf ? Math.floor(days(d.due, asOf)) : 0;
    const key = late <= 0 ? 'current' : late <= 30 ? 'd30' : late <= 60 ? 'd60' : late <= 90 ? 'd90' : 'd90p';
    b[key] += left; b.total += left; if (late > b.oldest) b.oldest = late;
    b.docs.push(Object.assign({ left, late }, d));
  }
  b.total -= Math.max(0, paid); // overpaid = credit
  return b;
}
export function aging(asOf = today()) {
  const rows = [];
  for (const cu of db.customers) {
    const docs = [];
    for (const k of db.contracts) if (k.customerId === cu.id) for (const d of dueLines(k.date, contractBase(k), k.termId, contractDue(k))) docs.push(Object.assign({ ref: k.no, k }, d));
    let credit = 0;
    for (const i of posted()) if (isSale(i) && i.partnerId === cu.id) {
      const v = invBase(i);
      if (v > 0) for (const d of dueLines(i.date, v, i.termId, i.due || i.date)) docs.push(Object.assign({ ref: i.no, inv: i }, d)); else credit -= v;
    }
    if (n(cu.opening)) docs.push({ due: db.settings.startDate, amt: n(cu.opening), ref: '—' });
    credit += receiptsOf(cu.id).reduce((s, m) => s + settleBase(m) * (m.dir === 'in' ? 1 : -1), 0);
    const adj = partnerAdj('cu:' + cu.id); if (adj > 0) docs.push({ due: today(), amt: adj, ref: '—' }); else credit -= adj;
    const b = agingRow(docs, credit, asOf);
    if (Math.abs(b.total) >= 0.01) rows.push({ cu, ...b });
  }
  return rows.sort((a, b) => b.total - a.total);
}
export function agingPayable(asOf = today()) {
  const rows = [];
  for (const su of db.suppliers) {
    const docs = []; let credit = 0;
    for (const x of db.bills) if (x.supplierId === su.id) for (const d of dueLines(x.date, billBase(x), x.termId, x.due || x.date)) docs.push(Object.assign({ ref: x.ref || x.note || '', b: x }, d));
    for (const i of posted()) if (!isSale(i) && i.partnerId === su.id) {
      const v = invBase(i);
      if (v > 0) for (const d of dueLines(i.date, v, i.termId, i.due || i.date)) docs.push(Object.assign({ ref: i.no, inv: i }, d)); else credit -= v;
    }
    if (n(su.opening)) docs.push({ due: db.settings.startDate, amt: n(su.opening), ref: '—' });
    credit += db.moves.filter(m => m.kind === 'supplier' && m.partyId === su.id).reduce((s, m) => s + settleBase(m) * (m.dir === 'out' ? 1 : -1), 0);
    const adj = -partnerAdj('su:' + su.id); if (adj > 0) docs.push({ due: today(), amt: adj, ref: '—' }); else credit -= adj;
    const b = agingRow(docs, credit, asOf);
    if (Math.abs(b.total) >= 0.01) rows.push({ su, ...b });
  }
  return rows.sort((a, b) => b.total - a.total);
}

// ---------- money accounts ----------
export function accountBalance(a, to) {
  let b = n(a.opening);
  for (const m of db.moves) if (m.accountId === a.id && (!to || m.date <= to)) b += n(m.amount) * (m.dir === 'in' ? 1 : -1);
  return b;
}
export const accountBase = (a, to) => div(accountBalance(a, to), rateOn(a.cur, to || today()));

// ---------- management profit and loss (with the investors' split) ----------
export function pnl(from, to, display = BASE) {
  const cv = (v, d) => conv(v, d, display);
  const p = { rent: 0, extras: 0, other: 0, gain: 0, fx: 0, adj: 0, cats: {}, depr: 0 };
  for (const it of revenueItems()) if (inRange(it.date, from, to)) p[it.kind] += cv(it.v, it.date);
  for (const it of costItems()) if (inRange(it.date, from, to)) p.cats[it.cat] = (p.cats[it.cat] || 0) + cv(it.v, it.date);
  const f = d => from || d || '1900-01-01', tt = to || today();
  for (const c of db.cars) {
    p.depr += cv(deprBetween(c, f(c.purchaseDate), tt), tt);
    if (c.saleDate && inRange(c.saleDate, from, to)) p.gain += cv(saleGain(c), c.saleDate);
  }
  for (const a of db.assets) {
    p.depr += cv(assetDepr(a, f(a.date), tt), tt);
    if (a.disposeDate && inRange(a.disposeDate, from, to)) p.gain += cv(assetGain(a), a.disposeDate);
  }
  for (const l of db.loans) for (const x of loanSchedule(l)) if (inRange(x.date, from, to)) p.cats.interest = (p.cats.interest || 0) + cv(div(n(x.interest), loanRate(l)), x.date);
  for (const m of db.moves) if (inRange(m.date, from, to) && linkedDoc(m)) p.fx += cv(fxRealised(m), m.date);
  // other income/expense from moves posted straight to an account (bank fees, interest received…)
  for (const m of db.moves) if (inRange(m.date, from, to) && (m.kind === 'other' || (m.kind === 'expense' && !m.billId))) {
    const a = accOf(m.glAccount || roleAcc(m.kind === 'expense' ? 'exp_other' : m.dir === 'in' ? 'otherIncome' : 'otherExpense'));
    if (!a || a.type.indexOf('income') !== 0 && a.type.indexOf('expense') !== 0) continue;
    const v = cv(baseOf(m), m.date) * (m.dir === 'in' ? 1 : -1);
    if (a.type.startsWith('income')) p.adj += v; else { const k = catOfAcc(a); p.cats[k] = (p.cats[k] || 0) - v; }
  }
  // posted journal entries on income and expense accounts
  for (const e of db.entries) if (e.state === 'posted' && inRange(e.date, from, to)) {
    const r = rateOf(e);
    for (const l of e.lines || []) { const a = accOf(l.acc); if (a && /^(income|expense)/.test(a.type) && a.role !== 'invShare') p.adj += cv(div(n(l.cr) - n(l.dr), r), e.date); }
  }
  p.revenue = p.rent + p.extras + p.other + p.gain;
  p.expenses = Object.values(p.cats).reduce((a, b) => a + b, 0) + p.depr;
  p.net = p.revenue - p.expenses + p.fx + p.adj;
  p.investors = db.investors.reduce((s, inv) => s + investorLines(inv, from, to, cv).reduce((a, l) => a + l.net, 0), 0);
  for (const e of db.entries) if (e.state === 'posted' && inRange(e.date, from, to)) {
    const r = rateOf(e);
    for (const l of e.lines || []) { const a = accOf(l.acc); if (a && a.role === 'invShare') p.investors += cv(div(n(l.dr) - n(l.cr), r), e.date); }
  }
  p.company = p.net - p.investors;
  return p;
}

export function lastMonths(count = 12, end = today()) {
  const out = []; const d = new Date(end.slice(0, 7) + '-01T00:00:00Z');
  for (let i = count - 1; i >= 0; i--) { const x = new Date(d); x.setUTCMonth(x.getUTCMonth() - i); out.push(x.toISOString().slice(0, 7)); }
  return out;
}
export function monthRange(ym) {
  const d = new Date(ym + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0);
  return [ym + '-01', d.toISOString().slice(0, 10)];
}
export function monthsBetween(from, to) {
  const out = []; let m = from.slice(0, 7);
  while (m <= to.slice(0, 7)) { out.push(m); const d = new Date(m + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1); m = d.toISOString().slice(0, 7); }
  return out;
}
