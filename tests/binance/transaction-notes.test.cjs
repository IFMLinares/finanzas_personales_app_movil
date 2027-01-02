/* global __dirname */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loader, uiHarness, elements, text } = require('./binance-harness.cjs');
const { harness, elements: financeElements, text: financeText } = require('../vehicles/finance-options-harness.cjs');

const marker = 'Binance sync reference v1: ' + 'a'.repeat(64);
const metadata = '{"asset": "USDT", "orderId": "p2p-synthetic-1", "type": "P2P"}';
const providerNote = `${marker}\n${metadata}`;
const providerNoteWithHandwritten = `${providerNote}\nCompra de café`;
const legacyMarkerNote = marker;
const ordinaryNote = 'Nota escrita por la persona';
const flush = async () => { for (let index = 0; index < 12; index += 1) await Promise.resolve(); };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const notes = () => loader()('utils/binanceTransactionNotes.ts');

test('splits only the exact generated provider block and preserves handwritten bytes', () => {
  const { splitBinanceTransactionNotes, visibleBinanceTransactionNotes, joinBinanceTransactionNotes } = notes();

  const plain = splitBinanceTransactionNotes(providerNoteWithHandwritten);
  assert.equal(plain.hasProviderBlock, true);
  assert.equal(plain.reference, marker);
  assert.equal(plain.metadata, metadata);
  assert.equal(plain.handwritten, 'Compra de café');
  assert.equal(visibleBinanceTransactionNotes(providerNoteWithHandwritten), 'Compra de café');
  assert.equal(joinBinanceTransactionNotes(providerNoteWithHandwritten, 'Compra de café'), providerNoteWithHandwritten);
  assert.equal(joinBinanceTransactionNotes(providerNoteWithHandwritten, 'Nota editada'), `${providerNote}\nNota editada`);

  const noHandwritten = splitBinanceTransactionNotes(providerNote);
  assert.equal(noHandwritten.hasProviderBlock, true);
  assert.equal(noHandwritten.handwritten, '');
  assert.equal(visibleBinanceTransactionNotes(providerNote), '');
  assert.equal(joinBinanceTransactionNotes(providerNote, ''), providerNote);

  const legacy = splitBinanceTransactionNotes(legacyMarkerNote);
  assert.equal(legacy.hasProviderBlock, true);
  assert.equal(legacy.metadata, '');
  assert.equal(legacy.handwritten, '');
  assert.equal(visibleBinanceTransactionNotes(legacyMarkerNote), '');
  assert.equal(joinBinanceTransactionNotes(legacyMarkerNote, ''), legacyMarkerNote);
  assert.equal(joinBinanceTransactionNotes(legacyMarkerNote, 'Nota nueva'), `${legacyMarkerNote}\n\nNota nueva`);

  for (const untouched of [
    ordinaryNote,
    `Binance sync reference v1: ${'A'.repeat(64)}\n${metadata}\nTexto`,
    `Binance sync reference v1: ${'a'.repeat(63)}\n${metadata}\nTexto`,
    'Binance sync reference v1: nota manual',
    `binance sync reference v1: ${'a'.repeat(64)}\n${metadata}\nTexto`,
    `Binance reference v1: ${'a'.repeat(64)}\n${metadata}\nTexto`,
    `${marker}\n{metadata incompleto}\nTexto`,
    `${marker}\n${metadata} con cola\nTexto`,
    `${marker}\n[1, 2, 3]\nTexto`,
  ]) {
    const parts = splitBinanceTransactionNotes(untouched);
    assert.equal(parts.hasProviderBlock, false, untouched);
    assert.equal(visibleBinanceTransactionNotes(untouched), untouched);
    assert.equal(joinBinanceTransactionNotes(untouched, untouched), untouched);
  }

  for (const handwritten of ['Nota manual', '{"nota": "texto manual"}']) {
    const edited = joinBinanceTransactionNotes(legacyMarkerNote, handwritten);
    assert.equal(splitBinanceTransactionNotes(edited).reference, legacyMarkerNote);
    assert.equal(visibleBinanceTransactionNotes(edited), handwritten);
    assert.equal(joinBinanceTransactionNotes(edited, handwritten), edited);
    assert.equal(visibleBinanceTransactionNotes(joinBinanceTransactionNotes(edited, 'Nota corregida')), 'Nota corregida');
  }
  assert.equal(visibleBinanceTransactionNotes(''), '');
  assert.equal(visibleBinanceTransactionNotes(null), '');
  assert.equal(joinBinanceTransactionNotes(null, ''), '');
});

