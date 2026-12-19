// Data layer: in-memory database, local cache, cloud sync (Supabase), exchange rates, demo data.
//
// Money model: the company currency is the US dollar. Every document keeps its own
// currency and a `rate` = how many units of that currency equal 1 USD on its date
// (USD = 1, TRY ≈ 42.5, EUR ≈ 0.86). Dollar value = amount / rate.
import { CLOUD_DEFAULT } from './config.js';
import { seedAccounting } from './coa.js';

const COLLECTIONS = ['accounts', 'customers', 'suppliers', 'investors', 'cars', 'contracts', 'bills', 'moves', 'rules',
  'coa', 'taxes', 'terms', 'entries', 'invoices', 'assets', 'loans', 'budgets', 'analytic', 'audit', 'checks', 'recurring', 'batches', 'carlogs'];
export const BASE = 'USD';
export const CURS = ['USD', 'TRY', 'EUR'];
export const SYM = { TRY: '₺', USD: '$', EUR: '€' };
export const BILL_CATS = ['maintenance', 'insurance', 'fuel', 'hgs', 'cleaning', 'tax', 'rent', 'salary', 'admin', 'other'];
export const EXTRAS = ['hgs', 'cleaning', 'km', 'insurance', 'other'];
export const ACC_TYPES = ['cash', 'bank', 'card', 'employee'];
export const MOVE_KINDS = ['receipt', 'supplier', 'investor', 'expense', 'transfer', 'capital', 'loan', 'other', 'unassigned'];

function blank() {
  const d = { settings: { company: 'Call & Rent', startDate: '2026-06-30', display: 'USD' }, rates: {} };
  for (const c of COLLECTIONS) d[c] = [];
  return d;
}
function normalize(d) {
  const out = Object.assign(blank(), d);
  out.settings = Object.assign(blank().settings, d && d.settings);
  for (const c of COLLECTIONS) if (!Array.isArray(out[c])) out[c] = [];
  return seedAccounting(out);
}

export let db = seedAccounting(blank());
// Data version: bumped on every change, so derived results (ledger, schedules) can be cached.
export let ver = 0;
export const touch = () => { ver++; };
export const today = () => new Date().toISOString().slice(0, 10);
export function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
export function byId(coll, id) { return id ? db[coll].find(x => x.id === id) : undefined; }
// A guard (set by the accounting layer) can refuse a change, e.g. inside a locked period.
let guard = null;
export function setGuard(f) { guard = f; }
function check(coll, rec, old) {
  const msg = guard && guard(coll, rec, old);
  if (msg) { const e = new Error(msg); e.locked = true; throw e; }
}
export function upsert(coll, rec) {
  const old = rec.id ? db[coll].find(x => x.id === rec.id) : null;
  check(coll, rec, old);
  if (!rec.id) { rec.id = uid(); db[coll].push(rec); }
  else { const i = db[coll].findIndex(x => x.id === rec.id); if (i >= 0) db[coll][i] = rec; else db[coll].push(rec); }
  logAudit(coll, old ? 'edit' : 'create', old, rec);
  save(); return rec;
}
export function remove(coll, id) {
  const old = db[coll].find(x => x.id === id);
  if (old) check(coll, null, old);
  db[coll] = db[coll].filter(x => x.id !== id);
  if (old) logAudit(coll, 'delete', old, null);
  save();
}

// Audit trail: who changed what and when (kept with the company data, never edited).
const AUDITED = new Set(['carlogs', 'checks', 'recurring', 'batches', 'contracts', 'bills', 'moves', 'invoices', 'entries', 'cars', 'assets', 'loans', 'coa', 'taxes', 'accounts', 'customers', 'suppliers', 'investors', 'settings']);
export function logAudit(coll, act, before, after) {
  if (!AUDITED.has(coll)) return;
  const ch = {};
  if (act === 'edit' || act === 'settings') {
    for (const k of new Set([...Object.keys(before || {}), ...Object.keys(after || {})])) {
      const a = JSON.stringify(before ? before[k] : undefined), b = JSON.stringify(after ? after[k] : undefined);
      if (a !== b) ch[k] = [before ? before[k] : null, after ? after[k] : null];
    }
    if (!Object.keys(ch).length) return;
  } else if (act === 'delete') Object.assign(ch, { _: [before, null] });
  const doc = (after || before || {});
  db.audit.push({ id: uid(), at: new Date().toISOString(), user: sync.user ? sync.user.email : 'local', coll, doc: doc.id || coll,
    label: doc.no || doc.name || doc.plate || doc.ref || doc.code || doc.date || '', act, ch });
}

