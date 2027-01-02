import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { browserArtifacts, sleep, startBrowser } from './chrome-session.mjs';

const [base, viewport = 'desktop', artifacts = browserArtifacts, cookieControl] = process.argv.slice(2);
const { command, evaluate, click, until, close, runtimeErrors } = await startBrowser({
  viewport,
  artifacts,
  diagnostics: `JSON.stringify({
    connection: document.querySelector('#connection')?.textContent,
    session: document.querySelector('#session-status')?.textContent,
    badge: document.querySelector('#session-badge')?.textContent,
    retryDisabled: document.querySelector('#session-retry')?.disabled,
    cards: [...document.querySelectorAll('#jobs .job')].map((job) => ({
      id: job.dataset.jobId,
      state: job.className,
    })),
  })`,
});

try {
  await command('Page.navigate', { url: base });
  await until(() => evaluate(`document.querySelector('#connection')?.classList.contains('online')`), 'UI did not connect');
  await until(() => evaluate(`document.querySelector('#guide-welcome').open`), 'Welcome missing');
  await click('#guide-welcome [value="skip"]');
  await until(() => evaluate(`!document.querySelector('#guide-welcome').open && document.activeElement.id === 'guide-open'`), 'Welcome did not close');

  assert.ok(cookieControl, 'Synthetic cookie control required');
  await until(() => evaluate(`document.querySelector('#session-profile').options.length > 0`), 'Profiles missing');
  assert.equal(await evaluate(`document.querySelector('#browser-session-panel').nextElementSibling.id`), 'inspect-form');
  assert.equal(await evaluate(`document.querySelector('#browser-session-panel').open`), false);
  assert.equal(await evaluate(`document.querySelector('#session-badge').textContent`), 'Tanpa akun');
  assert.ok(await evaluate(`document.querySelector('#inspect-form').getBoundingClientRect().top - document.querySelector('#browser-session-panel').getBoundingClientRect().bottom >= 16`));
  await evaluate(`document.querySelector('#browser-session-panel > summary').focus()`);
  await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r',unmodifiedText:'\r'});
  await command('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  assert.equal(await evaluate(`document.querySelector('#browser-session-panel').open`), true);
  assert.equal(await evaluate(`document.querySelector('#session-consent').checked`), false);
  await until(() => evaluate(`!document.querySelector('#session-connect').disabled`),'Connect unavailable');
  await click('#session-consent');
  await click('#session-connect');
  assert.equal(await evaluate(`document.activeElement.id`), 'source-url');
  await click('#source-url');
  await command('Input.insertText',{text:'https://z3.idlixku.com/movie/fixture'});
  assert.equal(await evaluate(`document.querySelector('#session-connect').disabled`), false);
  assert.equal(await evaluate(`document.querySelector('#session-status').textContent.includes('Tempel tautan')`), false);
  await click('#session-consent');
  await click('#session-connect');
  assert.equal(await evaluate(`document.activeElement.id`), 'session-consent');
  assert.equal(await evaluate(`sessionState.state`), 'disconnected');
  assert.match(await evaluate(`document.querySelector('#session-status').textContent`), /Centang izin/);
  await click('#inspect-button');
  await until(() => evaluate(`!!document.querySelector('.choice strong')`),'Guest inspection missing');
  assert.equal(await evaluate(`[...document.querySelectorAll('.choice strong')].some(e=>e.textContent==='1080p')`),false);
  const blockedGuest = await evaluate(`(() => {
    const completed = state.inspection;
    renderInspection({...completed, state:'failed', used_browser_session:false, error:{code:'VERIFICATION_REQUIRED'}});
    const warning = document.querySelector('#notice');
    const message = warning.textContent;
    const selectionHidden = document.querySelector('#selection').hidden;
    renderInspection(completed);
    return {message, selectionHidden, warningCleared: warning.hidden};
  })()`);
  assert.match(blockedGuest.message, /Unduhan tanpa akun untuk tautan yang memerlukan verifikasi IDLIX masih dalam pengembangan/);
  assert.match(blockedGuest.message, /Jika sudah login di browser, buka Akun IDLIX/);
  assert.equal(blockedGuest.selectionHidden, true);
  assert.equal(blockedGuest.warningCleared, true);
  await click('#session-consent');
  await click('#session-connect');
  await until(() => evaluate(`document.querySelector('#session-badge').textContent==='Menunggu login'`),'Waiting login missing');
  assert.equal(await evaluate(`document.body.textContent.includes('Sudah login')`),false);
  assert.equal(await evaluate(`document.querySelector('#session-manual').hidden`),false);
  assert.equal(await evaluate(`document.querySelector('#session-login-link').href`),'https://z3.idlixku.com/');
  // Simulate Safari/browser persisting updated cookies; production has no control endpoint.
  await writeFile(cookieControl,'member');
  await evaluate(`window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'))`);
  await until(() => evaluate(`document.querySelector('#session-badge').textContent==='Terhubung'`),'Account not verified');
  await until(() => evaluate(`[...document.querySelectorAll('.choice strong')].some(e=>e.textContent==='1080p')`),'Choices not refreshed automatically');
  // Successful reinspection clears its old error, but preserves unrelated errors.
  assert.equal(await evaluate(`(()=>{const completed=state.inspection;renderInspection({...completed,state:'failed',error:{message:'Old inspection error',action:'Retry'}});renderInspection(completed);return document.querySelector('#notice').hidden;})()`),true);
  assert.equal(await evaluate(`(()=>{notice('Unrelated download error');renderInspection(state.inspection);const text=document.querySelector('#notice').textContent;notice();return text;})()`),'Unrelated download error');
  assert.equal(await evaluate(`JSON.stringify(localStorage).includes('SYNTHETIC_COOKIE_SECRET')`),false);
  assert.equal(await evaluate(`document.querySelector('#session-badge').textContent`),'Terhubung');
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`),true);
  await click('#download-button');
  await until(() => evaluate(`!!document.querySelector('#jobs .job.running')`),'Auth download not started');
  const authJob=await evaluate(`document.querySelector('#jobs .job.running').dataset.jobId`);
  await click('[data-view="add"]');
  await click('#session-disconnect');
  await until(async () => (await (await fetch(`${base}/api/jobs/${authJob}`)).json()).state==='cancelled','Disconnect did not stop auth job');
  await until(()=>evaluate(`document.querySelector('#session-disconnect').hidden`),'Disconnect did not finish');
  assert.equal(await evaluate(`document.querySelector('#session-consent').checked`),false);
  // A wrong-profile guest must not be labelled connected. Retry retains active consent.
  await writeFile(cookieControl,'permission');
  await click('#session-consent'); await click('#session-connect');
  await until(() => evaluate(`!document.querySelector('#session-retry').hidden`),'Permission recovery missing');
  await writeFile(cookieControl,'verification');
  await click('#session-retry');
  await until(() => evaluate(`sessionState?.error?.code==='VERIFICATION_REQUIRED' && document.querySelector('#session-status').textContent.includes(sessionState.error.message)`),'Verification state missing');
  assert.equal(await evaluate(`document.querySelector('#session-badge').textContent`),'Akun dikenali');
  await writeFile(cookieControl,'member'); await click('#session-retry');
  await until(() => evaluate(`document.querySelector('#session-badge').textContent==='Terhubung'`),'Retry did not reconnect');
  await click('[data-view="history"]');
  await until(() => evaluate(`!!document.querySelector('#history-jobs .reinspect-job')`),'Stale session recovery missing');
  await click('#history-jobs .reinspect-job');
  await until(() => evaluate(`[...document.querySelectorAll('.choice strong')].some(e=>e.textContent==='1080p') && !document.querySelector('#selection').hidden`),'History source reinspection failed');
  await evaluate(`window.scrollTo(0,0)`); await sleep(100);
  const layout=await command('Page.getLayoutMetrics');
  const screenshot=await command('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width:layout.cssContentSize.width,height:layout.cssContentSize.height,scale:1}});
  await writeFile(join(artifacts,`session-${viewport}.png`),Buffer.from(screenshot.data,'base64'));
  await command('Page.reload',{ignoreCache:true});
  await until(() => evaluate(`document.querySelector('#session-badge').textContent==='Terhubung'`),'Tab refresh lost active backend session');
  await click('#browser-session-panel > summary');
  await click('#session-disconnect');
  await until(() => evaluate(`document.querySelector('#session-disconnect').hidden`),'Final disconnect failed');
  assert.deepEqual(runtimeErrors,[]);
  console.log(JSON.stringify({viewport,session_flow:'passed',consent:'passed',automatic_reinspection:'passed',disconnect:'passed',verification:'passed',retry:'passed',tab_reload:'passed'}));
} finally {
  await close();
}
