// Fleet details as in Eganis "Araç Tanımı": vehicle data, official data, reminders, other info,
// and the per-car records (insurance & inspection, tyres, maintenance, HGS & fines, usage, documents, km history),
// plus the import of the Eganis vehicle list (Excel) and the reminders shown on the dashboard.
// Car records live in the `carlogs` collection; they are operational records and do not post to the ledger
// (expenses that cost money are entered as bills, as before).
import { t } from './i18n.js';
import { db, save, upsert, remove, byId, uid, today, rateOn, BASE, CURS, SYM } from './store.js';
import { h, money, fdate, toast, modal, form, table, badge, readSheet, parseDate, parseAmount } from './ui.js';

const vals = k => db.cars.map(c => c[k]).filter(Boolean);
const curOpts = () => CURS.map(c => [c, SYM[c] + ' ' + t(c)]);
const sel = (prefix, keys) => keys.map(k => [k, t(prefix + k)]);
export const CAR_STATUS = ['rent', 'sale', 'closed', 'passive', 'sold'];

// Vehicle fields, grouped in the same tabs as Eganis. `tab` labels are added by the caller's language.
export function carInfoFields() {
  const T1 = t('v_tabInfo'), T2 = t('v_tabOther'), T3 = t('v_tabPrices');
  return [
    { tab: T1, type: 'section', label: t('v_general') },
    { tab: T1, k: 'plate', label: t('plate'), req: 1 },
    { tab: T1, k: 'status', label: t('v_status'), type: 'select', options: sel('v_st_', CAR_STATUS) },
    { tab: T1, k: 'branch', label: t('v_branch'), type: 'combo', options: ['Merkez', ...vals('branch')] },
    { tab: T1, k: 'kind', label: t('v_kind'), type: 'combo', options: ['Otomobil', 'Minibüs', 'Kamyonet', 'Motosiklet', ...vals('kind')] },
    { tab: T1, k: 'brand', label: t('v_brand'), type: 'combo', options: vals('brand') },
    { tab: T1, k: 'model', label: t('model'), type: 'combo', options: vals('model') },
    { tab: T1, k: 'version', label: t('v_version'), type: 'combo', options: vals('version') },
    { tab: T1, k: 'pack', label: t('v_pack'), type: 'combo', options: vals('pack') },
    { tab: T1, k: 'group', label: t('v_group'), type: 'combo', options: vals('group') },
    { tab: T1, k: 'body', label: t('v_body'), type: 'combo', options: ['Sedan', 'Hatchback', 'SUV', 'Station Wagon', 'Minivan', 'Pickup', ...vals('body')] },
    { tab: T1, k: 'fuel', label: t('v_fuel'), type: 'combo', options: ['Benzin', 'Dizel', 'Hibrit', 'Elektrik', 'LPG', ...vals('fuel')] },
    { tab: T1, k: 'gear', label: t('v_gear'), type: 'combo', options: ['Otomatik', 'Manuel', ...vals('gear')] },
    { tab: T1, k: 'year', label: t('year'), type: 'number' },
    { tab: T1, k: 'color', label: t('v_color'), type: 'combo', options: ['Beyaz', 'Siyah', 'Gri', 'Kırmızı', 'Mavi', ...vals('color')] },
    { tab: T1, k: 'hp', label: t('v_hp'), type: 'number' }, { tab: T1, k: 'cc', label: t('v_cc'), type: 'number' },
    { tab: T1, type: 'section', label: t('v_official') },
    { tab: T1, k: 'chassis', label: t('v_chassis') }, { tab: T1, k: 'engineNo', label: t('v_engineNo') },
    { tab: T1, k: 'regDate', label: t('v_regDate'), type: 'date' }, { tab: T1, k: 'licenseNo', label: t('v_licenseNo') },
    { tab: T1, type: 'section', label: t('v_reminders') },
    { tab: T1, k: 'responsible', label: t('v_responsible'), type: 'combo', options: vals('responsible') },
    { tab: T1, k: 'km', label: t('v_km'), type: 'number' }, { tab: T1, k: 'nextService', label: t('v_nextService'), type: 'number', help: t('v_nextServiceHelp') },
    { tab: T1, k: 'inspEnd', label: t('v_inspEnd'), type: 'date' }, { tab: T1, k: 'insEnd', label: t('v_insEnd'), type: 'date' },
    { tab: T1, k: 'kaskoEnd', label: t('v_kaskoEnd'), type: 'date' }, { tab: T1, k: 'emissionEnd', label: t('v_emissionEnd'), type: 'date' },
    { tab: T2, k: 'kaskoValue', label: t('v_kaskoValue'), type: 'number' },
    { tab: T2, type: 'section', label: t('v_estimate') },
    { tab: T2, k: 'estMin', label: t('v_min'), type: 'number' }, { tab: T2, k: 'estMax', label: t('v_max'), type: 'number' },
    { tab: T2, k: 'estCur', label: t('currency'), type: 'select', options: [['', '—'], ...curOpts()] },
    { tab: T2, k: 'note', label: t('note'), type: 'textarea', full: 1 },
    { tab: T3, k: 'priceList', label: t('v_priceList'), type: 'combo', options: vals('priceList') },
    { tab: T3, k: 'rentPrice', label: t('v_rentPrice'), type: 'number' },
    { tab: T3, k: 'rentCur', label: t('currency'), type: 'select', options: curOpts() },
    { tab: T3, k: 'supplierId', label: t('supplier'), type: 'select', options: [['', t('none')], ...db.suppliers.map(s => [s.id, s.name])] },
    { tab: T3, k: 'leaseCost', label: t('gm_leaseCost'), type: 'number', help: t('gm_leaseCostHelp') },
    { tab: T3, k: 'leaseCur', label: t('currency'), type: 'select', options: curOpts() },
  ];
}

