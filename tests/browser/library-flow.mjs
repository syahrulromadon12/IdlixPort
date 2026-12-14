import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const [base,artifacts]=process.argv.slice(2);
const profile=await mkdtemp(join(tmpdir(),'idlixport-library-'));
await mkdir(artifacts,{recursive:true});
const chrome=spawn(process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--no-first-run','--disable-background-networking','--disable-component-update','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:'ignore'});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let socket,nextId=0;
const pending=new Map(),errors=[];
async function until(check,message){
  const deadline=Date.now()+15000;
  while(Date.now()<deadline){if(await check())return;await pause(75);}
  throw Error(message);
}
function command(method,params={}){
  const id=++nextId;
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{pending.delete(id);reject(Error(`CDP timeout: ${method}`));},15000);
    pending.set(id,{resolve:value=>{clearTimeout(timer);resolve(value);},reject});
    socket.send(JSON.stringify({id,method,params}));
  });
}
async function evaluate(expression){
  const result=await command('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});
  if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);
  return result.result.value;
}
async function click(selector){
  const point=await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  for(const type of ['mousePressed','mouseReleased'])await command('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...point});
}
async function value(selector,text){await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(text)};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`);}
async function key(name,code){for(const type of ['keyDown','keyUp'])await command('Input.dispatchKeyEvent',{type,key:name,code:name,windowsVirtualKeyCode:code,nativeVirtualKeyCode:code,...(name==='Enter'&&type==='keyDown'?{text:'\r',unmodifiedText:'\r'}:{})});}
async function ready(view){await until(()=>evaluate(`libraryState.${view}.loaded&&!libraryState.${view}.loading`),'List did not load');}
try{
  let port;
  await until(async()=>{try{port=Number((await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]);return port>0;}catch{return false;}},'Chrome did not start');
  const target=await(await fetch(`http://127.0.0.1:${port}/json/new?about:blank`,{method:'PUT'})).json();
  socket=new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
  socket.addEventListener('message',event=>{const data=JSON.parse(event.data);if(data.id){const entry=pending.get(data.id);pending.delete(data.id);if(entry)data.error?entry.reject(Error(data.error.message)):entry.resolve(data.result);}else if(data.method==='Runtime.exceptionThrown')errors.push(data.params.exceptionDetails.text);});
  await command('Runtime.enable');await command('Page.enable');
  await command('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
  await command('Page.navigate',{url:base});
  await until(()=>evaluate(`typeof state!=='undefined'&&state.ready&&libraryState.downloads.loaded`),'UI did not connect');
  await value('#source-url','https://fixture.example/movie/draft');
  await evaluate(`document.querySelector('[data-view="add"]').focus()`);
  await key('Tab',9);await key('Enter',13);
  assert.equal(await evaluate(`libraryState.view`),'downloads');
  await ready('downloads');
  assert.equal(await evaluate(`document.querySelectorAll('#jobs > .job-row.completed').length`),0);
  assert.equal(await evaluate(`document.querySelectorAll('#jobs > .batch-summary').length`),1);
  await click('#jobs > .batch-summary > summary');
  assert.equal(await evaluate(`document.querySelectorAll('#jobs .batch-children > .job-row').length`),10);
  const firstChildren=await evaluate(`[...document.querySelectorAll('#jobs .batch-children > .job-row')].map(e=>e.dataset.jobId)`);
  await click('#jobs .batch-summary .pagination button:last-child');
  const nextChildren=await evaluate(`[...document.querySelectorAll('#jobs .batch-children > .job-row')].map(e=>e.dataset.jobId)`);
  assert.equal(firstChildren.some(id=>nextChildren.includes(id)),false);
  assert.equal(await evaluate(`document.querySelector('#jobs > .batch-summary').open`),true);
  await click('#jobs > .batch-summary > summary');
  assert.equal(await evaluate(`document.querySelector('#jobs > .batch-summary').open`),false);
  assert.equal(await evaluate(`(()=>{const row=document.querySelector('#jobs > .job-row.running');row.querySelector('details').open=true;const button=row.querySelector('.cancel-job');button.focus();const job=libraryState.downloads.nodes.get(row.dataset.jobId);const signature=job.signature;return Boolean(signature)&&document.activeElement===button;})()`),true);
  assert.equal(await evaluate(`(async()=>{const row=document.querySelector('#jobs > .job-row.running'),focused=document.activeElement;const job=await api('/api/jobs/'+row.dataset.jobId);reconcileJob(document.querySelector('#jobs'),{...job,updated:Date.now()/1000,progress:{downloaded_bytes:50,total_bytes:100},storage:{...job.storage,bytes:50}},libraryState.downloads.nodes);return row===document.querySelector('#jobs > .job-row.running')&&document.activeElement===focused&&row.querySelector('.row-meter').value===50&&row.querySelector('details').open;})()`),true);
  await click('[data-view="history"]');await ready('history');
  assert.equal(await evaluate(`libraryState.history.total`),107);
  assert.equal(await evaluate(`document.querySelectorAll('#history-jobs > .job-row,#history-jobs > .batch-summary').length`),10);
  const first=await evaluate(`[...document.querySelectorAll('#history-jobs > [data-job-id]')].map(e=>e.dataset.jobId)`);
  await click('#history-next');await ready('history');
  const second=await evaluate(`[...document.querySelectorAll('#history-jobs > [data-job-id]')].map(e=>e.dataset.jobId)`);
  assert.equal(first.some(id=>second.includes(id)),false);
  await value('#history-query','Synthetic film 020');await click('#history-search button');await ready('history');
  assert.equal(await evaluate(`libraryState.history.total`),1);
  assert.equal(await evaluate(`document.querySelector('#history-jobs .row-title').textContent`),'Synthetic film 020');
  await value('#history-query','No such synthetic film');await click('#history-search button');await ready('history');
  assert.equal(await evaluate(`libraryState.history.total`),0);
  await click('#history-jobs .list-empty button');await ready('history');
  assert.equal(await evaluate(`libraryState.history.total`),107);
  await value('#history-filter','failed');await ready('history');
  assert.equal(await evaluate(`libraryState.history.total`),2);
  await value('#history-filter','');await ready('history');
  await evaluate(`window.libraryTestFetch = window.fetch;
    window.fetch = (url, options) => String(url).startsWith('/api/library?view=history')
      ? new Promise((_, reject) => { window.failHistory = reject; })
      : window.libraryTestFetch(url, options);`);
  await click('#history-refresh');
  assert.match(await evaluate(`document.querySelector('#history-status').textContent`), /Memuat riwayat/);
  assert.equal(await evaluate(`document.querySelector('#history-next').disabled`), true);
  await evaluate(`window.fetch = window.libraryTestFetch; window.failHistory(new TypeError('fixture connection error'));`);
  await ready('history');
  assert.match(await evaluate(`document.querySelector('#history-status').textContent`), /Gagal memuat riwayat/);
  await click('#history-refresh');await ready('history');
  assert.equal(await evaluate(`libraryState.history.total`),107);
  const finishedId=await evaluate(`(async()=>{const data=await api('/api/library?view=history&status=completed');const job=data.items[0].job;libraryState.observed.set(job.id,'running');observeCompletions([job]);return job.id;})()`);
  await click('#completion-open');await ready('history');
  assert.equal(await evaluate(`libraryState.history.total`),1);
  assert.equal(await evaluate(`document.querySelector('#history-jobs > [data-job-id]').dataset.jobId`),finishedId);
  await value('#history-query','');await value('#history-filter','');await ready('history');
  for(const theme of ['light','dark']){
    await value('#theme',theme);
    assert.equal(await evaluate(`document.documentElement.dataset.theme`),theme);
    for(const view of ['add','downloads','history']){
      await click(`[data-view="${view}"]`);if(view!=='add')await ready(view);
      for(const width of [320,390,768,1024,1440]){
        await command('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:false});
        assert.equal(await evaluate(`document.documentElement.scrollWidth<=innerWidth`),true,`${theme}/${view}/${width} overflow`);
      }
      await evaluate(`document.body.style.zoom='2'`);
      assert.equal(await evaluate(`document.documentElement.scrollWidth<=innerWidth`),true,`${theme}/${view} 200% zoom overflow`);
      await evaluate(`document.body.style.zoom=''`);
      await command('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
      assert.deepEqual(await evaluate(`[...document.querySelectorAll('button,select,textarea,summary,input[type=search]')].filter(e=>!e.disabled&&e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0&&e.getBoundingClientRect().height<43.9).map(e=>e.id||e.className)`),[]);
      await evaluate(`window.scrollTo(0,0)`);
      const screenshot=await command('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});
      await writeFile(join(artifacts,`library-${theme}-${view}.png`),Buffer.from(screenshot.data,'base64'));
    }
  }
  await click('[data-view="add"]');
  assert.equal(await evaluate(`document.querySelector('#source-url').value`),'https://fixture.example/movie/draft');
  await command('Page.reload',{ignoreCache:true});
  await until(()=>evaluate(`typeof state!=='undefined'&&state.ready`),'Reload failed');
  assert.equal(await evaluate(`document.documentElement.dataset.theme`),'dark');
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({library_flow:'passed',large_history:'passed',global_search:'passed',filters:'passed',groups:'passed',focus:'passed',themes:'passed',responsive:'passed',zoom:'passed',keyboard:'passed'}));
}finally{
  try{if(socket?.readyState===WebSocket.OPEN)await command('Browser.close');}catch{}
  socket?.close();if(chrome.exitCode===null)chrome.kill('SIGTERM');await pause(250);await rm(profile,{recursive:true,force:true});
}
