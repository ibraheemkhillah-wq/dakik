// Cheques and promissory notes (çek / senet): the portfolio of received paper, the cheques we issued,
// and every step of their life — deposit, collection, endorsement to a supplier, bounce, payment.
import { t } from './i18n.js';
import { db, upsert, remove, byId, today, rateOn, BASE, CURS, SYM } from './store.js';
import * as C from './calc.js';
import { h, money, fdate, toast, modal, form, table, badge } from './ui.js';

let rerender = () => {};
export function setChecksRerender(f) { rerender = f; }

const n = v => Number(v) || 0;
const M = v => money(v, BASE);
const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);
const card = (title, ...body) => h('section', { class: 'card' }, title ? h('h2', null, title) : null, body);
const curOpts = () => CURS.map(c => [c, SYM[c] + ' ' + t(c)]);
const accLine = a => a.name + ' (' + a.cur + ')';
const ST_KIND = { portfolio: 'info', deposited: 'warn', collected: 'ok', endorsed: 'ok', bounced: 'bad', returned: '', issued: 'warn', paid: 'ok', cancelled: '' };
const ACTS = { receive: 'q_receive', issue: 'q_issue', deposit: 'q_deposit', collect: 'q_collect', endorse: 'q_endorse', bounce: 'q_bounce', ret: 'q_ret', pay: 'q_pay', cancel: 'q_cancel' };
const partyName = c => (byId(c.type === 'out' ? 'suppliers' : 'customers', c.partyId) || {}).name || '—';
const daysTo = d => Math.round((new Date(d) - new Date(today())) / 864e5);
const formLabel = c => t(c.form === 'senet' ? 'q_senet' : 'q_cek');

function docLabel(id) {
  if (!id) return '';
  const k = byId('contracts', id); if (k) return t('contractNo') + ' ' + k.no;
  const i = byId('invoices', id); if (i) return i.no || t('invoice');
  const b = byId('bills', id); if (b) return (b.ref || b.note || t('bill')) + ' · ' + fdate(b.date);
  return '';
}
// Documents a cheque can pay: contracts / sale invoices of the customer, bills / purchase invoices of the supplier.
const docOpts = (type, pid) => [['', t('none')], ...(type === 'out'
  ? [...db.bills.filter(b => b.supplierId === pid).map(b => [b.id, '🧾 ' + (b.ref || b.note || t('bill')) + ' · ' + fdate(b.date) + ' · ' + money(C.billGross(b), b.cur || BASE)]),
     ...db.invoices.filter(i => i.state === 'posted' && !C.isSale(i) && C.invSign(i) > 0 && i.partnerId === pid).map(i => [i.id, '🧾 ' + i.no + ' · ' + money(C.invTotals(i).gross, i.cur || BASE)])]
  : [...db.contracts.filter(k => k.customerId === pid).sort((a, b) => a.date < b.date ? 1 : -1).map(k => [k.id, '📄 ' + k.no + ' · ' + fdate(k.date) + ' · ' + money(C.contractTotal(k), k.cur)]),
     ...db.invoices.filter(i => i.state === 'posted' && C.isSale(i) && C.invSign(i) > 0 && i.partnerId === pid).map(i => [i.id, '🧾 ' + i.no + ' · ' + money(C.invTotals(i).gross, i.cur || BASE)])])];
const docOk = (type, pid, id) => !id || docOpts(type, pid).some(([v]) => v === id);
const setOpts = (sel, list) => sel.replaceChildren(...list.map(([v, l]) => h('option', { value: v }, l)));

function dueCell(c) {
  const s = C.chequeState(c), d = daysTo(c.due);
  return h('span', null, fdate(c.due), ' ', s.open && d < 0 ? badge(t('late') + ' ' + (-d), 'bad') : s.open && d <= 7 ? badge(t('q_soon'), 'warn') : null);
}