// Availability, as Eganis' "Araç Durumu": on rent (until …) / available / for sale / closed / sold.
export function carStatus(c, on = today()) {
  if (c.saleDate && c.saleDate <= on) return { txt: t('sold'), kind: '' };
  const k = db.contracts.filter(x => x.carId === c.id && x.status !== 'closed' && x.date <= on).sort((a, b) => a.date < b.date ? 1 : -1)[0];
  if (k) return { txt: t('v_onRent') + (k.end ? ' (' + fdate(k.end) + ')' : ''), kind: 'info' };
  if (c.status === 'sale') return { txt: t('v_st_sale'), kind: 'warn' };
  if (c.status === 'sold') return { txt: t('sold'), kind: '' };
  if (c.status === 'passive') return { txt: t('v_st_passive'), kind: '' };
  if (c.status === 'closed') return { txt: t('v_st_closed'), kind: '' };
  return { txt: t('v_available'), kind: 'ok' };
}

// Reminders: expiry dates within `days` (or past) and service km reached.
const DUE = ['inspEnd', 'insEnd', 'kaskoEnd', 'emissionEnd'];
export function carDue(c, days = 30) {
  if (c.saleDate || c.status === 'sold' || c.status === 'passive') return [];
  const lim = new Date(Date.now() + days * 864e5).toISOString().slice(0, 10), now = today(), out = [];
  for (const k of DUE) if (c[k] && c[k] <= lim) out.push({ k, txt: t('v_' + k) + ': ' + fdate(c[k]), late: c[k] < now });
  if (Number(c.nextService) && Number(c.km) && Number(c.km) >= Number(c.nextService) - 1000)
    out.push({ k: 'service', txt: t('v_serviceDue') + ': ' + Number(c.nextService).toLocaleString('en-US') + ' km', late: Number(c.km) >= Number(c.nextService) });
  return out;
}
export const dueBadges = c => carDue(c).map(d => badge(d.txt, d.late ? 'bad' : 'warn'));
export const fleetDue = () => db.cars.filter(c => carDue(c).length).length;