test('Historial renders handwritten notes only and keeps backend search input unchanged', async () => {
  const requests = [];
  const rows = [
    { id: 1, type: 'EX', title: 'P2P', amount: '2.50', date: '2026-10-01', notes: providerNoteWithHandwritten,
      account_detail: { name: 'Binance USD', currency_detail: { symbol: '$' } } },
    { id: 2, type: 'EX', title: 'Interno', amount: '1.50', date: '2026-10-01', notes: providerNote,
      account_detail: { name: 'Binance USD', currency_detail: { symbol: '$' } } },
    { id: 3, type: 'EX', title: 'Manual', amount: '3.50', date: '2026-10-01', notes: ordinaryNote,
      account_detail: { name: 'Banco', currency_detail: { symbol: '$' } } },
  ];
  const h = uiHarness({
    expand: ['BinanceHistoryPendingSummary'],
    confirmation: { boundaries: {
      '@/services/transactionService': { transactionService: { getTransactions: async params => {
        requests.push(params);
        return { results: rows, count: rows.length };
      } } },
      '@tanstack/react-query': { useQuery: options => {
        options.queryFn();
        return { data: { results: rows, count: rows.length }, isLoading: false, refetch: options.queryFn };
      } },
      '@/components/binance/BinanceHistoryPendingSummary': { BinanceHistoryPendingSummary: 'BinanceHistoryPendingSummary' },
      '@/components/ui/BackgroundAura': { BackgroundAura: 'BackgroundAura' },
      '@/components/ui/SelectModal': { SelectModal: 'SelectModal' },
      '@/components/ui/DateFilterBottomSheet': { DateFilterBottomSheet: 'DateFilterBottomSheet' },
    } },
  });
  const render = () => h.render(h.load('app/(tabs)/history.tsx').default, {});
  render();
  h.focus();
  await flush();
  const rendered = text(render());
  assert.match(rendered, /Compra de café/);
  assert.match(rendered, /Nota escrita por la persona/);
  assert.doesNotMatch(rendered, /Binance sync reference v1:/);
  assert.doesNotMatch(rendered, /p2p-synthetic-1|"asset"|"orderId"/);
  assert.match(rendered, /Binance USD/);

  const search = elements(render()).find(node => node.props.placeholder === 'Buscar por nota o categoría...');
  assert.ok(search);
  search.props.onChangeText('Binance sync reference v1: ' + 'a'.repeat(64));
  render();
  h.focus();
  await wait(350);
  render();
  h.focus();
  const latest = requests[requests.length - 1];
  assert.equal(latest.search, 'Binance sync reference v1: ' + 'a'.repeat(64));
  assert.equal(latest.type, undefined);
  assert.equal(latest.page, 1);
});

test('transaction detail and its share ticket hide provider metadata without hiding ordinary notes', () => {
  const base = {
    id: 9, type: 'EX', amount: '2.5000', date: '2026-10-01', title: 'Café',
    account_detail: { name: 'Banco', currency_detail: { symbol: '$' } },
    category_detail: { name: 'Comida' },
  };
  const renderDetail = note => {
    const h = harness(({ react }) => ({
      'expo-router': { useLocalSearchParams: () => ({ id: '9' }), useRouter: () => ({ back() {}, push() {}, replace() {}, dismissAll() {} }) },
      '@tanstack/react-query': {
        useQuery: () => ({ data: { ...base, notes: note }, isLoading: false }),
        useMutation: () => ({ mutate() {} }),
        useQueryClient: () => ({ invalidateQueries() {} }),
      },
      '@/contexts/ToastContext': { useToast: () => ({ showToast() {} }) },
      '@/components/ui/ConfirmModal': { ConfirmModal: 'ConfirmModal' },
      '@/components/ui/BackgroundAura': { BackgroundAura: 'BackgroundAura' },
      'react-native-view-shot': { __esModule: true, default: 'ViewShot' },
      'expo-sharing': { isAvailableAsync: async () => false, shareAsync: async () => {} },
      'expo-file-system': {},
    }));
    h.mount(h.load('app/transaction/[id].tsx').default, {});
    return financeText(h.render());
  };

  const provider = renderDetail(providerNoteWithHandwritten);
  assert.match(provider, /Compra de café/);
  assert.doesNotMatch(provider, /Binance sync reference v1:/);
  assert.doesNotMatch(provider, /p2p-synthetic-1|"asset"|"orderId"/);

  const hidden = renderDetail(providerNote);
  assert.doesNotMatch(hidden, /Binance sync reference v1:/);
  assert.doesNotMatch(hidden, /p2p-synthetic-1|"asset"|"orderId"/);
  assert.match(hidden, /Ninguna descripción adjunta/);

  const ordinary = renderDetail(ordinaryNote);
  assert.match(ordinary, /Nota escrita por la persona/);
});

