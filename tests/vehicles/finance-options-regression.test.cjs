const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness, expense, page, elements, text } = require('./finance-options-harness.cjs');
const quote = { id:1572, currency:'USD', source:'oficial', rate:'876.797600', provider_updated_at:'2026-10-13T00:00:00-04:00', publication_date:'2026-10-13', fetched_at:'2026-10-13T19:50:03+00:00', created:true };
const rate = h => h.find(e => e.props.label === 'Bs por 1 USD *');
const list = h => h.find(e => e.type === 'FlatList');
const gets = h => h.calls.filter(c => c.url.startsWith('/transactions/'));
async function form(h, mode='Crear gasto') {
  h.mount(h.load('components/vehicles/HistoryForm.tsx').HistoryForm,{parent:7,kind:'events'});
  await h.settle();
  h.find(e => e.props.accessibilityLabel === 'Fecha').props.onPress();
  h.find(e => e.type === 'DatePickerBottomSheet' && e.props.isVisible).props.onSelectDate(new Date(2026,9,1));
  h.button('Siguiente').props.onPress(); h.button(mode).props.onPress(); await h.settle();
}
const close = h => h.find(e => e.type === 'BaseBottomSheet' && e.props.isVisible).props.onClose();
test('S2 returning to Gasto resumes an aborted untouched automatic quote', async () => {
  const h = harness();
  h.ratePlans.push('hold', quote);
  await form(h);
  const pending = h.pendingRate();
  h.button('Atrás').props.onPress();
  await h.settle();
  assert.equal(pending.signal.aborted, true);
  h.button('Siguiente').props.onPress();
  await h.settle();
  assert.equal(h.calls.filter(c => c.url === '/finance/exchange-rates/official-usd/').length, 2);
  assert.equal(rate(h).props.value, quote.rate);
});
test('S2 explicit refresh replaces a manual rate unless the user edits afterward', async () => {
  const h = harness();
  h.ratePlans.push(quote, { ...quote, rate: '90.123456' });
  await form(h);
  rate(h).props.onChangeText('50');
  h.render();
  rate(h).props.trailingAccessory.props.onPress();
  await h.settle();
  assert.equal(rate(h).props.value, '90.123456');
});
test('S1 reopening cancelled first page resumes initial load', async () => {
  const h=harness(); h.plans.push('hold',page([expense(9)]));
  await form(h,'Vincular gasto existente'); h.button('Gasto: Seleccionar').props.onPress(); await h.settle();
  close(h); h.render(); assert.equal(h.pending[0].signal.aborted,true);
  h.pending[0].resolve(page([expense(99)])); await h.settle();
  h.button('Gasto: Seleccionar').props.onPress(); await h.settle();
  assert.equal(gets(h).length,2); assert.deepEqual(Array.from(list(h).props.data,x=>x.id),[9]);
});
test('S1 same-frame end callbacks must not abort a successful page', async () => {
  const h=harness(); h.plans.push(page([expense(9)],'?type=EX&page=2'),'hold','hold');
  await form(h,'Vincular gasto existente'); h.button('Gasto: Seleccionar').props.onPress(); await h.settle();
  const end=list(h).props.onEndReached; end(); end(); await h.settle();
  assert.equal(gets(h).length,2);
  assert.equal(h.pending.filter(p=>p.config.url.startsWith('/transactions/'))[0].signal.aborted,false);
});
test('S2 previous paid mode response cannot fill a later paid mode', async () => {
  const h=harness(); h.ratePlans.push('hold',quote); await form(h);
  const pending=h.pendingRate(); h.button('Sin gasto').props.onPress(); await h.settle();
  h.button('Vincular gasto existente').props.onPress(); await h.settle();
  pending.resolve({...quote,rate:'1.000000'}); await h.settle();
  assert.equal(rate(h).props.value,quote.rate);
});
test('S2 returning to Gasto after blur resumes cancelled automatic quote', async () => {
  const h=harness(); h.ratePlans.push('hold',quote); await form(h);
  h.focus(false); await h.settle(); assert.equal(h.pendingRate().signal.aborted,true);
  h.focus(true); await h.settle();
  assert.equal(h.calls.filter(c=>c.url==='/finance/exchange-rates/official-usd/').length,2);
  assert.equal(rate(h).props.value,quote.rate);
});
test('S2 leaving Gasto fences quote while disabled', async () => {
  const h=harness(); h.ratePlans.push('hold'); await form(h); const pending=h.pendingRate();
  h.button('Atrás').props.onPress(); await h.settle();
  assert.equal(pending.signal.aborted,true);
});
test('S1 detail cancel/reopen resumes cancelled first expense page', async () => {
  const h=harness(); h.plans.push('hold',page([expense(9)]));
  h.mount(h.load('components/vehicles/FinancialDetail.tsx').FinancialDetail,{event:{id:12,vehicle:7,category:'maintenance',date:'2026-10-01'},onChange(){}}); await h.settle();
  h.button('Vincular gasto existente').props.onPress(); await h.settle();
  h.button('Gasto: Seleccionar').props.onPress(); await h.settle();
  h.button('Cancelar vínculo').props.onPress(); await h.settle();
  h.pending[0].resolve(page([expense(99)])); await h.settle();
  h.button('Vincular gasto existente').props.onPress(); await h.settle();
  h.button('Gasto: Seleccionar').props.onPress(); await h.settle(); assert.equal(gets(h).length,2);
});
test('S2 late refresh preserves all latest non-rate draft fields and manual clear', async () => {
  const h=harness(); h.ratePlans.push(quote,'hold'); await form(h);
  rate(h).props.trailingAccessory.props.onPress(); await h.settle();
  h.find(e=>e.type==='TextInput' && e.props.accessibilityLabel==='Monto original').props.onChangeText('2.123456');
  rate(h).props.onChangeText(''); h.render(); h.pendingRate().resolve({...quote,rate:'99.000000'}); await h.settle();
  assert.equal(rate(h).props.value,'');
  assert.equal(h.find(e=>e.type==='TextInput' && e.props.accessibilityLabel==='Monto original').props.value,'2.123456');
});
for(const [name,bad] of Object.entries({invalidTimestamp:{provider_updated_at:'yesterday'},naiveFetch:{fetched_at:'2026-10-13T12:00:00'},invalidDay:{publication_date:'2026-02-30'},wrongDay:{publication_date:'2026-10-14'},zeroID:{id:0},zeroRate:{rate:'00.000000'},numberRate:{rate:876.7976},wrongSource:{source:'paralelo'}})) {
  test('S2 rejects provenance '+name,async()=>{
    const h=harness(); h.ratePlans.push({...quote,...bad});
    const hash=()=>require('node:crypto').createHash('sha256').update(JSON.stringify([...h.storage])).digest('hex'); const before=hash();
    try { await assert.rejects(h.load('services/vehicleFinanceService.ts').vehicleFinance(7).officialUsd(),/La cotización oficial no tiene el formato esperado/); }
    finally { assert.equal(hash(),before); }
  });
}
test('shared helper retains baseline non-quote 503 error text', () => {
  const h=harness(), current=h.load('utils/vehicleProfiles.ts');
  for(const data of [{},{detail:'Maintenance unavailable'}]) {
    const cause={config:{url:'/vehicles/7/'},response:{status:503,data}};
    assert.equal(current.vehicleError(cause),'No se pudo completar la operación del vehículo. Intente nuevamente.');
  }
});
test('S3 controls are absent and shared default Input/password/static selector match baseline', async () => {
  const h=harness(); await form(h);
  assert.doesNotMatch(text(h.render()),/Consultar sugerencia|Usar esta sugerencia|Actualizar opciones|Cargar más gastos/);
  for(const prefix of ['']) {
    const x=harness(); x.mount(x.load(prefix+'components/ui/Input.tsx').Input,{secureTextEntry:true,value:'abc'});
    assert.equal(x.find(e=>e.type==='TextInput').props.secureTextEntry,true);
    x.find(e=>e.type==='TouchableOpacity').props.onPress();
    assert.equal(x.find(e=>e.type==='TextInput').props.secureTextEntry,false);
    let selected; let closed=0;
    x.mount(x.load(prefix+'components/ui/SelectModal.tsx').SelectModal,{isVisible:true,title:'Static',options:[{id:1,label:'One'}],onSelect:v=>{selected=v.id;},onClose:()=>closed++});
    assert.equal(elements(x.render()).filter(e=>e.type==='FlatList').length,0);
    x.find(e=>e.type==='TouchableOpacity' && text(e).includes('One')).props.onPress();
    assert.equal(selected,1); assert.equal(closed,1);
  }
});

