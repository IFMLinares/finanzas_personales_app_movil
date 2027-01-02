const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness, keypad, elements, text } = require('../vehicles/finance-options-harness.cjs');

const VES = { id: 1, name: 'Bancamiga', balance: '12480.50', currency_detail: { code: 'VES', symbol: 'Bs' } };
const VES2 = { id: 2, name: 'Banesco', balance: '3860.00', currency_detail: { code: 'VES', symbol: 'Bs' } };
const USD = { id: 3, name: 'Efectivo', balance: '240.00', currency_detail: { code: 'USD', symbol: '$' } };
const ACCOUNTS = [VES, VES2, USD];
const CATEGORIES = [
  { id: 10, name: 'Alimentación', type: 'EX' },
  { id: 20, name: 'Salario', type: 'IN' },
];
const KEY = 'transaction.last-account.4';
const plain = value => JSON.parse(JSON.stringify(value));

function setup({ params = {}, accounts = ACCOUNTS, categories = CATEGORIES, rates = { USD: 250 }, create, remembered, storage, transaction } = {}) {
  const data = { accounts, categories, summary: { rates } };
  const calls = [], updates = [], toasts = [], routes = [], invalidated = [], writes = [];
  const listeners = [];
  const saved = new Map(remembered === undefined ? [] : [[KEY, String(remembered)]]);
  let focused = true;
  const h = harness(({ react }) => ({
    'react-native': {
      ...Object.fromEntries(['View', 'ScrollView', 'FlatList', 'Modal', 'TouchableOpacity', 'TextInput', 'ActivityIndicator', 'KeyboardAvoidingView'].map(name => [name, name])),
      Platform: { OS: 'android' },
      BackHandler: {
        addEventListener: (event, listener) => {
          assert.equal(event, 'hardwareBackPress');
          listeners.push(listener);
          return { remove: () => { const index = listeners.indexOf(listener); if (index >= 0) listeners.splice(index, 1); } };
        },
      },
    },
    'expo-router': {
      useLocalSearchParams: () => params,
      useRouter: () => ({ back: () => routes.push('back'), push: route => routes.push(['push', route]), replace: route => routes.push(['replace', route]) }),
      useFocusEffect: effect => react.useEffect(() => (focused ? effect() : undefined), [effect, focused]),
    },
    'expo-secure-store': {
      getItemAsync: storage?.getItemAsync || (async key => saved.get(key) ?? null),
      setItemAsync: storage?.setItemAsync || (async (key, value) => { writes.push([key, value]); saved.set(key, value); }),
    },
    '@tanstack/react-query': {
      useQueryClient: () => ({ invalidateQueries: ({ queryKey }) => invalidated.push(queryKey[0]) }),
      useQuery: ({ queryKey, enabled }) => ({
        data: queryKey[0] === 'accounts' ? data.accounts
          : queryKey[0] === 'categories' ? data.categories
            : queryKey[0] === 'dashboardSummary' ? data.summary
              : enabled ? transaction : undefined,
      }),
      useMutation: options => ({ mutate: payload => { void options.mutationFn(payload).then(result => options.onSuccess(result, payload)).catch(options.onError); } }),
    },
    '@/services/financeService': { financeService: { getHierarchicalCategories: (values, type) => values.filter(item => item.type === type).map(item => ({ id: item.id, label: item.name, icon: 'grid-outline' })) } },
    '@/services/transactionService': { transactionService: {
      createTransaction: async payload => { calls.push(plain(payload)); return create ? create(payload, calls.length) : { id: 55 }; },
      updateTransaction: async (id, payload) => { updates.push(plain(payload)); return { id }; },
    } },
    '@/contexts/ToastContext': { useToast: () => ({ showToast: value => toasts.push(value) }) },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ bottom: 0 }) },
    '@/components/ui/CustomNumpad': keypad(react, path => h.load(path)),
    '@/components/ui/CreateCategoryModal': { CreateCategoryModal: 'CreateCategoryModal' },
    '@/components/ui/ConfirmModal': { ConfirmModal: 'ConfirmModal' },
    '@/components/ui/SelectModal': { SelectModal: props => react.createElement('SelectModal', props) },
  }));

  const all = () => elements(h.render());
  const ui = {
    h, data, calls, updates, toasts, routes, invalidated, writes, saved, listeners,
    mount: async () => { h.mount(h.load('app/transaction/new.tsx').default, {}); await h.settle(); return ui; },
    settle: () => h.settle(),
    screen: () => text(h.render()),
    query: label => all().find(node => node.props.accessibilityLabel === label || node.props.title === label),
    // A field is a labelled control whose label starts with "<name>:".
    field: name => all().find(node => typeof node.props.accessibilityLabel === 'string' && node.props.accessibilityLabel.startsWith(`${name}:`)),
    press: label => {
      const node = ui.query(label) || ui.field(label);
      assert.ok(node, `Missing control: ${label}; screen=${ui.screen()}`);
      assert.notEqual(node.props.disabled, true, `Control is disabled: ${label}`);
      node.props.onPress();
      h.render();
    },
    type: keys => { for (const key of keys) ui.press(key); },
    write: (label, value) => { const node = ui.query(label); assert.ok(node, `Missing input: ${label}`); node.props.onChangeText(value); h.render(); },
    modal: title => all().find(node => node.type === 'SelectModal' && node.props.title === title),
    pick: (title, id) => { const modal = ui.modal(title); assert.ok(modal.props.isVisible, `${title} must be open`); modal.props.onSelect(modal.props.options.find(option => option.id === id)); modal.props.onClose(); h.render(); },
    chooseAccount: id => { const opener = ui.query('Elegir cuenta') || ui.field('Desde') || ui.field('Cuenta'); opener.props.onPress(); h.render(); ui.pick('Seleccionar Cuenta', id); },
    chooseDestination: id => { ui.press('Hacia'); ui.pick('Hacia (Destino)', id); },
    chooseCategory: id => { ui.press('Categoría (opcional)'); ui.pick('Selecciona Categoría', id); },
    amount: () => { const node = all().find(item => item.props.testID === 'entry-amount'); assert.ok(node, 'Missing amount'); return text(node).replace(/\s+/g, ' ').trim(); },
    selectedType: () => ['Gasto', 'Ingreso', 'Transferencia'].find(label => ui.query(label)?.props.accessibilityState.selected),
    step: () => ui.query('Continuar') ? 'amount' : ui.query('Registrar otro') ? 'done' : 'data',
    hardwareBack: () => { const handled = listeners.length ? listeners[listeners.length - 1]() : false; h.render(); return handled; },
    focus: value => { focused = value; h.render(); },
    save: async label => { ui.press(label || 'Guardar gasto'); await h.settle(); },
  };
  return ui;
}