// ---------- per-car records ----------
const SPEC = {
  ins: {
    fields: () => [
      { k: 'type', label: t('type'), type: 'select', options: sel('v_it_', ['traffic', 'kasko', 'insp', 'emission', 'imm', 'other']) },
      { k: 'company', label: t('v_company'), type: 'combo', options: db.carlogs.map(x => x.company) },
      { k: 'start', label: t('startDate'), type: 'date' }, { k: 'end', label: t('endDate'), type: 'date', req: 1 },
      { k: 'amount', label: t('amount'), type: 'number' }, { k: 'cur', label: t('currency'), type: 'select', options: curOpts() },
      { k: 'tramer', label: t('v_tramer'), type: 'number' }, { k: 'agency', label: t('v_agency') }, { k: 'policy', label: t('v_policy') },
      { k: 'note', label: t('note'), type: 'textarea', full: 1 }],
    cols: () => [col('type', x => t('v_it_' + x.type)), col('v_company', x => x.company || ''), col('startDate', x => fdate(x.start), 'start'), col('endDate', x => fdate(x.end), 'end'),
      ncol('amount', x => x.amount ? money(x.amount, x.cur) : ''), ncol('v_tramer', x => x.tramer ? money(x.tramer, 'TRY') : ''), col('v_agency', x => x.agency || ''), col('v_policy', x => x.policy || '')],
    after: (c, x) => { const k = { traffic: 'insEnd', kasko: 'kaskoEnd', insp: 'inspEnd', emission: 'emissionEnd' }[x.type]; if (k && x.end && (!c[k] || x.end > c[k])) c[k] = x.end; },
  },
  tyre: {
    fields: () => [
      { k: 'season', label: t('v_season'), type: 'select', options: sel('v_ts_', ['summer', 'winter', 'all']) },
      { k: 'brand', label: t('v_brand'), type: 'combo', options: db.carlogs.filter(x => x.kind === 'tyre').map(x => x.brand) },
      { k: 'size', label: t('v_size'), help: '205/55 R16' }, { k: 'qty', label: t('v_qty'), type: 'number' },
      { k: 'date', label: t('v_fitDate'), type: 'date', req: 1 }, { k: 'km', label: t('v_km'), type: 'number' },
      { k: 'place', label: t('v_tyrePlace'), type: 'select', options: sel('v_tp_', ['oncar', 'storage', 'scrap']) }, { k: 'location', label: t('v_storage') },
      { k: 'note', label: t('note'), type: 'textarea', full: 1 }],
    cols: () => [col('v_season', x => t('v_ts_' + x.season)), col('v_brand', x => x.brand || ''), col('v_size', x => x.size || ''), ncol('v_qty', x => x.qty ? String(x.qty) : ''),
      col('v_fitDate', x => fdate(x.date), 'date'), ncol('v_km', x => km(x.km)), col('v_tyrePlace', x => t('v_tp_' + (x.place || 'oncar')) + (x.location ? ' · ' + x.location : ''))],
  },
  maint: {
    fields: () => [
      { k: 'mtype', label: t('type'), type: 'select', options: sel('v_mt_', ['periodic', 'repair', 'body', 'tyre', 'glass', 'other']) },
      { k: 'date', label: t('date'), type: 'date', req: 1 }, { k: 'desc', label: t('description'), full: 1 },
      { k: 'km', label: t('v_km'), type: 'number' }, { k: 'nextKm', label: t('v_nextKm'), type: 'number' },
      { k: 'amount', label: t('amount'), type: 'number' }, { k: 'cur', label: t('currency'), type: 'select', options: curOpts() }],
    cols: () => [col('type', x => t('v_mt_' + x.mtype)), col('date', x => fdate(x.date), 'date'), col('description', x => x.desc || ''), ncol('v_km', x => km(x.km)), ncol('v_nextKm', x => km(x.nextKm)),
      ncol('amount', x => x.amount ? money(x.amount, x.cur) : '')],
    after: (c, x) => { if (Number(x.nextKm) && (!c.svcFrom || x.date >= c.svcFrom)) { c.nextService = Number(x.nextKm); c.svcFrom = x.date; } },
  },
  hgs: {
    fields: () => [
      { k: 'htype', label: t('type'), type: 'select', options: sel('v_ht_', ['hgs', 'fine']) },
      { k: 'date', label: t('date'), type: 'date', req: 1 }, { k: 'amount', label: t('amount'), type: 'number', req: 1 },
      { k: 'cur', label: t('currency'), type: 'select', options: curOpts() },
      { k: 'party', label: t('v_party'), type: 'select', options: sel('v_pt_', ['customer', 'company', 'investor', 'staff']) },
      { k: 'customerId', label: t('customer'), type: 'select', options: [['', t('none')], ...db.customers.map(x => [x.id, x.name])] },
      { k: 'note', label: t('note'), type: 'textarea', full: 1 }],
    cols: () => [col('type', x => t('v_ht_' + x.htype)), col('date', x => fdate(x.date), 'date'), ncol('amount', x => money(x.amount, x.cur)),
      col('v_party', x => t('v_pt_' + (x.party || 'company'))), col('customer', x => (byId('customers', x.customerId) || {}).name || '')],
  },
  use: {
    fields: () => [
      { k: 'start', label: t('startDate'), type: 'date', req: 1 }, { k: 'startKm', label: t('v_startKm'), type: 'number' },
      { k: 'end', label: t('endDate'), type: 'date' }, { k: 'endKm', label: t('v_endKm'), type: 'number' },
      { k: 'user', label: t('v_user'), type: 'combo', options: db.carlogs.filter(x => x.kind === 'use').map(x => x.user) },
      { k: 'reason', label: t('v_reason'), type: 'combo', options: [t('v_r_service'), t('v_r_transfer'), t('v_r_staff'), t('v_r_replace')] },
      { k: 'note', label: t('description'), type: 'textarea', full: 1 }],
    cols: () => [col('startDate', x => fdate(x.start), 'start'), ncol('v_startKm', x => km(x.startKm)), col('endDate', x => fdate(x.end), 'end'), ncol('v_endKm', x => km(x.endKm)),
      col('v_user', x => x.user || ''), col('v_reason', x => x.reason || ''), col('description', x => x.note || '')],
  },
  doc: {
    fields: () => [
      { k: 'dtype', label: t('type'), type: 'select', options: sel('v_dt_', ['tyreForm', 'photos', 'expertise', 'traffic', 'kasko', 'license', 'other']) },
      { k: 'desc', label: t('description') }, { k: 'rev', label: t('v_rev') },
      { k: 'url', label: t('v_link'), type: 'url', req: 1, full: 1, help: t('v_linkHelp') }],
    cols: () => [col('type', x => t('v_dt_' + x.dtype)), col('description', x => x.desc || ''), col('v_rev', x => x.rev || ''),
      { label: t('v_link'), get: x => x.url ? h('a', { href: x.url, target: '_blank', rel: 'noopener' }, '↗ ' + t('v_open')) : '' }],
  },
  km: {
    fields: () => [{ k: 'date', label: t('date'), type: 'date', req: 1 }, { k: 'km', label: t('v_km'), type: 'number', req: 1 }, { k: 'note', label: t('note') }],
    cols: () => [],
  },
};
const km = v => Number(v) ? Number(v).toLocaleString('en-US') : '';
const col = (key, get, sortKey) => ({ label: t(key), get, sort: sortKey ? (x => x[sortKey] || '') : undefined });
const ncol = (key, get) => ({ label: t(key), num: 1, get });
const logsOf = (c, kind) => db.carlogs.filter(x => x.carId === c.id && x.kind === kind);