// UI preferences that belong to this device, not to the shared company data.
export const prefs = Object.assign({ lang: 'ar', display: 'USD' }, JSON.parse(localStorage.getItem('dakik.prefs') || '{}'));
export function savePrefs() { localStorage.setItem('dakik.prefs', JSON.stringify(prefs)); }

// ---------------------------------------------------------------- cloud & sync
export const sync = { mode: 'local', state: 'local', pending: 0, user: null, error: '' };
let client = null;
let snap = new Map();                // "coll|id" -> JSON of the last version sent/received
let pending = new Map();             // "coll|id" -> row waiting to be sent
let listeners = new Set();
export function onSync(f) { listeners.add(f); }
const notify = (dataChanged) => listeners.forEach(f => f(dataChanged));

export function cloudConfig() {
  const saved = JSON.parse(localStorage.getItem('dakik.cloud') || 'null');
  const c = saved && saved.url ? saved : CLOUD_DEFAULT;
  return c && c.url && c.key ? c : null;
}
export function setCloudConfig(c) { if (c) localStorage.setItem('dakik.cloud', JSON.stringify(c)); else localStorage.removeItem('dakik.cloud'); }

const cacheKey = () => sync.user ? 'dakik.cache.' + sync.user.id : 'dakik.local';
const pendKey = () => 'dakik.pending.' + (sync.user ? sync.user.id : 'x');

// Flatten the database into rows: one row per record, one for settings, one per rate day.
function* rowsOf(d) {
  for (const c of COLLECTIONS) for (const r of d[c]) yield [c, r.id, r];
  yield ['settings', 'settings', d.settings];
  for (const [date, r] of Object.entries(d.rates)) yield ['rates', 'rate:' + date, Object.assign({ date }, r)];
}
function fromRows(rows) {
  const d = blank();
  for (const row of rows) {
    if (row.deleted) continue;
    if (row.coll === 'settings') d.settings = Object.assign(d.settings, row.data);
    else if (row.coll === 'rates') { const { date, ...r } = row.data; d.rates[date] = r; }
    else if (d[row.coll]) d[row.coll].push(row.data);
  }
  return d;
}
function snapshot(d) { const m = new Map(); for (const [c, id, r] of rowsOf(d)) m.set(c + '|' + id, JSON.stringify(r)); return m; }

function writeCache() {
  try { localStorage.setItem(cacheKey(), JSON.stringify(db)); } catch (e) { console.warn('cache', e); }
  if (sync.mode === 'cloud') localStorage.setItem(pendKey(), JSON.stringify([...pending.values()]));
}

// Called after every change: caches locally and sends what changed to the cloud.
export function save() {
  ratesChanged(); touch();
  if (sync.mode === 'cloud') {
    const now = snapshot(db);
    for (const [k, json] of now) if (snap.get(k) !== json) {
      const [coll, ...rest] = k.split('|');
      pending.set(k, { id: rest.join('|'), coll, data: JSON.parse(json), deleted: false });
    }
    for (const k of snap.keys()) if (!now.has(k)) {
      const [coll, ...rest] = k.split('|');
      pending.set(k, { id: rest.join('|'), coll, data: {}, deleted: true });
    }
    snap = now;
    flushSoon();
  }
  writeCache();
}

