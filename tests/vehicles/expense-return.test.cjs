const assert = require('node:assert/strict');
const { test } = require('node:test');
const { load } = require('./expense-return-harness.cjs');
const { harness, keypad, text } = require('./finance-options-harness.cjs');

const expense = { id: 21, type: 'EX', amount: '12.3400', account: 1, category: 3, date: '2026-10-01', title: 'Oil' };

test('normal expense result is one-shot and scoped to the originating user and vehicle', () => {
  const returns = load('utils/vehicleExpenseReturn.ts');
  const token = returns.beginVehicleExpenseReturn(4, 7);
  assert.equal(typeof token, 'string');
  assert.ok(token.length > 0);
  assert.equal(returns.completeVehicleExpenseReturn(token, 5, 7, expense), false);
  assert.equal(returns.completeVehicleExpenseReturn(token, 4, 8, expense), false);
  assert.equal(returns.takeVehicleExpenseReturn(token, 4, 7), null);
  assert.equal(returns.completeVehicleExpenseReturn(token, 4, 7, expense), true);
  assert.deepEqual(JSON.parse(JSON.stringify(returns.takeVehicleExpenseReturn(token, 4, 7))), expense);
  assert.equal(returns.takeVehicleExpenseReturn(token, 4, 7), null);

  const serializerVariant = returns.beginVehicleExpenseReturn(4, 7);
  assert.equal(returns.completeVehicleExpenseReturn(serializerVariant, 4, 7, { ...expense, id: '21', account: '1', category: '3', amount: 12.34, title: null, notes: 'not copied' }), true);
  assert.deepEqual(JSON.parse(JSON.stringify(returns.takeVehicleExpenseReturn(serializerVariant, 4, 7))), { id: 21, type: 'EX', amount: '12.34', account: 1, category: 3, date: '2026-10-01' });
});

test('failed or cancelled creation cannot publish a result; stale and mismatched results are rejected', () => {
  const returns = load('utils/vehicleExpenseReturn.ts');
  const token = returns.beginVehicleExpenseReturn(4, 7);
  assert.equal(returns.completeVehicleExpenseReturn(token, 4, 7, { ...expense, type: 'IN' }), false);
  assert.equal(returns.completeVehicleExpenseReturn(token, 4, 7, { ...expense, category: null }), false);
  assert.equal(returns.discardVehicleExpenseReturn(token, 4, 7), true);
  assert.equal(returns.completeVehicleExpenseReturn(token, 4, 7, expense), false);
  assert.equal(returns.takeVehicleExpenseReturn(token, 4, 7), null);
});

test('user-scope cleanup invalidates pending return handles without touching another user', () => {
  const returns = load('utils/vehicleExpenseReturn.ts');
  const first = returns.beginVehicleExpenseReturn(4, 7);
  const second = returns.beginVehicleExpenseReturn(5, 7);
  returns.clearVehicleExpenseReturns(4);
  assert.equal(returns.completeVehicleExpenseReturn(first, 4, 7, expense), false);
  assert.equal(returns.completeVehicleExpenseReturn(second, 5, 7, expense), true);
  assert.deepEqual(JSON.parse(JSON.stringify(returns.takeVehicleExpenseReturn(second, 5, 7))), expense);
});