// A ready expense of 350,00 from Bancamiga, on step 2.
async function onDataStep(options, { type, account = 1, keys = ['3', '5', '0', '00'] } = {}) {
  const ui = await setup(options).mount();
  if (type) ui.press(type);
  ui.type(keys);
  ui.chooseAccount(account);
  ui.press('Continuar');
  return ui;
}

test('S1: amount step starts without a currency and cannot continue without amount and account', async () => {
  const ui = await setup().mount();
  assert.equal(ui.step(), 'amount');
  assert.equal(ui.selectedType(), 'Gasto');
  assert.equal(ui.amount(), '0,00');
  assert.ok(ui.query('Elegir cuenta'));
  assert.equal(ui.query('Continuar').props.disabled, true);
  ui.type(['1', '2', '00', '0']);
  assert.equal(ui.amount(), '- 120,00');
  assert.equal(ui.query('Continuar').props.disabled, true, 'an amount alone is not enough');
  ui.press('Borrar');
  assert.equal(ui.amount(), '- 12,00');
  ui.chooseAccount(1);
  assert.equal(ui.amount(), '- Bs 12,00');
  assert.equal(ui.query('Continuar').props.disabled, false);
  for (let index = 0; index < 4; index++) ui.press('Borrar');
  assert.equal(ui.amount(), 'Bs 0,00');
  assert.equal(ui.query('Continuar').props.disabled, true, 'an account alone is not enough');
  ui.press('Cerrar');
  assert.deepEqual(ui.routes, ['back']);
});