const qs = { tab: 'in', show: 'open' };
export function checks(param) {
  if (param) { const c = byId('checks', param); if (c) setTimeout(() => chequeView(c), 0); }
  const list = db.checks.filter(c => (c.type || 'in') === qs.tab && (qs.show === 'all' || C.chequeState(c).open)).sort((a, b) => a.due < b.due ? -1 : 1);
  const ins = db.checks.filter(c => c.type !== 'out'), outs = db.checks.filter(c => c.type === 'out');
  const tot = (arr, st) => sum(arr.filter(c => C.chequeState(c).st === st), C.chequeBase);
  const soon = (arr) => sum(arr.filter(c => C.chequeState(c).open && daysTo(c.due) <= 30), C.chequeBase);
  const late = sum(db.checks.filter(c => C.chequeState(c).open && daysTo(c.due) < 0), C.chequeBase);
  const kpi = (l, v, s) => h('div', { class: 'kpi' }, h('span', null, l), h('strong', null, v), s ? h('small', null, s) : null);
  return h('div', { class: 'stack' },
    h('div', { class: 'toolbar' }, h('h1', null, t('nav_checks')), h('span', { class: 'grow' }),
      h('button', { onclick: () => chequeForm({ type: 'out' }) }, '✍ ' + t('q_newOut')),
      h('button', { class: 'primary', onclick: () => chequeForm({ type: 'in' }) }, '+ ' + t('q_newIn'))),
    h('div', { class: 'kpis' },
      kpi(t('q_inPortfolio'), M(tot(ins, 'portfolio')), ins.filter(c => C.chequeState(c).st === 'portfolio').length + ' ' + t('q_pieces')),
      kpi(t('q_atBank'), M(tot(ins, 'deposited'))),
      kpi(t('q_dueIn30'), M(soon(ins)), t('q_toCollect')),
      kpi(t('q_issuedOpen'), M(tot(outs, 'issued')), M(soon(outs)) + ' ' + t('q_within30')),
      kpi(t('q_overdue'), M(late))),
    h('div', { class: 'tabs', role: 'tablist' }, [['in', t('q_received')], ['out', t('q_issued')], ['cal', t('q_calendar')]].map(([k, l]) =>
      h('button', { class: qs.tab === k ? 'on' : '', role: 'tab', onclick: () => { qs.tab = k; rerender(); } }, l))),
    qs.tab === 'cal' ? calendar() : card(null,
      h('div', { class: 'row' }, h('div', { class: 'seg' }, [['open', t('q_openOnly')], ['all', t('all')]].map(([k, l]) => h('button', { class: qs.show === k ? 'on' : '', onclick: () => { qs.show = k; rerender(); } }, l)))),
      table([{ label: t('q_no'), get: c => c.no || '—' }, { label: t('q_form'), get: formLabel },
        { label: qs.tab === 'out' ? t('supplier') : t('customer'), get: partyName },
        { label: t('q_bank'), get: c => c.bank || '' }, { label: t('date'), get: c => fdate(c.date), sort: c => c.date },
        { label: t('q_due'), get: dueCell, sort: c => c.due },
        { label: t('amount'), num: 1, get: c => money(c.amount, c.cur || BASE), sort: C.chequeBase },
        { label: t('status'), get: c => { const s = C.chequeState(c).st; return badge(t('qs_' + s), ST_KIND[s]); } }], list,
        { onRow: chequeView, search: true, empty: t('q_empty'),
          foot: list.length ? [t('total'), '', '', '', '', '', M(sum(list, C.chequeBase)), ''] : null })),
    card(null, h('p', { class: 'muted', style: 'margin:0' }, t('q_help'))));
}