let flushTimer = null, flushing = false;
function flushSoon() { clearTimeout(flushTimer); flushTimer = setTimeout(flush, 250); setState(); }
export async function flush() {
  if (!client || flushing || !pending.size) { setState(); return; }
  if (!navigator.onLine) { setState('offline'); return; }
  flushing = true; setState('syncing');
  const batch = [...pending.entries()].slice(0, 500);
  try {
    const { error } = await client.from('records').upsert(batch.map(([, r]) => r));
    if (error) throw error;
    for (const [k, r] of batch) if (pending.get(k) === r) pending.delete(k);
    sync.error = '';
  } catch (e) {
    sync.error = e.message || String(e);
    flushing = false; setState('error'); writeCache();
    setTimeout(flush, 15000);
    return;
  }
  flushing = false; writeCache();
  if (pending.size) flush(); else setState();
}
function setState(s) {
  sync.pending = pending.size;
  sync.state = s || (sync.mode === 'local' ? 'local' : !navigator.onLine ? 'offline' : pending.size ? 'syncing' : 'synced');
  notify(false);
}

// Pull every row from the cloud and rebuild the database, keeping unsent local edits on top.
export async function pull() {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await client.from('records').select('id,coll,data,deleted').eq('deleted', false).range(from, from + 999);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) break;
  }
  const merged = new Map(rows.map(r => [r.coll + '|' + r.id, r]));
  for (const [k, r] of pending) merged.set(k, r);
  db = normalize(fromRows([...merged.values()]));
  snap = snapshot(fromRows(rows));
  for (const k of pending.keys()) snap.delete(k); // force resend of still-pending rows
  ratesChanged(); touch(); writeCache(); notify(true);
}

function applyRemote(row) {
  const k = row.coll + '|' + row.id;
  if (pending.has(k)) return;                     // our own newer edit wins until it is sent
  const json = row.deleted ? undefined : JSON.stringify(row.data);
  if (snap.get(k) === json) return;               // echo of our own write
  if (row.coll === 'settings') { if (!row.deleted) db.settings = Object.assign(db.settings, row.data); }
  else if (row.coll === 'rates') { const { date, ...r } = row.data || {}; if (row.deleted) delete db.rates[row.id.slice(5)]; else db.rates[date] = r; }
  else if (db[row.coll]) {
    const list = db[row.coll]; const i = list.findIndex(x => x.id === row.id);
    if (row.deleted) { if (i >= 0) list.splice(i, 1); }
    else if (i >= 0) list[i] = row.data; else list.push(row.data);
  }
  if (json === undefined) snap.delete(k); else snap.set(k, json);
  ratesChanged(); touch(); writeCache(); notify(true);
}

export function cloudClient() { return client; }

// Start: local mode, or cloud mode with a signed-in user. Returns 'local' | 'login' | 'ready' | 'denied'.
export async function start() {
  const cfg = cloudConfig();
  if (!cfg || !window.supabase) {
    sync.mode = 'local';
    db = normalize(JSON.parse(localStorage.getItem('dakik.local') || 'null') || {});
    touch(); setState(); return 'local';
  }
  sync.mode = 'cloud';
  if (!client) client = window.supabase.createClient(cfg.url, cfg.key, { auth: { persistSession: true, autoRefreshToken: true } });
  const { data } = await client.auth.getSession();
  if (!data.session) return 'login';
  return afterLogin(data.session.user);
}
async function afterLogin(user) {
  sync.user = { id: user.id, email: user.email };
  // instant start from this device's cache, then refresh from the cloud
  db = normalize(JSON.parse(localStorage.getItem(cacheKey()) || 'null') || {}); touch();
  pending = new Map((JSON.parse(localStorage.getItem(pendKey()) || '[]')).map(r => [r.coll + '|' + r.id, r]));
  snap = snapshot(db); for (const k of pending.keys()) snap.delete(k);
  const { data: me, error } = await client.from('members').select('user_id').eq('user_id', user.id).maybeSingle();
  if (!error && !me) return 'denied';
  try { await pull(); } catch (e) { sync.error = e.message; setState(navigator.onLine ? 'error' : 'offline'); }
  client.channel('records').on('postgres_changes', { event: '*', schema: 'public', table: 'records' }, p => p.new && p.new.id && applyRemote(p.new)).subscribe();
  window.addEventListener('online', async () => { await flush(); try { await pull(); } catch (e) { /* keep cache */ } });
  window.addEventListener('offline', () => setState('offline'));
  flush();
  return 'ready';
}
export async function signIn(email, password) {
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return afterLogin(data.user);
}
export async function resetPassword(email) {
  const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  if (error) throw error;
}
export async function updatePassword(password) {
  const { error } = await client.auth.updateUser({ password });
  if (error) throw error;
}
export async function signOut() {
  await flush();
  if (client) await client.auth.signOut();
  sync.user = null; db = seedAccounting(blank()); touch(); snap = new Map(); pending = new Map();
}

