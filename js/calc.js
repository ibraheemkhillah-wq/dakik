// Financial calculations. The company currency is the US dollar: every document is
// valued in dollars at its own rate (amount / rate). Other currencies are shown by
// converting each dollar value at the rate of its own date.
import { db, rateOn, today, EXTRAS, BASE } from './store.js';

const n = v => Number(v) || 0;
export const rateOf = (doc, date) => n(doc.rate) || rateOn(doc.cur || BASE, date || doc.date);
const div = (a, r) => r ? a / r : 0;
export const baseOf = doc => div(n(doc.amount), rateOf(doc));

// Convert a dollar value dated `date` into the display currency.
export function conv(v, date, display) {
  if (!display || display === BASE) return v;
  return v * (rateOn(display, date || today()) || 0);
}

// ---------- contracts ----------
export const extrasSum = k => EXTRAS.reduce((s, x) => s + n(k.extras && k.extras[x]), 0);
export const contractTotal = k => n(k.amount) + extrasSum(k);          // in the contract's currency
export const contractBase = k => div(contractTotal(k), rateOf(k));
export const contractDue = k => k.end || k.date;

// Revenue lines: the rental on the start date, the after-return extras on the close date.
export function revenueItems() {
  const out = [];
  for (const k of db.contracts) {
    const r = rateOf(k);
    out.push({ date: k.date, carId: k.carId, kind: 'rent', v: div(n(k.amount), r), k });
    const ex = extrasSum(k);
    if (ex) out.push({ date: k.closeDate || k.end || k.date, carId: k.carId, kind: 'extras', v: div(ex, r), k });
  }
  return out;
}

// ---------- cars ----------
const carRate = c => n(c.rate) || rateOn(c.cur || BASE, c.purchaseDate);
export const carCost = c => div(n(c.purchasePrice), carRate(c));
export const carSalvage = c => div(n(c.salvage), carRate(c));
const days = (a, b) => Math.max(0, (new Date(b) - new Date(a)) / 864e5);
function addYears(d, y) { const x = new Date(d); x.setFullYear(x.getFullYear() + y); return x.toISOString().slice(0, 10); }

// Straight-line depreciation between two dates (dollars).
export function deprBetween(c, from, to) {
  if (!c.purchaseDate || !n(c.lifeYears)) return 0;
  const s = from > c.purchaseDate ? from : c.purchaseDate;
  let e = to; if (c.saleDate && c.saleDate < e) e = c.saleDate;
  const end = addYears(c.purchaseDate, n(c.lifeYears)); if (end < e) e = end;
  if (e <= s) return 0;
  return Math.max(0, (carCost(c) - carSalvage(c)) / (n(c.lifeYears) * 365) * days(s, e));
}
export const bookValue = (c, date) => carCost(c) - deprBetween(c, c.purchaseDate || date, date);
export const saleValue = c => div(n(c.salePrice), n(c.saleRate) || rateOn(c.saleCur || c.cur || BASE, c.saleDate));
export const saleGain = c => (c.saleDate && n(c.salePrice)) ? saleValue(c) - bookValue(c, c.saleDate) : 0;

// Portion of a bill charged to the car's investor (0..1), per the car's agreement.
export function investorPortion(bill, car) {
  if (!car || !car.investorId) return 0;
  const rule = bill.category === 'maintenance' ? car.ruleMaint : bill.category === 'insurance' ? car.ruleIns : car.ruleOther;
  if (rule === 'investor') return 1;
  if (rule === 'company') return 0;
  return n(car.share) / 100;
}

const inRange = (d, from, to) => (!from || d >= from) && (!to || d <= to);

// Financial card of one car for a period; cv converts dollars to the display currency.
export function carCard(c, from, to, cv = v => v) {
  const r = { revenue: 0, maint: 0, op: 0, depr: 0, gain: 0 };
  for (const it of revenueItems()) if (it.carId === c.id && inRange(it.date, from, to)) r.revenue += cv(it.v, it.date);
  let invCosts = 0;
  for (const b of db.bills) if (b.carId === c.id && inRange(b.date, from, to)) {
    const v = cv(baseOf(b), b.date);
    if (b.category === 'maintenance') r.maint += v; else r.op += v;
    invCosts += v * investorPortion(b, c);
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
    for (const b of db.bills) if (b.carId === c.id && inRange(b.date, from, to)) costs += cv(baseOf(b), b.date) * investorPortion(b, c);
    lines.push({ car: c, rev, share: rev * sh, costs, net: rev * sh - costs, invested: cv(carCost(c), c.purchaseDate) * sh });
  }
  return lines;
}
export function investorPayouts(inv, from, to, cv = v => v) {
  return db.moves.filter(m => m.kind === 'investor' && m.partyId === inv.id && inRange(m.date, from, to))
    .reduce((s, m) => s + cv(baseOf(m), m.date) * (m.dir === 'out' ? 1 : -1), 0);
}
export function investorBalance(inv, to) {
  return n(inv.opening) + investorLines(inv, null, to).reduce((s, l) => s + l.net, 0) - investorPayouts(inv, null, to);
}

