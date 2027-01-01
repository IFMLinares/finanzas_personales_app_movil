// Test file for verifying Historial and Crear logic
// Run with: node test-design-logic.js

// Pure state functions (extracted from HTML)
function createHistorialState() {
  return {
    applied: { type: 'all', search: '', account: 'all', category: 'all' },
    draft: { type: 'all', search: '', account: 'all', category: 'all' },
    pageSize: 20,
    currentPage: 1
  };
}

function filterTransactions(transactions, filters) {
  return transactions.filter(function(tx) {
    if (filters.type !== 'all' && tx.type !== filters.type) return false;
    if (filters.search) {
      var search = filters.search.toLowerCase();
      var match = tx.concept.toLowerCase().includes(search) ||
                  tx.account.toLowerCase().includes(search) ||
                  tx.category.toLowerCase().includes(search);
      if (!match) return false;
    }
    if (filters.account !== 'all' && !tx.account.includes(filters.account)) return false;
    if (filters.category !== 'all' && !tx.category.includes(filters.category)) return false;
    return true;
  });
}

function paginateResults(results, pageSize, currentPage) {
  var start = (currentPage - 1) * pageSize;
  var end = start + pageSize;
  return {
    items: results.slice(start, end),
    total: results.length,
    totalPages: Math.ceil(results.length / pageSize),
    currentPage: currentPage
  };
}

function formatMoney(amount, currency) {
  var parts = amount.toFixed(2).split('.');
  var intPart = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  var decPart = parts[1];
  return currency + ' ' + intPart + ',' + decPart;
}

function formatAmountDisplay(amountCents, mode) {
  // amount is in cents
  var dollars = amountCents / 100;
  var formatted = formatMoney(dollars, '$');
  if (mode === 'gasto') {
    return '- ' + formatted;
  } else if (mode === 'ingreso') {
    return '+ ' + formatted;
  }
  return formatted;
}

function createCrearState(initialCents) {
  return {
    mode: 'gasto',
    amountCents: initialCents || 0
  };
}

function handleKeypad(state, key) {
  if (key === 'backspace') {
    state.amountCents = Math.floor(state.amountCents / 10);
  } else if (key === '00') {
    state.amountCents = state.amountCents * 100;
  } else {
    // digit
    var digit = parseInt(key);
    state.amountCents = state.amountCents * 10 + digit;
  }
  
  return state;
}