test('normal transaction screen creates once and returns the created expense without a vehicle write', async () => {
  const calls = [], navigation = [];
  const accounts = [{ id: 1, name: 'Cash', currency_detail: { code: 'USD', symbol: '$' }, balance: '10.00' }];
  const categories = [{ id: 3, name: 'Repairs', type: 'EX', icon: 'build-outline' }];
  const h = harness(({ react }) => ({
    'expo-router': { useLocalSearchParams: () => ({ type: 'EX', vehicleExpenseReturn: token }), useRouter: () => ({ back: () => navigation.push('back'), push() {} }) },
    '@tanstack/react-query': {
      useQueryClient: () => ({ invalidateQueries() {} }),
      useQuery: ({ queryKey }) => ({ data: queryKey[0] === 'accounts' ? accounts : queryKey[0] === 'categories' ? categories : undefined }),
      useMutation: options => ({ mutate: data => { void options.mutationFn(data).then(result => options.onSuccess(result)).catch(options.onError); } }),
    },
    '@/services/financeService': { financeService: { getDashboardSummary: async () => ({}), getAccounts: async () => accounts, getCategories: async () => categories, getHierarchicalCategories: values => values } },
    '@/services/transactionService': { transactionService: { createTransaction: async data => { calls.push(data); return expense; }, updateTransaction: async () => assert.fail('Unexpected update'), deleteTransaction: async () => assert.fail('Unexpected delete') } },
    '@/contexts/ToastContext': { useToast: () => ({ showToast() {} }) },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ bottom: 0 }) },
    '@/components/ui/CustomNumpad': { CustomNumpad: 'CustomNumpad' },
    '@/components/ui/CreateCategoryModal': { CreateCategoryModal: 'CreateCategoryModal' },
    '@/components/ui/ConfirmModal': { ConfirmModal: 'ConfirmModal' },
    '@/components/ui/SelectModal': { SelectModal: props => react.createElement('SelectModal', props) },
  }));
  const token = h.load('utils/vehicleExpenseReturn.ts').beginVehicleExpenseReturn(4, 7);
  h.mount(h.load('app/transaction/new.tsx').default, {});
  const content = h.find(node => node.type === 'ScrollView');
  const sections = content.children.flat(Infinity).filter(child => child && typeof child === 'object');
  assert.equal(sections[0].type, 'View', 'The amount section must remain first, without a vehicle-return banner taking vertical space');
  assert.doesNotMatch(text(content), /Este gasto se creará en Finanzas/);
  h.find(node => node.type === 'TouchableOpacity' && text(node).includes('Seleccionar cuenta')).props.onPress();
  h.find(node => node.type === 'SelectModal' && node.props.title === 'Seleccionar Cuenta').props.onSelect({ id: 1, label: 'Cash' });
  h.find(node => node.type === 'TouchableOpacity' && text(node).includes('Seleccionar categoría')).props.onPress();
  h.find(node => node.type === 'SelectModal' && node.props.title === 'Selecciona Categoría').props.onSelect({ id: 3, label: 'Repairs', icon: 'build-outline' });
  h.render();
  const keypad = h.find(node => node.type === 'CustomNumpad');
  keypad.props.onPress('1');
  h.render();
  const confirm = h.find(node => node.type === 'CustomNumpad').props.onConfirm;
  confirm();
  confirm();
  await h.settle();
  assert.equal(calls.length, 1, `payload=${JSON.stringify(calls)}; screen=${text(h.render())}`);
  assert.equal(calls[0].type, 'EX');
  assert.equal(calls[0].account, 1);
  assert.equal(calls[0].category, 3);
  assert.equal(calls[0].amount, 0.01);
  assert.deepEqual(navigation, ['back']);
  assert.deepEqual(JSON.parse(JSON.stringify(h.load('utils/vehicleExpenseReturn.ts').takeVehicleExpenseReturn(token, 4, 7))), expense);
  assert.equal(calls.some(call => call.vehicle !== undefined), false);
});

test('held return-resource refresh fences both the rendered and previously captured vehicle Save callbacks', async () => {
  const routes = [];
  let holdAccounts = false, releaseAccounts;
  const h = harness(({ react }) => ({
    'expo-router': { useRouter: () => ({ canGoBack: () => true, back() {}, push: route => routes.push(route) }), useFocusEffect: effect => react.useEffect(() => effect(), [effect]) },
  }));
  h.adapter(async config => {
    if (config.url === '/finance/accounts/') {
      if (holdAccounts) return new Promise(resolve => { releaseAccounts = () => resolve({ data: [{ id: 1, name: 'Cash', currency_detail: { code: 'USD' } }] }); });
      return { data: [{ id: 1, name: 'Cash', currency_detail: { code: 'USD' } }] };
    }
    if (config.url === '/finance/categories/') return { data: [{ id: 3, name: 'Repairs', type: 'EX' }] };
    return { data: page([]) };
  });
  h.mount(h.load('components/vehicles/HistoryForm.tsx').HistoryForm, { parent: 7, kind: 'events' });
  await h.settle();
  h.find(node => node.props.accessibilityLabel === 'Usar fecha de hoy').props.onPress();
  h.button('Siguiente').props.onPress();
  await h.settle();
  const staleSave = h.button('Guardar').props.onPress;
  h.button('Crear gasto').props.onPress();
  const token = routes[0].params.vehicleExpenseReturn;
  assert.equal(h.load('utils/vehicleExpenseReturn.ts').completeVehicleExpenseReturn(token, 4, 7, expense), true);
  holdAccounts = true;
  h.focus(false);
  h.focus(true);
  await h.settle();
  assert.equal(typeof releaseAccounts, 'function');
  assert.equal(h.button('Guardar').props.disabled, true);
  staleSave();
  assert.equal(h.button('Guardar').props.disabled, true);
  assert.equal(h.calls.filter(call => call.method === 'post').length, 0);
  releaseAccounts();
  await h.settle();
  assert.ok(h.button('Gasto: #21'));
  assert.equal(h.button('Guardar').props.disabled, false);
  assert.equal(h.calls.filter(call => call.method === 'post').length, 0);
});

