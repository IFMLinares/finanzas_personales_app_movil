const test=require('node:test');
const assert=require('node:assert/strict');
const axios=require('axios');
const {loader}=require('./binance-harness.cjs');
const server='http://server.invalid:8000/api';
test('actual client queues auth, pins destination, and aborts before adapter',async()=>{
 for(const cancel of [false,true]){
  const calls=[],logs=[];let release,entered;
  const started=new Promise(r=>entered=r),token=new Promise(r=>release=r);
  const fake={...axios,create:opts=>{const c=axios.create(opts);c.defaults.baseURL=server;c.defaults.adapter=async config=>{calls.push({url:c.getUri(config),body:config.data});return {data:{connection:{state:'verified'}},status:200,statusText:'OK',headers:{},config};};return c;}};
  const load=loader({'./apiBaseUrl':{API_BASE_URL:server},axios:fake,'react-native':{DeviceEventEmitter:{emit:(...x)=>logs.push(x)}},'expo-secure-store':{getItemAsync:()=>{entered();return token;}},'expo-router':{router:{replace:(...x)=>logs.push(x)}}});
  const {binanceService:s,getBinanceServerUrl}=load('services/binanceService.ts');
  const client=load('api/apiClient.ts').default;
  const controller=new AbortController();
  const result=s.verifyConnection(42,'SyntheticOnly',{httpPermission:{accountId:'42',serverUrl:getBinanceServerUrl()},signal:controller.signal});
  await started;client.defaults.baseURL='http://other.invalid/api';
  if(cancel)controller.abort();release(null);
  if(cancel){await assert.rejects(result,e=>e.message==='No se pudo contactar al servidor. Verifica tu conexión.');assert.equal(calls.length,0);assert.equal(logs.length,0);}
  else{await result;assert.deepEqual(calls,[{url:server+'/binance/accounts/42/connection/verify/',body:'{"api_key":"SyntheticOnly"}'}]);}
 }
});