// Cash planning: open cheques by due month, in and out.
function calendar() {
  const open = db.checks.filter(c => C.chequeState(c).open);
  const by = {};
  for (const c of open) { const k = c.due.slice(0, 7); const r = by[k] = by[k] || { m: k, in: 0, out: 0, list: [] }; r[c.type === 'out' ? 'out' : 'in'] += C.chequeBase(c); r.list.push(c); }
  const rows = Object.values(by).sort((a, b) => a.m < b.m ? -1 : 1);
  let run = 0;
  return card(t('q_calendar'), table([{ label: t('month'), get: r => r.m, nosort: 1 }, { label: t('q_toCollect'), num: 1, get: r => M(r.in), nosort: 1 },
    { label: t('q_toPay'), num: 1, get: r => M(r.out), nosort: 1 }, { label: t('q_net'), num: 1, get: r => h('span', { class: r.in - r.out < 0 ? 'neg' : 'pos' }, M(r.in - r.out)), nosort: 1 },
    { label: t('q_cumulative'), num: 1, get: r => M(run += r.in - r.out), nosort: 1 }, { label: t('q_pieces'), num: 1, get: r => String(r.list.length), nosort: 1 }], rows, { empty: t('q_empty') }),
    open.length ? h('h3', null, t('q_next')) : null,
    open.length ? table([{ label: t('q_due'), get: dueCell, nosort: 1 }, { label: t('type'), get: c => c.type === 'out' ? '⬆ ' + t('q_issued') : '⬇ ' + t('q_received'), nosort: 1 },
      { label: t('q_no'), get: c => c.no, nosort: 1 }, { label: t('party'), get: partyName, nosort: 1 }, { label: t('amount'), num: 1, get: c => money(c.amount, c.cur || BASE), nosort: 1 }],
      open.slice().sort((a, b) => a.due < b.due ? -1 : 1).slice(0, 20), { onRow: chequeView }) : null);
}

function chequeForm(c) {
  const type = c.type || 'in';
  if (c.log && c.log.length) { toast(t('q_lockedEdit'), true); return; }
  let m;
  const rec = Object.assign({ form: 'cek', cur: 'TRY', date: today(), due: C.addDays(today(), 30) }, c);
  if (!rec.rate) rec.rate = rateOn(rec.cur, rec.date) || '';
  const parties = (type === 'out' ? db.suppliers : db.customers).map(x => [x.id, x.name]);
  const f = form([
    { k: 'form', label: t('q_form'), type: 'select', options: [['cek', t('q_cek')], ['senet', t('q_senet')]] },
    { k: 'no', label: t('q_no'), req: 1 },
    { k: 'partyId', label: type === 'out' ? t('supplier') : t('customer'), type: 'select', options: [['', '—'], ...parties], req: 1, onchange: (v, i) => setOpts(i.docId, docOpts(type, v.partyId)) },
    { k: 'docId', label: t('q_forDoc'), type: 'select', options: docOpts(type, rec.partyId), help: t('q_forDocHelp') },
    { k: 'amount', label: t('amount'), type: 'number', req: 1 },
    { k: 'cur', label: t('currency'), type: 'select', options: curOpts(), onchange: (v, i) => { i.rate.value = rateOn(v.cur, v.date) || ''; } },
    { k: 'rate', label: t('rate'), type: 'number', help: t('rateHint') },
    { k: 'date', label: type === 'out' ? t('q_issueDate') : t('q_receiveDate'), type: 'date', req: 1, onchange: (v, i) => { i.rate.value = rateOn(v.cur, v.date) || ''; } },
    { k: 'due', label: t('q_due'), type: 'date', req: 1 },
    { k: 'bank', label: t('q_bank') }, { k: 'branch', label: t('q_branch') },
    { k: 'drawer', label: t('q_drawer'), help: t('q_drawerHelp') },
    { k: 'note', label: t('description'), type: 'textarea', full: 1 }], rec, v => {
    const rate = v.cur === BASE ? 1 : (n(v.rate) || rateOn(v.cur, v.date));
    if (!rate) { toast(t('noRate'), true); return; }
    if (n(v.amount) <= 0) { toast(t('amount') + ': ' + t('required'), true); return; }
    if (v.due < v.date) { toast(t('q_dueBefore'), true); return; }
    if (!docOk(type, v.partyId, v.docId)) v.docId = '';
    const out = upsert('checks', Object.assign({}, c, v, { type, rate, log: c.log || [] }));
    toast(t('saved')); m.close(); rerender(); chequeView(out);
  });
  m = modal(c.id ? formLabel(c) + ' ' + (c.no || '') : (type === 'out' ? t('q_newOut') : t('q_newIn')), [f], { wide: 1 });
}

