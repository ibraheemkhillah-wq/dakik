// Financial calculations. Every document keeps its own currency and its lira rate;
// totals are computed in lira (the company currency) and converted to dollars at
// each document's own date when the dollar view is chosen.
import { db, byId, rateOn, today, EXTRAS } from './store.js';

const n = v => Number(v) || 0;
export const rateOf = (doc, date) => n(doc.rate) || rateOn(doc.cur || 'TRY', date || doc.date) || 0;
export const tryOf = doc => n(doc.amount) * rateOf(doc);

// Convert a lira value dated `date` into the display currency.
export function conv(tryv, date, display) {
  if (display === 'TRY' || !display) return tryv;
  const r = rateOn(display, date || today());
  return r ? tryv / r : 0;
}

// ---------- contracts ----------
export const extrasSum = k => EXTRAS.reduce((s, x) => s + n(k.extras && k.extras[x]), 0);
export const contractTotal = k => n(k.amount) + extrasSum(k);           // contract currency
export const contractTRY = k => contractTotal(k) * rateOf(k);
export const contractDue = k => k.end || k.date;

// Revenue lines: the rental on the start date, the after-return extras on the close date.
export function revenueItems() {
  const out = [];
  for (const k of db.contracts) {
    const r = rateOf(k);
    out.push({ date: k.date, carId: k.carId, kind: 'rent', tryv: n(k.amount) * r, k });
    const ex = extrasSum(k);
    if (ex) out.push({ date: k.closeDate || k.end || k.date, carId: k.carId, kind: 'extras', tryv: ex * r, k });
  }
  return out;
}

// ---------- cars ----------
export function carCostTRY(c) { return n(c.purchasePrice) * (n(c.rate) || rateOn(c.cur || 'TRY', c.purchaseDate) || 1); }
export function carSalvageTRY(c) { return n(c.salvage) * (n(c.rate) || rateOn(c.cur || 'TRY', c.purchaseDate) || 1); }
const days = (a, b) => Math.max(0, (new Date(b) - new Date(a)) / 864e5);

// Straight-line depreciation of a car between two dates (lira).
export function deprBetween(c, from, to) {
  if (!c.purchaseDate || !n(c.lifeYears)) return 0;
  const s = from > c.purchaseDate ? from : c.purchaseDate;
  let e = to; if (c.saleDate && c.saleDate < e) e = c.saleDate;
  const end = addYears(c.purchaseDate, n(c.lifeYears)); if (end < e) e = end;
  if (e <= s) return 0;
  const perDay = (carCostTRY(c) - carSalvageTRY(c)) / (n(c.lifeYears) * 365);
  return Math.max(0, perDay * days(s, e));
}
function addYears(d, y) { const x = new Date(d); x.setFullYear(x.getFullYear() + y); return x.toISOString().slice(0, 10); }
export const bookValue = (c, date) => carCostTRY(c) - deprBetween(c, c.purchaseDate || date, date);
export const saleTRY = c => n(c.salePrice) * (n(c.saleRate) || rateOn(c.saleCur || c.cur || 'TRY', c.saleDate) || 1);
export const saleGain = c => (c.saleDate && n(c.salePrice)) ? saleTRY(c) - bookValue(c, c.saleDate) : 0;

// Portion of a bill charged to the car's investor (0..1).
export function investorPortion(bill, car) {
  if (!car || !car.investorId) return 0;
  const rule = bill.category === 'maintenance' ? car.ruleMaint : bill.category === 'insurance' ? car.ruleIns : car.ruleOther;
  if (rule === 'investor') return 1;
  if (rule === 'company') return 0;
  return n(car.share) / 100;
}

const inRange = (d, from, to) => (!from || d >= from) && (!to || d <= to);

// Financial card of one car for a period (lira, or display currency via cv).
export function carCard(c, from, to, cv = (v) => v) {
  const r = { revenue: 0, maint: 0, op: 0, depr: 0, gain: 0 };
  for (const it of revenueItems()) if (it.carId === c.id && inRange(it.date, from, to)) r.revenue += cv(it.tryv, it.date);
  let invCosts = 0;
  for (const b of db.bills) if (b.carId === c.id && inRange(b.date, from, to)) {
    const v = cv(tryOf(b), b.date);
    if (b.category === 'maintenance') r.maint += v; else r.op += v;
    invCosts += v * investorPortion(b, c);
  }
  const f = from || c.purchaseDate || '1900-01-01', tt = to || today();
  r.depr = cv(deprBetween(c, f, tt), tt);
  if (c.saleDate && inRange(c.saleDate, from, to)) r.gain = cv(saleGain(c), c.saleDate);
  r.cost = cv(carCostTRY(c), c.purchaseDate);
  r.sale = c.saleDate ? cv(saleTRY(c), c.saleDate) : 0;
  r.book = cv(bookValue(c, tt), tt);
  r.profit = r.revenue - r.maint - r.op - r.depr + r.gain;
  r.roi = r.cost ? r.profit / r.cost : 0;
  const sh = c.investorId ? n(c.share) / 100 : 0;
  r.investor = r.revenue * sh - invCosts;
  r.company = r.profit - r.investor;
  return r;
}

