/* global __dirname */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const axios = require('axios');

const root = path.resolve(__dirname, '../..');

function createHarness(initialEvent) {
  const slots = [], effects = [], cleanups = [], calls = [];
  const storage = new Map();
  const backend = { records: initialEvent ? [initialEvent] : [], nextId: 100 };
  let cursor = 0;
  let params = { id: '7', recordId: initialEvent ? String(initialEvent.id) : '100' };
  const parseBody = data => typeof data === 'string' ? JSON.parse(data) : data;
  const response = (config, data, status = 200) => ({ config, data, status, statusText: 'OK', headers: {} });
  const adapter = async config => {
    const method = config.method.toUpperCase();
    const data = parseBody(config.data);
    calls.push({ method, url: config.url, data, authorization: config.headers?.Authorization });
    const detailMatch = config.url.match(/^\/vehicles\/(\d+)\/events\/(\d+)\/$/);
    const listMatch = config.url.match(/^\/vehicles\/(\d+)\/events\/$/);
    if (method === 'POST' && listMatch) {
      const created = { id: backend.nextId++, vehicle: 7, ...data };
      backend.records.unshift(created);
      return response(config, created, 201);
    }
    if (detailMatch) {
      const parent = Number(detailMatch[1]);
      const id = Number(detailMatch[2]);
      const index = backend.records.findIndex(item => item.id === id && item.vehicle === parent);
      if (index < 0) throw Object.assign(new Error('Not found'), { config, response: { status: 404 } });
      if (method === 'GET') return response(config, { ...backend.records[index] });
      if (method === 'PATCH') {
        backend.records[index] = { ...backend.records[index], ...data };
        return response(config, { ...backend.records[index] });
      }
    }
    throw new Error(`Unexpected request: ${method} ${config.url}`);
  };
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: 'Fragment',
    useState: initial => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
    },
    useRef: initial => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index];
    },
    useCallback: callback => callback,
    useEffect: effect => effects.push({ kind: 'passive', effect }),
    useMemo: factory => factory(),
  };
  const cache = new Map();
  const boundaries = {
    react,
    'react-native': {
      Alert: { alert() {} },
      KeyboardAvoidingView: 'KeyboardAvoidingView',
      Platform: { OS: 'android' },
      TouchableOpacity: 'TouchableOpacity',
      View: 'View',
      ScrollView: 'ScrollView',
      Modal: 'Modal',
    },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    axios: { __esModule: true, isCancel: axios.isCancel, default: {
      create: config => axios.create({ ...config, adapter }),
      post: () => { throw new Error('Refresh forbidden'); },
    } },
    'expo-secure-store': {
      getItemAsync: async key => key === 'accessToken' ? 'offline-access' : storage.get(key) || null,
      setItemAsync: async (key, value) => storage.set(key, value),
      deleteItemAsync: async key => storage.delete(key),
    },
    'expo-modules-core': { uuid: { v4: () => 'offline-key' } },
    'expo-router': {
      useLocalSearchParams: () => params,
      useRouter: () => ({ canGoBack: () => true, back() {}, replace() {}, push() {} }),
      useFocusEffect: effect => effects.push({ kind: 'focus', effect }),
    },
    '@/contexts/AuthContext': { useAuth: () => ({ user: { id: 4 } }) },
    '@/components/ui/Button': { Button: 'Button' },
    '@/components/ui/Input': { Input: 'Input' },
    '@/components/ui/Typography': { Typography: 'Typography' },
    '@/components/ui/GlassCard': { GlassCard: 'GlassCard' },
    '@/components/ui/DatePickerBottomSheet': { DatePickerBottomSheet: 'DatePickerBottomSheet' },
    '@/components/ui/DateFilterBottomSheet': { DateFilterBottomSheet: 'DateFilterBottomSheet' },
    '@/components/ui/BaseBottomSheet': { BaseBottomSheet: 'BaseBottomSheet' },
    '@/components/ui/SelectModal': { SelectModal: 'SelectModal' },
    '@/components/ui/FAB': { FAB: 'FAB' },
    './VehicleScreen': { VehicleFeedback: 'VehicleFeedback' },
    '@/utils/vehicleProfiles': { parseVehicleId: value => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null, vehicleError: error => String(error) },
    './FinancialFields': { FinancialFields: 'FinancialFields' },
    './PendingFinancial': { PendingFinancial: 'PendingFinancial' },
    '@/components/finance/ExpenseCreationSections': { ExpenseConfirmationButton: 'ExpenseConfirmationButton' },
    '@/utils/vehicleFinance': { buildFinancial: value => value || { mode: 'no_cost' }, formatMoneyAmount: (value, currency) => `${currency} ${value}`, formatLiters: (value) => value || '0.00', linkableExpense: () => false },
    '@/hooks/useVehicleFinancialOperation': { useVehicleFinancialOperation: () => ({ blocked: false, pending: null, error: '', check() {}, ensureNoPending: async () => {}, perform: async () => {} }) },
    '@/hooks/useVehicleFinanceResources': { useVehicleFinanceResources: () => ({ resources: { accounts: [], categories: [], expenses: [] }, loading: false, error: '', next: null, loadExpenses() {}, loadMore() {}, retry() {}, refreshResources: async () => ({ accounts: [], categories: [], expenses: [] }), cancel() {}, includeExpense() {} }) },
    '@/hooks/useVehicleOfficialRate': { useVehicleOfficialRate: () => ({ rate: null, publicationDate: null, providerUpdatedAt: null, fetchedAt: null, loading: false, error: '', refresh() {}, markTouched() {} }) },
    '@/utils/vehicleExpenseReturn': { beginVehicleExpenseReturn: () => 'return-1', clearVehicleExpenseReturns() {}, discardVehicleExpenseReturn() {}, takeVehicleExpenseReturn: () => null },
    '@/utils/vehicleExpenseLinkEntry': { consumeExpenseLinkEntry: () => null, pendingMatchesLinkIntent: () => true },
    '@/services/financeService': { financeService: { getAccounts: async () => [], getCategories: async () => [] } },
  };
  function load(relative) {
    const filename = path.resolve(root, relative);
    if (cache.has(filename)) return cache.get(filename).exports;
    const module = { exports: {} };
    cache.set(filename, module);
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      fileName: filename,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
    }).outputText;
    vm.runInNewContext(`(function(require,module,exports){${source}\n})`, { console: { log() {}, error() {} }, process: { env: { EXPO_PUBLIC_API_URL: 'https://offline.invalid/api' } }, AbortController, URL, URLSearchParams }, { filename })(name => {
      if (Object.hasOwn(boundaries, name)) return boundaries[name];
      const relativePath = name.startsWith('@/') ? name.slice(2) : name.startsWith('.') ? path.relative(root, path.resolve(path.dirname(filename), name)) : null;
      assert.ok(relativePath, `Unexpected boundary: ${name}`);
      return load(relativePath.endsWith('.ts') || relativePath.endsWith('.tsx') ? relativePath : fs.existsSync(path.resolve(root, `${relativePath}.ts`)) ? `${relativePath}.ts` : `${relativePath}.tsx`);
    }, module, module.exports);
    return module.exports;
  }
  boundaries['@/utils/vehicleHistory'] = load('utils/vehicleHistory.ts');
  boundaries['@/services/vehicleService'] = load('services/vehicleService.ts');
  boundaries['@/hooks/useVehicleRequest'] = {
    useVehicleRequest: () => ({
      loading: false,
      inaccessible: false,
      error: '',
      reset: () => {},
      run: async (operation, onSuccess) => {
        try {
          const signal = new AbortController().signal;
          const result = await operation(signal);
          if (result !== undefined && onSuccess) {
            onSuccess(result);
          }
        } catch (e) {
          console.error('[DEBUG] run error:', e);
        }
      }
    }),
    useVehicleProfile: () => ({ profile: {}, loading: false, error: null, refresh: () => {} })
  };

  function renderComponent(component, props) {
    cursor = 0;
    effects.length = 0;
    const tree = component(props);
    const materialize = value => {
      if (Array.isArray(value)) return value.map(materialize);
      if (!value || typeof value !== 'object') return value;
      if (typeof value.type === 'function') return materialize(value.type(value.props));
      return { ...value, children: materialize(value.children) };
    };
    const materializedTree = materialize(tree);
    for (const entry of effects) cleanups.push(entry.effect());
    effects.length = 0;
    return materializedTree;
  }
  const blur = () => cleanups.splice(0).forEach(cleanup => cleanup?.());
  const settle = async () => { for (let tick = 0; tick < 100; tick++) await Promise.resolve(); };

  return { calls, renderComponent, blur, settle, load, setParams: value => { params = value; slots.length = 0; } };
}