// Every km reading the car has: records with a km, contracts, and manual readings.
export function kmHistory(c) {
  const out = [];
  for (const x of db.carlogs.filter(l => l.carId === c.id)) {
    const src = t('v_tab_' + x.kind);
    if (x.kind === 'km' || x.kind === 'maint' || x.kind === 'tyre') { if (Number(x.km)) out.push({ date: x.date, km: +x.km, src, note: x.note || x.desc || '', log: x }); }
    else if (x.kind === 'use') { if (Number(x.startKm)) out.push({ date: x.start, km: +x.startKm, src, note: x.user || '', log: x }); if (Number(x.endKm)) out.push({ date: x.end || x.start, km: +x.endKm, src, note: x.user || '', log: x }); }
  }
  for (const k of db.contracts.filter(k => k.carId === c.id)) {
    if (Number(k.kmOut)) out.push({ date: k.date, km: +k.kmOut, src: t('v_contract') + ' ' + k.no, note: '' });
    if (Number(k.kmIn)) out.push({ date: k.closeDate || k.end || k.date, km: +k.kmIn, src: t('v_contract') + ' ' + k.no, note: '' });
  }
  return out.sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : b.km - a.km);
}
function bumpKm(c) { const top = Math.max(0, ...kmHistory(c).map(x => x.km)); if (top > (Number(c.km) || 0)) c.km = top; }