test('S2 successful refresh changes only rate, retaining latest amount/currency/account/category',async()=>{
  const h=harness(); h.ratePlans.push(quote,'hold'); await form(h);
  rate(h).props.trailingAccessory.props.onPress(); await h.settle();
  h.find(e=>e.type==='TextInput' && e.props.accessibilityLabel==='Monto original').props.onChangeText('3.123456'); h.render();
  h.find(e=>e.props.accessibilityLabel==='Cambiar moneda original').props.onPress(); h.render();
  h.find(e=>e.type==='TouchableOpacity' && text(e).includes('Cash')).props.onPress(); h.render();
  h.find(e=>e.props.accessibilityLabel==='Seleccionar categoría financiera').props.onPress(); h.render();
  h.find(e=>e.type==='TouchableOpacity' && text(e).includes('Repairs')).props.onPress(); h.render();
  h.pendingRate().resolve({...quote,rate:'90.123456'}); await h.settle();
  assert.equal(rate(h).props.value,'90.123456');
  assert.equal(h.find(e=>e.type==='TextInput' && e.props.accessibilityLabel==='Monto original').props.value,'3.123456');
  h.find(e=>e.type==='TouchableOpacity' && text(e).includes('Guardar')).props.onPress(); await h.settle();
  const data=JSON.parse(h.calls.find(c=>c.method==='post').data).financial;
  assert.deepEqual([data.account,data.category,data.original_currency,data.original_amount,data.ves_per_usd],[1,3,'VES','3.123456','90.123456']);
});
test('S1 candidate remount restarts cancelled initial expense load',async()=>{
  const h=harness(); h.plans.push('hold',page([expense(9)])); await form(h,'Vincular gasto existente');
  h.button('Gasto: Seleccionar').props.onPress(); await h.settle();
  h.button('Atrás').props.onPress(); h.render(); h.button('Siguiente').props.onPress(); await h.settle();
  h.button('Gasto: Seleccionar').props.onPress(); await h.settle(); assert.equal(gets(h).length,2);
});