// Fictional dataset
var transactions = [
  { id: 1, type: 'IN', concept: 'Pago cliente', account: 'Zelle — Bank of America', category: 'Servicios profesionales', amount: 320.00, date: '15 ene 2025' },
  { id: 2, type: 'EX', concept: 'Supermercado', account: 'Bancamiga — Bs', category: 'Alimentación', amount: 85.50, date: '14 ene 2025' },
  { id: 3, type: 'EX', concept: 'Netflix', account: 'Zelle — Bank of America', category: 'Entretenimiento', amount: 15.99, date: '13 ene 2025' },
  { id: 4, type: 'EX', concept: 'Gasolina', account: 'Bancamiga — Bs', category: 'Transporte', amount: 25.00, date: '12 ene 2025' },
  { id: 5, type: 'IN', concept: 'Salario quincenal', account: 'Zelle — Bank of America', category: 'Salario', amount: 450.00, date: '10 ene 2025' },
  { id: 6, type: 'EX', concept: 'Farmacia', account: 'Bancamiga — Bs', category: 'Salud', amount: 12.50, date: '8 ene 2025' },
  { id: 7, type: 'EX', concept: 'Restaurante', account: 'Binance — USDT', category: 'Alimentación', amount: 45.00, date: '5 ene 2025' },
  { id: 8, type: 'IN', concept: 'Venta artículo', account: 'Binance — USDT', category: 'Ventas', amount: 125.00, date: '3 ene 2025' },
  { id: 9, type: 'TR', concept: 'Transferencia propia', account: 'Zelle → Bancamiga', category: 'Transferencias', amount: 200.00, date: '2 ene 2025' },
  { id: 10, type: 'EX', concept: 'Spotify', account: 'Zelle — Bank of America', category: 'Entretenimiento', amount: 9.99, date: '1 ene 2025' },
  { id: 11, type: 'EX', concept: 'Uber', account: 'Zelle — Bank of America', category: 'Transporte', amount: 18.50, date: '31 dic 2024' },
  { id: 12, type: 'IN', concept: 'Reembolso', account: 'Bancamiga — Bs', category: 'Reembolsos', amount: 35.00, date: '30 dic 2024' },
  { id: 13, type: 'EX', concept: 'Café', account: 'Bancamiga — Bs', category: 'Alimentación', amount: 4.50, date: '29 dic 2024' },
  { id: 14, type: 'EX', concept: 'Amazon', account: 'Zelle — Bank of America', category: 'Compras', amount: 67.80, date: '28 dic 2024' },
  { id: 15, type: 'TR', concept: 'Envío a familiar', account: 'Bancamiga → Zelle', category: 'Transferencias', amount: 150.00, date: '27 dic 2024' },
  { id: 16, type: 'EX', concept: 'Gimnasio', account: 'Zelle — Bank of America', category: 'Salud', amount: 40.00, date: '26 dic 2024' },
  { id: 17, type: 'IN', concept: 'Freelance', account: 'Binance — USDT', category: 'Servicios profesionales', amount: 280.00, date: '25 dic 2024' },
  { id: 18, type: 'EX', concept: 'Cine', account: 'Bancamiga — Bs', category: 'Entretenimiento', amount: 22.00, date: '24 dic 2024' },
  { id: 19, type: 'EX', concept: 'Estacionamiento', account: 'Bancamiga — Bs', category: 'Transporte', amount: 5.00, date: '23 dic 2024' },
  { id: 20, type: 'EX', concept: 'Almuerzo', account: 'Bancamiga — Bs', category: 'Alimentación', amount: 15.00, date: '22 dic 2024' },
  { id: 21, type: 'IN', concept: 'Dividendos', account: 'Binance — USDT', category: 'Inversiones', amount: 95.00, date: '21 dic 2024' },
  { id: 22, type: 'EX', concept: 'Internet', account: 'Zelle — Bank of America', category: 'Servicios', amount: 50.00, date: '20 dic 2024' },
  { id: 23, type: 'EX', concept: 'Teléfono', account: 'Zelle — Bank of America', category: 'Servicios', amount: 35.00, date: '19 dic 2024' },
  { id: 24, type: 'TR', concept: 'Ahorro', account: 'Zelle → Bancamiga', category: 'Transferencias', amount: 300.00, date: '18 dic 2024' },
  { id: 25, type: 'EX', concept: 'Ropa', account: 'Zelle — Bank of America', category: 'Compras', amount: 89.99, date: '17 dic 2024' },
  { id: 26, type: 'EX', concept: 'Panadería', account: 'Bancamiga — Bs', category: 'Alimentación', amount: 8.50, date: '16 dic 2024' },
  { id: 27, type: 'IN', concept: 'Venta online', account: 'PayPal', category: 'Ventas', amount: 175.00, date: '15 dic 2024' },
  { id: 28, type: 'EX', concept: 'Libros', account: 'Zelle — Bank of America', category: 'Educación', amount: 42.00, date: '14 dic 2024' },
  { id: 29, type: 'EX', concept: 'Parqueo', account: 'Bancamiga — Bs', category: 'Transporte', amount: 3.00, date: '13 dic 2024' },
  { id: 30, type: 'EX', concept: 'Cena', account: 'Bancamiga — Bs', category: 'Alimentación', amount: 38.00, date: '12 dic 2024' },
  { id: 31, type: 'IN', concept: 'Bonus', account: 'Zelle — Bank of America', category: 'Salario', amount: 500.00, date: '11 dic 2024' },
  { id: 32, type: 'EX', concept: 'Médico', account: 'Bancamiga — Bs', category: 'Salud', amount: 120.00, date: '10 dic 2024' },
  { id: 33, type: 'EX', concept: 'YouTube Premium', account: 'Zelle — Bank of America', category: 'Entretenimiento', amount: 13.99, date: '9 dic 2024' },
  { id: 34, type: 'TR', concept: 'Pago servicios', account: 'Bancamiga → Zelle', category: 'Transferencias', amount: 250.00, date: '8 dic 2024' },
  { id: 35, type: 'EX', concept: 'Desayuno', account: 'Bancamiga — Bs', category: 'Alimentación', amount: 6.50, date: '7 dic 2024' }
];

// Test suite
var testsPassed = 0;
var testsFailed = 0;

function assert(condition, message) {
  if (condition) {
    console.log('✓ ' + message);
    testsPassed++;
  } else {
    console.log('✗ ' + message);
    testsFailed++;
  }
}

console.log('=== Testing Historial State ===\n');

// Test 1: Initial state
var state = createHistorialState();
assert(state.applied.type === 'all', 'Initial type filter is "all"');
assert(state.pageSize === 20, 'Initial page size is 20');
assert(state.currentPage === 1, 'Initial page is 1');

// Test 2: Filter by type EX
var filters = { type: 'EX', search: '', account: 'all', category: 'all' };
var filtered = filterTransactions(transactions, filters);
assert(filtered.length === 23, 'Filter EX returns 23 transactions');
assert(filtered.every(tx => tx.type === 'EX'), 'All filtered transactions are type EX');