test('S1: the symbol follows the account and bolivars are never labelled BS or VES', async () => {
  const ui = await setup().mount();
  ui.type(['5']);
  ui.chooseAccount(3);
  assert.equal(ui.amount(), '- $ 0,05');
  ui.chooseAccount(1);
  assert.equal(ui.amount(), '- Bs 0,05');
  assert.ok(ui.field('Cuenta').props.accessibilityLabel.includes('Bancamiga · Bs'));
  const labels = [ui.screen(), ...ui.modal('Seleccionar Cuenta').props.options.map(option => option.value)].join(' ');
  assert.doesNotMatch(labels, /\bBS\b|VES/);
  assert.match(ui.modal('Seleccionar Cuenta').props.options[0].value, /^Bs 12\.480,50$/);
});

test('S2: expense and income data steps show the real fields', async () => {
  for (const [type, save] of [['Gasto', 'Guardar gasto'], ['Ingreso', 'Guardar ingreso']]) {
    const ui = await onDataStep({}, { type });
    assert.equal(ui.step(), 'data');
    for (const name of ['Categoría (opcional)', 'Cuenta', 'Fecha']) assert.ok(ui.field(name), `${type}: missing ${name}`);
    assert.ok(ui.query('Concepto'));
    assert.ok(ui.query('Notas'));
    assert.match(ui.screen(), /Concepto\s+\(opcional\)/);
    assert.match(ui.screen(), /Notas\s+\(opcional\)/);
    assert.equal(ui.field('Desde'), undefined);
    assert.equal(ui.field('Hacia'), undefined);
    assert.equal(ui.query(save).props.disabled, false);
  }
});

test('S2: transfer data step shows the rate only when currencies differ', async () => {
  const ui = await onDataStep({}, { type: 'Transferencia' });
  assert.ok(ui.query('Guardar transferencia'));
  for (const name of ['Desde', 'Hacia', 'Fecha']) assert.ok(ui.field(name));
  for (const name of ['Categoría (opcional)', 'Cuenta']) assert.equal(ui.field(name), undefined);
  assert.equal(ui.query('Concepto'), undefined);
  assert.equal(ui.query('Notas'), undefined);
  assert.equal(ui.query('Tasa Manual'), undefined);
  ui.chooseDestination(2);
  assert.equal(ui.query('Tasa Manual'), undefined, 'same currency has no rate');
  ui.chooseDestination(3);
  assert.ok(ui.query('Tasa Oficial'));
  assert.ok(ui.query('Tasa Manual'));
  assert.match(ui.screen(), /Tasa de cambio/);
  assert.match(ui.screen(), /1 \$ =\s+250\s+Bs/);
  assert.match(ui.screen(), /Llega:\s+\$ 1,40/);
});

test('S2: amount tap, header arrow and hardware back return to step 1 keeping everything', async () => {
  const ui = await onDataStep();
  ui.chooseCategory(10);
  ui.write('Concepto', 'Almuerzo');
  ui.write('Notas', 'Con el equipo');
  elements(ui.h.render()).find(node => node.type === 'DatePickerBottomSheet').props.onSelectDate(new Date(2020, 4, 5, 12));
  const returns = [() => ui.press('Editar monto'), () => ui.press('Volver al monto'), () => assert.equal(ui.hardwareBack(), true)];
  for (const goBack of returns) {
    goBack();
    assert.equal(ui.step(), 'amount');
    assert.equal(ui.amount(), '- Bs 350,00');
    assert.equal(ui.listeners.length, 0, 'step 1 leaves hardware back to the navigator');
    ui.press('Continuar');
    assert.equal(ui.listeners.length, 1);
    assert.equal(ui.query('Concepto').props.value, 'Almuerzo');
    assert.equal(ui.query('Notas').props.value, 'Con el equipo');
    assert.match(ui.field('Categoría (opcional)').props.accessibilityLabel, /Alimentación/);
    assert.match(ui.field('Fecha').props.accessibilityLabel, /2020/);
  }
  assert.deepEqual(ui.routes, []);
  ui.focus(false);
  assert.equal(ui.listeners.length, 0, 'a screen pushed on top keeps its own hardware back');
  ui.focus(true);
  assert.equal(ui.listeners.length, 1);
  ui.h.unmount();
  assert.equal(ui.listeners.length, 0);
});

