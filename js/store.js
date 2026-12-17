// Data storage (browser localStorage), exchange rates and demo data.
const KEY = 'dakik.v1';
const COLLECTIONS = ['accounts', 'customers', 'suppliers', 'investors', 'cars', 'contracts', 'bills', 'moves', 'rules'];

export const CURS = ['TRY', 'USD', 'EUR'];
export const SYM = { TRY: '₺', USD: '$', EUR: '€' };
export const BILL_CATS = ['maintenance', 'insurance', 'fuel', 'hgs', 'cleaning', 'tax', 'rent', 'salary', 'admin', 'other'];
export const CAR_CATS = ['maintenance', 'insurance', 'fuel', 'hgs', 'cleaning', 'tax', 'other'];
export const EXTRAS = ['hgs', 'cleaning', 'km', 'insurance', 'other'];
export const ACC_TYPES = ['cash', 'bank', 'card', 'employee'];
export const MOVE_KINDS = ['receipt', 'supplier', 'investor', 'expense', 'transfer', 'capital', 'other', 'unassigned'];

function blank() {
  const d = { settings: { company: 'Call & Rent', startDate: '2026-06-30', lang: 'ar', display: 'TRY' }, rates: {} };
  for (const c of COLLECTIONS) d[c] = [];
  return d;
}

export let db = load();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return blank();
    const d = Object.assign(blank(), JSON.parse(raw));
    for (const c of COLLECTIONS) if (!Array.isArray(d[c])) d[c] = [];
    return d;
  } catch (e) { console.error(e); return blank(); }
}

export function save() { localStorage.setItem(KEY, JSON.stringify(db)); }
export function replaceAll(data) {
  const d = Object.assign(blank(), data);
  for (const c of COLLECTIONS) if (!Array.isArray(d[c])) d[c] = [];
  db = d; save();
}
export function reset() { db = blank(); save(); }

export function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
export function byId(coll, id) { return id ? db[coll].find(x => x.id === id) : undefined; }
export function upsert(coll, rec) {
  if (!rec.id) { rec.id = uid(); db[coll].push(rec); }
  else { const i = db[coll].findIndex(x => x.id === rec.id); if (i >= 0) db[coll][i] = rec; else db[coll].push(rec); }
  save(); return rec;
}
export function remove(coll, id) { db[coll] = db[coll].filter(x => x.id !== id); save(); }

export const today = () => new Date().toISOString().slice(0, 10);

// ---------- Exchange rates: db.rates[date] = { USD: TRY per USD, EUR: TRY per EUR } ----------
let sortedDates = null;
function dates() { if (!sortedDates) sortedDates = Object.keys(db.rates).sort(); return sortedDates; }
export function ratesChanged() { sortedDates = null; }

// TRY value of one unit of `cur` on `date` (latest known rate on or before that day).
export function rateOn(cur, date) {
  if (cur === 'TRY') return 1;
  const ds = dates();
  if (!ds.length) return 0;
  let lo = 0, hi = ds.length - 1, best = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (ds[m] <= date) { best = m; lo = m + 1; } else hi = m - 1; }
  for (let i = best >= 0 ? best : 0; i >= 0 && i < ds.length; i += best >= 0 ? -1 : 1) {
    const r = db.rates[ds[i]]; if (r && r[cur]) return r[cur];
  }
  return 0;
}

export function setRate(date, cur, value) {
  db.rates[date] = Object.assign({}, db.rates[date], { [cur]: Number(value) });
  ratesChanged(); save();
}

// Fetch daily ECB reference rates (Frankfurter, CORS-enabled) from `from` to today.
export async function fetchRates(from) {
  const start = from || db.settings.startDate || today();
  const url = `https://api.frankfurter.app/${start}..?from=TRY&to=USD,EUR`;
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const j = await res.json();
  let n = 0;
  for (const [d, r] of Object.entries(j.rates || {})) {
    const cur = db.rates[d] || {};
    if (cur.manual) continue; // keep hand-entered rates
    db.rates[d] = { USD: +(1 / r.USD).toFixed(4), EUR: +(1 / r.EUR).toFixed(4) };
    n++;
  }
  ratesChanged(); save();
  return n;
}

