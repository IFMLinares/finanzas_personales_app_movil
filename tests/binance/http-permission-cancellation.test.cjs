const test=require('node:test');
const assert=require('node:assert/strict');
const {uiHarness,elements,text}=require('./binance-harness.cjs');
const server='http://localhost:8000/api';
const tick=async()=>{for(let n=0;n<80;n++)await Promise.resolve();};
const sw=tree=>elements(tree).find(n=>n.props.testID==='binance-http-permission');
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

test('OFF and busy keeps native switch disabled and prevents new approval',()=>{
 const h=uiHarness(),changes=[];
 const C=h.load('components/binance/BinanceHttpPermissionControl.tsx').BinanceHttpPermissionControl;
 const props={accountId:'42',serverUrl:server,disabled:true,onPermissionChange:x=>changes.push(x)};
 h.render(C,props);h.focus();changes.length=0;
 const control=sw(h.render(C,props));
 assert.equal(control.props.value,false);assert.equal(control.props.disabled,true);
 control.props.onValueChange(true);
 assert.equal(h.alerts.length,0);assert.equal(changes.length,0);
 assert.equal(sw(h.render(C,props)).props.value,false);
});
for(const late of ['success','failure']){
 test(`native OFF releases pending loading and suppresses late ${late}`,async()=>{
  const p=await pending();let tree=p.h.render(p.S,{});
  assert.equal(elements(tree).find(n=>n.props.placeholder?.includes('API Key')).props.value,'');
  const props=elements(tree).find(n=>n.props.serverUrl===server).props;
  assert.equal(props.disabled,true);
  const control=sw(p.child.render(p.C,props));
  assert.equal(control.props.value,true);assert.equal(control.props.disabled,false);
  assert.equal(p.request.signal.aborted,false);
  control.props.onValueChange(false);
  assert.equal(p.request.signal.aborted,true);
  assert.equal(sw(p.child.render(p.C,props)).props.value,false);
  tree=p.h.render(p.S,{});
  assert.equal(elements(tree).find(n=>n.props.title==='Verificar conexión').props.loading,false);
  p.settle(late==='success'?{data:{connection:{state:'verified',public_key:null},diagnostic:{}}}:Promise.reject(new Error('SyntheticOnly')));
  await tick();tree=p.h.render(p.S,{});
  assert.doesNotMatch(text(tree),/Lectura verificada|No se pudo completar|SyntheticOnly/);
  assert.equal(elements(tree).find(n=>n.props.title==='Verificar conexión').props.loading,false);
 });
}
