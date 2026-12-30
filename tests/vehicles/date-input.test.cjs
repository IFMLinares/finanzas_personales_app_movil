/* global __dirname */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

process.env.TZ = 'Asia/Tokyo';

const root = path.resolve(__dirname, '../..');

function createHarness() {
  const states = [];
  let cursor = 0;
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: 'Fragment',
    useState(initial) {
      const index = cursor++;
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
      return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
    },
    useRef(initial) {
      const index = cursor++;
      if (!(index in states)) states[index] = { current: initial };
      return states[index];
    },
    useCallback(callback) { return callback; },
    useEffect(effect) { effect(); },
  };
  const boundaries = {
    react,
    'react-native': { View: 'View', TouchableOpacity: 'TouchableOpacity', KeyboardAvoidingView: 'KeyboardAvoidingView', Platform: { OS: 'android' } },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'expo-router': { useRouter: () => ({ canGoBack: () => true, back() {}, replace() {}, push() {} }), useFocusEffect() {} },
    '@/contexts/AuthContext': { useAuth: () => ({ user: { id: 4 } }) },
    '@/components/ui/Button': { Button: 'Button' },
    '@/components/ui/Input': { Input: 'Input' },
    '@/components/ui/Typography': { Typography: 'Typography' },
    '@/components/ui/GlassCard': { GlassCard: 'GlassCard' },
    '@/components/ui/DatePickerBottomSheet': { DatePickerBottomSheet: 'DatePickerBottomSheet' },
    '@/components/ui/SelectModal': { SelectModal: 'SelectModal' },
    './VehicleScreen': { VehicleFeedback: 'VehicleFeedback' },
    '@/hooks/useVehicleRequest': { useVehicleRequest: () => ({ loading: false, inaccessible: false, run() {} }) },
    '@/utils/vehicleProfiles': { parsePurchaseDate: value => /^\d{4}-\d{2}-\d{2}$/.test(value), parseVehicleId: value => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null, vehicleError: error => String(error) },
    '@/utils/vehicleHistory': {
      buildEventPayload: fields => {
        if (!fields.date) throw new Error('La fecha es obligatoria');
        return { category: fields.category, date: fields.date };
      },
      buildTargetPayload: fields => fields,
      eventLabels: { maintenance: 'Mantenimiento' },
      financialNote: () => '',
    },
    '@/services/vehicleService': { vehicleEvents: () => ({}), vehicleTargets: () => ({}) },
    './FinancialFields': { FinancialFields: 'FinancialFields' },
    './PendingFinancial': { PendingFinancial: 'PendingFinancial' },
    '@/components/finance/ExpenseCreationSections': { ExpenseConfirmationButton: 'ExpenseConfirmationButton' },
    '@/utils/vehicleFinance': { buildFinancial: value => value },
    '@/hooks/useVehicleFinancialOperation': { useVehicleFinancialOperation: () => ({ blocked: false, pending: null, error: '', check() {} }) },
    '@/hooks/useVehicleFinanceResources': { useVehicleFinanceResources: () => ({ resources: { accounts: [], categories: [], expenses: [] }, loading: false, error: '', next: null, loadExpenses() {}, loadMore() {}, retry() {}, refreshResources: async () => ({ accounts: [], categories: [], expenses: [] }), cancel() {}, includeExpense() {} }) },
    '@/hooks/useVehicleOfficialRate': { useVehicleOfficialRate: () => ({ rate: null, publicationDate: null, providerUpdatedAt: null, fetchedAt: null, loading: false, error: '', refresh() {}, markTouched() {} }) },
    '@/utils/vehicleExpenseReturn': { beginVehicleExpenseReturn: () => 'return-1', clearVehicleExpenseReturns() {}, discardVehicleExpenseReturn() {}, takeVehicleExpenseReturn: () => null },
    '@/utils/vehicleExpenseLinkEntry': { consumeExpenseLinkEntry: () => null },
  };
  const cache = new Map();
  function load(relative) {
    const filename = path.resolve(root, relative);
    if (cache.has(filename)) return cache.get(filename).exports;
    const module = { exports: {} };
    cache.set(filename, module);
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      fileName: filename,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
    }).outputText;
    const localRequire = name => {
      if (Object.hasOwn(boundaries, name)) return boundaries[name];
      assert.fail(`Unexpected module boundary: ${name}`);
    };
    vm.runInNewContext(`(function(require,module,exports){${source}\n})`, { console }, { filename })(localRequire, module, module.exports);
    return module.exports;
  }
  return {
    load,
    states,
    render(component, props) { cursor = 0; return component(props); },
    reset() { states.length = 0; cursor = 0; },
  };
}

