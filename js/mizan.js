// Import a chart of accounts exported from the "الميزان" (Al-Mizan) accounting program (Excel: "تقرير شجرة الحسابات").
// The tree is given by the indentation of the account code. Leaves become, depending on their parent:
//   customers (المستأجرين / الزبائن), investors (المستثمرين), suppliers (الموردين / ذمم دائنة مختلفة),
//   cars (السيارات under fixed assets), money accounts (anything under اموال جاهزة) or GL accounts.
// Ids are derived from the Mizan code, so importing the same file twice adds nothing.
import { t } from './i18n.js';
import { db, save, logAudit, today, rateOn } from './store.js';
import { h, toast, modal, table, badge } from './ui.js';

const KINDS = ['coa', 'customers', 'suppliers', 'investors', 'cars', 'accounts'];
const norm = s => String(s == null ? '' : s).replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim().toLowerCase();
const has = (s, ...words) => words.some(w => norm(s).includes(norm(w)));

// rows: array of arrays (first sheet). Returns flat items with parent links.
export function parseMizan(rows) {
  const hi = rows.findIndex(r => r.some(c => has(c, 'رمز الحساب') || /hesap kodu|account code/i.test(String(c))));
  if (hi < 0) throw new Error(t('mz_badFile'));
  const head = rows[hi].map(c => norm(c));
  const col = (test, fb) => { const i = head.findIndex(test); return i >= 0 ? i : fb; };
  const cCode = col(x => x.includes('رمز الحساب') && !x.includes('الختامي') || /hesap kodu|account code/.test(x), 0);
  const cName = col(x => x === 'الحساب' || x === 'hesap adi' || x === 'account', 1);
  const cCat = col(x => x.includes('هرمي'), col(x => x.includes('تصنيف'), -1));
  const cNat = col(x => x.includes('طبيعه'), -1);
  const items = [];
  for (const r of rows.slice(hi + 1)) {
    const raw = String(r[cCode] == null ? '' : r[cCode]);
    const code = raw.trim();
    if (!code) continue;
    const name = String(r[cName] == null ? '' : r[cName]).trim() || code;
    items.push({ code, name, bare: /^\d+$/.test(name), indent: raw.length - raw.trimStart().length, cat: cCat >= 0 ? String(r[cCat] || '').trim() : '', nat: cNat >= 0 ? String(r[cNat] || '').trim() : '' });
  }
  const indented = items.some(x => x.indent > 0);
  const stack = [];
  for (const it of items) {
    if (indented) {
      while (stack.length && stack[stack.length - 1].indent >= it.indent) stack.pop();
      it.parent = stack[stack.length - 1] || null;
      stack.push(it);
    } else { // no indentation: the parent is the longest code that prefixes this one
      it.parent = items.filter(p => p !== it && it.code.startsWith(p.code)).sort((a, b) => b.code.length - a.code.length)[0] || null;
    }
  }
  for (const it of items) { it.kids = 0; it.chain = []; for (let p = it.parent; p; p = p.parent) it.chain.push(p); }
  for (const it of items) if (it.parent) it.parent.kids++;
  for (const it of items) if (it.bare && it.parent) it.name = it.parent.name + ' — ' + it.name; // e.g. HGS tag numbers
  return items;
}

