// Default accounting setup, based on the Turkish uniform chart of accounts (Tekdüzen Hesap Planı):
// accounts with Odoo-style types and system roles, taxes (KDV, tevkifat, stopaj), payment terms
// and follow-up levels. Ids are fixed so that two devices seeding at once never create duplicates.

// Account types (as in Odoo). `bs` = balance-sheet side, `cur` = current (within a year).
export const ACC_TYPES = {
  asset_cash: { side: 'asset', cur: 1 }, asset_receivable: { side: 'asset', cur: 1 }, asset_current: { side: 'asset', cur: 1 },
  asset_prepayments: { side: 'asset', cur: 1 }, asset_non_current: { side: 'asset' }, asset_fixed: { side: 'asset' },
  liability_payable: { side: 'liab', cur: 1 }, liability_credit_card: { side: 'liab', cur: 1 }, liability_current: { side: 'liab', cur: 1 },
  liability_non_current: { side: 'liab' }, equity: { side: 'equity' }, equity_unaffected: { side: 'equity' },
  income: { side: 'pl', inc: 1 }, income_other: { side: 'pl', inc: 1 },
  expense_direct_cost: { side: 'pl' }, expense: { side: 'pl' }, expense_depreciation: { side: 'pl' }, off_balance: { side: 'off' },
};