test('standalone expense keeps its original payload shape and back navigation', async () => {
  const calls = [], navigation = [];
  const accounts = [{ id: 1, name: 'Cash', currency_detail: { code: 'USD', symbol: '$' }, balance: '10.00' }];
  const categories = [{ id: 3, name: 'Repairs', type: 'EX', icon: 'build-outline' }];
  const h = harness(({ react }) => ({
    'expo-router': { useLocalSearchParams: () => ({ type: 'EX' }), useRouter: () => ({ canGoBack: () => true, back: () => navigation.push('back'), push() {} }), useFocusEffect: effect => react.useEffect(() => effect(), [effect]) },
    'react-native': {
      ...Object.fromEntries(['View', 'ScrollView', 'TouchableOpacity', 'TextInput', 'KeyboardAvoidingView'].map(name => [name, name])),
      Platform: { OS: 'android' },
      BackHandler: { addEventListener: () => ({ remove() {} }) },
    },
    '@tanstack/react-query': {
      useQueryClient: () => ({ invalidateQueries() {} }),
      useQuery: ({ queryKey }) => ({ data: queryKey[0] === 'accounts' ? accounts : queryKey[0] === 'categories' ? categories : undefined }),
      useMutation: options => ({ mutate: data => { void options.mutationFn(data).then(result => options.onSuccess(result)).catch(options.onError); } }),
    },
    '@/services/financeService': { financeService: { getDashboardSummary: async () => ({}), getAccounts: async () => accounts, getCategories: async () => categories, getHierarchicalCategories: values => values } },
    '@/services/transactionService': { transactionService: { createTransaction: async data => { calls.push(data); return expense; }, updateTransaction: async () => assert.fail('Unexpected update'), deleteTransaction: async () => assert.fail('Unexpected delete') } },
    '@/contexts/ToastContext': { useToast: () => ({ showToast() {} }) },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ bottom: 0 }) },
    '@/components/ui/CustomNumpad': keypad(react, path => h.load(path)),
    '@/components/ui/CreateCategoryModal': { CreateCategoryModal: 'CreateCategoryModal' },
    '@/components/ui/ConfirmModal': { ConfirmModal: 'ConfirmModal' },
    '@/components/ui/SelectModal': { SelectModal: props => react.createElement('SelectModal', props) },
  }));
  h.mount(h.load('app/transaction/new.tsx').default, {});
  const press = label => h.button(label).props.onPress();
  press('1');
  press('Elegir cuenta');
  h.find(node => node.type === 'SelectModal' && node.props.title === 'Seleccionar Cuenta').props.onSelect({ id: 1, label: 'Cash' });
  press('Continuar');
  press('Categoría (opcional): Seleccionar categoría');
  h.find(node => node.type === 'SelectModal' && node.props.title === 'Selecciona Categoría').props.onSelect({ id: 3, label: 'Repairs', icon: 'build-outline' });
  press('Guardar gasto');
  await h.settle();
  assert.equal(calls.length, 1);
  assert.deepEqual(Object.keys(calls[0]), ['account', 'type', 'amount', 'date', 'category']);
  assert.equal(calls[0].type, 'EX');
  assert.equal(calls[0].amount, 0.01);
  assert.match(text(h.render()), /Gasto registrado/);
  assert.deepEqual(navigation, []);
  press('Cerrar');
  assert.deepEqual(navigation, ['back']);
});

