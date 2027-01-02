import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { browserArtifacts, startBrowser } from './chrome-session.mjs';

const [base, viewport] = process.argv.slice(2);
const { command, evaluate, click, until, close, runtimeErrors } = await startBrowser({
  viewport,
  artifacts: browserArtifacts,
});

try {
  await command('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
  });
  await command('Page.navigate', { url: base });
  await until(() => evaluate(`document.querySelector('#guide-welcome').open`), 'Welcome missing');
  await click('#guide-welcome [value="start"]');
  await until(() => evaluate(`document.querySelector('#source-url').classList.contains('guide-target')`), 'Source spotlight missing');
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  assert.equal(await evaluate(`document.activeElement.id`), 'guide-title');
  const spotlightReady = await evaluate(`(() => {
    const target = document.querySelector('#source-url');
    const bounds = target.getBoundingClientRect();
    const spotlight = document.querySelector('#guide-spotlight');
    const cutout = spotlight.getBoundingClientRect();
    return !spotlight.hidden && spotlight.classList.contains('has-target')
      && cutout.left <= bounds.left && cutout.right >= bounds.right
      && document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2) === target;
  })()`);
  assert.equal(spotlightReady, true);
  const screenshot = await command('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(browserArtifacts, `onboarding-${viewport}.png`), Buffer.from(screenshot.data, 'base64'));

  const motionStarted = await evaluate(`(() => {
    document.querySelector('#guide-next').click();
    return ['#guide-card', '#guide-spotlight'].every(selector =>
      document.querySelector(selector).getAnimations().length > 0);
  })()`);
  assert.equal(motionStarted, true);
  for (let step = 1; step < 5; step++) {
    await evaluate(`Promise.all(document.querySelector('#guide-card').getAnimations().map(animation => animation.finished))`);
    await click('#guide-next');
  }
  await until(
    () => evaluate(`fetch('/api/onboarding').then(response => response.json()).then(data => data.status === 'completed')`),
    'Completion not persisted',
  );
  assert.equal(await evaluate(`libraryState.view`), 'history');
  assert.equal(await evaluate(`document.querySelector('#guide-spotlight').hidden`), true);
  await command('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  await click('#guide-open');
  assert.equal(await evaluate(`document.querySelector('#guide-card').hidden`), false);
  assert.equal(await evaluate(`document.querySelector('#guide-card').getAnimations().length`), 0);
  await click('#guide-skip');
  await command('Page.reload', { ignoreCache: true });
  await until(() => evaluate(`state.ready && guide.initialized`), 'Guide did not initialize after reload');
  assert.equal(await evaluate(`document.querySelector('#guide-welcome').open`), false);
  assert.deepEqual(runtimeErrors, []);
} finally {
  await close();
}