test('S2: saving disables the button and never submits twice', async () => {
  let finish;
  const ui = await onDataStep({ create: () => new Promise(resolve => { finish = resolve; }) });
  const button = ui.query('Guardar gasto');
  button.props.onPress();
  button.props.onPress();
  await ui.settle();
  const busy = ui.query('Guardar gasto');
  assert.equal(busy.props.disabled, true);
  assert.equal(busy.props.loading, true);
  assert.equal(busy.props.accessibilityState.busy, true);
  assert.equal(busy.props.accessibilityState.disabled, true);
  busy.props.onPress();
  await ui.settle();
  assert.equal(ui.calls.length, 1);
  finish({ id: 55 });
  await ui.settle();
  assert.equal(ui.step(), 'done');
});

test('S2: a missing destination is reported next to its field', async () => {
  const ui = await onDataStep({}, { type: 'Transferencia' });
  await ui.save('Guardar transferencia');
  assert.equal(ui.calls.length, 0);
  assert.equal(ui.step(), 'data');
  const group = elements(ui.h.render()).find(node => node.props.testID === 'field-destination_account');
  assert.match(text(group), /Selecciona la cuenta destino/);
  ui.chooseDestination(2);
  assert.doesNotMatch(ui.screen(), /Selecciona la cuenta destino/);
});

test('S2: origin equal to destination clears it and destination options exclude the origin', async () => {
  const ui = await onDataStep({}, { type: 'Transferencia' });
  ui.chooseDestination(2);
  assert.deepEqual(plain(ui.modal('Hacia (Destino)').props.options.map(option => option.id)), [2, 3]);
  ui.chooseAccount(2);
  assert.match(ui.field('Hacia').props.accessibilityLabel, /Seleccionar cuenta/);
  assert.deepEqual(plain(ui.modal('Hacia (Destino)').props.options.map(option => option.id)), [1, 3]);
});

test('S3: a saved expense shows what was saved and offers detail, another and close', async () => {
  const ui = await onDataStep();
  ui.chooseCategory(10);
  ui.write('Concepto', 'Almuerzo');
  await ui.save();
  assert.equal(ui.step(), 'done');
  assert.deepEqual(ui.routes, []);
  assert.deepEqual(ui.toasts, []);
  assert.match(ui.screen(), /Gasto registrado/);
  assert.equal(ui.amount(), '- Bs 350,00');
  assert.match(ui.screen(), /Alimentación · Bancamiga/);
  assert.match(ui.screen(), /Almuerzo/);
  ui.data.accounts = [{ ...VES, name: 'Renombrada' }];
  assert.match(ui.screen(), /Alimentación · Bancamiga/, 'a refetch never rewrites the confirmation');
  assert.equal(ui.hardwareBack(), false, 'hardware back leaves the flow');
  ui.press('Ver detalle');
  assert.deepEqual(ui.routes, [['replace', '/transaction/55']]);
  ui.press('Cerrar');
  assert.deepEqual(ui.routes, [['replace', '/transaction/55'], 'back']);
});

test('S3: income without category or concept and a response without id', async () => {
  const ui = await onDataStep({ create: () => ({}) }, { type: 'Ingreso', account: 3 });
  await ui.save('Guardar ingreso');
  assert.match(ui.screen(), /Ingreso registrado/);
  assert.equal(ui.amount(), '+ $ 350,00');
  assert.match(ui.screen(), /Efectivo/);
  assert.doesNotMatch(ui.screen(), /·/);
  assert.equal(ui.query('Ver detalle'), undefined);
  assert.ok(ui.query('Registrar otro'));
});

test('S3: a transfer confirmation shows both accounts, the received amount and the rate', async () => {
  const ui = await onDataStep({ rates: { USD: 40.123456 } }, { type: 'Transferencia', account: 3 });
  ui.chooseDestination(1);
  await ui.save('Guardar transferencia');
  assert.match(ui.screen(), /Transferencia registrada/);
  assert.equal(ui.amount(), '$ 350,00');
  assert.match(ui.screen(), /Efectivo → Bancamiga/);
  assert.match(ui.screen(), /Llegan Bs 14\.043,21 · Tasa 40,123456/);

  const same = await onDataStep({}, { type: 'Transferencia' });
  same.chooseDestination(2);
  await same.save('Guardar transferencia');
  assert.match(same.screen(), /Bancamiga → Banesco/);
  assert.doesNotMatch(same.screen(), /Llegan|Tasa/);
});