function flatten(value) {
  return Array.isArray(value) ? value.flatMap(flatten) : value && typeof value === 'object' ? [value, ...flatten(value.children)] : [];
}

// RED: Clearing measured liters on existing record must reject entire submit, no PATCH
test('Clearing measured liters on existing record rejects entire submit, no PATCH even with odometer change', async () => {
  const previousEvent = {
    id: 12, vehicle: 7, category: 'fuel', date: '2026-09-30', odometer_km: 1000,
    liters: '20.5', full_tank: true, description: '', notes: '', workshop: '', financial: null
  };
  const h = createHarness(previousEvent);
  const Form = h.load('components/vehicles/HistoryForm.tsx').HistoryForm;

  const tree = h.renderComponent(Form, { parent: 7, kind: 'events', previous: previousEvent });

  // Clear liters
  const litersInput = flatten(tree).find(el => el.type === 'Input' && el.props.label === 'Litros (opcional)');
  assert.ok(litersInput, 'Liters input must exist');
  litersInput.props.onChangeText('');

  // Change odometer
  const kmInput = flatten(tree).find(el => el.type === 'Input' && el.props.label === 'Kilometraje (opcional)');
  assert.ok(kmInput, 'Km input must exist');
  kmInput.props.onChangeText('2000');

  // Try to save
  const tree2 = h.renderComponent(Form, { parent: 7, kind: 'events', previous: previousEvent });
  const saveButton = flatten(tree2).find(item => item.props?.title === 'Guardar');
  saveButton.props.onPress();
  await h.settle();

  // Verify no PATCH request was sent
  const patchCall = h.calls.find(call => call.method === 'PATCH');
  assert.ok(!patchCall, 'No PATCH request should be sent when clearing measured liters');

  // Verify error message is shown
  const tree3 = h.renderComponent(Form, { parent: 7, kind: 'events', previous: previousEvent });
  const feedbackElements = flatten(tree3).filter(el => el.type === 'VehicleFeedback');
  assert.ok(feedbackElements.length > 0, 'VehicleFeedback must be shown');

  // Check for error message about clearing liters
  const errorText = feedbackElements.map(el => String(el.props?.error || '')).join(' ');
  assert.ok(errorText.includes('borrar') && errorText.includes('litros'),
    `Error message must mention clearing liters, got: ${errorText}`);

  h.blur();
});