// Test 3: Filter by type IN
filters.type = 'IN';
filtered = filterTransactions(transactions, filters);
assert(filtered.length === 8, 'Filter IN returns 8 transactions');
assert(filtered.every(tx => tx.type === 'IN'), 'All filtered transactions are type IN');

// Test 4: Filter by type TR
filters.type = 'TR';
filtered = filterTransactions(transactions, filters);
assert(filtered.length === 4, 'Filter TR returns 4 transactions');
assert(filtered.every(tx => tx.type === 'TR'), 'All filtered transactions are type TR');

// Test 5: Filter by search
filters.type = 'all';
filters.search = 'Netflix';
filtered = filterTransactions(transactions, filters);
assert(filtered.length === 1, 'Search "Netflix" returns 1 transaction');
assert(filtered[0].concept === 'Netflix', 'Found Netflix transaction');

// Test 6: Filter by account
filters.search = '';
filters.account = 'Bancamiga';
filtered = filterTransactions(transactions, filters);
assert(filtered.length > 0, 'Filter by Bancamiga returns transactions');
assert(filtered.every(tx => tx.account.includes('Bancamiga')), 'All have Bancamiga in account');

// Test 7: Pagination with 20 items per page
var paginated = paginateResults(transactions, 20, 1);
assert(paginated.items.length === 20, 'Page 1 has 20 items');
assert(paginated.total === 35, 'Total is 35');
assert(paginated.totalPages === 2, 'Total pages is 2');
assert(paginated.currentPage === 1, 'Current page is 1');

// Test 8: Pagination page 2
paginated = paginateResults(transactions, 20, 2);
assert(paginated.items.length === 15, 'Page 2 has 15 items');
assert(paginated.currentPage === 2, 'Current page is 2');

// Test 9: Pagination with 10 items per page
paginated = paginateResults(transactions, 10, 1);
assert(paginated.items.length === 10, 'Page 1 with size 10 has 10 items');
assert(paginated.totalPages === 4, 'Total pages is 4 with size 10');

// Test 10: Money formatting
assert(formatMoney(1234.56, '$') === '$ 1.234,56', 'Format 1234.56 as "$ 1.234,56"');
assert(formatMoney(15.99, '$') === '$ 15,99', 'Format 15.99 as "$ 15,99"');
assert(formatMoney(1000000, '$') === '$ 1.000.000,00', 'Format 1000000 with dots');

console.log('\n=== Testing Crear State ===\n');

// Test 11: Initial Crear state
var crearState = createCrearState();
assert(crearState.mode === 'gasto', 'Initial mode is "gasto"');
assert(crearState.amountCents === 0, 'Initial amountCents is 0');

// Test 12: Keypad digit input
crearState = handleKeypad(crearState, '5');
assert(crearState.amountCents === 5, 'After pressing 5, amountCents is 5');

// Test 13: Keypad more digits
crearState = handleKeypad(crearState, '2');
assert(crearState.amountCents === 52, 'After pressing 2, amountCents is 52');

// Test 14: Keypad 00
crearState = handleKeypad(crearState, '00');
assert(crearState.amountCents === 5200, 'After pressing 00, amountCents is 5200');

// Test 15: Keypad backspace
crearState = handleKeypad(crearState, 'backspace');
assert(crearState.amountCents === 520, 'After backspace, amountCents is 520');

// Test 16: Keypad backspace to single digit
crearState.amountCents = 5;
crearState = handleKeypad(crearState, 'backspace');
assert(crearState.amountCents === 0, 'After backspace from single digit, amountCents is 0');

// Test 17: Keypad 00 from zero
crearState.amountCents = 0;
crearState = handleKeypad(crearState, '00');
assert(crearState.amountCents === 0, '00 from zero stays 0');

// Test 18: Amount display formatting gasto
assert(formatAmountDisplay(1599, 'gasto') === '- $ 15,99', 'Gasto format: "- $ 15,99"');

// Test 19: Amount display formatting ingreso
assert(formatAmountDisplay(1599, 'ingreso') === '+ $ 15,99', 'Ingreso format: "+ $ 15,99"');

// Test 20: Amount display formatting transfer
assert(formatAmountDisplay(1599, 'transf') === '$ 15,99', 'Transfer format: "$ 15,99"');

console.log('\n=== Test Summary ===\n');
console.log('Passed: ' + testsPassed);
console.log('Failed: ' + testsFailed);
console.log('Total: ' + (testsPassed + testsFailed));

if (testsFailed === 0) {
  console.log('\n✓ All tests passed!');
  process.exit(0);
} else {
  console.log('\n✗ Some tests failed');
  process.exit(1);
}