function logForm(c, kind, x, redraw) {
  const rec = Object.assign({ cur: kind === 'hgs' || kind === 'maint' || kind === 'ins' ? 'TRY' : BASE, date: today(), start: today() }, x);
  let m;
  const f = form(SPEC[kind].fields(), rec, v => {
    const out = Object.assign({}, x, v, { kind, carId: c.id });
    if (!out.id) out.id = uid();
    upsert('carlogs', out);
    const car = Object.assign({}, byId('cars', c.id));
    if (SPEC[kind].after) SPEC[kind].after(car, out);
    bumpKm(car);
    if (JSON.stringify(car) !== JSON.stringify(byId('cars', c.id))) { upsert('cars', car); Object.assign(c, car); }
    m.close(); redraw();
  });
  m = modal(t('v_tab_' + kind) + ' — ' + c.plate, [f, x.id ? h('div', { class: 'row' }, h('span', { class: 'grow' }),
    h('button', { class: 'danger', onclick: () => { if (!confirm(t('confirmDelete'))) return; remove('carlogs', x.id); m.close(); redraw(); } }, t('del'))) : null]);
}

const TABS = ['fin', 'ins', 'tyre', 'maint', 'hgs', 'use', 'doc', 'km', 'contracts'];
// Tabbed body of the car window. `fin` is the existing financial card, built by the caller.
export function carTabs(c, finNode, extra = {}) {
  let cur = 'fin';
  const body = h('div'), bar = h('div', { class: 'tabs no-print' });
  const draw = () => {
    bar.replaceChildren(...TABS.map(k => h('button', { class: k === cur ? 'on' : '', onclick: () => { cur = k; draw(); } }, t('v_tab_' + k),
      k !== 'fin' && k !== 'contracts' && k !== 'km' && logsOf(c, k).length ? ' (' + logsOf(c, k).length + ')' : '')));
    if (cur === 'fin') { body.replaceChildren(finNode()); return; }
    if (cur === 'contracts') {
      const ks = db.contracts.filter(k => k.carId === c.id).sort((a, b) => a.date < b.date ? 1 : -1);
      body.replaceChildren(table([{ label: t('contractNo'), get: k => k.no || '' }, { label: t('customer'), get: k => (byId('customers', k.customerId) || {}).name || '' },
        { label: t('startDate'), get: k => fdate(k.date), sort: k => k.date }, { label: t('endDate'), get: k => fdate(k.end), sort: k => k.end || '' },
        { label: t('amount'), num: 1, get: k => money(k.amount, k.cur) }, { label: t('status'), get: k => k.status === 'closed' ? badge(t('closed')) : badge(t('open'), 'info') }],
      ks, { onRow: k => { location.hash = '#contracts/' + k.id; } }));
      return;
    }
    if (cur === 'km') {
      const list = kmHistory(c);
      body.replaceChildren(h('div', { class: 'row' }, h('strong', null, t('v_km') + ': ' + (km(c.km) || '—')), h('span', { class: 'grow' }),
        h('button', { class: 'primary', onclick: () => logForm(c, 'km', {}, draw) }, '+ ' + t('v_addKm'))),
      table([{ label: t('date'), get: x => fdate(x.date), sort: x => x.date }, { label: t('v_km'), num: 1, get: x => km(x.km), sort: x => x.km },
        { label: t('v_source'), get: x => x.src }, { label: t('note'), get: x => x.note }], list, { onRow: x => x.log && logForm(c, x.log.kind, x.log, draw) }));
      return;
    }
    const list = logsOf(c, cur).sort((a, b) => (a.date || a.start || a.end) < (b.date || b.start || b.end) ? 1 : -1);
    body.replaceChildren(h('div', { class: 'row' }, cur === 'maint' && extra.bills ? h('span', { class: 'muted' }, t('v_maintHelp')) : null, h('span', { class: 'grow' }),
      h('button', { class: 'primary', onclick: () => logForm(c, cur, {}, draw) }, '+ ' + t('v_new_' + cur))),
    table(SPEC[cur].cols(), list, { onRow: x => logForm(c, cur, x, draw) }),
    cur === 'maint' && extra.bills ? h('div', null, h('h3', null, t('v_billsOfCar')), extra.bills()) : null);
  };
  draw();
  return h('div', null, bar, body);
}