test('S3: "Registrar otro" returns to a clean expense keeping the last used account', async () => {
  const ui = await onDataStep({}, { type: 'Ingreso', account: 3 });
  ui.chooseCategory(20);
  ui.write('Concepto', 'Quincena');
  ui.write('Notas', 'Nota');
  elements(ui.h.render()).find(node => node.type === 'DatePickerBottomSheet').props.onSelectDate(new Date(2020, 4, 5, 12));
  await ui.save('Guardar ingreso');
  ui.press('Registrar otro');
  assert.equal(ui.step(), 'amount');
  assert.equal(ui.selectedType(), 'Gasto');
  assert.equal(ui.amount(), '$ 0,00');
  ui.type(['1']);
  ui.press('Continuar');
  assert.equal(ui.query('Concepto').props.value, '');
  assert.equal(ui.query('Notas').props.value, '');
  assert.match(ui.field('Categoría (opcional)').props.accessibilityLabel, /Seleccionar categoría/);
  assert.match(ui.field('Fecha').props.accessibilityLabel, /Hoy/);
  await ui.save();
  assert.equal(ui.calls.length, 2);
  assert.deepEqual(Object.keys(ui.calls[1]), ['account', 'type', 'amount', 'date']);
  assert.equal(ui.calls[1].account, 3);
  assert.ok(Math.abs(Date.now() - Date.parse(ui.calls[1].date)) < 60000);
});

test('S3: "Registrar otro" resets a manual rate', async () => {
  const ui = await onDataStep({}, { type: 'Transferencia', account: 3 });
  ui.chooseDestination(1);
  ui.press('Tasa Manual');
  ui.write('Tasa manual', '300');
  await ui.save('Guardar transferencia');
  ui.press('Registrar otro');
  ui.press('Transferencia');
  ui.type(['1']);
  ui.press('Continuar');
  ui.chooseDestination(1);
  assert.equal(ui.query('Tasa Oficial').props.accessibilityState.selected, true);
  assert.match(ui.screen(), /1 \$ =\s+250\s+Bs/);
});

test('S3: a failed save stays on the data step with everything intact and can be retried', async () => {
  const failure = data => Object.assign(new Error('offline'), { response: { data } });
  const ui = await onDataStep({ create: (payload, attempt) => {
    if (attempt === 1) throw failure({ detail: 'Saldo insuficiente.' });
    if (attempt === 2) throw failure({ title: ['Concepto demasiado largo.'], non_field_errors: ['Revisa el movimiento.'] });
    return { id: 55 };
  } });
  ui.write('Concepto', 'Almuerzo');
  await ui.save();
  assert.equal(ui.step(), 'data');
  assert.equal(ui.query('Concepto').props.value, 'Almuerzo');
  assert.deepEqual(plain(ui.toasts), [{ message: 'Saldo insuficiente.', type: 'error' }]);
  assert.deepEqual(ui.invalidated, []);
  assert.deepEqual(ui.writes, []);
  assert.equal(ui.query('Guardar gasto').props.disabled, false);
  await ui.save();
  const group = elements(ui.h.render()).find(node => node.props.testID === 'field-title');
  assert.match(text(group), /Concepto demasiado largo\./);
  assert.match(ui.screen(), /Revisa el movimiento\./);
  assert.equal(ui.toasts[1].message, 'Revisa los campos en rojo para continuar.');
  await ui.save();
  assert.equal(ui.step(), 'done');
  assert.equal(ui.calls.length, 3);
  assert.equal(ui.calls[2].title, 'Almuerzo');
});

test('S4: the account of the last successful save is remembered per user and preselected', async () => {
  const ui = await onDataStep({}, { account: 2 });
  await ui.save();
  assert.deepEqual(ui.writes, [[KEY, '2']]);
  const reopened = await setup({ remembered: 2 }).mount();
  assert.equal(reopened.amount(), 'Bs 0,00');
  assert.match(reopened.field('Cuenta').props.accessibilityLabel, /Banesco/);
});