// ---------- Demo data ----------
export function loadDemo() {
  const d = blank();
  d.settings = Object.assign({}, db.settings, { company: 'Call & Rent', startDate: '2026-06-30' });
  const id = () => uid();
  // rates: smooth series from 2026-06-30 to today
  const start = new Date('2026-06-30'), end = new Date();
  for (let t = new Date(start), i = 0; t <= end; t.setDate(t.getDate() + 1), i++) {
    d.rates[t.toISOString().slice(0, 10)] = { USD: +(40.2 + i * 0.012).toFixed(4), EUR: +(46.9 + i * 0.013).toFixed(4) };
  }
  const acc = (name, type, cur, opening) => { const a = { id: id(), name, type, cur, opening }; d.accounts.push(a); return a; };
  const cashTRY = acc('الصندوق الرئيسي ₺', 'cash', 'TRY', 150000);
  const cashUSD = acc('صندوق الدولار $', 'cash', 'USD', 8000);
  acc('صندوق اليورو €', 'cash', 'EUR', 1500);
  const bank = acc('Kuveyt Türk', 'bank', 'TRY', 1500000);
  const card = acc('Kuveyt Türk — Kredi kartı', 'card', 'TRY', 0);
  const emp = acc('صندوق أحمد (موظف)', 'employee', 'TRY', 0);
  const inv = (name, phone) => { const x = { id: id(), name, phone }; d.investors.push(x); return x; };
  const i1 = inv('Mehmet Yılmaz', '+905321112233'), i2 = inv('أبو خالد', '+905339998877'), i3 = inv('Ayşe Demir', '+905301234567');
  const car = (plate, model, year, price, cur, investorId, share, extra = {}) => {
    const pd = '2026-06-30';
    const c = Object.assign({ id: id(), plate, model, year, purchaseDate: pd, purchasePrice: price, cur, rate: d.rates[pd][cur] || 1,
      investorId, share, ruleMaint: 'share', ruleIns: 'investor', ruleOther: 'share', lifeYears: 5, salvage: Math.round(price * 0.4) }, extra);
    d.cars.push(c); return c;
  };
  const cars = [
    car('34 ABC 101', 'Toyota Corolla', 2024, 1250000, 'TRY', i1.id, 70),
    car('34 DKK 202', 'Renault Clio', 2023, 950000, 'TRY', i1.id, 75),
    car('34 FRT 303', 'Hyundai Tucson', 2025, 42000, 'USD', i2.id, 70),
    car('34 GHK 404', 'Fiat Egea', 2023, 820000, 'TRY', i3.id, 75, { ruleIns: 'share' }),
    car('34 MNB 505', 'VW Passat', 2024, 38000, 'USD', '', 0),
    car('34 PRS 606', 'Peugeot 2008', 2024, 1100000, 'TRY', i2.id, 70),
  ];
  const cust = (name, phone) => { const x = { id: id(), name, phone }; d.customers.push(x); return x; };
  const custs = [cust('Ali Kaya', '+905551110001'), cust('سامر الحلبي', '+905551110002'), cust('John Smith', '+905551110003'),
    cust('Fatma Şahin', '+905551110004'), cust('مريم العلي', '+905551110005'), cust('Global Tours Ltd.', '+905551110006')];
  const sup = (name, category) => { const x = { id: id(), name, category }; d.suppliers.push(x); return x; };
  const s1 = sup('Oto Servis Kartal', 'maintenance'), s2 = sup('Anadolu Sigorta', 'insurance'), s3 = sup('Shell Ataşehir', 'fuel');
  // contracts over months
  let no = 10450, seed = 7;
  const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  const iso = (dt) => dt.toISOString().slice(0, 10);
  const now = new Date();
  for (let t = new Date('2026-07-01'); t < now; t.setDate(t.getDate() + 3)) {
    for (const c of cars) {
      if (rnd() < 0.55) continue;
      const days = 2 + Math.floor(rnd() * 8);
      const s = new Date(t); const e = new Date(t); e.setDate(e.getDate() + days);
      const usd = rnd() < 0.3; const daily = usd ? 70 + Math.round(rnd() * 30) : 2600 + Math.round(rnd() * 1200);
      const closed = e < new Date(now.getTime() - 7 * 864e5);
      const date = iso(s);
      const k = { id: id(), no: String(no++), date, end: iso(e), customerId: custs[Math.floor(rnd() * custs.length)].id, carId: c.id,
        amount: daily * days, cur: usd ? 'USD' : 'TRY', rate: usd ? d.rates[date].USD : 1, status: closed ? 'closed' : 'open',
        closeDate: closed ? iso(e) : '', extras: {}, src: 'import' };
      if (closed && !usd) { k.extras.hgs = Math.round(rnd() * 600); if (rnd() < 0.3) k.extras.cleaning = 750; if (rnd() < 0.2) k.extras.km = 1200; }
      d.contracts.push(k);
      // most contracts paid
      if (rnd() < 0.85 || !closed) {
        const total = k.amount + Object.values(k.extras).reduce((a, b) => a + (+b || 0), 0);
        const payAcc = k.cur === 'USD' ? cashUSD : (rnd() < 0.6 ? bank : (rnd() < 0.6 ? cashTRY : emp));
        const amtTRY = total * k.rate;
        const amount = payAcc.cur === 'USD' ? Math.round(total) : Math.round(amtTRY);
        if (closed || rnd() < 0.5)
          d.moves.push({ id: id(), date: k.closeDate || date, accountId: payAcc.id, dir: 'in', amount, rate: payAcc.cur === 'USD' ? k.rate : 1,
            kind: 'receipt', partyId: k.customerId, contractId: k.id, note: 'Sözleşme ' + k.no });
      }
    }
  }
  // monthly bills
  for (let m = 6; m <= now.getMonth(); m++) {
    const ds = (day) => iso(new Date(Date.UTC(2026, m, day)));
    if (new Date(ds(1)) > now) break;
    d.bills.push({ id: id(), date: ds(5), category: 'rent', amount: 45000, cur: 'TRY', rate: 1, accountId: bank.id, note: 'Ofis kirası' });
    d.bills.push({ id: id(), date: ds(28) > iso(now) ? iso(now) : ds(28), category: 'salary', amount: 90000, cur: 'TRY', rate: 1, accountId: bank.id, note: 'Maaşlar' });
    d.bills.push({ id: id(), date: ds(12), category: 'admin', amount: 8500, cur: 'TRY', rate: 1, accountId: card.id, note: 'Kırtasiye, internet' });
    for (const c of cars) {
      if (rnd() < 0.5) d.bills.push({ id: id(), date: ds(8 + Math.floor(rnd() * 15)), supplierId: s1.id, carId: c.id, category: 'maintenance', amount: 3000 + Math.round(rnd() * 12000), cur: 'TRY', rate: 1, accountId: '', note: 'Periyodik bakım' });
      d.bills.push({ id: id(), date: ds(3), supplierId: s2.id, carId: c.id, category: 'insurance', amount: 4200, cur: 'TRY', rate: 1, accountId: '', note: 'Kasko taksit' });
      if (rnd() < 0.6) d.bills.push({ id: id(), date: ds(15), supplierId: s3.id, carId: c.id, category: 'fuel', amount: 1500 + Math.round(rnd() * 2000), cur: 'TRY', rate: 1, accountId: card.id, note: '' });
    }
    d.moves.push({ id: id(), date: ds(20) > iso(now) ? iso(now) : ds(20), accountId: bank.id, dir: 'out', amount: 60000, rate: 1, kind: 'supplier', partyId: s1.id, note: 'Servis ödemesi' });
    d.moves.push({ id: id(), date: ds(20) > iso(now) ? iso(now) : ds(20), accountId: bank.id, dir: 'out', amount: 25200, rate: 1, kind: 'supplier', partyId: s2.id, note: 'Sigorta ödemesi' });
    if (m > 6) for (const x of [i1, i2, i3]) d.moves.push({ id: id(), date: ds(10), accountId: bank.id, dir: 'out', amount: 40000, rate: 1, kind: 'investor', partyId: x.id, note: 'Aylık dağıtım' });
    d.moves.push({ id: id(), date: ds(25) > iso(now) ? iso(now) : ds(25), accountId: emp.id, dir: 'out', amount: 15000, rate: 1, kind: 'transfer', transferId: 'tr' + m, note: 'Kasaya devir' });
    d.moves.push({ id: id(), date: ds(25) > iso(now) ? iso(now) : ds(25), accountId: cashTRY.id, dir: 'in', amount: 15000, rate: 1, kind: 'transfer', transferId: 'tr' + m, note: 'Kasaya devir' });
  }
  // paid bills create their money movement
  for (const b of d.bills) if (b.accountId) d.moves.push({ id: id(), date: b.date, accountId: b.accountId, dir: 'out', amount: b.amount, rate: 1, kind: b.supplierId ? 'supplier' : 'expense', partyId: b.supplierId || '', billId: b.id, note: b.note });
  // one unmatched imported bank line and a rule
  d.moves.push({ id: id(), date: iso(now), accountId: bank.id, dir: 'in', amount: 18500, rate: 1, kind: 'unassigned', note: 'FAST GELEN GLOBAL TOURS LTD', imported: true });
  d.rules.push({ id: id(), keyword: 'SHELL', kind: 'supplier', partyId: s3.id });
  replaceAll(d);
}
