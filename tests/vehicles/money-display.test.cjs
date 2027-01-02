const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness, keypad, text } = require('./finance-options-harness.cjs');

test('shared monetary formatting groups thousands and fixes exactly two display decimals', () => {
  const { formatCurrency, formatCurrencyWithSymbol } = harness().load('utils/formatters.ts');
  for (const [value, expected] of [
    ['125877.87', '125.877,87'], ['125877.87654', '125.877,88'],
    ['12.3', '12,30'], ['0', '0,00'], ['-125877.87654', '-125.877,88'],
  ]) assert.equal(formatCurrency(value), expected);
  assert.equal(formatCurrencyWithSymbol('125877.87654', 'USD'), '$ 125.877,88');
  assert.equal(formatCurrency('40.123456', 6), '40,123456', 'Explicit non-money precision stays supported');
});

test('vehicle amount display rounds exact strings without changing full-precision rates or source values', () => {
  const finance = harness().load('utils/vehicleFinance.ts');
  const value = '9007199254740993123.456789';
  assert.equal(finance.formatMoneyAmount(value, 'USD'), 'USD 9.007.199.254.740.993.123,46');
  assert.equal(finance.formatMoneyAmount('125877.9999', 'VES'), 'Bs 125.878,00');
  assert.equal(finance.formatMoneyAmount('12.3', 'USD'), 'USD 12,30');
  assert.equal(finance.formatMoney('40.123456', 'VES'), 'Bs 40,123456');
  assert.equal(value, '9007199254740993123.456789');
});

test('vehicle liters display formats with exactly two decimals and comma separator', () => {
  const finance = harness().load('utils/vehicleFinance.ts');
  assert.equal(finance.formatLiters('5.125'), '5,13');
  assert.equal(finance.formatLiters('5.124'), '5,12');
  assert.equal(finance.formatLiters('12.5'), '12,50');
  assert.equal(finance.formatLiters('0.5'), '0,50');
  assert.equal(finance.formatLiters('100'), '100,00');
  assert.equal(finance.formatLiters(null), 'Sin registrar');
  assert.equal(finance.formatLiters(undefined), 'Sin registrar');
  assert.equal(finance.formatLiters('invalid'), 'Sin registrar');
});