test('S1 own empty-page, failure halt, retry, dedup and valid save probe',async()=>{
  const h=harness(); h.ratePlans.push(quote); h.plans.push(page([{...expense(8),type:'IN'}],'?type=EX&page=2'),page([],'?type=EX&page=3'),'error',page([expense(9),expense(10)],'?type=EX&page=4'),page([expense(10),expense(11)],'?page=4&type=EX'));
  await form(h,'Vincular gasto existente'); assert.equal(gets(h).length,0);
  h.button('Gasto: Seleccionar').props.onPress(); await h.settle();
  list(h).props.onLayout({nativeEvent:{layout:{height:500}}}); list(h).props.onContentSizeChange(300,0); await h.settle();
  assert.equal(gets(h).length,3); list(h).props.onEndReached(); await h.settle(); assert.equal(gets(h).length,3);
  h.find(e=>e.props.accessibilityLabel==='Reintentar gastos').props.onPress(); await h.settle();
  assert.equal(gets(h).length,5); assert.deepEqual(Array.from(list(h).props.data,e=>e.id),[9,10,11]);
  h.find(e=>e.type==='TouchableOpacity' && text(e).includes('Expense 11')).props.onPress(); h.render();
  h.button('Atrás').props.onPress(); h.button('Siguiente').props.onPress(); await h.settle(); assert.ok(h.button('Gasto: #11'));
  const save=h.button('Guardar').props.onPress; save(); save(); await h.settle();
  const posts=h.calls.filter(c=>c.method==='post'); assert.equal(posts.length,1);
  assert.deepEqual(JSON.parse(posts[0].data).financial,{mode:'existing_expense',expense:11,ves_per_usd:quote.rate,idempotency_key:'offline-key-1'});
  assert.equal(h.storage.size,0);
});
test('S1 rejects untrusted links without transport or native store mutation',async()=>{
  for(const link of ['https://other.invalid/api/transactions/?type=EX&page=2','https://u:p@offline.invalid/api/transactions/?type=EX&page=2','?type=EX&page=0','?type=EX&type=IN&page=2','?type=EX&page=2&user=4','?type=EX&page=2&page=3']) {
   const h=harness(); const before=JSON.stringify([...h.storage]);
   const api=h.load('services/vehicleFinanceService.ts').vehicleFinance(7);
   await assert.rejects(api.expenses({accounts:[],categories:[]},link),{message:'El enlace de gastos no es válido. Actualice la lista.'});
   assert.equal(h.calls.length,0); assert.equal(JSON.stringify([...h.storage]),before);
  }
});