test('S4: an explicit account param wins and a missing remembered account is ignored', async () => {
  const explicit = await setup({ remembered: 2, params: { account: '3' } }).mount();
  assert.match(explicit.field('Cuenta').props.accessibilityLabel, /Efectivo/);
  const missing = await setup({ remembered: 99 }).mount();
  assert.ok(missing.query('Elegir cuenta'));
  const empty = await setup({ remembered: 2, params: { account: 'null' } }).mount();
  assert.match(empty.field('Cuenta').props.accessibilityLabel, /Banesco/, 'an empty template account is not explicit');
});

test('S4: a late read never overrides an account the user already picked', async () => {
  let release;
  const ui = await setup({ storage: { getItemAsync: () => new Promise(resolve => { release = resolve; }) } }).mount();
  ui.chooseAccount(3);
  release('2');
  await ui.settle();
  assert.match(ui.field('Cuenta').props.accessibilityLabel, /Efectivo/);
});

test('S4: a remembered account applies when accounts load after the screen', async () => {
  const ui = await setup({ remembered: 2, accounts: [] }).mount();
  ui.data.accounts = ACCOUNTS;
  await ui.settle();
  assert.match(ui.field('Cuenta').props.accessibilityLabel, /Banesco/);
});

test('S4: storage failures neither block the flow nor turn a save into an error', async () => {
  const broken = async () => { throw new Error('storage unavailable'); };
  const ui = await onDataStep({ storage: { getItemAsync: broken, setItemAsync: broken } });
  await ui.save();
  assert.equal(ui.step(), 'done');
  assert.deepEqual(ui.toasts, []);
  assert.equal(ui.calls.length, 1);
});

test('S4: web keeps the remembered account in localStorage under the user key', async () => {
  const values = new Map();
  const service = harness({ 'react-native': { Platform: { OS: 'web' } } }, {
    localStorage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) },
  }).load('services/lastTransactionAccount.ts');
  assert.equal(await service.readLastTransactionAccount(4), null);
  await service.writeLastTransactionAccount(4, 7);
  assert.deepEqual([...values], [[KEY, '7']]);
  assert.equal(await service.readLastTransactionAccount(4), '7');
  assert.equal(await service.readLastTransactionAccount(5), null);
});

test('S5: only official and manual rates; manual accepts comma or dot without truncating', async () => {
  for (const [typed, rate, received] of [['300,5', 300.5, 105175], ['300.5', 300.5, 105175], ['40,123456', 40.123456, 14043.21]]) {
    const ui = await onDataStep({}, { type: 'Transferencia', account: 3 });
    ui.chooseDestination(1);
    assert.doesNotMatch(ui.screen(), /Monitor|Paralelo|MONITOR/i);
    ui.press('Tasa Manual');
    ui.write('Tasa manual', typed);
    await ui.save('Guardar transferencia');
    assert.equal(ui.calls[0].exchange_rate, rate);
    assert.equal(ui.calls[0].destination_amount, received);
  }
});

test('S5: a malformed or empty manual rate is rejected next to the rate', async () => {
  for (const typed of ['', '0', '1.234,5', '3,0,0', 'abc']) {
    const ui = await onDataStep({}, { type: 'Transferencia', account: 3 });
    ui.chooseDestination(1);
    ui.press('Tasa Manual');
    ui.write('Tasa manual', typed);
    await ui.save('Guardar transferencia');
    assert.equal(ui.calls.length, 0, `"${typed}" must not be saved`);
    const group = elements(ui.h.render()).find(node => node.props.testID === 'field-exchange_rate');
    assert.match(text(group), /La tasa debe ser mayor a 0/);
  }
});

const USDT = { id: 4, name: 'Binance', balance: '96.20', currency_detail: { code: 'USDT', symbol: 'USDT' } };

test('S11: a pair without bolivars never uses the bolivar rate', async () => {
  const ui = await onDataStep({ accounts: [...ACCOUNTS, USDT], rates: { USD: 250, USDT: 300 } }, { type: 'Transferencia', account: 3, keys: ['2', '0', '00'] });
  ui.chooseDestination(4);
  assert.equal(ui.query('Tasa Oficial'), undefined);
  assert.match(ui.screen(), /No hay tasa oficial para estas monedas/);
  assert.equal(ui.query('Tasa manual').props.value, '');
  assert.doesNotMatch(ui.screen(), /Llega:/);
  await ui.save('Guardar transferencia');
  assert.equal(ui.calls.length, 0);
  ui.write('Tasa manual', '0,99');
  await ui.save('Guardar transferencia');
  assert.equal(ui.calls[0].exchange_rate, 0.99);
  assert.equal(ui.calls[0].destination_amount, 19.8);
});