function chequeView(c) {
  c = byId('checks', c.id) || c;
  const s = C.chequeState(c), cur = c.cur || BASE;
  let m;
  const act = (k, label, cls) => h('button', { class: cls || '', onclick: () => { m.close(); actionForm(c, k); } }, label);
  const actions = [];
  if (c.type !== 'out') {
    if (s.st === 'portfolio') actions.push(act('deposit', '🏦 ' + t('q_deposit')), act('collect', '💵 ' + t('q_collect'), 'primary'), act('endorse', '↪ ' + t('q_endorse')), act('ret', '↩ ' + t('q_ret')), act('bounce', '⚠ ' + t('q_bounce'), 'danger'));
    if (s.st === 'deposited') actions.push(act('collect', '💵 ' + t('q_collected'), 'primary'), act('bounce', '⚠ ' + t('q_bounce'), 'danger'));
  } else if (s.st === 'issued') actions.push(act('pay', '💵 ' + t('q_pay'), 'primary'), act('cancel', '↩ ' + t('q_cancel')));
  const kv = (k, v) => v ? h('tr', null, h('th', null, k), h('td', null, v)) : null;
  const evRow = e => {
    const acc = byId('accounts', e.accountId), sup = byId('suppliers', e.to);
    return { date: e.date, act: t(ACTS[e.act]), info: [acc ? accLine(acc) : '', sup ? sup.name : '', e.docId ? docLabel(e.docId) : '', e.note || ''].filter(Boolean).join(' · ') };
  };
  m = modal(formLabel(c) + ' ' + (c.no || ''), [
    h('div', { class: 'row' }, badge(t('qs_' + s.st), ST_KIND[s.st]), h('strong', { style: 'font-size:20px' }, money(c.amount, cur)), cur !== BASE ? h('span', { class: 'muted' }, '≈ ' + M(C.chequeBase(c))) : null),
    h('table', { class: 'kv' }, h('tbody', null,
      kv(c.type === 'out' ? t('supplier') : t('customer'), partyName(c)), kv(t('q_forDoc'), docLabel(c.docId)),
      kv(c.type === 'out' ? t('q_issueDate') : t('q_receiveDate'), fdate(c.date)), kv(t('q_due'), dueCell(c)),
      kv(t('q_bank'), [c.bank, c.branch].filter(Boolean).join(' · ')), kv(t('q_drawer'), c.drawer), kv(t('description'), c.note))),
    actions.length ? h('div', { class: 'row', style: 'margin-top:16px' }, actions) : null,
    h('h3', null, t('q_history')),
    table([{ label: t('date'), get: r => fdate(r.date), nosort: 1 }, { label: t('q_action'), get: r => r.act, nosort: 1 }, { label: t('description'), get: r => r.info, nosort: 1 }], s.ev.map(evRow)),
    h('div', { class: 'row', style: 'margin-top:16px' },
      c.log && c.log.length ? h('button', { onclick: () => { if (!confirm(t('q_undoConfirm'))) return; undo(c); m.close(); rerender(); } }, '⟲ ' + t('q_undo')) : null,
      !(c.log && c.log.length) ? h('button', { onclick: () => { m.close(); chequeForm(c); } }, t('edit')) : null,
      h('span', { class: 'grow' }),
      !(c.log && c.log.length) ? h('button', { class: 'danger', onclick: () => { if (!confirm(t('confirmDelete'))) return; remove('checks', c.id); m.close(); rerender(); } }, t('del')) : null)], { wide: 1 });
}

