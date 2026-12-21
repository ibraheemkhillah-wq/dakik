// App shell: sign-in, navigation, sync status, language and routing (#page/param).
import { t, setLang, LANGS } from './i18n.js';
import { db, prefs, savePrefs, sync, start, signIn, resetPassword, updatePassword, signOut, onSync, fetchRates, today, cloudClient } from './store.js';
import { h, toast, fdate } from './ui.js';
import { markSVG } from './mark.js';
import * as V1 from './views.js';
import * as V2 from './acct.js';
import * as V3 from './checks.js';
import * as V4 from './recurring.js';
import * as V5 from './batches.js';
import * as V6 from './genel.js';
import * as V7 from './finans.js';
const V = Object.assign({}, V1, V2, V3, V4, V5, V6, V7);
const NOT_PAGES = new Set(['setRerender', 'moveForm', 'setAcctRerender', 'registerPayment', 'invoiceForm', 'entryForm', 'entryView', 'payState', 'setChecksRerender', 'setRecurringRerender', 'setBatchesRerender', 'occurrences', 'pendingOf', 'recurringDue', 'nextDate', 'openPayables', 'nextEntryNo', 'linesEditor', 'setGenelRerender', 'gmInvoice', 'gmFis', 'tlKur', 'rateFor', 'setFinansRerender', 'moveEditor']);

// Line icons (24×24, stroke).
const ICONS = {
  dashboard: 'M4 4h7v7H4z M13 4h7v4h-7z M13 10h7v10h-7z M4 13h7v7H4z',
  contracts: 'M7 3h7l5 5v13H7z M14 3v5h5 M10 13h6 M10 17h6',
  customers: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21c0-4 3.6-6 8-6s8 2 8 6',
  collections: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 7v5l3 2',
  cars: 'M3 17v-5l2.5-6h13L21 12v5z M3 12h18 M7.5 17v2 M16.5 17v2 M7 14.5h1 M16 14.5h1',
  investors: 'M21 12a9 9 0 1 1-9-9v9z M15 3.6A9 9 0 0 1 20.4 9H15z',
  suppliers: 'M2 6h12v10H2z M14 10h4l3 3v3h-7 M6 19.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z M17 19.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
  bills: 'M6 3h12v18l-3-2-3 2-3-2-3 2z M9 8h6 M9 12h6 M9 16h3',
  cash: 'M3 7h18v13H3z M3 7l3-3h12v3 M16 13.5h2',
  reports: 'M4 20V11 M10 20V5 M16 20v-6 M21 20H3',
  rates: 'M4 8h15l-4-4 M20 16H5l4 4',
  settings: 'M4 6h9 M17 6h3 M4 12h3 M11 12h9 M4 18h11 M19 18h1 M15 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4z M9 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z M17 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  logout: 'M15 4h4v16h-4 M10 8l-4 4 4 4 M6 12h10',
  recurring: 'M4 12a8 8 0 0 1 14-5.3 M20 4v4h-4 M20 12a8 8 0 0 1-14 5.3 M4 20v-4h4',
  batches: 'M4 6h16 M4 12h16 M4 18h10 M18 16l2 2-2 2',
  checks: 'M3 7h18v10H3z M7 11h6 M7 14h3 M16 13.5l1.5 1.5 2.5-3',
  invoices: 'M6 3h12v18H6z M9 7h6 M9 11h6 M9 15h3 M14 15h1',
  journal: 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z M5 17a3 3 0 0 1 3-3h11 M9 8h6',
  ledger: 'M4 4h16v16H4z M4 9h16 M4 14h16 M10 4v16',
  assets: 'M4 20V9l8-5 8 5v11z M9 20v-6h6v6',
  loans: 'M3 10l9-6 9 6 M5 10v8 M9.5 10v8 M14.5 10v8 M19 10v8 M3 20h18',
  budgets: 'M12 3v9h9 M12 3a9 9 0 1 0 9 9',
  closing: 'M7 11V7a5 5 0 0 1 10 0v4 M5 11h14v10H5z M12 15v2',
  fnReceipt: 'M12 3v12 M7 10l5 5 5-5 M4 19h16',
  fnPayment: 'M12 15V3 M7 8l5-5 5 5 M4 19h16',
  fnReceiptRep: 'M4 20V10 M9 20V4 M14 20v-8 M19 20v-5 M3 20h18 M16 4l2 2 3-3',
  fnPaymentRep: 'M4 20V10 M9 20V4 M14 20v-8 M19 20v-5 M3 20h18 M16 6h5',
  gmMonthly: 'M4 5h16v15H4z M4 9h16 M8 3v4 M16 3v4 M8 13h3 M8 16h6 M15 13l1.5 1.5L19 12',
  gmSales: 'M6 3h12v18l-3-2-3 2-3-2-3 2z M9 8h6 M9 12h6 M12 14v4 M10 16h4',
  gmExpense: 'M6 3h12v18l-3-2-3 2-3-2-3 2z M9 8h6 M9 12h6 M10 16h4',
  gmEdoc: 'M4 6l8 6 8-6 M4 6h16v12H4z M15 18l2 2 4-4',
  gmVoucher: 'M5 3h14v18H5z M8 7h8 M8 11h8 M8 15h2 M14 15h2 M8 18h8',
  accounting: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7 7 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z',
};
export function icon(name, size = 18) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', size); svg.setAttribute('height', size);
  svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('class', 'ico');
  const p = document.createElementNS(ns, 'path'); p.setAttribute('d', ICONS[name]); svg.append(p);
  return svg;
}
export function logoMark(size = 36, white) {
  const wrap = h('span', { class: 'logo-mark', style: `width:${size}px;height:${size}px` });
  wrap.innerHTML = markSVG({ size, tile: white ? 'glass' : 'dark' });
  return wrap;
}
const initials = s => (s || '?').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';