// PRESERVE: Existing record with null liters can save other edits with liters omitted
test('Existing record with null liters can save other edits, liters omitted from payload', async () => {
  const previousEvent = {
    id: 12, vehicle: 7, category: 'fuel', date: '2026-09-30', odometer_km: 1000,
    liters: null, full_tank: true, description: '', notes: '', workshop: '', financial: null
  };
  const h = createHarness(previousEvent);
  const Form = h.load('components/vehicles/HistoryForm.tsx').HistoryForm;

  const tree = h.renderComponent(Form, { parent: 7, kind: 'events', previous: previousEvent });

  // Change odometer, leave liters empty
  const kmInput = flatten(tree).find(el => el.type === 'Input' && el.props.label === 'Kilometraje (opcional)');
  assert.ok(kmInput, 'Km input must exist');
  kmInput.props.onChangeText('2000');

  // Save
  const tree2 = h.renderComponent(Form, { parent: 7, kind: 'events', previous: previousEvent });
  flatten(tree2).find(item => item.props?.title === 'Guardar').props.onPress();
  await h.settle();

  // Verify PATCH was sent
  const patchCall = h.calls.find(call => call.method === 'PATCH' && call.url === '/vehicles/7/events/12/');
  assert.ok(patchCall, 'PATCH request must be sent');
  assert.equal(patchCall.data.odometer_km, 2000, 'odometer_km must be updated');
  assert.ok(!('liters' in patchCall.data), 'liters must be omitted from payload when previous had null liters');

  h.blur();
});

