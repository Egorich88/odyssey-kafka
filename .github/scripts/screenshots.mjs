// Только публичный dist и синтетические данные. Все запросы перехватываются до сети.
import {spawn} from 'node:child_process';
import {readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, extname} from 'node:path';
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import assert from 'node:assert/strict';

const [, , dist, output] = process.argv;
assert(dist && output, 'node screenshots.mjs dist output');
const width = 1920, height = 1200;
const origin = 'https://demo.invalid';
const now = Date.parse('2026-06-01T12:00:00Z');
const at = new Date(now).toISOString();
const brokers = [1,2,3].map(id => ({
  id, address: 'broker-' + id + '.example:9092', online:true, brokerStatus:'online',
  controller:id === 1, controllerRole:id === 1 ? 'active' : 'standby',
  isrCount:6, replicaCount:6, leaderCount:2, version:'4.3.2',
  hostMetrics:{at, batch:at, hostId:'demo-' + id, status:'connected', cpu:20 + id * 4,
    logicalCpus:4, ramTotal:8 * 2**30, ramUsed:(2 + id) * 2**30,
    process:{state:'active', uptime_seconds:86400},
    filesystems:{'/':{total_bytes:32 * 2**30, used_bytes:8 * 2**30, available_bytes:24 * 2**30}}},
  diskUsage:8, diskTotal:32
}));
const points = Array.from({length:60}, (_, i) => {
  const timestamp = now - (59-i)*15000;
  return {timestamp, time:new Date(timestamp).toISOString().slice(11,19),
    incoming:40 + i%13, outgoing:36 + i%11};
});
const messages = Array.from({length:8}, (_, offset) => ({
  offset, partition:0, timestamp:at, key:'demo-' + offset, value:JSON.stringify({event:'demo.order', sequence:offset})
}));
const api = {
  '/auth/session':{csrfToken:''}, '/version/check':{}, '/clusters/health':{status:'connected'},
  '/kafka-profiles':[{id:'demo', name:'DEMO', brokers:brokers[0].address, authType:'SSL', revision:1}],
  '/overview':{brokers:3, topics:1, partitions:6, consumerGroups:0, controllerId:1, underReplicated:0},
  '/overview/health':{status:'healthy', brokers, clusterId:'demo', brokerCount:3, onlineBrokers:3,
    assignments:Array.from({length:6},(_,id)=>({id,topic:"demo-orders",leader:id%3+1,replicas:[1,2,3],isr:[1,2,3]})),
    brokerCountsComplete:true, isr:{inSync:18,total:18}, leaders:6, replicasTotal:18, partitionsTotal:6,
    underReplicated:0, underMinIsr:0, offlinePartitions:0, networkProblems:0, emptyGroups:0,
    rebalancingGroups:0, deadGroups:0, controllerQuorum:{clusterId:'demo',source:'describe_quorum',epoch:1,leaderId:1,voterIds:[1,2,3]}},
  '/overview/certificates':{available:true,count:3,nearestDays:365,certificates:brokers.map(b => ({
    name:b.address, type:'TLS X.509', path:'TLS', status:'OK', daysLeft:365, expiresAt:'2027-06-01T12:00:00Z'}))},
  '/overview/throughput':{points}, '/overview/topics-throughput':{points:points.map(p => ({...p,topic:'demo-orders',value:p.incoming}))},
  '/overview/consumer-groups':{groups:[]}, '/overview/consumer-lag':{points:[],rows:[]}, '/overview/events':{events:[]},
  '/monitoring/ssh':{revision:1,targets:brokers.map(b=>({brokerId:b.id})),
    history:Object.fromEntries(brokers.map(b=>[b.id,[b.hostMetrics]]))},
  '/monitoring/jmx':{revision:1,enabled:false,targets:[],statuses:{}}, '/monitoring/jmx/history':{points:[]},
  '/topics':{topics:['demo-orders']}, '/topics/demo-orders/partitions':{partitions:[0,1,2,3,4,5]},
  '/topics/demo-orders/messages':{messages,total:messages.length}
};
const routes = {
  overview:['/overview','certificate-spectrum-nearest'], brokers:['/brokers','broker-1.example'],
  search:['/search','demo-0'], acl:['/acls','Principal']
};
const types = {'.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2','.woff':'font/woff','.ico':'image/x-icon','.ttf':'font/ttf'};
const profile = mkdtempSync(join(tmpdir(),'odyssey-capture-'));
const chrome = spawn(process.env.CHROME_BIN || 'google-chrome', [
  '--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,'--disable-background-networking',
  '--no-first-run','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND','about:blank'
], {windowsHide:true,stdio:'ignore'});
const deadline = setTimeout(()=>chrome.kill(), 90000);
try {
  let port;
  for(let i=0;i<100 && !port;i++){
    await wait(100);
    try {port = Number(readFileSync(join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]);} catch {}
  }
  assert(port,'Chrome unavailable');
  const tabs = await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  const socket = new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);
  await once(socket,'open');
  let seq=0;
  const pending = new Map(), errors = new Set();
  function send(method, params={}) {
    return new Promise((resolve,reject)=>{
      pending.set(++seq,{resolve,reject});
      socket.send(JSON.stringify({id:seq,method,params}));
    });
  }
  socket.onmessage = ({data})=>{
    const {id,result,error,method,params} = JSON.parse(data);
    if(id){
      const task=pending.get(id);
      pending.delete(id);
      return error ? task.reject(Error(error.message)) : task.resolve(result);
    }
    if(method==='Runtime.exceptionThrown') errors.add('JS exception');
    if(method!=='Fetch.requestPaused') return;
    const {requestId,request,resourceType}=params;
    const url=new URL(request.url), path=url.pathname;
    let mime, body;
    if(url.origin===origin && request.method==='GET'){
      if(resourceType==='Document' && Object.values(routes).some(([r])=>r.split('?')[0]===path)){
        mime='text/html'; body=readFileSync(join(dist,'index.html'));
      } else if(path.startsWith('/api/')){
        mime='application/json'; body=JSON.stringify(api[path.slice(4)]);
        if(!body) errors.add('api');
      } else if(/^\/[a-zA-Z0-9_./-]+$/.test(path) && (mime=types[extname(path)])){
        try { body=readFileSync(join(dist,path)); } catch {}
      }
    }
    if(!body){
      if(url.origin===origin && ['Script','Stylesheet','Font','Document'].includes(resourceType)) errors.add(resourceType);
      void send('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'});
    } else void send('Fetch.fulfillRequest',{requestId,responseCode:200,body:Buffer.from(body).toString('base64'),
      responseHeaders:[{name:'Content-Type',value:mime}]});
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Fetch.enable',{patterns:[{urlPattern:'*'}]});
  await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  await send('Emulation.setTimezoneOverride',{timezoneId:'UTC'});
  await send('Page.addScriptToEvaluateOnNewDocument',{source:`
    localStorage.setItem('ksc_current_cluster_id','demo');
    localStorage.setItem('ksc_theme','dark');
    localStorage.setItem('ksc_language','en');
    const RealDate=Date; window.Date=class extends RealDate {constructor(...a){super(...(a.length?a:[${now}]))} static now(){return ${now}}};
    addEventListener('DOMContentLoaded',()=>{
      const style=document.createElement('style');
      style.textContent='*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}';
      document.head.append(style);
    });
  `});
  const images = new Map();
  for(const [name,[route,marker]] of Object.entries(routes)){
    await send('Page.navigate',{url:origin+route});
    await wait(5500);
    if(name==='search'){
      // При загрузке профиля Search очищает выбранный топик. Выбираем его через сам интерфейс.
      for(const selector of ['.topic-dropdown-trigger','.topic-dropdown-item']){
        const click=await send('Runtime.evaluate',{expression:"document.querySelector('"+selector+"').click()"});
        assert(!click.exceptionDetails,selector);
        await wait(250);
      }
      await wait(5000);
    }
    const {result} = await send('Runtime.evaluate',{awaitPromise:true,returnByValue:true,
      expression:`document.fonts.ready.then(()=>({text:document.body.innerText, nearest:document.querySelector('.certificate-spectrum-nearest')?.innerText,theme:document.documentElement.dataset.theme}))`});
    const {text,nearest,theme}=result.value;
    if(name==='search') assert(text.includes('demo.order') && text.includes('demo-7'));
    if(name==='brokers') assert(text.includes('SSH') && text.includes('3/3'));
    if(name==='acl') assert((await send('Runtime.evaluate',{expression:"document.querySelector('.management-table th')?.textContent"})).result.value==='Principal');
    assert(!errors.size, 'Unexpected request or script error');
    assert(theme==='dark' && text.includes('DEMO') && (name==='overview' ? nearest?.includes('365') : text.toLowerCase().includes(marker.toLowerCase())),name+' not ready');
    assert(!/\b(?:\d{1,3}\.){3}\d{1,3}\b|password|BEGIN PRIVATE|Bearer |Loading…|access denied/i.test(text),name+' unsafe');
    const image=Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64');
    assert(image.length>10000 && image.subarray(0,8).toString('hex')==='89504e470d0a1a0a' &&
      image.readUInt32BE(16)===width && image.readUInt32BE(20)===height);
    images.set(name,image);
    console.log(name,image.length);
  }
  socket.close();
  mkdirSync(output,{recursive:true});
  for(const [name,image] of images) writeFileSync(join(output,name+'.png'),image,{flag:'wx'});
} finally {
  clearTimeout(deadline);
  if(chrome.exitCode===null && !chrome.killed){chrome.kill();await once(chrome,'exit');}
  rmSync(profile,{recursive:true,force:true,maxRetries:5});
}