function elements(tree) {
  if (Array.isArray(tree)) return tree.flatMap(elements);
  if (!tree || typeof tree !== 'object') return [];
  return [tree, ...elements(tree.children)];
}

function requiredElement(tree, predicate) {
  const found = elements(tree).find(predicate);
  assert.ok(found, 'Expected element must exist');
  return found;
}

function calendarFromForm(h, props) {
  const Form = h.load('components/vehicles/HistoryForm.tsx').HistoryForm;
  const formTree = h.render(Form, props);
  return requiredElement(formTree, element => element.type?.name === 'CalendarInput');
}

test('date field itself opens the existing picker without an editable text input or standalone button', () => {
  const h = createHarness();
  const calendar = calendarFromForm(h, { parent: 7, kind: 'events' });
  h.reset();
  let tree = h.render(calendar.type, calendar.props);
  assert.equal(elements(tree).some(element => element.type === 'Input'), false);
  assert.equal(elements(tree).some(element => element.type === 'Button' && element.props.title === 'Seleccionar fecha'), false);
  const field = requiredElement(tree, element => element.type === 'TouchableOpacity' && element.props.accessibilityLabel === 'Fecha');
  assert.equal(field.props.accessibilityRole, 'button');
  assert.equal(requiredElement(tree, element => element.type === 'DatePickerBottomSheet').props.isVisible, false);
  field.props.onPress();
  tree = h.render(calendar.type, calendar.props);
  assert.equal(requiredElement(tree, element => element.type === 'DatePickerBottomSheet').props.isVisible, true);
});

test('required event date offers a local Today action beside the calendar and disabled callbacks are fenced', () => {
  const h = createHarness();
  const changes = [];
  const calendar = calendarFromForm(h, { parent: 7, kind: 'events' });
  h.reset();
  const props = { ...calendar.props, value: '', disabled: false, onChange: value => changes.push(value) };
  let tree = h.render(calendar.type, props);
  const today = requiredElement(tree, element => element.type === 'TouchableOpacity' && element.props.accessibilityLabel === 'Usar fecha de hoy');
  assert.equal(today.props.accessibilityRole, 'button');
  assert.equal(today.props.accessibilityState.disabled, false);
  today.props.onPress();
  const now = new Date();
  assert.deepEqual(changes, [`${String(now.getFullYear()).padStart(4, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`]);

  tree = h.render(calendar.type, { ...props, disabled: true });
  const disabledToday = requiredElement(tree, element => element.type === 'TouchableOpacity' && element.props.accessibilityLabel === 'Usar fecha de hoy');
  assert.equal(disabledToday.props.accessibilityState.disabled, true);
  disabledToday.props.onPress();
  assert.equal(changes.length, 1);
});