// ---------- customers / suppliers ----------
const receiptsOf = cuId => db.moves.filter(m => m.kind === 'receipt' && m.partyId === cuId);
export function customerBalance(cu) {
  let b = n(cu.opening);
  for (const k of db.contracts) if (k.customerId === cu.id) b += contractBase(k);
  for (const m of receiptsOf(cu.id)) b -= baseOf(m) * (m.dir === 'in' ? 1 : -1);
  return b;
}
export function contractPaid(k) {
  return db.moves.filter(m => m.kind === 'receipt' && m.contractId === k.id).reduce((s, m) => s + baseOf(m) * (m.dir === 'in' ? 1 : -1), 0);
}
export function supplierBalance(s) {
  let b = n(s.opening);
  for (const x of db.bills) if (x.supplierId === s.id) b += baseOf(x);
  for (const m of db.moves) if (m.kind === 'supplier' && m.partyId === s.id) b -= baseOf(m) * (m.dir === 'out' ? 1 : -1);
  return b;
}
// The currency a customer usually rents in (for reminders written in their currency).
export function customerCurrency(cu) {
  const ks = db.contracts.filter(k => k.customerId === cu.id).sort((a, b) => a.date < b.date ? 1 : -1);
  return ks[0] ? ks[0].cur : BASE;
}

// Receivables aging (dollars): receipts are applied to the oldest contracts first.
export function aging(asOf = today()) {
  const rows = [];
  for (const cu of db.customers) {
    const docs = db.contracts.filter(k => k.customerId === cu.id).map(k => ({ due: contractDue(k), amt: contractBase(k) }))
      .sort((a, b) => a.due < b.due ? -1 : 1);
    if (n(cu.opening)) docs.unshift({ due: db.settings.startDate, amt: n(cu.opening) });
    let paid = receiptsOf(cu.id).reduce((s, m) => s + baseOf(m) * (m.dir === 'in' ? 1 : -1), 0);
    const b = { current: 0, d30: 0, d60: 0, d90: 0, d90p: 0, total: 0, oldest: 0 };
    for (const d of docs) {
      const use = Math.min(Math.max(paid, 0), d.amt); paid -= use;
      const left = d.amt - use; if (left < 0.01) continue;
      const late = d.due <= asOf ? Math.floor(days(d.due, asOf)) : 0;
      const key = late <= 0 ? 'current' : late <= 30 ? 'd30' : late <= 60 ? 'd60' : late <= 90 ? 'd90' : 'd90p';
      b[key] += left; b.total += left; if (late > b.oldest) b.oldest = late;
    }
    b.total -= Math.max(0, paid); // overpaid = credit
    if (Math.abs(b.total) >= 0.01) rows.push({ cu, ...b });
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

// ---------- profit and loss ----------
export function pnl(from, to, display = BASE) {
  const cv = (v, d) => conv(v, d, display);
  const p = { rent: 0, extras: 0, gain: 0, cats: {}, depr: 0 };
  for (const it of revenueItems()) if (inRange(it.date, from, to)) p[it.kind] += cv(it.v, it.date);
  for (const b of db.bills) if (inRange(b.date, from, to)) p.cats[b.category] = (p.cats[b.category] || 0) + cv(baseOf(b), b.date);
  for (const c of db.cars) {
    p.depr += cv(deprBetween(c, from || c.purchaseDate || '1900-01-01', to || today()), to || today());
    if (c.saleDate && inRange(c.saleDate, from, to)) p.gain += cv(saleGain(c), c.saleDate);
  }
  p.revenue = p.rent + p.extras + p.gain;
  p.expenses = Object.values(p.cats).reduce((a, b) => a + b, 0) + p.depr;
  p.net = p.revenue - p.expenses;
  p.investors = db.investors.reduce((s, inv) => s + investorLines(inv, from, to, cv).reduce((a, l) => a + l.net, 0), 0);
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