// Copy all data of this device (local mode) into the cloud account.
export function uploadLocal() {
  const local = JSON.parse(localStorage.getItem('dakik.local') || 'null');
  if (!local) return 0;
  db = normalize(local); snap = new Map(); save();
  return pending.size;
}
export function replaceAll(data) { db = normalize(data); save(); notify(true); }
export function reset() { db = normalize({}); save(); notify(true); }

// ---------------------------------------------------------------- exchange rates
// db.rates[date] = { TRY: lira per 1 USD, EUR: euros per 1 USD, manual?: true }
let sortedDates = null;
function dates() { if (!sortedDates) sortedDates = Object.keys(db.rates).sort(); return sortedDates; }
export function ratesChanged() { sortedDates = null; }

// Units of `cur` per 1 USD on `date` (latest known rate on or before that day); 0 if unknown.
export function rateOn(cur, date) {
  if (cur === BASE || !cur) return 1;
  const ds = dates(); if (!ds.length) return 0;
  date = date || today();
  let lo = 0, hi = ds.length - 1, best = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (ds[m] <= date) { best = m; lo = m + 1; } else hi = m - 1; }
  for (let i = best >= 0 ? best : 0; i >= 0 && i < ds.length; i += best >= 0 ? -1 : 1) {
    const r = db.rates[ds[i]]; if (r && r[cur]) return r[cur];
  }
  return 0;
}
export function setRate(date, values) {
  db.rates[date] = Object.assign({}, db.rates[date], values, { manual: true });
  save();
}
// Daily rates. First choice: the Turkish central bank (TCMB) bulletin, collected every working day by
// a scheduled GitHub Action into data/rates-tcmb.json (served with the site). Fallback: ECB rates via
// Frankfurter. Rates typed in by hand are never overwritten. settings.rateType: 'buy' (döviz alış) | 'sell'.
export async function fetchRates(from) {
  const start = from || db.settings.startDate || today();
  let n = 0, got = false;
  try {
    const res = await fetch('data/rates-tcmb.json?d=' + Date.now(), { cache: 'no-store' });
    if (res.ok) {
      const j = await res.json(), sell = db.settings.rateType === 'sell';
      for (const [d, r] of Object.entries(j)) {
        if (d[0] === '_' || !r || !r.TRY) continue;
        got = true;
        if (d < start && db.rates[d] && db.rates[d].src === 'tcmb') continue;
        const cur = db.rates[d];
        if (cur && cur.manual) continue;
        const v = { TRY: sell ? r.TRYs || r.TRY : r.TRY, EUR: sell ? r.EURs || r.EUR : r.EUR, src: 'tcmb' };
        if (!cur || cur.TRY !== v.TRY || cur.EUR !== v.EUR || cur.src !== 'tcmb') { db.rates[d] = v; n++; }
      }
    }
  } catch (e) { console.warn('tcmb', e); }
  if (!got) {
    const res = await fetch(`https://api.frankfurter.app/${start}..?from=USD&to=TRY,EUR`);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json();
    for (const [d, r] of Object.entries(j.rates || {})) {
      if (db.rates[d] && (db.rates[d].manual || db.rates[d].src === 'tcmb')) continue;
      db.rates[d] = { TRY: r.TRY, EUR: r.EUR, src: 'ecb' }; n++;
    }
  }
  if (n) save();
  return n;
}

