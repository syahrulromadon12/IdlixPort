import assert from 'node:assert/strict';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { browserArtifacts, sleep, startBrowser } from './chrome-session.mjs';

const [base, viewport = 'desktop', artifacts = browserArtifacts, caption] = process.argv.slice(2);
const { command, evaluate, click, until, close, deviceMetrics, runtimeErrors } = await startBrowser({
  viewport,
  artifacts,
});

try {
  await command('Page.navigate', { url: base });
  await until(() => evaluate(`document.querySelector('#connection')?.classList.contains('online')`), 'UI did not connect');
  await until(() => evaluate(`document.querySelector('#guide-welcome').open`), 'Welcome missing');
  await click('#guide-welcome [value="skip"]');
  await until(() => evaluate(`!document.querySelector('#guide-welcome').open && document.activeElement.id === 'guide-open'`), 'Welcome did not close');
  assert.equal(await evaluate(`document.querySelector('#inspect-button').disabled`), true);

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
    await command('Emulation.setDeviceMetricsOverride', { ...deviceMetrics, width: checkWidth });
    assert.equal(await evaluate(`document.documentElement.scrollWidth<=innerWidth`), true);
    assert.equal(await evaluate(`document.querySelector('#batch-submit').getBoundingClientRect().height>=44`), true);
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('.rail')).display==='none'`), false);
  }
  await command('Emulation.setDeviceMetricsOverride', deviceMetrics);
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
  await close();
}