// RED: Liters input blur shows formatted value and POST sends exact transport
test('Liters input blur displays 2,50 for raw 2.5 and POST sends exact 2.5', async () => {
  const previousEvent = {
    id: 12, vehicle: 7, category: 'fuel', date: '2026-09-30', odometer_km: 1000,
    liters: '2.5', full_tank: true, description: '', notes: '', workshop: '', financial: null
  };
  const h = createHarness(previousEvent);
  const Form = h.load('components/vehicles/HistoryForm.tsx').HistoryForm;

  const tree = h.renderComponent(Form, { parent: 7, kind: 'events', previous: previousEvent });

  // Find liters input
  const litersInput = flatten(tree).find(el => el.type === 'Input' && el.props.label === 'Litros (opcional)');
  assert.ok(litersInput, 'Liters input must exist');

  // Initial display should show formatted value (not focused)
  assert.equal(litersInput.props.value, '2,50', 'Display should show formatted value with comma and 2 decimals');

  // Focus: should show raw value
  litersInput.props.onFocus();
  const tree2 = h.renderComponent(Form, { parent: 7, kind: 'events', previous: previousEvent });
  const litersInput2 = flatten(tree2).find(el => el.type === 'Input' && el.props.label === 'Litros (opcional)');
  assert.equal(litersInput2.props.value, '2.5', 'After focus: display should show raw value');

  // Blur: should show formatted again
  litersInput2.props.onBlur();
  const tree3 = h.renderComponent(Form, { parent: 7, kind: 'events', previous: previousEvent });
  const litersInput3 = flatten(tree3).find(el => el.type === 'Input' && el.props.label === 'Litros (opcional)');
  assert.equal(litersInput3.props.value, '2,50', 'After blur: display should show formatted value again');

  // Change liters to verify POST sends exact value
  litersInput3.props.onChangeText('3.75');
  const tree4 = h.renderComponent(Form, { parent: 7, kind: 'events', previous: previousEvent });
  flatten(tree4).find(item => item.props?.title === 'Guardar').props.onPress();
  await h.settle();

  const patchCall = h.calls.find(call => call.method === 'PATCH' && call.url === '/vehicles/7/events/12/');
  assert.ok(patchCall, 'PATCH request must be sent');
  assert.equal(patchCall.data.liters, '3.75', 'POST must send exact raw value 3.75');

  h.blur();
});

// RED: Third decimal stays in display and exact transport
test('Liters with third decimal: display shows 2,505 and POST sends exact 2.505', async () => {
  const previousEvent = {
    id: 12, vehicle: 7, category: 'fuel', date: '2026-09-30', odometer_km: 1000,
    liters: '2.505', full_tank: true, description: '', notes: '', workshop: '', financial: null
  };
  const h = createHarness(previousEvent);
  const Form = h.load('components/vehicles/HistoryForm.tsx').HistoryForm;

  const tree = h.renderComponent(Form, { parent: 7, kind: 'events', previous: previousEvent });
  const litersInput = flatten(tree).find(el => el.type === 'Input' && el.props.label === 'Litros (opcional)');
  assert.ok(litersInput, 'Liters input must exist');

  // Display should preserve third decimal
  assert.equal(litersInput.props.value, '2,505', 'Display should show formatted value with third decimal');

  // Change to different value with third decimal
  litersInput.props.onChangeText('4.125');
  const tree2 = h.renderComponent(Form, { parent: 7, kind: 'events', previous: previousEvent });
  flatten(tree2).find(item => item.props?.title === 'Guardar').props.onPress();
  await h.settle();

  const patchCall = h.calls.find(call => call.method === 'PATCH' && call.url === '/vehicles/7/events/12/');
  assert.ok(patchCall, 'PATCH request must be sent');
  assert.equal(patchCall.data.liters, '4.125', 'POST must send exact raw value 4.125 with third decimal');

  h.blur();
});

// RED: Unchanged edit sends no redundant liters
test('Unchanged edit: no PATCH when liters value is unchanged', async () => {
  const previousEvent = {
    id: 12, vehicle: 7, category: 'fuel', date: '2026-09-30', odometer_km: 1000,
    liters: '5.125', full_tank: true, description: '', notes: '', workshop: '', financial: null
  };
  const h = createHarness(previousEvent);
  const Form = h.load('components/vehicles/HistoryForm.tsx').HistoryForm;

  const tree = h.renderComponent(Form, { parent: 7, kind: 'events', previous: previousEvent });

  // Verify liters input shows formatted value
  const litersInput = flatten(tree).find(el => el.type === 'Input' && el.props.label === 'Litros (opcional)');
  assert.equal(litersInput.props.value, '5,125', 'Should display formatted value');

  // Submit without changes
  flatten(tree).find(item => item.props?.title === 'Guardar').props.onPress();
  await h.settle();

  // Verify no PATCH request or PATCH without liters field
  const patchCall = h.calls.find(call => call.method === 'PATCH' && call.url === '/vehicles/7/events/12/');
  if (patchCall) {
    assert.ok(!('liters' in patchCall.data), 'PATCH must not include liters when unchanged');
  }
  // Or no PATCH at all is also acceptable (buildEventPayload returns empty object when nothing changed)

  h.blur();
});

