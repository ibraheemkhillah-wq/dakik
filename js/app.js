// App shell: navigation, language switching and routing (#page/param).
import { t, setLang, LANGS } from './i18n.js';
import { db, save, fetchRates, today } from './store.js';
import { h } from './ui.js';
import * as V from './views.js';

const PAGES = [
  ['dashboard', '◧'], ['contracts', '📄'], ['customers', '👤'], ['collections', '⏰'], ['cars', '🚗'], ['investors', '🤝'],
  ['suppliers', '🏭'], ['bills', '🧾'], ['cash', '💰'], ['reports', '📊'], ['rates', '💱'], ['settings', '⚙'],
];

function applyLang() {
  setLang(db.settings.lang || 'ar');
  const l = db.settings.lang || 'ar';
  document.documentElement.lang = l;
  document.documentElement.dir = LANGS[l].dir;
  document.title = t('appName');
}

function render() {
  applyLang();
  const [page, param] = (location.hash.slice(1) || 'dashboard').split('/');
  const view = V[page] || V.dashboard;
  const nav = h('nav', { class: 'side', 'aria-label': 'main' },
    h('div', { class: 'brand' }, h('span', { class: 'logo' }, 'د'), h('div', null, h('strong', null, t('appName')), h('small', null, db.settings.company || t('tagline')))),
    PAGES.map(([p, icon]) => h('a', { href: '#' + p, class: p === page ? 'on' : '', 'aria-current': p === page ? 'page' : null }, h('span', { class: 'ic', 'aria-hidden': 'true' }, icon), t('nav_' + p))),
    h('div', { class: 'langs' }, Object.entries(LANGS).map(([k, v]) => h('button', { class: (db.settings.lang || 'ar') === k ? 'on' : '', onclick: () => { db.settings.lang = k; save(); render(); } }, v.name))));
  let main;
  try { main = view(param); } catch (e) { console.error(e); main = h('pre', { class: 'error' }, e.stack || String(e)); }
  const menuBtn = h('button', { class: 'menu-btn icon', 'aria-label': 'menu', onclick: () => document.body.classList.toggle('nav-open') }, '☰');
  document.getElementById('app').replaceChildren(nav, h('main', null, menuBtn, main));
  document.body.classList.remove('nav-open');
}

V.setRerender(render);
window.addEventListener('hashchange', render);
render();

// Refresh exchange rates once a day in the background.
(async () => {
  const last = Object.keys(db.rates).sort().pop();
  if (last === today() || localStorage.getItem('dakik.ratesTried') === today()) return;
  localStorage.setItem('dakik.ratesTried', today());
  try { const n = await fetchRates(last || db.settings.startDate); if (n) render(); } catch (e) { console.warn('rates', e); }
})();