function editPayload(originalNotes, mutateVisible = () => {}) {
  const updates = [];
  const transaction = {
    id: 9, type: 'EX', amount: '2.5000', date: '2026-10-01', title: 'Café', notes: originalNotes,
    account_detail: { id: 1, name: 'Banco', currency_detail: { code: 'USD', symbol: '$' } },
    category_detail: { id: 3, name: 'Comida' },
  };
  const h = harness(({ react }) => ({
    'expo-router': {
      useLocalSearchParams: () => ({ id: '9' }),
      useRouter: () => ({ back() {}, push() {}, replace() {}, dismissAll() {} }),
    },
    '@tanstack/react-query': {
      useQuery: options => ({
        data: options.queryKey[0] === 'transaction' ? transaction
          : options.queryKey[0] === 'accounts' ? [transaction.account_detail]
            : options.queryKey[0] === 'categories' ? [transaction.category_detail] : undefined,
        isLoading: false,
      }),
      useMutation: options => ({ mutate: async data => {
        try {
          const result = await options.mutationFn(data);
          options.onSuccess?.(result);
        } catch (error) {
          options.onError?.(error);
        }
      } }),
      useQueryClient: () => ({ invalidateQueries() {} }),
    },
    '@/contexts/ToastContext': { useToast: () => ({ showToast() {} }) },
    '@/services/financeService': { financeService: { getHierarchicalCategories: () => [] } },
    '@/services/transactionService': { transactionService: {
      getTransactionById: async () => transaction,
      updateTransaction: async (id, data) => { updates.push({ id, data }); return { ...transaction, ...data }; },
      createTransaction: async data => data,
      deleteTransaction: async () => true,
    } },
    '@/components/ui/CustomNumpad': { CustomNumpad: props => react.createElement('CustomNumpad', props) },
    '@/components/ui/SelectModal': { SelectModal: 'SelectModal' },
    '@/components/ui/CreateCategoryModal': { CreateCategoryModal: 'CreateCategoryModal' },
    '@/components/ui/ConfirmModal': { ConfirmModal: 'ConfirmModal' },
  }));
  h.mount(h.load('app/transaction/new.tsx').default, {});
  const input = financeElements(h.render()).find(node => node.props.placeholder === 'Notas adicionales (opcional)');
  assert.ok(input);
  mutateVisible(input, h);
  const keypad = financeElements(h.render()).find(node => node.type === 'CustomNumpad');
  assert.ok(keypad);
  keypad.props.onConfirm();
  return { updates, input, h };
}

test('editing shows handwritten notes only and preserves the original provider block byte-for-byte', () => {
  const noop = editPayload(providerNoteWithHandwritten);
  assert.equal(noop.input.props.value, 'Compra de café');
  assert.equal(noop.updates.length, 1);
  assert.equal(noop.updates[0].data.notes, providerNoteWithHandwritten);

  const changed = editPayload(providerNoteWithHandwritten, (input, h) => {
    input.props.onChangeText('Nota editada');
    h.render();
  });
  assert.equal(changed.updates.length, 1);
  assert.equal(changed.updates[0].data.notes, `${providerNote}\nNota editada`);

  const legacy = editPayload(legacyMarkerNote, (input, h) => {
    input.props.onChangeText('Nueva nota');
    h.render();
  });
  assert.equal(legacy.input.props.value, '');
  assert.equal(legacy.updates[0].data.notes, `${legacyMarkerNote}\n\nNueva nota`);
  assert.equal(notes().visibleBinanceTransactionNotes(legacy.updates[0].data.notes), 'Nueva nota');

  const ordinary = editPayload(ordinaryNote);
  assert.equal(ordinary.input.props.value, ordinaryNote);
  assert.equal(ordinary.updates[0].data.notes, ordinaryNote);
});

test('internal reference is not used as a public title fallback in recent transactions', async () => {
  const rows = [
    { id: 1, type: 'EX', amount: '2.5000', date: '2026-10-01', notes: providerNote },
    { id: 2, type: 'EX', amount: '2.5000', date: '2026-10-01', notes: providerNoteWithHandwritten },
    { id: 3, type: 'EX', amount: '2.5000', date: '2026-10-01', notes: ordinaryNote },
    { id: 4, type: 'IN', amount: '2.5000', date: '2026-10-01' },
    { id: 5, type: 'TR', amount: '2.5000', date: '2026-10-01', title: 'Título guardado', notes: ordinaryNote },
  ];
  const client = {
    defaults: { baseURL: 'https://offline.invalid/api' },
    get: async () => ({ data: { results: rows } }),
  };
  const { financeService } = loader({ '@/api/apiClient': { __esModule: true, default: client } })('services/financeService.ts');
  const recent = await financeService.getRecentTransactions();
  assert.equal(recent[0].display_title, 'Gasto');
  assert.equal(recent[1].display_title, 'Compra de café');
  assert.equal(recent[2].display_title, ordinaryNote);
  assert.equal(recent[3].display_title, 'Ingreso');
  assert.equal(recent[4].display_title, 'Título guardado');
});