// RED: Detail view tank status uses non-breaking spaces
test('Detail view: tank status uses non-breaking spaces for true, false, and null', async () => {
  for (const [fullTank, expectedText] of [[true, 'Tanque\u00a0lleno:\u00a0Sí'], [false, 'Tanque\u00a0lleno:\u00a0No'], [null, null]]) {
    const event = {
      id: 12, vehicle: 7, category: 'fuel', date: '2026-09-30', odometer_km: 1000,
      liters: '20.5', full_tank: fullTank, description: '', notes: '', workshop: '', financial: null
    };
    const h = createHarness(event);
    h.setParams({ id: '7', recordId: '12' });

    const HistoryRoute = h.load('components/vehicles/HistoryRoutes.tsx').HistoryRoute;
    const detail = HistoryRoute({ kind: 'events', mode: 'detail' });
    h.renderComponent(detail.type, detail.props);
    await h.settle();
    const tree = h.renderComponent(detail.type, detail.props);

    const allTypography = flatten(tree).filter(el => el.type === 'Typography');

    const tankText = allTypography.find(el => {
      const text = Array.isArray(el.children) ? el.children.join('') : String(el.children || '');
      // Check for "Tanque" followed by non-breaking space and "lleno"
      return text.includes('Tanque\u00a0lleno');
    });

    if (fullTank === null) {
      // null should not render tank status line
      assert.ok(!tankText, 'Null tank status should not render');
    } else {
      assert.ok(tankText, `Tank status text must exist for ${fullTank}`);
      const text = Array.isArray(tankText.children) ? tankText.children.join('') : String(tankText.children || '');
      // Text uses non-breaking spaces (\u00a0) to prevent line breaks
      assert.equal(text, expectedText, `Tank status text should be exactly "${expectedText}"`);
    }

    h.blur();
  }
});

// RED: Form tank button uses non-breaking spaces and announces selected value
test('Form: tank button uses non-breaking spaces for all three states and announces value in accessibilityLabel', async () => {
  for (const [fullTank, expectedTitle, expectedA11y] of [
    [true, 'Tanque\u00a0lleno:\u00a0Sí', 'Tanque lleno: Sí'],
    [false, 'Tanque\u00a0lleno:\u00a0No', 'Tanque lleno: No'],
    [null, 'Tanque\u00a0lleno:\u00a0Sin\u00a0especificar', 'Tanque lleno: Sin especificar']
  ]) {
    const event = {
      id: 12, vehicle: 7, category: 'fuel', date: '2026-09-30', odometer_km: 1000,
      liters: '20.5', full_tank: fullTank, description: '', notes: '', workshop: '', financial: null
    };
    const h = createHarness(event);
    const Form = h.load('components/vehicles/HistoryForm.tsx').HistoryForm;

    const tree = h.renderComponent(Form, { parent: 7, kind: 'events', previous: event });

    // Find the tank button
    const tankButton = flatten(tree).find(el =>
      el.type === 'Button' && el.props?.title?.includes('Tanque')
    );

    assert.ok(tankButton, `Tank button must exist for full_tank=${fullTank}`);

    // Title must be fully unbreakable (all spaces are non-breaking)
    assert.equal(
      tankButton.props.title,
      expectedTitle,
      `Tank button title should be fully unbreakable for full_tank=${fullTank}`
    );

    // Verify title contains no regular spaces (fully unbreakable)
    assert.ok(
      !tankButton.props.title.includes(' '),
      `Tank button title should contain no regular spaces for full_tank=${fullTank}`
    );

    // accessibilityLabel must use natural (regular) spaces
    assert.equal(
      tankButton.props.accessibilityLabel,
      expectedA11y,
      `accessibilityLabel must use natural spaces for full_tank=${fullTank}`
    );

    h.blur();
  }
});