for (const context of [
  { name: 'expense', type: 'EX' }, { name: 'income', type: 'IN' },
  { name: 'transfer', type: 'TR' }, { name: 'vehicle expense', type: 'EX', vehicle: true },
]) {
  test(`${context.name} formats while typing but submits the original canonical amount`, async () => {
    const calls = [];
    let token;
    const accounts = [
      { id: 1, name: 'Cash USD', balance: '1234.5678', currency_detail: { code: 'USD', symbol: '$' } },
      { id: 2, name: 'Cash VES', balance: '500000.1234', currency_detail: { code: 'VES', symbol: 'Bs' } },
    ];
    const categories = [{ id: 3, name: 'Repairs', type: 'EX' }, { id: 4, name: 'Income', type: 'IN' }];
    const summary = { rates: { USD: 40.123456 } };
    const h = harness(({ react }) => ({
      'react-native': {
        ...Object.fromEntries(['View', 'ScrollView', 'TouchableOpacity', 'TextInput', 'KeyboardAvoidingView'].map(name => [name, name])),
        Platform: { OS: 'android' },
        BackHandler: { addEventListener: () => ({ remove() {} }) },
      },
      'expo-router': { useLocalSearchParams: () => ({ type: context.type, ...(context.vehicle ? { vehicleExpenseReturn: token } : {}) }), useRouter: () => ({ back() {}, push() {} }), useFocusEffect: effect => react.useEffect(() => effect(), [effect]) },
      '@tanstack/react-query': {
        useQueryClient: () => ({ invalidateQueries() {} }),
        useQuery: ({ queryKey }) => ({ data: queryKey[0] === 'accounts' ? accounts : queryKey[0] === 'categories' ? categories : queryKey[0] === 'dashboardSummary' ? summary : undefined }),
        useMutation: options => ({ mutate: data => { void options.mutationFn(data).then(options.onSuccess).catch(options.onError); } }),
      },
      '@/services/financeService': { financeService: { getHierarchicalCategories: (values, type) => values.filter(item => item.type === type) } },
      '@/services/transactionService': { transactionService: { createTransaction: async payload => {
        calls.push(payload);
        return { ...payload, id: 21, amount: '125877.8700' };
      } } },
      '@/contexts/ToastContext': { useToast: () => ({ showToast() {} }) },
      'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
      '@/components/ui/CustomNumpad': keypad(react, path => h.load(path)),
      '@/components/ui/CreateCategoryModal': { CreateCategoryModal: 'CreateCategoryModal' },
      '@/components/ui/ConfirmModal': { ConfirmModal: 'ConfirmModal' },
      '@/components/ui/SelectModal': { SelectModal: props => react.createElement('SelectModal', props) },
    }));
    if (context.vehicle) token = h.load('utils/vehicleExpenseReturn.ts').beginVehicleExpenseReturn(4, 7);
    h.mount(h.load('app/transaction/new.tsx').default, {});
    const hero = () => h.find(node => node.props.variant === 'h1');
    assert.match(text(hero()), /0,00/);
    // The vehicle return keeps the keypad with its side column.
    const sideKeypad = () => h.find(node => node.type === 'CustomNumpad').props;
    const press = digit => { if (context.vehicle) sideKeypad().onPress(digit); else h.button(digit).props.onPress(); h.render(); };
    const erase = () => { if (context.vehicle) sideKeypad().onDelete(); else h.button('Borrar').props.onPress(); h.render(); };
    const clear = () => { if (context.vehicle) { sideKeypad().onClear(); h.render(); } else for (let index = 0; index < 8; index++) erase(); };
    for (const digit of '12587787') press(digit);
    assert.match(text(hero()), /125\.877,87/);
    erase();
    assert.match(text(hero()), /12\.587,78/);
    clear();
    assert.match(text(hero()), /0,00/);
    for (const digit of '12587787') press(digit);

    h.find(node => node.type === 'TouchableOpacity' && text(node).includes(context.vehicle ? 'Seleccionar cuenta' : 'Elegir cuenta')).props.onPress();
    const accountModal = h.find(node => node.type === 'SelectModal' && node.props.title === 'Seleccionar Cuenta' && node.props.isVisible);
    assert.match(accountModal.props.options[0].value, /1\.234,57/);
    accountModal.props.onSelect({ id: 1 });
    if (!context.vehicle) { h.button('Continuar').props.onPress(); h.render(); }
    if (context.type === 'TR') {
      h.find(node => node.props.accessibilityLabel === 'Hacia: Seleccionar cuenta').props.onPress();
      h.find(node => node.type === 'SelectModal' && node.props.title === 'Hacia (Destino)' && node.props.isVisible).props.onSelect({ id: 2 });
      await h.settle();
    } else {
      h.find(node => node.type === 'TouchableOpacity' && text(node).includes('Seleccionar categoría')).props.onPress();
      h.find(node => node.type === 'SelectModal' && node.props.title === 'Selecciona Categoría' && node.props.isVisible).props.onSelect({ id: context.type === 'IN' ? 4 : 3 });
    }
    if (context.vehicle) sideKeypad().onConfirm();
    else h.button({ EX: 'Guardar gasto', IN: 'Guardar ingreso', TR: 'Guardar transferencia' }[context.type]).props.onPress();
    await h.settle();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].amount, 125877.87);
    assert.equal(calls[0].type, context.type);
    if (context.type === 'TR') assert.equal(calls[0].exchange_rate, 40.123456);
    h.unmount();
  });
}