const CAT_TYPE = [
  [['اصول ثابته', 'مخصصات الاستهلاك'], 'asset_fixed'],
  [['زبائن'], 'asset_receivable'],
  [['ارصده مدينه', 'مصاريف مدفوعه مقدما', 'حسابات الفروع', 'بضاعه اخر المده ميزانيه', 'ايرادات مستحقه', 'مصرف', 'صندوق', 'اوراق قبض'], 'asset_current'],
  [['جاري الشركاء', 'راس المال', 'مسحوبات', 'الارباح المحتجزه'], 'equity'],
  [['موردين'], 'liability_payable'],
  [['اوراق دفع', 'ضريبه الدخل', 'ارصده دائنه', 'مصاريف مستحقه', 'ايرادات مقبوضه مقدما'], 'liability_current'],
  [['مصاريف الاهتلاك'], 'expense_depreciation'],
  [['مصاريف', 'ضرائب', 'الخسائر'], 'expense'],
  [['المكاسب'], 'income_other'],
  [['ايرادات تشغيليه', 'صافي المبيعات'], 'income'],
  [['تكلفه البضاعه', 'بضاعه اول المده', 'بضاعه اخر المده متاجره'], 'expense_direct_cost'],
];
function rootKind(it) {
  const root = it.chain[it.chain.length - 1] || it;
  const r = norm(root.name);
  if (r.includes('اصول')) return 'asset'; if (r.includes('حقوق') || r.includes('التزام')) return 'liab';
  if (r.includes('مصاريف')) return 'exp'; if (r.includes('ايرادات')) return 'inc';
  if (r.includes('مواد') || r.includes('متاجره')) return 'trade';
  return { 1: 'asset', 2: 'liab', 3: 'exp', 4: 'inc', 5: 'trade' }[root.code[0]] || 'exp';
}
function glType(it) {
  const rk = rootKind(it), up = it.chain.map(p => p.name);
  if (rk === 'exp' && up.some(n => has(n, 'محمله على'))) return 'expense_direct_cost';
  if (rk === 'exp' && up.some(n => has(n, 'اهتلاك'))) return 'expense_depreciation';
  if (rk === 'inc' && up.some(n => has(n, 'غير تشغيليه'))) return 'income_other';
  if (rk === 'trade') return has(it.nat, 'دائن') && !has(it.nat, 'مدين') || up.some(n => has(n, 'المبيعات')) ? 'income' : 'expense_direct_cost';
  if (rk === 'inc') return 'income';
  if (rk === 'exp') return up.some(n => has(n, 'اهتلاك')) ? 'expense_depreciation' : 'expense';
  if (it.cat) {
    const c = norm(it.cat), hit = CAT_TYPE.find(([ws]) => ws.some(w => c.includes(norm(w))));
    if (hit) {
      const ty = hit[1];
      if (rk === 'asset' && /^(liability|income|expense)/.test(ty)) return 'asset_current';
      if (rk === 'liab' && /^(asset_(current|receivable)|income|expense)/.test(ty)) return 'liability_current';
      return ty;
    }
  }
  return rk === 'asset' ? 'asset_current' : 'liability_current';
}
const curOf = s => /usd|\$|دولار/i.test(s) ? 'USD' : /eur|€|يورو/i.test(s) ? 'EUR' : 'TRY';
const moneyType = s => /kart|kredi|card|بطاقه/i.test(norm(s)) ? 'card' : /bank|banka|pos|kuve|ziraat|iyzico|مصرف|بنك|\|/i.test(norm(s)) ? 'bank' : 'cash';

export function classify(it) {
  if (it.kids) return 'group';
  const p = it.parent ? norm(it.parent.name) : '';
  if (p === 'المستاجرين' || p === 'الزبائن' || p === 'العملاء') return 'customers';
  if (p === 'المستثمرين' && rootKind(it) !== 'exp') return 'investors';
  if (p === 'الموردين' || p.includes('ذمم دائنه مختلفه')) return 'suppliers';
  if (p === 'السيارات' && rootKind(it) === 'asset') return 'cars';
  if (it.chain.some(x => has(x.name, 'اموال جاهزه'))) return 'accounts';
  return 'coa';
}