test('S1 repeated native end event before React commit does not restart an in-flight page',async()=>{
  const h=harness(); h.plans.push(page([expense(9)],'?type=EX&page=2'),'hold','hold');
  await form(h,'Vincular gasto existente'); h.button('Gasto: Seleccionar').props.onPress(); await h.settle();
  const end=list(h).props.onEndReached; end();
  for(let i=0;i<15;i++) await Promise.resolve();
  assert.equal(gets(h).length,2); end(); await h.settle();
  assert.equal(gets(h).length,2);
  assert.equal(h.pending[0].signal.aborted,false);
});

test('S1/S2 owner-stack unmount aborts quote/page and new owner has clean draft',async()=>{
  const h=harness(); h.ratePlans.push('hold'); h.plans.push('hold'); await form(h,'Vincular gasto existente');
  h.button('Gasto: Seleccionar').props.onPress(); await h.settle(); const pending=[...h.pending]; h.unmount();
  assert.ok(pending.every(p=>p.signal.aborted)); pending.forEach(p=>p.resolve(p.config.url.startsWith('/transactions/')?page([expense(99)]):quote));
  h.user(5); await form(h,'Vincular gasto existente'); assert.ok(h.button('Gasto: Seleccionar')); assert.equal(rate(h).props.value,'');
});
test('S2 own historical relink sends original ID without quote or replacement rate',async()=>{
  const h=harness(); h.mount(h.load('components/vehicles/FinancialDetail.tsx').FinancialDetail,{event:{id:12,vehicle:7,category:'maintenance',date:'2026-10-01',financial:{mode:'existing_expense',status:'unlinked',transaction_id:null,original_expense_id:9,ves_per_usd:'40.000000'}},onChange(){}}); await h.settle();
  h.button('Volver a vincular gasto original #9').props.onPress(); await h.settle();
  assert.equal(h.calls.filter(c=>c.url==='/finance/exchange-rates/official-usd/').length,0);
  const posts=h.calls.filter(c=>c.method==='post'); assert.equal(posts.length,1);
  const data=JSON.parse(posts[0].data); assert.equal(data.expense,9); assert.equal('ves_per_usd' in data,false);
});