test('vehicle expense selection displays list amounts with two decimals', async () => {
  const resources = {
    accounts: [{ id: 1, name: 'Cash', currency_detail: { code: 'USD' } }],
    categories: [{ id: 3, name: 'Repairs', type: 'EX' }],
    expenses: [],
  };
  const h = harness({ '@/services/vehicleFinanceService': { vehicleFinance: () => ({ searchExpenses: async () => ({ count: 1, next: null, previous: null, results: [
    { id: 21, type: 'EX', amount: '125877.8765', account: 1, category: 3, date: '2026-12-03', title: 'Oil' },
  ] }) }) } });
  h.mount(h.load('components/vehicles/ExpensePickerScreen.tsx').ExpensePickerScreen, { parent: 7, resources, onSelect() {}, onClose() {} });
  await h.settle();
  assert.match(text(h.render()), /USD 125\.877,88/);
});

test('the alternate expense entry formats its read-only keypad amount without changing editable precision', () => {
  const h = harness();
  const Hero = h.load('components/finance/ExpenseCreationSections.tsx').ExpenseAmountHero;
  h.mount(Hero, { amount: '125877.87', currency: 'USD', accentColor: '#f43f5e', secondaryAmount: '125877.8765', secondarySymbol: 'Bs' });
  assert.match(text(h.render()), /125\.877,87/);
  assert.match(text(h.render()), /125\.877,88/);
  h.mount(Hero, { amount: '1.123456', currency: 'USD', accentColor: '#f43f5e', onAmountChange() {} });
  assert.equal(h.find(node => node.props.accessibilityLabel === 'Monto original').props.value, '1.123456');
});

test('transaction history formats backend fractional amounts with exactly two display decimals', () => {
  const h = harness({
    '@tanstack/react-query': { useQuery: () => ({ data: { count: 1, results: [
      { id: 21, type: 'EX', title: 'Oil', amount: '125877.8765', date: '2026-12-03', account_detail: { name: 'Cash', currency_detail: { code: 'USD', symbol: '$' } } },
    ] }, isLoading: false, refetch() {} }) },
    '@/services/transactionService': { transactionService: {} },
    '@/components/ui/BackgroundAura': { BackgroundAura: 'BackgroundAura' },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
  });
  h.mount(h.load('app/(tabs)/history.tsx').default, {});
  assert.match(text(h.render()), /\$ 125\.877,88/);
  assert.doesNotMatch(text(h.render()), /125\.877,877/);
});

for (const kind of ['budgets', 'debts']) {
  test(`${kind} list uses grouped comma amounts with exactly two decimals`, () => {
    const data = kind === 'budgets'
      ? [{ budget_id: 1, category_name: 'Repairs', spent: '125877.8765', limit: '200000.0000', remaining: '74122.1235', percentage: 63 }]
      : [{ id: 1, creditor: 'Bank', title: 'Loan', balance_remaining: '125877.8765', installments_paid: 1, installments_total: 12, next_due_date: '2026-12-03' }];
    const h = harness({
      '@tanstack/react-query': { useQuery: () => ({ data, isLoading: false, isError: false, refetch() {} }) },
      '@/services/budgetService': { budgetService: {} }, '@/services/debtService': { debtService: {} },
      '@/components/ui/BackgroundAura': { BackgroundAura: 'BackgroundAura' },
      '@/components/ui/CreateBudgetModal': { CreateBudgetModal: 'CreateBudgetModal' },
      '@/components/ui/CreateDebtModal': { CreateDebtModal: 'CreateDebtModal' },
      '@/components/ui/ConfirmModal': { ConfirmModal: 'ConfirmModal' },
      '@/contexts/ToastContext': { useToast: () => ({ showToast() {} }) },
    });
    h.mount(h.load(`app/${kind}/index.tsx`).default, {});
    assert.match(text(h.render()), /125\.877,88/);
    assert.doesNotMatch(text(h.render()), /125877\.88/);
  });
}