// One step in the life of the cheque. Collect and pay also create the money move in the chosen account.
function actionForm(c, k) {
  let m;
  const cur = c.cur || BASE, s = C.chequeState(c);
  const depositAcc = s.st === 'deposited' ? s.last.accountId : '';
  const accs = db.accounts.filter(a => (k === 'deposit' || k === 'pay') ? a.type === 'bank' || a.type === 'card' : true);
  const fields = [{ k: 'date', label: t('date'), type: 'date', req: 1 }];
  if (['deposit', 'collect', 'pay'].includes(k)) fields.push({ k: 'accountId', label: t('account'), type: 'select', req: 1, options: (depositAcc ? db.accounts.filter(a => a.id === depositAcc) : accs).map(a => [a.id, accLine(a)]),
    onchange: (v, i) => { if (i.amount) i.amount.value = amountIn(v.accountId, v.date); } });
  if (['collect', 'pay'].includes(k)) fields.push({ k: 'amount', label: t('amount'), type: 'number', req: 1, help: t('q_amountHelp') });
  if (k === 'endorse') fields.push({ k: 'to', label: t('supplier'), type: 'select', req: 1, options: [['', '—'], ...db.suppliers.map(x => [x.id, x.name])], onchange: (v, i) => setOpts(i.docId, docOpts('out', v.to)) },
    { k: 'docId', label: t('q_forDoc'), type: 'select', options: docOpts('out', '') });
  fields.push({ k: 'note', label: t('description'), type: 'textarea', full: 1 });
  const amountIn = (accId, date) => { const a = byId('accounts', accId); if (!a) return ''; return a.cur === cur ? n(c.amount) : +(C.chequeBase(c) * (rateOn(a.cur, date) || 1)).toFixed(2); };
  const rec = { date: ['collect', 'pay'].includes(k) && c.due <= today() ? c.due : today(), accountId: depositAcc || (accs[0] || {}).id };
  rec.amount = amountIn(rec.accountId, rec.date);
  const f = form(fields, rec, v => {
    if (v.date < (s.last.date || c.date)) { toast(t('q_dateOrder'), true); return; }
    const ev = { date: v.date, act: k };
    if (v.note) ev.note = v.note;
    if (v.accountId) ev.accountId = v.accountId;
    if (k === 'endorse') { if (!v.to) return; ev.to = v.to; if (v.docId && docOk('out', v.to, v.docId)) ev.docId = v.docId; }
    try {
      if (k === 'collect' || k === 'pay') {
        const a = byId('accounts', v.accountId); if (!a) return;
        const rate = a.cur === BASE ? 1 : rateOn(a.cur, v.date); if (!rate) { toast(t('noRate'), true); return; }
        const mv = upsert('moves', { date: v.date, accountId: a.id, dir: k === 'collect' ? 'in' : 'out', amount: n(v.amount), rate, kind: 'other',
          glAccount: C.roleAcc(C.chequeHold(c)), checkId: c.id, note: formLabel(c) + ' ' + (c.no || '') + ' · ' + partyName(c) });
        ev.moveId = mv.id;
      }
      upsert('checks', Object.assign({}, c, { log: [...(c.log || []), ev] }));
    } catch (err) { if (!err.locked) throw err; return; }
    toast(t('saved')); m.close(); rerender(); chequeView(c);
  });
  m = modal(t(ACTS[k]) + ' — ' + formLabel(c) + ' ' + (c.no || ''), [h('p', { class: 'muted' }, t('q_h_' + k)), f]);
}

function undo(c) {
  const log = (c.log || []).slice(), last = log.pop(); if (!last) return;
  try {
    upsert('checks', Object.assign({}, c, { log }));
    if (last.moveId && byId('moves', last.moveId)) remove('moves', last.moveId);
  } catch (err) { if (!err.locked) throw err; }
}