// [code, ar, tr, en, type, role, reconcile]
const ACCOUNTS = [
  ['101.01', 'شيكات مستلمة (في المحفظة)', 'Alınan çekler (portföy)', 'Cheques received (portfolio)', 'asset_current', 'chqIn'],
  ['101.02', 'شيكات مودعة للتحصيل', 'Tahsile verilen çekler', 'Cheques deposited for collection', 'asset_current', 'chqBank'],
  ['103', 'شيكات صادرة وأوامر دفع (-)', 'Verilen çekler ve ödeme emirleri (-)', 'Cheques issued & payment orders (-)', 'asset_current', 'chqOut'],
  ['108.01', 'تحويلات داخلية بين الصناديق والبنوك', 'Hesaplar arası virman', 'Liquidity transfer', 'asset_current', 'transfer'],
  ['108.99', 'حساب معلّق للبنك (حركات غير مصنّفة)', 'Banka askı hesabı', 'Bank suspense account', 'asset_current', 'suspense'],
  ['120', 'ذمم العملاء', 'Alıcılar', 'Accounts receivable', 'asset_receivable', 'receivable', 1],
  ['121', 'سندات قبض (Senet)', 'Alacak senetleri', 'Notes receivable', 'asset_current', 'noteIn'],
  ['136', 'ذمم مدينة أخرى', 'Diğer çeşitli alacaklar', 'Other receivables', 'asset_current', 'otherRec', 1],
  ['180', 'مصاريف مدفوعة مقدماً', 'Gelecek aylara ait giderler', 'Prepaid expenses', 'asset_prepayments', 'prepaid'],
  ['190', 'ضريبة قيمة مضافة مرحّلة', 'Devreden KDV', 'VAT carried forward', 'asset_current', 'vatCarry'],
  ['191', 'ضريبة المشتريات القابلة للخصم', 'İndirilecek KDV', 'Input VAT', 'asset_current', 'vatIn'],
  ['193', 'ضرائب مدفوعة مقدماً (مقتطعة)', 'Peşin ödenen vergiler ve fonlar', 'Prepaid taxes (withheld)', 'asset_current', 'prepaidTax'],
  ['254', 'السيارات', 'Taşıtlar', 'Vehicles', 'asset_fixed', 'vehicles'],
  ['255', 'الأثاث والمعدات', 'Demirbaşlar', 'Furniture & equipment', 'asset_fixed', 'equipment'],
  ['257', 'مجمّع الإهلاك (-)', 'Birikmiş amortismanlar (-)', 'Accumulated depreciation (-)', 'asset_fixed', 'accDepr'],
  ['300', 'قروض بنكية قصيرة الأجل', 'Banka kredileri (KV)', 'Short-term bank loans', 'liability_current', 'loanShort'],
  ['320', 'ذمم الموردين', 'Satıcılar', 'Accounts payable', 'liability_payable', 'payable', 1],
  ['321', 'سندات دفع (Senet)', 'Borç senetleri', 'Notes payable', 'liability_current', 'noteOut'],
  ['329', 'دائنون آخرون (مصاريف مباشرة)', 'Diğer ticari borçlar', 'Other trade payables', 'liability_payable', 'directPay', 1],
  ['331', 'مستحقات المستثمرين', 'Ortaklara borçlar (yatırımcılar)', 'Due to investors', 'liability_payable', 'investor', 1],
  ['360', 'ضرائب مستحقة الدفع', 'Ödenecek vergi ve fonlar', 'Taxes payable', 'liability_current', 'taxPay'],
  ['380', 'إيرادات مؤجلة', 'Gelecek aylara ait gelirler', 'Deferred revenue', 'liability_current', 'deferredRev'],
  ['391', 'ضريبة المبيعات المحصّلة', 'Hesaplanan KDV', 'Output VAT', 'liability_current', 'vatOut'],
  ['400', 'قروض بنكية طويلة الأجل', 'Banka kredileri (UV)', 'Long-term bank loans', 'liability_non_current', 'loanLong'],
  ['500', 'رأس المال', 'Sermaye', 'Capital', 'equity', 'capital'],
  ['509', 'أرصدة افتتاحية', 'Açılış bakiyeleri', 'Opening balances', 'equity', 'opening'],
  ['570', 'أرباح مرحّلة', 'Geçmiş yıllar kârları', 'Retained earnings', 'equity', 'retained'],
  ['590', 'أرباح/خسائر غير موزعة', 'Dağıtılmamış kâr / zarar', 'Undistributed profits/losses', 'equity_unaffected', 'cye'],
  ['600', 'إيرادات التأجير', 'Kiralama gelirleri', 'Rental revenue', 'income', 'rent'],
  ['601', 'إيرادات الإضافات (HGS، تنظيف، كم…)', 'Ek hizmet gelirleri', 'Extras revenue', 'income', 'extras'],
  ['602', 'إيرادات أخرى', 'Diğer gelirler', 'Other revenue', 'income', 'otherSales'],
  ['611', 'خصومات المبيعات (-)', 'Satış iskontoları (-)', 'Sales discounts (-)', 'income', 'discount'],
  ['646', 'أرباح فروق الصرف', 'Kambiyo kârları', 'Foreign exchange gains', 'income_other', 'fxGain'],
  ['679', 'إيرادات وأرباح أخرى (منها بيع الأصول)', 'Diğer olağandışı gelir ve kârlar', 'Other income & gains', 'income_other', 'otherIncome'],
  ['740.01', 'صيانة وإصلاح', 'Bakım ve onarım giderleri', 'Maintenance & repairs', 'expense_direct_cost', 'exp_maintenance'],
  ['740.02', 'تأمين وكاسكو', 'Sigorta ve kasko giderleri', 'Insurance', 'expense_direct_cost', 'exp_insurance'],
  ['740.03', 'وقود', 'Akaryakıt giderleri', 'Fuel', 'expense_direct_cost', 'exp_fuel'],
  ['740.04', 'HGS / جسور وطرق', 'HGS / köprü ve otoyol', 'HGS / tolls', 'expense_direct_cost', 'exp_hgs'],
  ['740.05', 'تنظيف وغسيل', 'Temizlik ve yıkama', 'Cleaning', 'expense_direct_cost', 'exp_cleaning'],
  ['740.06', 'مصروف الإهلاك', 'Amortisman giderleri', 'Depreciation expense', 'expense_depreciation', 'depr'],
  ['740.10', 'حصة المستثمرين من الأرباح', 'Yatırımcı payı', 'Investors\' share', 'expense_direct_cost', 'invShare'],
  ['770.01', 'إيجار', 'Kira giderleri', 'Rent', 'expense', 'exp_rent'],
  ['770.02', 'رواتب وأجور', 'Personel giderleri', 'Salaries', 'expense', 'exp_salary'],
  ['770.03', 'مصاريف إدارية', 'Genel yönetim giderleri', 'Administrative expenses', 'expense', 'exp_admin'],
  ['770.04', 'ضرائب ورسوم', 'Vergi, resim ve harçlar', 'Taxes & duties', 'expense', 'exp_tax'],
  ['770.05', 'عمولات ومصاريف بنكية', 'Banka masrafları', 'Bank fees', 'expense', 'bankFees'],
  ['770.99', 'مصاريف أخرى', 'Diğer giderler', 'Other expenses', 'expense', 'exp_other'],
  ['656', 'خسائر فروق الصرف', 'Kambiyo zararları', 'Foreign exchange losses', 'expense', 'fxLoss'],
  ['689', 'مصاريف وخسائر أخرى', 'Diğer olağandışı gider ve zararlar', 'Other expenses & losses', 'expense', 'otherExpense'],
  ['780', 'مصاريف تمويلية (فوائد)', 'Finansman giderleri', 'Interest expense', 'expense', 'interest'],
];