// Turns parsed items into the records to add, skipping what is already there (same id, same name or same code).
export function planMizan(items) {
  const plan = { coa: [], customers: [], suppliers: [], investors: [], cars: [], accounts: [], skipped: 0, groups: 0 };
  const taken = new Set([...db.coa.map(a => a.code), ...db.accounts.map(a => a.glCode).filter(Boolean)]);
  const names = {}; for (const k of KINDS) names[k] = new Set(db[k].map(x => norm(x.name || x.plate)));
  const ids = new Set(KINDS.flatMap(k => db[k].map(x => x.id)));
  const pd = today(), tryRate = rateOn('TRY', pd);
  for (const it of items) {
    const kind = classify(it);
    if (kind === 'group') { plan.groups++; continue; }
    const id = 'mz' + { coa: '', customers: 'c', suppliers: 's', investors: 'i', cars: 'k', accounts: 'a' }[kind] + '_' + it.code.replace(/[^\w-]/g, '_');
    if (ids.has(id) || names[kind].has(norm(it.name))) { plan.skipped++; continue; }
    names[kind].add(norm(it.name)); ids.add(id);
    const grp = it.parent ? it.parent.name : '';
    let rec;
    if (kind === 'coa') {
      let code = it.code; while (taken.has(code)) code = 'M' + code;
      taken.add(code);
      const type = glType(it);
      rec = { id, code, name: it.name, type, reconcile: type === 'asset_receivable' || type === 'liability_payable', grp, src: 'mizan', mzCode: it.code };
    } else if (kind === 'accounts') {
      let code = it.code; while (taken.has(code)) code = 'M' + code;
      taken.add(code);
      rec = { id, name: it.name, type: moneyType(it.name + ' ' + grp), cur: curOf(it.name), opening: 0, glCode: code, mzCode: it.code };
    } else if (kind === 'cars') {
      rec = { id, plate: it.name.replace(/^(\d{2})\s*([A-Za-z]{1,3})\s*(\d{2,4})$/, '$1 $2 $3').toUpperCase(), model: '', year: '', purchaseDate: '', purchasePrice: 0, cur: 'TRY', rate: tryRate, investorId: '', share: 0,
        ruleMaint: 'share', ruleIns: 'investor', ruleOther: 'share', lifeYears: 5, salvage: 0, mzCode: it.code };
    } else if (kind === 'suppliers') rec = { id, name: it.name, category: 'other', mzCode: it.code };
    else rec = { id, name: it.name, mzCode: it.code };
    plan[kind].push(rec);
  }
  return plan;
}

export function applyMizan(plan, kinds = KINDS) {
  const res = {};
  for (const k of kinds) { db[k].push(...plan[k]); res[k] = plan[k].length; }
  logAudit('coa', 'create', null, { id: 'mizan-import', name: t('mz_title') + ' — ' + kinds.map(k => k + ':' + res[k]).join(', ') });
  save();
  return res;
}

async function readRows(file) {
  if (typeof XLSX === 'undefined') throw new Error('XLSX');
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '', raw: false });
}

const KIND_LABEL = k => t('mz_k_' + k);
export function mizanDialog(done) {
  const fileIn = h('input', { type: 'file', accept: '.xlsx,.xls' });
  const area = h('div');
  const m = modal(t('mz_title'), [h('p', { class: 'muted' }, t('mz_help')), fileIn, area], { wide: 1 });
  fileIn.addEventListener('change', async () => {
    const file = fileIn.files[0]; if (!file) return;
    let plan;
    try { plan = planMizan(parseMizan(await readRows(file))); } catch (e) { toast(e.message, true); return; }
    const checks = {};
    const rows = KINDS.map(k => {
      checks[k] = h('input', { type: 'checkbox', checked: plan[k].length > 0, disabled: !plan[k].length });
      const sample = plan[k].slice(0, 4).map(x => (x.code || x.glCode || x.mzCode) + ' ' + (x.name || x.plate)).join(' · ');
      return { k, checks: checks[k], n: plan[k].length, sample };
    });
    area.replaceChildren(
      table([{ label: '', get: r => r.checks, nosort: 1 }, { label: t('type'), get: r => KIND_LABEL(r.k), nosort: 1 },
        { label: t('mz_count'), num: 1, get: r => String(r.n), nosort: 1 }, { label: t('mz_sample'), get: r => h('span', { class: 'muted' }, r.sample), nosort: 1 }], rows),
      h('p', { class: 'muted' }, t('mz_summary', { g: plan.groups, s: plan.skipped })),
      h('p', null, badge(t('mz_noBal'), 'info')),
      !KINDS.some(k => plan[k].length) ? h('p', null, badge(t('mz_nothing'), 'ok')) :
      h('div', { class: 'form-actions' }, h('button', { class: 'primary', onclick: () => {
        const kinds = KINDS.filter(k => checks[k].checked);
        if (!kinds.length) return;
        const res = applyMizan(plan, kinds);
        toast(t('mz_done', { n: kinds.reduce((s, k) => s + res[k], 0) }));
        m.close(); done && done();
      } }, t('doImport'))));
  });
}