test('vehicle form resumes its draft and selects the returned expense only after owned resources refresh', async () => {
  const routes = [];
  const h = harness(({ react }) => ({
    'expo-router': {
      router: { replace() {} },
      useRouter: () => ({ canGoBack: () => true, back() {}, push: route => routes.push(route) }),
      useFocusEffect: effect => react.useEffect(() => effect(), [effect]),
    },
  }));
  h.mount(h.load('components/vehicles/HistoryForm.tsx').HistoryForm, { parent: 7, kind: 'events' });
  await h.settle();
  h.button('Agregar detalles opcionales').props.onPress();
  h.find(node => node.props.label === 'Notas (opcional)').props.onChangeText('Keep this vehicle note');
  h.find(node => node.props.accessibilityLabel === 'Usar fecha de hoy').props.onPress();
  h.button('Siguiente').props.onPress();
  h.button('Crear gasto').props.onPress();
  assert.equal(routes.length, 1);
  assert.equal(routes[0].pathname, '/transaction/new');
  assert.equal(routes[0].params.type, 'EX');
  assert.deepEqual(Object.keys(routes[0].params), ['type', 'vehicleExpenseReturn']);
  const token = routes[0].params.vehicleExpenseReturn;
  const utility = h.load('utils/vehicleExpenseReturn.ts');
  assert.equal(utility.completeVehicleExpenseReturn(token, 4, 7, expense), true);
  h.focus(false);
  h.focus(true);
  await h.settle();
  assert.ok(h.button('Gasto: #21'));
  assert.equal(h.calls.filter(call => call.method === 'post').length, 0);
  h.button('Atrás').props.onPress();
  assert.equal(h.find(node => node.props.label === 'Notas (opcional)').props.value, 'Keep this vehicle note');
  h.button('Siguiente').props.onPress();
  assert.ok(h.button('Gasto: #21'));
});