const GROUPS = [
  [null, ['dashboard']],
  ['grp_ops', ['contracts', 'customers', 'collections']],
  ['grp_fleet', ['cars', 'investors']],
  ['grp_fin', ['invoices', 'suppliers', 'bills', 'cash', 'checks', 'batches', 'reports', 'rates']],
  ['grp_fn', ['fnReceipt', 'fnPayment', 'fnReceiptRep', 'fnPaymentRep']],
  ['grp_gm', ['gmMonthly', 'gmSales', 'gmExpense', 'gmEdoc', 'gmVoucher']],
  ['grp_acc', ['journal', 'recurring', 'ledger', 'assets', 'loans', 'budgets', 'closing', 'accounting']],
  [null, ['settings']],
];
const GRP = { grp_ops: ['العمليات', 'Operasyon', 'Operations'], grp_fleet: ['الأسطول', 'Filo', 'Fleet'], grp_fin: ['المالية', 'Finans', 'Finance'], grp_acc: ['المحاسبة', 'Muhasebe', 'Accounting'], grp_gm: ['المحاسبة العامة', 'Genel Muhasebe', 'General accounting'], grp_fn: ['التحصيل والدفع', 'Finans', 'Collections & payments'] };
const gl = k => GRP[k][{ ar: 0, tr: 1, en: 2 }[prefs.lang] || 0];

function applyLang() {
  const l = LANGS[prefs.lang] ? prefs.lang : 'ar';
  setLang(l);
  document.documentElement.lang = l;
  document.documentElement.dir = LANGS[l].dir;
  document.title = t('appName') + ' — ' + t('slogan');
}
function langSwitch(onChange) {
  return h('div', { class: 'langs' }, Object.entries(LANGS).map(([k, v]) => h('button', { class: prefs.lang === k ? 'on' : '', onclick: () => { prefs.lang = k; savePrefs(); onChange(); } }, v.name)));
}

function syncPill() {
  const s = sync.state;
  return h('div', { class: 'sync ' + s, title: sync.error || '', role: 'status' }, h('i'), t('s_' + s) + (sync.pending && s !== 'synced' ? ` (${sync.pending})` : ''));
}

function render() {
  applyLang();
  const [page, param] = (location.hash.slice(1) || 'dashboard').split('/');
  const view = (V[page] && !NOT_PAGES.has(page)) ? V[page] : V.dashboard;
  const cur = V[page] && !NOT_PAGES.has(page) ? page : 'dashboard';
  const grp = GROUPS.find(([, pages]) => pages.includes(cur));
  const nav = h('nav', { class: 'side', 'aria-label': t('appName') },
    h('a', { class: 'brand', href: '#dashboard' }, logoMark(42, true), h('div', null, h('strong', null, t('appName')), h('small', null, t('slogan')))),
    db.settings.company ? h('div', { class: 'company' }, h('i', null, initials(db.settings.company)), h('span', null, db.settings.company)) : null,
    GROUPS.map(([g, pages]) => h('div', { class: 'grp' }, g ? h('div', { class: 'grp-t' }, gl(g)) : null,
      pages.map(p => h('a', { href: '#' + p, class: p === cur ? 'on' : '', 'aria-current': p === cur ? 'page' : null }, icon(p), h('span', null, t('nav_' + p)))))),
    h('div', { class: 'side-foot' },
      sync.user ? h('div', { class: 'me' }, h('i', null, initials(sync.user.email.split('@')[0].replace(/[._-]/g, ' '))), h('span', { dir: 'ltr' }, sync.user.email),
        h('button', { class: 'icon', title: t('signOut'), 'aria-label': t('signOut'), onclick: async () => { await signOut(); location.hash = ''; location.reload(); } }, icon('logout'))) : null,
      langSwitch(render)));
  let main;
  try { main = view(param); } catch (e) { console.error(e); main = h('pre', { class: 'error' }, e.stack || String(e)); }
  const top = h('header', { class: 'topbar' },
    h('button', { class: 'menu-btn icon', 'aria-label': 'menu', onclick: () => document.body.classList.toggle('nav-open') }, '☰'),
    h('a', { class: 'top-brand', href: '#dashboard' }, logoMark(28), t('appName')),
    h('div', { class: 'crumb' }, grp && grp[0] ? h('span', null, gl(grp[0])) : null, h('b', null, t('nav_' + cur))),
    h('div', { class: 'grow' }),
    h('span', { class: 'today' }, fdate(today())),
    syncPill());
  const banner = sync.mode === 'local' && page !== 'settings' ? h('a', { class: 'banner', href: '#settings' }, '☁ ' + t('localBanner')) : null;
  document.getElementById('app').replaceChildren(nav, h('main', null, top, banner, main), h('div', { class: 'scrim', onclick: () => document.body.classList.remove('nav-open') }));
  document.body.classList.remove('nav-open');
}