test('S11: a missing official rate asks for a manual one instead of using 1', async () => {
  for (const rates of [{}, { USD: 0 }]) {
    const ui = await onDataStep({ rates }, { type: 'Transferencia', account: 3 });
    ui.chooseDestination(1);
    assert.equal(ui.query('Tasa Oficial'), undefined);
    await ui.save('Guardar transferencia');
    assert.equal(ui.calls.length, 0);
  }
});

test('S11: a rate belongs to its pair and a refresh never replaces a typed one', async () => {
  const ui = await onDataStep({}, { type: 'Transferencia', account: 3 });
  ui.chooseDestination(1);
  ui.press('Tasa Manual');
  ui.write('Tasa manual', '300,5');
  ui.data.summary = { rates: { USD: 260 } };
  ui.h.render();
  assert.equal(ui.query('Tasa manual').props.value, '300,5');
  ui.chooseAccount(2);
  ui.chooseAccount(3);
  assert.match(ui.screen(), /1 \$ =\s+260\s+Bs/);
});

const editingTransfer = {
  id: 77, type: 'TR', amount: '10.00', date: '2026-10-01', exchange_rate: '40.123456',
  account_detail: USD, destination_account_detail: VES,
};

test('S5: editing offers no monitor source and keeps comma decimals whole', async () => {
  const ui = await setup({ params: { id: '77' }, transaction: editingTransfer }).mount();
  assert.match(ui.screen(), /OFICIAL/);
  assert.match(ui.screen(), /MANUAL/);
  assert.doesNotMatch(ui.screen(), /MONITOR/);
  const input = elements(ui.h.render()).find(node => node.type === 'TextInput' && node.props.placeholder === '0.00');
  assert.equal(input.props.value, '40.123456');
  input.props.onChangeText('300,5');
  ui.h.render();
  elements(ui.h.render()).find(node => node.type === 'CustomNumpad').props.onConfirm();
  await ui.settle();
  assert.equal(ui.updates[0].exchange_rate, 300.5);
  assert.equal(ui.updates[0].destination_amount, 3005);
});

test('S6: an expense category never travels on an income', async () => {
  const ui = await onDataStep();
  ui.chooseCategory(10);
  ui.press('Ingreso');
  assert.match(ui.field('Categoría (opcional)').props.accessibilityLabel, /Seleccionar categoría/);
  ui.press('Ingreso');
  await ui.save('Guardar ingreso');
  assert.equal(ui.calls[0].type, 'IN');
  assert.equal('category' in ui.calls[0], false);
});

test('S6: tapping the current type keeps the category', async () => {
  const ui = await onDataStep();
  ui.chooseCategory(10);
  ui.press('Gasto');
  await ui.save();
  assert.equal(ui.calls[0].category, 10);
});

test('S6: editing also drops the category when the type changes', async () => {
  const transaction = {
    id: 77, type: 'EX', amount: '12.34', date: '2026-10-01', account_detail: VES,
    category_detail: { id: 10, name: 'Alimentación' },
  };
  const ui = await setup({ params: { id: '77' }, transaction }).mount();
  elements(ui.h.render()).find(node => node.type === 'TouchableOpacity' && text(node).trim() === 'INGRESO').props.onPress();
  ui.h.render();
  assert.match(ui.screen(), /Seleccionar categoría/);
  elements(ui.h.render()).find(node => node.type === 'CustomNumpad').props.onConfirm();
  await ui.settle();
  assert.equal(ui.updates[0].type, 'IN');
  assert.equal(ui.updates[0].category, null, 'the server must forget the stored expense category');
  assert.deepEqual(ui.writes, [], 'editing never changes the remembered account');
});