// ---------------------------------------------------------------- demo data
export function loadDemo() {
  const d = blank();
  d.settings = Object.assign({}, db.settings, { company: 'Call & Rent', startDate: '2026-06-30' });
  const id = () => uid();
  const iso = dt => dt.toISOString().slice(0, 10);
  const now = new Date();
  for (let t = new Date('2026-06-30'), i = 0; t <= now; t.setDate(t.getDate() + 1), i++)
    d.rates[iso(t)] = { TRY: +(40.2 + i * 0.012).toFixed(4), EUR: +(0.857 + Math.sin(i / 20) * 0.01).toFixed(4) };
  const R = (cur, date) => cur === 'USD' ? 1 : d.rates[date][cur];
  const acc = (name, type, cur, opening) => { const a = { id: id(), name, type, cur, opening }; d.accounts.push(a); return a; };
  const cashUSD = acc('الصندوق الرئيسي $', 'cash', 'USD', 15000);
  const cashTRY = acc('صندوق الليرة ₺', 'cash', 'TRY', 150000);
  acc('صندوق اليورو €', 'cash', 'EUR', 1500);
  const bank = acc('Kuveyt Türk ₺', 'bank', 'TRY', 1500000);
  const bankUSD = acc('Kuveyt Türk $', 'bank', 'USD', 20000);
  const card = acc('Kuveyt Türk — Kredi kartı', 'card', 'TRY', 0);
  const emp = acc('صندوق أحمد (موظف)', 'employee', 'TRY', 0);
  const inv = (name, phone) => { const x = { id: id(), name, phone }; d.investors.push(x); return x; };
  const i1 = inv('Mehmet Yılmaz', '+905321112233'), i2 = inv('أبو خالد', '+905339998877'), i3 = inv('Ayşe Demir', '+905301234567');
  const car = (plate, model, year, price, cur, investorId, share, extra = {}) => {
    const pd = '2026-06-30';
    const c = Object.assign({ id: id(), plate, model, year, purchaseDate: pd, purchasePrice: price, cur, rate: R(cur, pd),
      investorId, share, ruleMaint: 'share', ruleIns: 'investor', ruleOther: 'share', lifeYears: 5, salvage: Math.round(price * 0.4) }, extra);
    d.cars.push(c); return c;
  };
  const cars = [
    car('34 ABC 101', 'Toyota Corolla', 2024, 31000, 'USD', i1.id, 70),
    car('34 DKK 202', 'Renault Clio', 2023, 950000, 'TRY', i1.id, 75),
    car('34 FRT 303', 'Hyundai Tucson', 2025, 42000, 'USD', i2.id, 70),
    car('34 GHK 404', 'Fiat Egea', 2023, 820000, 'TRY', i3.id, 75, { ruleIns: 'share' }),
    car('34 MNB 505', 'VW Passat', 2024, 38000, 'USD', '', 0),
    car('34 PRS 606', 'Peugeot 2008', 2024, 27500, 'USD', i2.id, 70),
  ];
  const cust = (name, phone) => { const x = { id: id(), name, phone }; d.customers.push(x); return x; };
  const custs = [cust('Ali Kaya', '+905551110001'), cust('سامر الحلبي', '+905551110002'), cust('John Smith', '+905551110003'),
    cust('Fatma Şahin', '+905551110004'), cust('مريم العلي', '+905551110005'), cust('Global Tours Ltd.', '+905551110006')];
  const sup = (name, category) => { const x = { id: id(), name, category }; d.suppliers.push(x); return x; };
  const s1 = sup('Oto Servis Kartal', 'maintenance'), s2 = sup('Anadolu Sigorta', 'insurance'), s3 = sup('Shell Ataşehir', 'fuel');
  let no = 10450, seed = 7;
  const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  for (let t = new Date('2026-07-01'); t < now; t.setDate(t.getDate() + 3)) {
    for (const c of cars) {
      if (rnd() < 0.55) continue;
      const days = 2 + Math.floor(rnd() * 8);
      const s = new Date(t); const e = new Date(t); e.setDate(e.getDate() + days);
      const usd = rnd() < 0.4; const daily = usd ? 70 + Math.round(rnd() * 30) : 2600 + Math.round(rnd() * 1200);
      const closed = e < new Date(now.getTime() - 7 * 864e5);
      const date = iso(s);
      const k = { id: id(), no: String(no++), date, end: iso(e), customerId: custs[Math.floor(rnd() * custs.length)].id, carId: c.id,
        amount: daily * days, cur: usd ? 'USD' : 'TRY', rate: R(usd ? 'USD' : 'TRY', date), status: closed ? 'closed' : 'open',
        closeDate: closed ? iso(e) : '', extras: {}, src: 'import' };
      if (closed && !usd) { k.extras.hgs = Math.round(rnd() * 600); if (rnd() < 0.3) k.extras.cleaning = 750; if (rnd() < 0.2) k.extras.km = 1200; }
      d.contracts.push(k);
      if (rnd() < 0.85 || !closed) {
        const total = k.amount + Object.values(k.extras).reduce((a, b) => a + (+b || 0), 0);
        const payAcc = usd ? (rnd() < 0.5 ? cashUSD : bankUSD) : (rnd() < 0.6 ? bank : (rnd() < 0.6 ? cashTRY : emp));
        if (closed || rnd() < 0.5)
          d.moves.push({ id: id(), date: k.closeDate || date, accountId: payAcc.id, dir: 'in', amount: total, rate: k.rate,
            kind: 'receipt', partyId: k.customerId, contractId: k.id, note: 'Sözleşme ' + k.no });
      }
    }
  }
  for (let m = 6; m <= now.getMonth(); m++) {
    const ds = day => { const x = iso(new Date(Date.UTC(2026, m, day))); return x > iso(now) ? iso(now) : x; };
    const bill = (o) => { const b = Object.assign({ id: id(), cur: 'TRY' }, o); b.rate = R(b.cur, b.date); d.bills.push(b); return b; };
    bill({ date: ds(5), category: 'rent', amount: 45000, accountId: bank.id, note: 'Ofis kirası' });
    bill({ date: ds(28), category: 'salary', amount: 90000, accountId: bank.id, note: 'Maaşlar' });
    bill({ date: ds(12), category: 'admin', amount: 8500, accountId: card.id, note: 'Kırtasiye, internet' });
    for (const c of cars) {
      if (rnd() < 0.5) bill({ date: ds(8 + Math.floor(rnd() * 15)), supplierId: s1.id, carId: c.id, category: 'maintenance', amount: 3000 + Math.round(rnd() * 12000), accountId: '', note: 'Periyodik bakım' });
      bill({ date: ds(3), supplierId: s2.id, carId: c.id, category: 'insurance', amount: 4200, accountId: '', note: 'Kasko taksit' });
      if (rnd() < 0.6) bill({ date: ds(15), supplierId: s3.id, carId: c.id, category: 'fuel', amount: 1500 + Math.round(rnd() * 2000), accountId: card.id, note: '' });
    }
    const mv = o => d.moves.push(Object.assign({ id: id(), rate: R('TRY', o.date) }, o));
    mv({ date: ds(20), accountId: bank.id, dir: 'out', amount: 60000, kind: 'supplier', partyId: s1.id, note: 'Servis ödemesi' });
    mv({ date: ds(20), accountId: bank.id, dir: 'out', amount: 25200, kind: 'supplier', partyId: s2.id, note: 'Sigorta ödemesi' });
    if (m > 6) for (const x of [i1, i2, i3]) d.moves.push({ id: id(), date: ds(10), accountId: bankUSD.id, dir: 'out', amount: 1000, rate: 1, kind: 'investor', partyId: x.id, note: 'Aylık dağıtım' });
    mv({ date: ds(25), accountId: emp.id, dir: 'out', amount: 15000, kind: 'transfer', transferId: 'tr' + m, note: 'Kasaya devir' });
    mv({ date: ds(25), accountId: cashTRY.id, dir: 'in', amount: 15000, kind: 'transfer', transferId: 'tr' + m, note: 'Kasaya devir' });
  }
  for (const b of d.bills) if (b.accountId) d.moves.push({ id: id(), date: b.date, accountId: b.accountId, dir: 'out', amount: b.amount, rate: b.rate, kind: b.supplierId ? 'supplier' : 'expense', partyId: b.supplierId || '', billId: b.id, note: b.note });
  d.moves.push({ id: id(), date: iso(now), accountId: bank.id, dir: 'in', amount: 18500, rate: R('TRY', iso(now)), kind: 'unassigned', note: 'FAST GELEN GLOBAL TOURS LTD', imported: true });
  d.rules.push({ id: id(), keyword: 'SHELL', kind: 'supplier', partyId: s3.id });
  // cheques and notes in different stages
  if (iso(now) >= '2026-12-01') {
    const later = k => { const x = new Date(now); x.setDate(x.getDate() + k); return iso(x); };
    const chq = (o, log = []) => { const c = Object.assign({ id: id(), form: 'cek', cur: 'TRY', bank: 'Kuveyt Türk' }, o, { log }); c.rate = R(c.cur, c.date); d.checks.push(c); return c; };
    const collect = (c, date, acc, dir) => { const m = { id: id(), date, accountId: acc.id, dir, amount: c.amount, rate: R(acc.cur, date), kind: 'other', glAccount: dir === 'in' ? 'a101_02' : 'a103', checkId: c.id, note: 'Çek ' + c.no }; d.moves.push(m); return m.id; };
    const c1 = chq({ type: 'in', no: 'KT-100231', partyId: custs[5].id, amount: 45000, date: '2026-09-15', due: '2026-10-15', bank: 'Garanti BBVA', branch: 'Kadıköy' });
    c1.log = [{ date: '2026-10-10', act: 'deposit', accountId: bank.id }, { date: '2026-10-15', act: 'collect', accountId: bank.id, moveId: collect(c1, '2026-10-15', bank, 'in') }];
    chq({ type: 'in', no: 'ZB-552190', partyId: custs[0].id, amount: 32000, date: '2026-11-20', due: later(20), bank: 'Ziraat Bankası' });
    chq({ type: 'in', form: 'senet', no: 'S-0045', partyId: custs[3].id, amount: 1500, cur: 'USD', date: '2026-11-01', due: later(45), bank: '' });
    chq({ type: 'in', no: 'IS-778812', partyId: custs[2].id, amount: 18000, date: '2026-10-01', due: '2026-11-05', bank: 'İş Bankası' }, [{ date: '2026-10-20', act: 'endorse', to: s1.id }]);
    chq({ type: 'in', no: 'GB-330011', partyId: custs[1].id, amount: 12000, date: '2026-10-05', due: '2026-11-01', bank: 'Garanti BBVA', drawer: 'Ahmet Öz' }, [{ date: '2026-11-02', act: 'bounce' }]);
    chq({ type: 'out', no: 'KT-900120', partyId: s2.id, amount: 25200, date: '2026-11-25', due: later(10) });
    const c7 = chq({ type: 'out', no: 'KT-900101', partyId: s1.id, amount: 40000, date: '2026-10-25', due: '2026-11-25' });
    c7.log = [{ date: '2026-11-25', act: 'pay', accountId: bank.id, moveId: collect(c7, '2026-11-25', bank, 'out') }];
  }
  d.recurring.push({ id: id(), name: 'Ofis kirası', kind: 'bill', every: 1, day: 5, start: '2027-01-01', cur: 'TRY', amount: 45000, category: 'rent', accountId: bank.id, active: true },
    { id: id(), name: 'Kasko taksiti — Anadolu Sigorta', kind: 'bill', every: 1, day: 3, start: '2027-01-01', cur: 'TRY', amount: 25200, category: 'insurance', supplierId: s2.id, active: true });
  replaceAll(d);
}
