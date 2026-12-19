// Fetches the Central Bank of the Republic of Türkiye (TCMB) daily exchange rates and keeps
// data/rates-tcmb.json up to date. Run by a scheduled GitHub Action (the site is static and
// TCMB does not allow browser requests from other sites, so the file is served with the site).
// Output: { "YYYY-MM-DD": { TRY, EUR, TRYs, EURs } } — units per 1 USD; TRY/EUR use forex buying
// (döviz alış), TRYs/EURs forex selling (döviz satış). Keyed by the bulletin date.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const FILE = new URL('../data/rates-tcmb.json', import.meta.url);
const FROM = process.env.TCMB_FROM || '2025-01-01';
const data = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {};
const pad = n => String(n).padStart(2, '0');
const iso = d => d.toISOString().slice(0, 10);

export function parse(xml) {
  const tarih = (xml.match(/Tarih="(\d\d)\.(\d\d)\.(\d{4})"/) || []);
  if (!tarih[0]) return null;
  const date = `${tarih[3]}-${tarih[2]}-${tarih[1]}`;
  const cur = code => {
    const m = xml.match(new RegExp(`<Currency[^>]*CurrencyCode="${code}"[\\s\\S]*?</Currency>`));
    if (!m) return null;
    const unit = Number((m[0].match(/<Unit>([\d.]+)<\/Unit>/) || [, 1])[1]) || 1;
    const g = tag => Number((m[0].match(new RegExp(`<${tag}>([\\d.]+)</${tag}>`)) || [])[1]) / unit;
    return { buy: g('ForexBuying'), sell: g('ForexSelling') };
  };
  const usd = cur('USD'), eur = cur('EUR');
  if (!usd || !usd.buy || !eur || !eur.buy) return null;
  const r = x => +x.toFixed(6);
  return { date, rate: { TRY: r(usd.buy), EUR: r(usd.buy / eur.buy), TRYs: r(usd.sell), EURs: r(usd.sell / eur.sell) } };
}

async function get(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'dakik-rates' } });
      if (res.status === 404) return null;
      if (res.ok) return await res.text();
    } catch (e) { /* retry */ }
    await new Promise(r => setTimeout(r, 1500 * (i + 1)));
  }
  return undefined; // network trouble: try again next run
}

async function main() {
  let added = 0;
  // today's bulletin
  const today = await get('https://www.tcmb.gov.tr/kurlar/today.xml');
  const p = today && parse(today);
  if (p && JSON.stringify(data[p.date]) !== JSON.stringify(p.rate)) { data[p.date] = p.rate; added++; }
  // back-fill missing working days (weekends and holidays have no bulletin)
  const done = new Set(Object.keys(data));
  const skip = new Set(data._none || []);
  for (let d = new Date(FROM + 'T00:00:00Z'); d < new Date(Date.now() - 864e5); d.setUTCDate(d.getUTCDate() + 1)) {
    const k = iso(d), wd = d.getUTCDay();
    if (wd === 0 || wd === 6 || done.has(k) || skip.has(k)) continue;
    const y = d.getUTCFullYear(), m = pad(d.getUTCMonth() + 1), dd = pad(d.getUTCDate());
    const xml = await get(`https://www.tcmb.gov.tr/kurlar/${y}${m}/${dd}${m}${y}.xml`);
    const q = xml && parse(xml);
    if (q) { data[q.date] = q.rate; added++; } else if (xml === null && Date.now() - d > 7 * 864e5) skip.add(k); // no bulletin (holiday): remember
  }
  data._none = [...skip].sort();
  const out = Object.fromEntries(Object.keys(data).sort().map(k => [k, data[k]]));
  writeFileSync(FILE, JSON.stringify(out) + '\n');
  console.log('dates:', Object.keys(out).length - 1, 'added:', added);
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e); process.exit(1); });