// Groups for reports (first digit of the Tekdüzen code).
export const GROUPS = {
  1: ['الأصول المتداولة', 'Dönen varlıklar', 'Current assets'], 2: ['الأصول غير المتداولة', 'Duran varlıklar', 'Non-current assets'],
  3: ['الالتزامات قصيرة الأجل', 'Kısa vadeli yabancı kaynaklar', 'Current liabilities'], 4: ['الالتزامات طويلة الأجل', 'Uzun vadeli yabancı kaynaklar', 'Non-current liabilities'],
  5: ['حقوق الملكية', 'Özkaynaklar', 'Equity'], 6: ['الإيرادات', 'Gelir tablosu hesapları', 'Income statement'],
  7: ['التكاليف والمصاريف', 'Maliyet hesapları', 'Costs & expenses'], 8: ['حسابات أخرى', 'Serbest hesaplar', 'Free accounts'], 9: ['حسابات نظامية', 'Nazım hesaplar', 'Memorandum accounts'],
};

// Taxes. kind: vat | stopaj. include: price includes the tax. tevk: share of the VAT withheld (KDV tevkifatı).
const TAXES = [
  ['tx_s20', 'KDV %20', 'sale', 20, 1, 0], ['tx_s10', 'KDV %10', 'sale', 10, 1, 0], ['tx_s1', 'KDV %1', 'sale', 1, 1, 0], ['tx_s0', 'KDV %0 (istisna)', 'sale', 0, 1, 0],
  ['tx_s20t', 'KDV %20 — tevkifat 5/10', 'sale', 20, 0, 0.5],
  ['tx_p20', 'KDV %20', 'purchase', 20, 1, 0], ['tx_p10', 'KDV %10', 'purchase', 10, 1, 0], ['tx_p1', 'KDV %1', 'purchase', 1, 1, 0],
  ['tx_p20t', 'KDV %20 — tevkifat 5/10', 'purchase', 20, 0, 0.5], ['tx_p20t9', 'KDV %20 — tevkifat 9/10', 'purchase', 20, 0, 0.9],
];

const TERMS = [
  ['pt_now', ['فوري', 'Peşin', 'Immediate'], [[100, 0]]],
  ['pt_15', ['15 يوم', '15 gün', '15 days'], [[100, 15]]],
  ['pt_30', ['30 يوم', '30 gün', '30 days'], [[100, 30]]],
  ['pt_eom', ['نهاية الشهر التالي', 'Ay sonu + 30', 'End of following month'], [[100, 30, 1]]],
  ['pt_3050', ['30% مقدماً والباقي بعد 30 يوم', '%30 peşin, kalan 30 gün', '30% now, balance in 30 days'], [[30, 0], [70, 30]]],
  ['pt_3x', ['3 أقساط شهرية', '3 aylık taksit', '3 monthly instalments'], [[33.33, 30], [33.33, 60], [33.34, 90]]],
];

export const FOLLOWUP = [
  { days: 3, names: ['تذكير ودّي', 'Nazik hatırlatma', 'Friendly reminder'], action: 'whatsapp' },
  { days: 15, names: ['تذكير ثانٍ', 'İkinci hatırlatma', 'Second reminder'], action: 'whatsapp' },
  { days: 30, names: ['إنذار رسمي', 'Resmi ihtar', 'Formal notice'], action: 'letter' },
  { days: 60, names: ['تحويل للمتابعة القانونية', 'Hukuki takibe sevk', 'Refer to legal'], action: 'call' },
];

export function seedAccounting(d) {
  const mk = ([code, ar, tr, en, type, role, reconcile]) => ({ id: 'a' + code.replace('.', '_'), code, names: [ar, tr, en], type, role, reconcile: !!reconcile, sys: 1 });
  if (!d.coa.length) d.coa = ACCOUNTS.map(mk);
  else for (const a of ACCOUNTS) if (!d.coa.some(x => x.role === a[5])) d.coa.push(mk(a)); // system accounts added in later versions
  if (!d.taxes.length) d.taxes = TAXES.map(([id, name, scope, rate, include, tevk]) =>
    ({ id, name, scope, rate, include: !!include, tevk, kind: 'vat', active: true }));
  if (!d.taxes.some(x => x.kind === 'stopaj')) d.taxes.push({ id: 'tx_stp20', name: 'Stopaj %20 (kira)', scope: 'purchase', rate: 20, include: false, tevk: 0, kind: 'stopaj', active: true });
  if (!d.terms.length) d.terms = TERMS.map(([id, names, lines]) => ({ id, names, lines: lines.map(([pct, days, eom]) => ({ pct, days, eom: !!eom })) }));
  if (!d.settings.followup) d.settings.followup = FOLLOWUP;
  if (!d.settings.fyEnd) d.settings.fyEnd = '12-31';
  return d;
}
