const test = require('node:test');
const assert = require('node:assert/strict');
const {uiHarness, elements, text} = require('./binance-harness.cjs');
const server = 'http://localhost:8000/api';
const guardError = 'La conexión requiere HTTPS o que actives el permiso HTTP para esta prueba. No se envió la clave de API.';
const tick = async () => {for(let n=0;n<80;n++) await Promise.resolve();};
const sw = tree => elements(tree).find(n=>n.props.testID==='binance-http-permission');
test('exact rejection and zero transport for invalid consent and URL matrix', async()=>{
 for(const base of [server, 'http://localhost:9000/api','http://localhost:8000/other','ftp://localhost/api','http://u:p@localhost/api','http://localhost/api?x=1','http://localhost/api#x','', 'not a URL']){
  for(const receipt of [undefined,null,{accountId:'43',serverUrl:base},{accountId:'42',serverUrl:'http://elsewhere.invalid/api'}]){
   const h=uiHarness();h.setBaseUrl(base);
   const s=h.load('services/binanceService.ts').binanceService;
   await assert.rejects(s.verifyConnection('42','SyntheticOnly',{httpPermission:receipt}), e=>e.status===400 && e.message===guardError);
   assert.equal(h.calls.length,0);
  }
 }
 for(const base of [server,'http://127.0.0.1:8000/api','http://server.invalid:8000/api','https://server.invalid/api']){
  const h=uiHarness();h.setBaseUrl(base);
  const {binanceService:s,getBinanceServerUrl}=h.load('services/binanceService.ts');
  await s.verifyConnection('42',' SyntheticOnly ',base.startsWith('http:')?{httpPermission:{accountId:'42',serverUrl:getBinanceServerUrl()}}:undefined);
  const c=h.calls[0];assert.equal(c.baseURL,base);assert.equal(c.url,'/binance/accounts/42/connection/verify/');assert.equal(JSON.stringify(c.data),'{"api_key":"SyntheticOnly"}');
 }
});
test('stale dialogs cannot grant consent after a focus cycle',()=>{
 const h=uiHarness(), changes=[];
 const C=h.load('components/binance/BinanceHttpPermissionControl.tsx').BinanceHttpPermissionControl;
 const props={accountId:'42',serverUrl:server,onPermissionChange:x=>changes.push(x)};
 h.render(C,props);h.focus();assert.equal(sw(h.render(C,props)).props.value,false);
 sw(h.render(C,props)).props.onValueChange(true);
 const confirm=h.alerts[0][2].find(x=>x.text==='Permitir HTTP').onPress;
 assert.match(h.alerts[0][1],/Una URL no verifica que Tailscale esté activo/);
 h.blur();h.render(C,props);h.focus();confirm();
 assert.ok(changes.every(x=>x===null));assert.equal(sw(h.render(C,props)).props.value,false);
});
async function pending(){
 const h=uiHarness();h.setBaseUrl(server);let request,settle;
 h.setAdapter(c=>{if(c.url.endsWith('/verify/')){request=c;return new Promise(r=>settle=r);}return Promise.resolve({data:{state:'pending',public_key:'PUBLIC',key_type:'Ed25519',last_checked_at:null}});});
 const S=h.load('app/accounts/binance/[id].tsx').default;
 h.render(S,{});h.focus();await tick();let tree=h.render(S,{});
 const props=elements(tree).find(n=>n.props.serverUrl===server).props;
 const child=uiHarness(), C=child.load('components/binance/BinanceHttpPermissionControl.tsx').BinanceHttpPermissionControl;
 child.render(C,props);child.focus();sw(child.render(C,props)).props.onValueChange(true);child.alerts[0][2].find(x=>x.text==='Permitir HTTP').onPress();
 elements(tree).find(n=>n.props.placeholder?.includes('API Key')).props.onChangeText('SyntheticOnly');
 tree=h.render(S,{});elements(tree).find(n=>n.props.title==='Verificar conexión').props.onPress();await tick();
 return {h,S,props,child,C,get request(){return request;},settle};
}
test('callback revocation aborts pending request, clears loading, ignores late success',async()=>{
 const p=await pending();assert.equal(p.request.signal.aborted,false);
 let tree=p.h.render(p.S,{});assert.equal(elements(tree).find(n=>n.props.placeholder?.includes('API Key')).props.value,'');
 p.props.onPermissionChange(null);assert.equal(p.request.signal.aborted,true);
 p.settle({data:{connection:{state:'verified',public_key:null},diagnostic:{}}});await tick();tree=p.h.render(p.S,{});
 assert.doesNotMatch(text(tree),/Lectura verificada|No se pudo completar/);
 assert.equal(elements(tree).find(n=>n.props.title==='Verificar conexión').props.loading,false);
});
test('user can switch OFF permission while HTTP work is pending',async()=>{
 const p=await pending();const tree=p.h.render(p.S,{});
 const props=elements(tree).find(n=>n.props.serverUrl===server).props;
 const control=p.child.render(p.C,props);assert.equal(sw(control).props.value,true);
 assert.equal(sw(control).props.disabled,false,'OFF must remain available during verification');
 sw(control).props.onValueChange(false);
 assert.equal(p.request.signal.aborted,true,'Switch OFF must abort queued HTTP work');
});

test('cancel, account/server changes, blur and unmount revoke or fence consent',()=>{
 for(const action of ['cancel','account','server','blur','unmount']){
  const h=uiHarness(),changes=[];
  const C=h.load('components/binance/BinanceHttpPermissionControl.tsx').BinanceHttpPermissionControl;
  let props={accountId:'42',serverUrl:server,onPermissionChange:x=>changes.push(x)};
  h.render(C,props);h.focus();assert.equal(sw(h.render(C,props)).props.value,false);
  sw(h.render(C,props)).props.onValueChange(true);
  const buttons=h.alerts[0][2],confirm=buttons.find(x=>x.text==='Permitir HTTP').onPress;
  if(action==='cancel')buttons.find(x=>x.style==='cancel').onPress?.();
  else if(action==='unmount')h.unmount();
  else if(action==='blur')h.blur();
  else {props={...props,...(action==='account'?{accountId:'43'}:{serverUrl:'http://other.invalid/api'})};h.render(C,props);h.focus();}
  if(action!=='cancel')confirm();
  assert.ok(changes.every(x=>x===null),action);
 }
});
test('late rejected work after revocation does not show error or leave loading',async()=>{
 const p=await pending();p.props.onPermissionChange(null);
 p.settle(Promise.reject(new Error('SyntheticOnly')));await tick();
 const tree=p.h.render(p.S,{});
 assert.doesNotMatch(text(tree),/No se pudo completar|SyntheticOnly|Lectura verificada/);
 assert.equal(elements(tree).find(n=>n.props.title==='Verificar conexión').props.loading,false);
});