test('cancelled normal-expense navigation leaves the vehicle form unchanged and publishes no selection', async () => {
  const routes = [];
  const h = harness(({ react }) => ({
    'expo-router': { useRouter: () => ({ canGoBack: () => true, back() {}, push: route => routes.push(route) }), useFocusEffect: effect => react.useEffect(() => effect(), [effect]) },
  }));
  h.mount(h.load('components/vehicles/HistoryForm.tsx').HistoryForm, { parent: 7, kind: 'events' });
  await h.settle();
  h.find(node => node.props.accessibilityLabel === 'Usar fecha de hoy').props.onPress();
  h.button('Siguiente').props.onPress();
  h.button('Crear gasto').props.onPress();
  const token = routes[0].params.vehicleExpenseReturn;
  h.focus(false);
  h.focus(true);
  await h.settle();
  assert.equal(h.load('utils/vehicleExpenseReturn.ts').takeVehicleExpenseReturn(token, 4, 7), null);
  assert.doesNotMatch(text(h.render()), /Gasto: #\d+/);
  assert.equal(h.calls.filter(call => call.method === 'post').length, 0);
});

test('failed post-create resource refresh keeps the returned expense and exposes a retry', async () => {
  const routes = [];
  let failRefresh = false;
  const h = harness(({ react }) => ({
    'expo-router': { useRouter: () => ({ canGoBack: () => true, back() {}, push: route => routes.push(route) }), useFocusEffect: effect => react.useEffect(() => effect(), [effect]) },
  }));
  h.adapter(async config => {
    if (failRefresh && config.url === '/finance/accounts/') throw new Error('resources offline');
    if (config.url === '/finance/accounts/') return { data: [{ id: 1, name: 'Cash', currency_detail: { code: 'USD' } }] };
    if (config.url === '/finance/categories/') return { data: [{ id: 3, name: 'Repairs', type: 'EX' }] };
    return { data: page([]) };
  });
  h.mount(h.load('components/vehicles/HistoryForm.tsx').HistoryForm, { parent: 7, kind: 'events' });
  await h.settle();
  h.find(node => node.props.accessibilityLabel === 'Usar fecha de hoy').props.onPress();
  h.button('Siguiente').props.onPress();
  await h.settle();
  h.button('Crear gasto').props.onPress();
  const token = routes[0].params.vehicleExpenseReturn;
  assert.equal(h.load('utils/vehicleExpenseReturn.ts').completeVehicleExpenseReturn(token, 4, 7, expense), true);
  failRefresh = true;
  h.focus(false);
  h.focus(true);
  await h.settle();
  assert.ok(h.button('Reintentar cargar el gasto creado'));
  assert.ok(h.find(node => node.type === 'VehicleFeedback' && node.props.error).props.error);
  assert.equal(h.button('Guardar').props.disabled, true);
  h.button('Guardar').props.onPress();
  await h.settle();
  assert.equal(h.calls.filter(call => call.method === 'post').length, 0);
  assert.doesNotMatch(text(h.render()), /Gasto: #21/);
  failRefresh = false;
  h.button('Reintentar cargar el gasto creado').props.onPress();
  await h.settle();
  assert.ok(h.button('Gasto: #21'));
  assert.equal(h.calls.filter(call => call.method === 'post').length, 0);
});

test('successful expense with an unusable handoff cannot be submitted again', async () => {
  const calls = [], toasts = [], navigation = [];
  const accounts = [{ id: 1, name: 'Cash', currency_detail: { code: 'USD', symbol: '$' }, balance: '10.00' }];
  const categories = [{ id: 3, name: 'Repairs', type: 'EX', icon: 'build-outline' }];
  const incompleteExpense = { id: 22, type: 'EX', amount: '12.3400', account: 1, category: null, date: '2026-10-01' };
  const h = harness(({ react }) => ({
    'expo-router': { useLocalSearchParams: () => ({ type: 'EX', vehicleExpenseReturn: token }), useRouter: () => ({ back: () => navigation.push('back'), push() {} }) },
    '@tanstack/react-query': {
      useQueryClient: () => ({ invalidateQueries() {} }),
      useQuery: ({ queryKey }) => ({ data: queryKey[0] === 'accounts' ? accounts : queryKey[0] === 'categories' ? categories : undefined }),
      useMutation: options => ({ mutate: data => { void options.mutationFn(data).then(result => options.onSuccess(result)).catch(options.onError); } }),
    },
    '@/services/financeService': { financeService: { getDashboardSummary: async () => ({}), getAccounts: async () => accounts, getCategories: async () => categories, getHierarchicalCategories: values => values } },
    '@/services/transactionService': { transactionService: { createTransaction: async data => { calls.push(data); return incompleteExpense; }, updateTransaction: async () => assert.fail('Unexpected update'), deleteTransaction: async () => assert.fail('Unexpected delete') } },
    '@/contexts/ToastContext': { useToast: () => ({ showToast: value => toasts.push(value) }) },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ bottom: 0 }) },
    '@/components/ui/CustomNumpad': { CustomNumpad: 'CustomNumpad' },
    '@/components/ui/CreateCategoryModal': { CreateCategoryModal: 'CreateCategoryModal' },
    '@/components/ui/ConfirmModal': { ConfirmModal: 'ConfirmModal' },
    '@/components/ui/SelectModal': { SelectModal: props => react.createElement('SelectModal', props) },
  }));
  const token = h.load('utils/vehicleExpenseReturn.ts').beginVehicleExpenseReturn(4, 7);
  h.mount(h.load('app/transaction/new.tsx').default, {});
  h.find(node => node.type === 'TouchableOpacity' && text(node).includes('Seleccionar cuenta')).props.onPress();
  h.find(node => node.type === 'SelectModal' && node.props.title === 'Seleccionar Cuenta').props.onSelect({ id: 1, label: 'Cash' });
  h.find(node => node.type === 'TouchableOpacity' && text(node).includes('Seleccionar categoría')).props.onPress();
  h.find(node => node.type === 'SelectModal' && node.props.title === 'Selecciona Categoría').props.onSelect({ id: 3, label: 'Repairs', icon: 'build-outline' });
  const keypad = h.find(node => node.type === 'CustomNumpad');
  keypad.props.onPress('1');
  h.render();
  const confirm = h.find(node => node.type === 'CustomNumpad').props.onConfirm;
  confirm();
  await h.settle();
  assert.equal(calls.length, 1);
  assert.equal(navigation.length, 0);
  assert.match(toasts.at(-1).message, /se guardó, pero no se pudo devolver/);
  confirm();
  await h.settle();
  assert.equal(calls.length, 1);
  assert.equal(navigation.length, 0);
});

