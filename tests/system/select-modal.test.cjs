const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness, elements, text } = require('../vehicles/finance-options-harness.cjs');

const accounts = ['Efectivo', 'Airtm', 'Zinli', 'Bancamiga', 'Divisas', 'Banesco', 'Binance', 'Mercantil']
  .map((label, index) => ({ id: index + 1, label, value: `Bs ${index},00` }));
const categories = [
  { id: 1, label: 'Alimentación', icon: 'folder-outline', hasChildren: true },
  { id: 2, label: 'Mercado', icon: 'bookmark-outline', parentId: 1 },
  { id: 3, label: 'Restaurantes', icon: 'bookmark-outline', parentId: 1 },
  ...['Transporte', 'Salud', 'Servicios', 'Ropa', 'Hogar'].map((label, index) => ({ id: index + 4, label })),
];

function open(props) {
  const h = harness(), selected = [];
  let closed = 0;
  const base = { isVisible: true, title: 'Opciones', onClose: () => closed++, onSelect: option => selected.push(option), ...props };
  h.mount(h.load('components/ui/SelectModal.tsx').SelectModal, base);
  const buttons = () => elements(h.render()).filter(item => item.type === 'TouchableOpacity');
  const search = () => elements(h.render()).find(item => item.type === 'TextInput');
  return {
    h, selected, search, closed: () => closed,
    labels: () => buttons().map(item => item.props.accessibilityLabel).filter(Boolean),
    press: label => buttons().find(item => item.props.accessibilityLabel === label).props.onPress(),
    type: value => { search().props.onChangeText(value); h.render(); },
    screen: () => text(h.render()),
  };
}

test('long lists can be searched without accents, by name or figure', () => {
  const ui = open({ options: categories });
  ui.type('  ALIMENTACION ');
  assert.deepEqual(ui.labels().filter(label => label !== 'Borrar búsqueda'), ['Alimentación', 'Mercado, Alimentación', 'Restaurantes, Alimentación']);
  ui.type('merca');
  ui.press('Mercado, Alimentación');
  assert.equal(ui.selected[0], categories[1], 'the original option is handed over');
  assert.equal(ui.closed(), 1);

  const money = open({ options: accounts });
  money.type('3,00');
  assert.match(money.labels()[1], /Bancamiga/);
});

test('an empty search explains itself and can be cleared', () => {
  const ui = open({ options: accounts });
  ui.type('xyz');
  assert.match(ui.screen(), /Sin resultados para «xyz»/);
  ui.press('Borrar búsqueda');
  assert.equal(ui.labels().length, accounts.length);
});

test('short and paginated lists have no search', () => {
  assert.equal(open({ options: accounts.slice(0, 7) }).search(), undefined);
  assert.equal(open({ options: accounts, paginated: true }).search(), undefined);
});

test('subcategories stay collapsed until expanded and the selected one is revealed', () => {
  const ui = open({ options: categories });
  assert.equal(ui.labels().includes('Mercado'), false);
  ui.press('Expandir Alimentación');
  assert.equal(ui.labels().includes('Mercado'), true);
  assert.equal(ui.labels().includes('Contraer Alimentación'), true);
  assert.equal(open({ options: categories, selectedValue: 3 }).labels().includes('Restaurantes'), true);
});