test('mounting and canceling preserve empty and existing values; local leap-day selection confirms exactly', () => {
  for (const initial of ['', '2026-09-30']) {
    const h = createHarness();
    const changes = [];
    const calendar = calendarFromForm(h, { parent: 7, kind: 'events', previous: initial ? { id: 12, date: initial, category: 'maintenance' } : undefined });
    h.reset();
    let tree = h.render(calendar.type, { ...calendar.props, value: initial, onChange: value => changes.push(value) });
    const field = requiredElement(tree, element => element.type === 'TouchableOpacity' && element.props.accessibilityLabel === 'Fecha');
    assert.ok(JSON.stringify(tree).includes(initial || 'AAAA-MM-DD'));
    assert.deepEqual(changes, []);
    field.props.onPress();
    tree = h.render(calendar.type, { ...calendar.props, value: initial, onChange: value => changes.push(value) });
    requiredElement(tree, element => element.type === 'DatePickerBottomSheet').props.onClose();
    assert.deepEqual(changes, []);
  }

  assert.notEqual(new Date(2024, 1, 29).getTimezoneOffset(), 0);
  const h = createHarness();
  const changes = [];
  const calendar = calendarFromForm(h, { parent: 7, kind: 'events' });
  h.reset();
  let tree = h.render(calendar.type, { ...calendar.props, onChange: value => changes.push(value) });
  requiredElement(tree, element => element.type === 'TouchableOpacity' && element.props.accessibilityLabel === 'Fecha').props.onPress();
  tree = h.render(calendar.type, { ...calendar.props, onChange: value => changes.push(value) });
  requiredElement(tree, element => element.type === 'DatePickerBottomSheet').props.onSelectDate(new Date(2024, 1, 29, 23, 45));
  assert.deepEqual(changes, ['2024-02-29']);
});

test('disabled transitions close the picker and fence stale open, selection, and clear callbacks', () => {
  const h = createHarness();
  const changes = [];
  const calendar = calendarFromForm(h, { parent: 7, kind: 'maintenance-targets' });
  h.reset();
  let tree = h.render(calendar.type, { ...calendar.props, value: '2026-09-30', optional: true, disabled: false, onChange: value => changes.push(value) });
  const staleField = requiredElement(tree, element => element.type === 'TouchableOpacity' && element.props.accessibilityLabel === 'Fecha objetivo');
  staleField.props.onPress();
  tree = h.render(calendar.type, { ...calendar.props, value: '2026-09-30', optional: true, disabled: false, onChange: value => changes.push(value) });
  const stalePicker = requiredElement(tree, element => element.type === 'DatePickerBottomSheet');
  const staleClear = requiredElement(tree, element => element.type === 'TouchableOpacity' && element.props.accessibilityLabel === 'Borrar fecha objetivo');

  tree = h.render(calendar.type, { ...calendar.props, value: '2026-09-30', optional: true, disabled: true, onChange: value => changes.push(value) });
  assert.equal(requiredElement(tree, element => element.type === 'DatePickerBottomSheet').props.isVisible, false);
  staleField.props.onPress();
  stalePicker.props.onSelectDate(new Date(2026, 9, 1));
  staleClear.props.onPress({ stopPropagation() {} });
  tree = h.render(calendar.type, { ...calendar.props, value: '2026-09-30', optional: true, disabled: false, onChange: value => changes.push(value) });
  assert.equal(requiredElement(tree, element => element.type === 'DatePickerBottomSheet').props.isVisible, false);
  assert.deepEqual(changes, []);
});

test('only optional target dates expose in-field clearing and required empty event dates still block next', () => {
  const h = createHarness();
  const eventCalendar = calendarFromForm(h, { parent: 7, kind: 'events' });
  const formTree = h.render(h.load('components/vehicles/HistoryForm.tsx').HistoryForm, { parent: 7, kind: 'events' });
  requiredElement(formTree, element => element.props.title === 'Siguiente').props.onPress();
  const rerendered = h.render(h.load('components/vehicles/HistoryForm.tsx').HistoryForm, { parent: 7, kind: 'events' });
  assert.ok(elements(rerendered).some(element => element.type === 'VehicleFeedback' && /fecha es obligatoria/i.test(element.props.error)));

  h.reset();
  let tree = h.render(eventCalendar.type, eventCalendar.props);
  assert.equal(elements(tree).some(element => element.props.accessibilityLabel === 'Borrar fecha objetivo'), false);

  const targetHarness = createHarness();
  const targetCalendar = calendarFromForm(targetHarness, { parent: 7, kind: 'maintenance-targets', previous: { id: 4, name: 'Oil', due_date: '2026-10-01' } });
  targetHarness.reset();
  const changes = [];
  tree = targetHarness.render(targetCalendar.type, { ...targetCalendar.props, onChange: value => changes.push(value) });
  requiredElement(tree, element => element.props.accessibilityLabel === 'Borrar fecha objetivo').props.onPress({ stopPropagation() {} });
  assert.deepEqual(changes, ['']);
});