test('return token combined with an edit ID fails closed before loading or updating the transaction', async () => {
  let reads = 0, updates = 0, deletes = 0;
  let token;
  const existingTransaction = { id: 77, type: 'EX', amount: '12.34', date: '2026-10-01', account_detail: { id: 1, name: 'Cash', currency_detail: { code: 'USD' } }, category_detail: { id: 3, name: 'Repairs' } };
  const h = harness(({ react }) => ({
    'expo-router': { useLocalSearchParams: () => ({ type: 'EX', id: '77', vehicleExpenseReturn: token }), useRouter: () => ({ back() {}, push() {} }) },
    '@tanstack/react-query': {
      useQueryClient: () => ({ invalidateQueries() {} }),
      useQuery: ({ queryKey, enabled }) => {
        if (queryKey[0] === 'transaction') { if (enabled) reads++; return { data: enabled ? existingTransaction : undefined }; }
        return { data: queryKey[0] === 'accounts' ? [{ id: 1, name: 'Cash', currency_detail: { code: 'USD', symbol: '$' }, balance: '10.00' }] : queryKey[0] === 'categories' ? [{ id: 3, name: 'Repairs', type: 'EX' }] : undefined };
      },
      useMutation: options => ({ mutate: data => { void options.mutationFn(data).then(options.onSuccess).catch(options.onError); } }),
    },
    '@/services/financeService': { financeService: { getDashboardSummary: async () => ({}), getAccounts: async () => [], getCategories: async () => [], getHierarchicalCategories: values => values } },
    '@/services/transactionService': { transactionService: { getTransactionById: async () => { reads++; return {}; }, createTransaction: async () => assert.fail('Unexpected create'), updateTransaction: async () => { updates++; return {}; }, deleteTransaction: async () => { deletes++; } } },
    '@/contexts/ToastContext': { useToast: () => ({ showToast() {} }) },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ bottom: 0 }) },
    '@/components/ui/CustomNumpad': { CustomNumpad: 'CustomNumpad' },
    '@/components/ui/CreateCategoryModal': { CreateCategoryModal: 'CreateCategoryModal' },
    '@/components/ui/ConfirmModal': { ConfirmModal: 'ConfirmModal' },
    '@/components/ui/SelectModal': { SelectModal: props => react.createElement('SelectModal', props) },
  }));
  token = h.load('utils/vehicleExpenseReturn.ts').beginVehicleExpenseReturn(4, 7);
  h.mount(h.load('app/transaction/new.tsx').default, {});
  await h.settle();
  h.find(node => node.type === 'CustomNumpad').props.onConfirm();
  await h.settle();
  assert.equal(updates, 0);
  assert.equal(deletes, 0);
  assert.equal(reads, 0);
});

test('standalone transaction edit still updates the selected transaction and returns normally', async () => {
  let updates = 0;
  const navigation = [];
  const existingTransaction = { id: 77, type: 'EX', amount: '12.34', date: '2026-10-01', account_detail: { id: 1, name: 'Cash', currency_detail: { code: 'USD' } }, category_detail: { id: 3, name: 'Repairs' } };
  const h = harness(({ react }) => ({
    'expo-router': { useLocalSearchParams: () => ({ id: '77' }), useRouter: () => ({ canGoBack: () => true, back: () => navigation.push('back'), push() {} }) },
    '@tanstack/react-query': {
      useQueryClient: () => ({ invalidateQueries() {} }),
      useQuery: ({ queryKey }) => ({ data: queryKey[0] === 'transaction' ? existingTransaction : queryKey[0] === 'accounts' ? [{ id: 1, name: 'Cash', currency_detail: { code: 'USD', symbol: '$' }, balance: '10.00' }] : queryKey[0] === 'categories' ? [{ id: 3, name: 'Repairs', type: 'EX' }] : undefined }),
      useMutation: options => ({ mutate: data => { void options.mutationFn(data).then(result => options.onSuccess(result)).catch(options.onError); } }),
    },
    '@/services/financeService': { financeService: { getDashboardSummary: async () => ({}), getAccounts: async () => [], getCategories: async () => [], getHierarchicalCategories: values => values } },
    '@/services/transactionService': { transactionService: { getTransactionById: async () => existingTransaction, createTransaction: async () => assert.fail('Unexpected create'), updateTransaction: async (id, data) => { updates++; assert.equal(id, '77'); assert.equal(data.type, 'EX'); return existingTransaction; }, deleteTransaction: async () => assert.fail('Unexpected delete') } },
    '@/contexts/ToastContext': { useToast: () => ({ showToast() {} }) },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ bottom: 0 }) },
    '@/components/ui/CustomNumpad': { CustomNumpad: 'CustomNumpad' },
    '@/components/ui/CreateCategoryModal': { CreateCategoryModal: 'CreateCategoryModal' },
    '@/components/ui/ConfirmModal': { ConfirmModal: 'ConfirmModal' },
  }));
  h.mount(h.load('app/transaction/new.tsx').default, {});
  await h.settle();
  h.find(node => node.type === 'CustomNumpad').props.onConfirm();
  await h.settle();
  assert.equal(updates, 1);
  assert.deepEqual(navigation, ['back']);
});