test('S7: payload shape, values and invalidation are preserved', async () => {
  const expense = await onDataStep();
  expense.chooseCategory(10);
  expense.write('Concepto', 'Almuerzo');
  expense.write('Notas', 'Nota');
  await expense.save();
  assert.deepEqual(Object.keys(expense.calls[0]), ['account', 'type', 'amount', 'date', 'title', 'notes', 'category']);
  const { date, ...values } = expense.calls[0];
  assert.deepEqual(values, { account: 1, type: 'EX', amount: 350, title: 'Almuerzo', notes: 'Nota', category: 10 });
  assert.match(date, /^\d{4}-\d{2}-\d{2}T.*Z$/);
  assert.deepEqual(expense.invalidated, ['accounts', 'recentTransactions', 'dashboardSummary']);

  const transfer = await onDataStep({}, { type: 'Transferencia' });
  transfer.chooseDestination(2);
  await transfer.save('Guardar transferencia');
  assert.deepEqual(Object.keys(transfer.calls[0]), ['account', 'type', 'amount', 'date', 'destination_account', 'exchange_rate', 'destination_amount']);
  assert.equal(transfer.calls[0].destination_account, 2);
  assert.equal(transfer.calls[0].exchange_rate, 1);
  assert.equal(transfer.calls[0].destination_amount, 350);
});

const template = { amount: '12.5000', category: '10', account: '2', title: 'Almuerzo', type: 'EX' };

test('S7: a template with an amount opens on the data step, even when lists load late', async () => {
  const ui = await setup({ params: template, accounts: [], categories: [], remembered: 3 }).mount();
  assert.equal(ui.step(), 'data');
  ui.data.accounts = ACCOUNTS;
  ui.data.categories = CATEGORIES;
  await ui.settle();
  assert.equal(ui.amount(), '- Bs 12,50');
  assert.match(ui.field('Cuenta').props.accessibilityLabel, /Banesco/);
  assert.match(ui.field('Categoría (opcional)').props.accessibilityLabel, /Alimentación/);
  assert.equal(ui.query('Concepto').props.value, 'Almuerzo');
  assert.equal(ui.selectedType(), 'Gasto');
});

test('S7: params prefill once: refetches and "Registrar otro" never re-apply them', async () => {
  const ui = await setup({ params: template }).mount();
  ui.press('Editar monto');
  ui.press('Borrar');
  ui.chooseAccount(1);
  ui.press('Continuar');
  ui.write('Concepto', 'Cena');
  ui.press('Categoría (opcional)');
  ui.pick('Selecciona Categoría', 10);
  ui.press('Ingreso');
  ui.data.accounts = ACCOUNTS.map(account => ({ ...account }));
  ui.data.categories = CATEGORIES.map(category => ({ ...category }));
  await ui.settle();
  assert.equal(ui.selectedType(), 'Ingreso');
  assert.equal(ui.amount(), '+ Bs 1,25');
  assert.equal(ui.query('Concepto').props.value, 'Cena');
  assert.match(ui.field('Cuenta').props.accessibilityLabel, /Bancamiga/);
  assert.match(ui.field('Categoría (opcional)').props.accessibilityLabel, /Seleccionar categoría/);
  await ui.save('Guardar ingreso');
  ui.press('Registrar otro');
  ui.data.accounts = ACCOUNTS.map(account => ({ ...account }));
  await ui.settle();
  assert.equal(ui.step(), 'amount');
  assert.equal(ui.selectedType(), 'Gasto');
  assert.equal(ui.amount(), 'Bs 0,00');
  assert.match(ui.field('Cuenta').props.accessibilityLabel, /Bancamiga/);
  ui.type(['1']);
  ui.press('Continuar');
  assert.equal(ui.query('Concepto').props.value, '');
});

test('S7: type=TR and account-detail entries start on the amount step', async () => {
  const transfer = await setup({ params: { type: 'TR' } }).mount();
  assert.equal(transfer.step(), 'amount');
  assert.equal(transfer.selectedType(), 'Transferencia');
  const account = await setup({ params: { account: '2' } }).mount();
  assert.equal(account.step(), 'amount');
  assert.match(account.field('Cuenta').props.accessibilityLabel, /Banesco/);
});

test('S7: editing keeps the single screen and never reads or writes the remembered account', async () => {
  let reads = 0;
  const ui = await setup({ params: { id: '77' }, transaction: editingTransfer, storage: { getItemAsync: async () => { reads++; return '2'; } } }).mount();
  assert.ok(elements(ui.h.render()).some(node => node.type === 'CustomNumpad'));
  assert.equal(ui.query('Continuar'), undefined);
  assert.equal(reads, 0);
  assert.equal(ui.listeners.length, 0);
});