// ---------- investors ----------
// Per-car lines for an investor in a period.
export function investorLines(inv, from, to, cv = (v) => v) {
  const lines = [];
  for (const c of db.cars.filter(c => c.investorId === inv.id)) {
    const sh = n(c.share) / 100;
    let rev = 0, costs = 0;
    for (const it of revenueItems()) if (it.carId === c.id && inRange(it.date, from, to)) rev += cv(it.tryv, it.date);
    for (const b of db.bills) if (b.carId === c.id && inRange(b.date, from, to)) costs += cv(tryOf(b), b.date) * investorPortion(b, c);
    lines.push({ car: c, rev, share: rev * sh, costs, net: rev * sh - costs, invested: cv(carCostTRY(c), c.purchaseDate) * sh });
  }
  return lines;
}
export function investorPayouts(inv, from, to, cv = (v) => v) {
  return db.moves.filter(m => m.kind === 'investor' && m.partyId === inv.id && inRange(m.date, from, to))
    .reduce((s, m) => s + cv(tryOf(m), m.date) * (m.dir === 'out' ? 1 : -1), 0);
}
export function investorBalance(inv, to) {
  const net = investorLines(inv, null, to).reduce((s, l) => s + l.net, 0);
  return n(inv.opening) + net - investorPayouts(inv, null, to);
}

// ---------- customers / suppliers ----------
export function customerBalance(cu) {
  let b = n(cu.opening);
  for (const k of db.contracts) if (k.customerId === cu.id) b += contractTRY(k);
  for (const m of db.moves) if (m.kind === 'receipt' && m.partyId === cu.id) b -= tryOf(m) * (m.dir === 'in' ? 1 : -1);
  return b;
}
export function contractPaidTRY(k) {
  return db.moves.filter(m => m.kind === 'receipt' && m.contractId === k.id).reduce((s, m) => s + tryOf(m) * (m.dir === 'in' ? 1 : -1), 0);
}
export function supplierBalance(s) {
  let b = n(s.opening);
  for (const x of db.bills) if (x.supplierId === s.id) b += tryOf(x);
  for (const m of db.moves) if (m.kind === 'supplier' && m.partyId === s.id) b -= tryOf(m) * (m.dir === 'out' ? 1 : -1);
  return b;
}

// Receivables aging: receipts are applied to the oldest contracts first.
export function aging(asOf = today()) {
  const rows = [];
  for (const cu of db.customers) {
    const docs = db.contracts.filter(k => k.customerId === cu.id).map(k => ({ due: contractDue(k), amt: contractTRY(k), k }))
      .sort((a, b) => a.due < b.due ? -1 : 1);
    if (n(cu.opening)) docs.unshift({ due: db.settings.startDate, amt: n(cu.opening) });
    let paid = db.moves.filter(m => m.kind === 'receipt' && m.partyId === cu.id).reduce((s, m) => s + tryOf(m) * (m.dir === 'in' ? 1 : -1), 0);
    const b = { current: 0, d30: 0, d60: 0, d90: 0, d90p: 0, total: 0, oldest: 0 };
    for (const d of docs) {
      const use = Math.min(paid, d.amt); paid -= use;
      const left = d.amt - use; if (left < 0.5) continue;
      const late = Math.floor(days(d.due, asOf)) * (d.due <= asOf ? 1 : 0);
      const key = late <= 0 ? 'current' : late <= 30 ? 'd30' : late <= 60 ? 'd60' : late <= 90 ? 'd90' : 'd90p';
      b[key] += left; b.total += left; if (late > b.oldest) b.oldest = late;
    }
    b.total -= Math.max(0, paid); // credit balance
    if (Math.abs(b.total) >= 0.5) rows.push({ cu, ...b });
  }
  return rows.sort((a, b) => b.total - a.total);
}

// ---------- money accounts ----------
export function accountBalance(a, to) {
  let b = n(a.opening);
  for (const m of db.moves) if (m.accountId === a.id && (!to || m.date <= to)) b += n(m.amount) * (m.dir === 'in' ? 1 : -1);
  return b;
}
export const accountTRY = (a, to) => accountBalance(a, to) * (a.cur === 'TRY' ? 1 : rateOn(a.cur, to || today()));

// ---------- profit and loss ----------
export function pnl(from, to, display = 'TRY') {
  const cv = (v, d) => conv(v, d, display);
  const p = { rent: 0, extras: 0, gain: 0, cats: {}, depr: 0 };
  for (const it of revenueItems()) if (inRange(it.date, from, to)) p[it.kind] += cv(it.tryv, it.date);
  for (const b of db.bills) if (inRange(b.date, from, to)) p.cats[b.category] = (p.cats[b.category] || 0) + cv(tryOf(b), b.date);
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

// Month keys "YYYY-MM" for the last `count` months including the current one.
export function lastMonths(count = 12, end = today()) {
  const out = []; const d = new Date(end.slice(0, 7) + '-01T00:00:00Z');
  for (let i = count - 1; i >= 0; i--) { const x = new Date(d); x.setUTCMonth(x.getUTCMonth() - i); out.push(x.toISOString().slice(0, 7)); }
  return out;
}
export function monthRange(ym) {
  const d = new Date(ym + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0);
  return [ym + '-01', d.toISOString().slice(0, 10)];
}