// ---------- import the Eganis vehicle list (Excel) ----------
const tr = s => String(s || '').toLocaleLowerCase('tr').replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ç/g, 'c').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/[^a-z0-9]/g, '');
const MAP = [ // [header start, field, kind]
  ['aracplakasi', 'plate'], ['plaka', 'plate'], ['aracdurumu', 'egStatus'], ['durum', 'egStatus'], ['sube', 'branch'], ['cins', 'kind'], ['marka', 'brand'],
  ['modelyili', 'year', 'num'], ['model', 'model'], ['versiyon', 'version'], ['paket', 'pack'], ['kasatipi', 'body'], ['yakit', 'fuel'], ['vites', 'gear'],
  ['renk', 'color'], ['aracgrubu', 'group'], ['motorguc', 'hp', 'num'], ['motorhac', 'cc', 'num'], ['sasen', 'chassis'], ['motorno', 'engineNo'],
  ['ilktescil', 'regDate', 'date'], ['ruhsat', 'licenseNo'], ['aracsorumlusu', 'responsible'], ['arackm', 'km', 'num'], ['sonrakibakim', 'nextService', 'num'],
  ['muayene', 'inspEnd', 'date'], ['sigorta', 'insEnd', 'date'], ['kasko degeri', 'kaskoValue', 'num'], ['kaskodeger', 'kaskoValue', 'num'], ['kasko', 'kaskoEnd', 'date'],
  ['egzoz', 'emissionEnd', 'date'], ['fiyatlistesi', 'priceList'], ['aracsahibi', 'owner'], ['tedarikci', 'supplier'], ['kiralamafiyati', 'rentPrice', 'num'],
  ['notlar', 'note'], ['kayittarihi', 'egCreated', 'date'], ['olusturan', 'egCreatedBy'], ['guncellemetar', 'egUpdated', 'date'], ['songuncelleyen', 'egUpdatedBy'],
].map(([k, f, ty]) => [tr(k), f, ty]);
export function mapHeaders(headers) {
  const used = new Set(), out = {};
  for (const hd of headers) {
    const n = tr(hd); if (!n) continue;
    const hit = MAP.find(([k, f]) => !used.has(f) && (n === k || n.startsWith(k)));
    if (hit) { used.add(hit[1]); out[hd] = hit; }
  }
  return out;
}
const plateKey = p => String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const fmtPlate = p => plateKey(p).replace(/^(\d{2})([A-Z]{1,3})(\d{2,4})$/, '$1 $2 $3');
export function planEganisCars(rows) {
  if (!rows.length) return { add: [], upd: [], skip: 0, map: {} };
  const map = mapHeaders(Object.keys(rows[0]));
  const add = [], upd = []; let skip = 0;
  for (const r of rows) {
    const v = {};
    for (const [hd, [, f, ty]] of Object.entries(map)) {
      const raw = r[hd]; if (raw === '' || raw == null) continue;
      v[f] = ty === 'num' ? parseAmount(raw) : ty === 'date' ? parseDate(raw) : String(raw).trim();
    }
    if (!plateKey(v.plate)) { skip++; continue; }
    const st = tr(v.egStatus);
    if (st) v.status = st.includes('satildi') ? 'sold' : st.includes('satilik') ? 'sale' : st.includes('pasif') ? 'passive' : st.includes('kapal') || st.includes('kapat') ? 'closed' : 'rent';
    if (v.owner) { const o = tr(v.owner); if (o && !o.startsWith('sirket')) { const inv = db.investors.find(i => tr(i.name) === o); if (inv) v.investorId = inv.id; else v.ownerName = v.owner; } }
    delete v.owner;
    if (v.supplier) { const s = db.suppliers.find(x => tr(x.name) === tr(v.supplier)); if (s) v.supplierId = s.id; else v.supplierName = v.supplier; delete v.supplier; }
    for (const k of Object.keys(v)) if (v[k] === '' || (typeof v[k] === 'number' && !v[k] && k !== 'year')) delete v[k];
    const ex = db.cars.find(c => plateKey(c.plate) === plateKey(v.plate));
    if (ex) { delete v.plate; upd.push({ car: ex, v }); }
    else add.push(Object.assign({ id: uid(), cur: 'TRY', rate: rateOn('TRY', today()) || 0, share: 0, ruleMaint: 'share', ruleIns: 'investor', ruleOther: 'share', lifeYears: 5, src: 'eganis' }, v, { plate: fmtPlate(v.plate) }));
  }
  return { add, upd, skip, map };
}
export function importEganisCars(done) {
  const fileIn = h('input', { type: 'file', accept: '.xlsx,.xls,.csv' });
  const area = h('div');
  const m = modal(t('v_importTitle'), [h('p', { class: 'muted' }, t('v_importHelp')), fileIn, area], { wide: 1 });
  fileIn.addEventListener('change', async () => {
    const file = fileIn.files[0]; if (!file) return;
    let rows; try { rows = await readSheet(file); } catch (e) { toast(e.message, true); return; }
    const p = planEganisCars(rows);
    if (!Object.values(p.map).some(x => x[1] === 'plate')) { toast(t('v_noPlate'), true); return; }
    const mapped = Object.entries(p.map).map(([hd, [, f]]) => hd + ' → ' + (t('v_' + f) !== 'v_' + f ? t('v_' + f) : t(f)));
    const unmapped = rows.length ? Object.keys(rows[0]).filter(hd => !p.map[hd] && hd.trim() && !/^__EMPTY/.test(hd)) : [];
    area.replaceChildren(
      h('p', null, badge(t('v_new') + ': ' + p.add.length, 'ok'), ' ', badge(t('v_updated') + ': ' + p.upd.length, 'info'), p.skip ? [' ', badge(t('v_skipped') + ': ' + p.skip, 'warn')] : null),
      h('details', null, h('summary', null, t('v_columns') + ' (' + mapped.length + ')'), h('p', { class: 'muted' }, mapped.join(' · ')),
        unmapped.length ? h('p', { class: 'muted' }, t('v_unmapped') + ': ' + unmapped.join(' · ')) : null),
      table([{ label: t('plate'), get: x => x.plate }, { label: t('v_brand'), get: x => x.brand || '' }, { label: t('model'), get: x => x.model || '' }, { label: t('v_km'), num: 1, get: x => km(x.km) }],
        [...p.add, ...p.upd.map(u => Object.assign({ plate: u.car.plate }, u.v))].slice(0, 8)),
      h('div', { class: 'form-actions' }, h('button', { class: 'primary', onclick: () => {
        db.cars.push(...p.add);
        for (const { car, v } of p.upd) Object.assign(car, v);
        save(); toast(t('v_importDone', { n: p.add.length, u: p.upd.length })); m.close(); done && done();
      } }, t('doImport'))));
  });
}
