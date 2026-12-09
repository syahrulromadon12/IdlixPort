// Optional browser acceptance using Node's built-in CDP WebSocket, no npm runtime.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, mkdir, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const [base, viewport = 'desktop', artifacts = join(tmpdir(), 'idlixport-browser-artifacts')] = process.argv.slice(2);
const chromeBin = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profile = await mkdtemp(join(tmpdir(), 'idlixport-browser-'));
await mkdir(artifacts, { recursive: true });
const downloadDir = join(profile, 'downloads'); await mkdir(downloadDir);
const chrome = spawn(chromeBin, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
let chromeErrors = ''; chrome.stderr.on('data', (data) => { chromeErrors = (chromeErrors + data.toString()).slice(-3000); });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, message, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { try { const result = await check(); if (result) return result; } catch (error) { if (error.message.includes("SyntaxError")) throw error; } await sleep(500); }
  try { console.error('Browser diagnostic', await evaluate(`JSON.stringify({connection:document.querySelector('#connection')?.textContent,cards:[...document.querySelectorAll('#jobs .job')].map(e=>({id:e.dataset.jobId,state:e.className}))})`)); } catch {}
  throw new Error(message);
}
let socket;
const pending = new Map(), handlers = new Map(), runtimeErrors = [], interceptionErrors = [];
let nextId = 1;
async function command(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 15000);
    pending.set(id, { resolve: (result) => { clearTimeout(timer); resolve(result); }, reject: (error) => { clearTimeout(timer); reject(error); } });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const value = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
  if (value.exceptionDetails) throw new Error(value.exceptionDetails.exception?.description || value.exceptionDetails.text);
  return value.result.value;
}
async function click(selector) {
  const point = await evaluate(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('missing element: '+${JSON.stringify(selector)});for(let p=e.parentElement;p;p=p.parentElement)if(p.tagName==='DETAILS'&&e!==p.querySelector(':scope > summary'))p.open=true;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();if(!r.width||!r.height)throw Error('hidden element: '+${JSON.stringify(selector)});return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  await command('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
  await command('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
}
try {
  const port = await until(async () => Number((await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]), `Chrome failed to start: ${chromeErrors}`);
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  socket.addEventListener('message', (event) => {
    const data = JSON.parse(event.data);
    if (data.id) {
      const callback = pending.get(data.id); pending.delete(data.id);
      if (callback) data.error ? callback.reject(new Error(data.error.message)) : callback.resolve(data.result);
    } else if (handlers.has(data.method)) handlers.get(data.method)(data.params);
  });
  handlers.set('Runtime.exceptionThrown', (data) => runtimeErrors.push(data.exceptionDetails.text));
  await command('Runtime.enable'); await command('Page.enable'); await command('Network.enable');
  const width = viewport === 'mobile' ? 390 : 1440, height = viewport === 'mobile' ? 844 : 1000;
  await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: viewport === 'mobile' });
  await command('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Jakarta' });
  await command('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDir });
  await command('Page.navigate', { url: base });
  await until(() => evaluate(`document.querySelector('#connection')?.classList.contains('online')`), 'UI did not connect');
  assert.equal(await evaluate(`document.querySelector('#inspect-button').disabled`), true);

  const caption=process.argv[5];
  const source='http://source.example/master.m3u8';
  async function setValue(selector,value) {
    await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event(e.tagName==='TEXTAREA'?'input':'change',{bubbles:true}));})()`);
  }
  await setValue('#source-url', `${source}\n${source}\n${source}?second`);
  assert.equal(await evaluate(`document.querySelectorAll('#source-list li').length`), 2);
  await click('#source-list li:last-child button');
  assert.equal(await evaluate(`document.querySelector('#source-url').value`), source);
  assert.equal(await evaluate(`document.activeElement.id`), 'source-url');
  async function key(name, code) {
    for (const type of ['keyDown','keyUp']) await command('Input.dispatchKeyEvent', {type,key:name,code:name,windowsVirtualKeyCode:code,nativeVirtualKeyCode:code,...(name==='Enter' && type==='keyDown' ? {text:'\r',unmodifiedText:'\r'} : {})});
  }
  await setValue('#source-url', `${source}\n${source}?second`);
  await evaluate(`document.querySelector('#source-url').focus()`);
  await key('Tab', 9);
  assert.equal(await evaluate(`document.activeElement.getAttribute('aria-label')`), 'Hapus tautan 1');
  assert.equal(await evaluate(`(()=>{const focused=document.activeElement;updateSourceList();return document.activeElement===focused})()`), true);
  await key('Tab', 9);await key('Tab', 9);
  assert.equal(await evaluate(`document.activeElement.id`), 'inspect-button');
  await key('Enter', 13);
  assert.equal(await evaluate(`document.activeElement.id`), 'batch-title');
  await evaluate(`document.querySelector('#batch-panel .advanced summary').focus()`);
  await key('Enter', 13);
  assert.equal(await evaluate(`document.querySelector('#batch-panel .advanced').open`), true);
  await key('Enter', 13);
  assert.equal(await evaluate(`document.querySelector('#batch-panel .advanced').open`), false);
  await setValue('#source-url', Array.from({length:21}, (_,i)=>`${source}?item=${i}`).join('\n'));
  assert.equal(await evaluate(`document.querySelector('#inspect-button').disabled`), true);
  await setValue('#source-url', 'bukan-tautan');
  await click('#inspect-button');
  assert.equal(await evaluate(`document.querySelector('#source-url').validity.customError`), true);
  await setValue('#source-url', '');
  assert.equal(await evaluate(`document.querySelector('#source-url').validity.customError`), false);
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.rail')).display==='none'`), false);
  await evaluate(`renderSeries({id:'synthetic-series',metadata:{title:'Synthetic series fixture',series_url:'http://source.example/series/fixture',episodes:[{season:1,episode:1},{season:1,episode:2}]}})`);
  await click('#series-episodes label:first-of-type input');
  assert.equal(await evaluate(`document.querySelector('#inspect-episode').textContent`), 'Lanjutkan dengan 1 episode');
  await click('#series-episodes label:last-of-type input');
  await click('#inspect-episode');
  assert.equal(await evaluate(`document.querySelector('#batch-panel').hidden`), false);
  assert.equal(await evaluate(`state.preparedUrls.length`), 2);
  for (const checkWidth of [320, 768, 1024]) {
    await command('Emulation.setDeviceMetricsOverride', {width:checkWidth,height,deviceScaleFactor:1,mobile:viewport==='mobile'});
    assert.equal(await evaluate(`document.documentElement.scrollWidth<=innerWidth`), true);
    assert.equal(await evaluate(`document.querySelector('#batch-submit').getBoundingClientRect().height>=44`), true);
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('.rail')).display==='none'`), false);
  }
  await command('Emulation.setDeviceMetricsOverride', {width,height,deviceScaleFactor:1,mobile:viewport==='mobile'});
  await setValue('#source-url', '');
  assert.equal(await evaluate(`document.querySelector('#batch-panel').hidden`), true);
  async function freshInspection() {
    await click('[data-view="add"]');
    const previous=await evaluate(`state.current`);
    await click('#refresh-button');
    await until(()=>evaluate(`state.current!==${JSON.stringify(previous)} && !document.querySelector('#selection').hidden`),'Fresh inspection missing');
  }
  await click('#source-url');await command('Input.insertText',{text:source});await click('#inspect-button');
  await until(()=>evaluate(`!document.querySelector('#selection').hidden`),'Subtitle inspection missing');
  assert.equal(await evaluate(`document.querySelector('#subtitle').value`),'embed');
  assert.equal(await evaluate(`document.querySelector('#subtitle-language').value`),'id');
  await setValue('#subtitle','separate');await setValue('#subtitle-language','en');
  await click('#download-button');
  await until(async()=> (await (await fetch(`${base}/api/history`)).json()).jobs.some(job=>job.state==='completed'),'Separate subtitle download failed');
  await click('[data-view="history"]');
  await until(()=>evaluate(`!!document.querySelector('#history-jobs .job.completed .copy-link')`),'Completed history missing');
  const separateId=await evaluate(`document.querySelector('#history-jobs .job.completed').dataset.jobId`);
  const separate=await (await fetch(`${base}/api/jobs/${separateId}`)).json();
  assert.equal(separate.subtitle_status.language,'en');assert.equal(separate.files.length,2);
  assert.ok(separate.files.some(file=>file.name==='media.en.srt'));
  // Failed subtitle keeps the video, and explicit continue needs no new transfer.
  await rm(caption,{force:true});await freshInspection();await click('#download-button');
  await until(()=>evaluate(`!!document.querySelector('#jobs .partial .continue-video')`),'Partial recovery actions missing');
  const partialId=await evaluate(`document.querySelector('#jobs .partial').dataset.jobId`);
  await click(`#jobs [data-job-id="${partialId}"] .continue-video`);
  await until(async()=> (await (await fetch(`${base}/api/jobs/${partialId}`)).json()).state==='completed','Continue without subtitle failed');
  // Retry subtitles against a fresh source session, retaining the old video.
  await freshInspection();await click('#download-button');
  await until(()=>evaluate(`!!document.querySelector('#jobs .partial .retry-job')`),'Subtitle retry missing');
  const failedId=await evaluate(`document.querySelector('#jobs .partial').dataset.jobId`);
  await writeFile(caption,"1\n00:00:00,000 --> 00:00:00,800\nSynthetic subtitle\n\n");
  await click(`#jobs [data-job-id="${failedId}"] .retry-job`);
  await until(async()=> (await (await fetch(`${base}/api/history?limit=50`)).json()).jobs.some(job=>job.retry_of===failedId&&job.state==='completed'&&job.subtitle_status?.mode==='embed'),'Subtitle retry did not embed');
  // Batch has independent outcomes; missing Indonesian never substitutes English.
  await click('[data-view="add"]');
  await setValue('#source-url',source+"?batch-one\nhttp://source.example/missing.m3u8\n"+source+'?no-sub');
  assert.equal(await evaluate(`document.querySelector('#selection').hidden`), true);
  assert.equal(await evaluate(`document.querySelectorAll('#source-list li').length`), 3);
  await click('#inspect-button');
  assert.equal(await evaluate(`document.querySelector('#batch-submit').textContent`), 'Unduh 3 film');
  await evaluate(`refresh()`);
  assert.equal(await evaluate(`document.querySelector('#selection').hidden`), true);
  assert.equal(await evaluate(`document.querySelector('#batch-panel').hidden`), false);
  await click('#batch-submit');
  await until(()=>evaluate(`!!document.querySelector('.batch-summary')`),'Batch summary missing');
  const batchId=await evaluate(`document.querySelector('.batch-summary').dataset.batchId`);
  await until(()=>evaluate(`document.querySelector('[data-batch-id="${batchId}"]').textContent.includes('2 selesai') && document.querySelector('[data-batch-id="${batchId}"]').textContent.includes('1 gagal')`),'Independent batch outcomes missing',30000);
  await click('[data-view="history"]');
  await until(()=>evaluate(`!!document.querySelector('#history-jobs [data-batch-id="${batchId}"]')`),'Batch history missing');
  await click(`#history-jobs [data-batch-id="${batchId}"] .batch-detail`);
  await until(()=>evaluate(`document.querySelectorAll('#history-jobs [data-batch-id="${batchId}"] .batch-children .job').length===3`),'Batch child detail missing');
  await click(`#history-jobs [data-batch-id="${batchId}"] .batch-children .failed .retry-job`);
  await sleep(500);
  const retried=await (await fetch(`${base}/api/batches/${batchId}`)).json();
  const retryId=retried.jobs[1].id;assert.equal(retried.jobs[1].attempt,2);
  await until(async()=> (await (await fetch(`${base}/api/jobs/${retryId}`)).json()).state==='failed','Per-film retry failed to terminate');
  await click('[data-view="add"]');
  await setValue('#source-url',source+"?cancel-one\n"+source+'?cancel-two');
  await click('#inspect-button');await setValue('#batch-subtitle','off');

  await click('#batch-submit');
  const cancelId=await until(()=>evaluate(`[...document.querySelectorAll('#jobs .cancel-batch')].find(e=>!e.hidden&&e.closest('.batch-summary').dataset.batchId!==${JSON.stringify(batchId)})?.closest('.batch-summary').dataset.batchId`),'Batch cancel missing');
  await click(`#jobs [data-batch-id="${cancelId}"] .cancel-batch`);
  await until(async()=> (await (await fetch(`${base}/api/batches/${cancelId}`)).json()).counts.cancelled===2,'Batch cancellation failed');
  await command('Page.reload',{ignoreCache:true});
  await until(()=>evaluate(`state.ready`),'Reload missing');
  await click('[data-view="history"]');
  await until(()=>evaluate(`document.querySelectorAll('#history-jobs .batch-summary').length===2`),'Batch did not survive reload');
  await click('[data-view="add"]');
  await setValue('#source-url',source+"?preview-one\n"+source+'?preview-two');
  await click('#inspect-button');
  assert.equal(await evaluate(`document.documentElement.scrollWidth<=innerWidth`),true);
  const y=await evaluate(`Math.floor(window.scrollY+document.querySelector('#batch-panel').getBoundingClientRect().top)`);
  const layout=await command('Page.getLayoutMetrics');
  const screenshot=await command('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y,width:layout.cssContentSize.width,height:Math.min(1600,layout.cssContentSize.height-y),scale:1}});
  await writeFile(join(artifacts,`batch-${viewport}.png`),Buffer.from(screenshot.data,'base64'));
  assert.deepEqual(runtimeErrors,[]);
  console.log(JSON.stringify({viewport,p5_flow:'passed',unified_input:'passed',episode_selection:'passed',limits:'passed',responsive:'passed',default_id:'passed',separate:'passed',partial_continue:'passed',subtitle_retry:'passed',batch:'passed',batch_cancel:'passed',reload:'passed'}));
} finally {
  try { if (socket?.readyState === WebSocket.OPEN) await command('Browser.close'); } catch { /* Browser may close before acknowledgement. */ }
  socket?.close();
  if (chrome.exitCode === null) chrome.kill('SIGTERM');
  await sleep(300); await rm(profile, { recursive: true, force: true });
}