function renderLogin(message) {
  applyLang();
  const email = h('input', { type: 'email', autocomplete: 'username', required: true, dir: 'ltr' });
  const pass = h('input', { type: 'password', autocomplete: 'current-password', required: true, dir: 'ltr' });
  const msg = h('p', { class: 'login-msg', role: 'alert' }, message || '');
  const btn = h('button', { type: 'submit', class: 'primary big' }, t('signIn'));
  const formEl = h('form', { class: 'login-form', onsubmit: async e => {
    e.preventDefault(); btn.disabled = true; msg.textContent = '';
    try {
      const st = await signIn(email.value.trim(), pass.value);
      if (st === 'denied') { msg.textContent = t('denied'); await signOut(); btn.disabled = false; return; }
      boot2();
    } catch (err) { msg.textContent = t('loginFailed'); btn.disabled = false; }
  } },
    h('h1', null, t('signIn')),
    h('label', null, t('email'), email), h('label', null, t('password'), pass), btn, msg,
    h('button', { type: 'button', class: 'link', onclick: async () => {
      if (!email.value) { email.focus(); return; }
      try { await resetPassword(email.value.trim()); msg.textContent = t('resetSent'); } catch (err) { msg.textContent = err.message; }
    } }, t('forgot')));
  document.getElementById('app').replaceChildren(h('div', { class: 'login' },
    h('section', { class: 'login-brand' },
      h('div', { class: 'rings', 'aria-hidden': 'true' }),
      h('div', { class: 'lb-top' }, logoMark(56, true), h('div', null, h('strong', null, t('appName')), h('small', null, 'DAKIK'))),
      h('div', { class: 'lb-mid' }, h('h2', null, t('slogan')), h('ul', null, ['f1', 'f2', 'f3'].map(k => h('li', null, t(k)))))),
    h('section', { class: 'login-side' }, langSwitch(() => renderLogin()), formEl)));
  email.focus();
}

let renderTimer = null;
function scheduleRender() { clearTimeout(renderTimer); renderTimer = setTimeout(render, 300); }
function paintSync() { const el = document.querySelector('.sync'); if (el) el.replaceWith(syncPill()); }

function boot2() {
  V1.setRerender(render); V2.setAcctRerender(render); V3.setChecksRerender(render); V4.setRecurringRerender(render); V5.setBatchesRerender(render); V6.setGenelRerender(render); V7.setFinansRerender(render);
  render();
  onSync(changed => changed ? scheduleRender() : paintSync());
  window.addEventListener('hashchange', render);
  // refresh exchange rates once a day
  (async () => {
    // every 3 hours at most: the TCMB bulletin comes out at 15:30 Istanbul time
    const tried = Number(localStorage.getItem('dakik.ratesAt')) || 0;
    if (Date.now() - tried < 3 * 36e5) return;
    localStorage.setItem('dakik.ratesAt', String(Date.now()));
    const ds = Object.keys(db.rates).filter(d => db.rates[d].src === 'tcmb').sort();
    try { const n = await fetchRates(ds.length ? ds[ds.length - 1] : db.settings.startDate); if (n) render(); } catch (e) { console.warn('rates', e); }
  })();
}

async function boot() {
  applyLang();
  document.getElementById('app').replaceChildren(h('div', { class: 'splash' }, logoMark(64), h('p', null, t('slogan'))));
  let st;
  try { st = await start(); } catch (e) { console.error(e); st = 'login'; }
  const c = cloudClient();
  if (c) c.auth.onAuthStateChange(async (event) => {
    if (event === 'PASSWORD_RECOVERY') {
      const p = prompt(t('newPassword'));
      if (p) { try { await updatePassword(p); toast(t('saved')); } catch (e) { toast(e.message, true); } }
    }
  });
  if (st === 'login') return renderLogin();
  if (st === 'denied') { await signOut(); return renderLogin(t('denied')); }
  boot2();
}
boot();