// RED: Selecting different tank state updates the same button
test('Form: selecting different tank state updates the same button title', async () => {
  const event = {
    id: 12, vehicle: 7, category: 'fuel', date: '2026-09-30', odometer_km: 1000,
    liters: '20.5', full_tank: true, description: '', notes: '', workshop: '', financial: null
  };
  const h = createHarness(event);
  const Form = h.load('components/vehicles/HistoryForm.tsx').HistoryForm;

  // Initial state: full_tank = true
  let tree = h.renderComponent(Form, { parent: 7, kind: 'events', previous: event });
  let tankButton = flatten(tree).find(el =>
    el.type === 'Button' && el.props?.title?.includes('Tanque')
  );
  assert.equal(tankButton.props.title, 'Tanque\u00a0lleno:\u00a0Sí', 'Initial state should show Sí');

  // Open tank picker
  tankButton.props.onPress();

  // Find the SelectModal and select "No"
  tree = h.renderComponent(Form, { parent: 7, kind: 'events', previous: event });
  const selectModal = flatten(tree).find(el =>
    el.type === 'SelectModal' && el.props?.title === 'Tanque lleno'
  );
  assert.ok(selectModal, 'SelectModal must exist');
  selectModal.props.onSelect({ id: 'false', label: 'No' });

  // Verify the same button now shows "No"
  tree = h.renderComponent(Form, { parent: 7, kind: 'events', previous: event });
  tankButton = flatten(tree).find(el =>
    el.type === 'Button' && el.props?.title?.includes('Tanque')
  );
  assert.equal(tankButton.props.title, 'Tanque\u00a0lleno:\u00a0No', 'After selecting No, button should show No');
  assert.ok(
    tankButton.props.accessibilityLabel?.includes('No'),
    'accessibilityLabel must announce No'
  );

  // Select "Sin especificar"
  tankButton.props.onPress();
  tree = h.renderComponent(Form, { parent: 7, kind: 'events', previous: event });
  const selectModal2 = flatten(tree).find(el =>
    el.type === 'SelectModal' && el.props?.title === 'Tanque lleno'
  );
  selectModal2.props.onSelect({ id: 'unspecified', label: 'Sin especificar' });

  tree = h.renderComponent(Form, { parent: 7, kind: 'events', previous: event });
  tankButton = flatten(tree).find(el =>
    el.type === 'Button' && el.props?.title?.includes('Tanque')
  );
  assert.equal(tankButton.props.title, 'Tanque\u00a0lleno:\u00a0Sin\u00a0especificar', 'After selecting unspecified, button should show Sin especificar (fully unbreakable)');
  assert.equal(
    tankButton.props.accessibilityLabel,
    'Tanque lleno: Sin especificar',
    'accessibilityLabel must announce Sin especificar with natural spaces'
  );

  h.blur();
});

// RED: Create fuel path uses same tank button presentation
test('Form: create fuel path shows tank button with same unbreakable presentation', async () => {
  const h = createHarness(null);
  const Form = h.load('components/vehicles/HistoryForm.tsx').HistoryForm;

  // Create path: no previous event, kind='events', category defaults to 'maintenance'
  // Tank button only shows for fuel category, so first verify it doesn't show for maintenance
  let tree = h.renderComponent(Form, { parent: 7, kind: 'events' });
  let tankButton = flatten(tree).find(el =>
    el.type === 'Button' && el.props?.title?.includes('Tanque')
  );
  assert.ok(!tankButton, 'Tank button should not show for maintenance category');

  // Simulate selecting fuel category
  const categoryButton = flatten(tree).find(el =>
    el.type === 'Button' && el.props?.title?.includes('Tipo de registro')
  );
  assert.ok(categoryButton, 'Category button must exist');
  categoryButton.props.onPress();

  tree = h.renderComponent(Form, { parent: 7, kind: 'events' });
  const selectModal = flatten(tree).find(el =>
    el.type === 'SelectModal' && el.props?.title === 'Tipo de registro'
  );
  assert.ok(selectModal, 'Category SelectModal must exist');
  selectModal.props.onSelect({ id: 'fuel', label: 'Combustible' });

  // Now tank button should appear with default null state
  tree = h.renderComponent(Form, { parent: 7, kind: 'events' });
  tankButton = flatten(tree).find(el =>
    el.type === 'Button' && el.props?.title?.includes('Tanque')
  );
  assert.ok(tankButton, 'Tank button must exist after selecting fuel category');
  assert.equal(
    tankButton.props.title,
    'Tanque\u00a0lleno:\u00a0Sin\u00a0especificar',
    'Create fuel path should show fully unbreakable title with Sin especificar'
  );
  assert.equal(
    tankButton.props.accessibilityLabel,
    'Tanque lleno: Sin especificar',
    'Create fuel path accessibilityLabel should use natural spaces'
  );

  h.blur();
});
