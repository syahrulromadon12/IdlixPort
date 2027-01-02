import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const browserArtifacts = join(tmpdir(), 'idlixport-browser-artifacts');
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const defaultDiagnostics = `JSON.stringify({
  connection: document.querySelector('#connection')?.textContent,
  cards: [...document.querySelectorAll('#jobs .job')].map((job) => ({
    id: job.dataset.jobId,
    state: job.className,
  })),
})`;

export async function startBrowser({ viewport, artifacts, diagnostics = defaultDiagnostics }) {
  const executable = process.env.CHROME_BIN
    || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  await mkdir(artifacts, { recursive: true });
  const profile = await mkdtemp(join(tmpdir(), 'idlixport-browser-'));
  const downloadDir = join(profile, 'downloads');
  const pending = new Map();
  const handlers = new Map();
  const runtimeErrors = [];
  let nextId = 1;
  let chrome;
  let socket;
  let chromeErrors = '';

  function command(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 15000);
      pending.set(id, {
        resolve(result) {
          clearTimeout(timer);
          resolve(result);
        },
        reject(error) {
          clearTimeout(timer);
          reject(error);
        },
      });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async function evaluate(expression) {
    const { exceptionDetails, result } = await command('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
    });
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    }
    return result.value;
  }

  async function until(check, message, timeout = 20000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      try {
        const result = await check();
        if (result) return result;
      } catch (error) {
        if (error.message.includes('SyntaxError')) throw error;
      }
      await sleep(500);
    }
    if (socket?.readyState === WebSocket.OPEN) {
      try {
        console.error('Browser diagnostic', await evaluate(diagnostics));
      } catch {}
    }
    throw new Error(message);
  }

  async function click(selector) {
    const target = JSON.stringify(selector);
    const point = await evaluate(`(() => {
      const element = document.querySelector(${target});
      if (!element) throw Error('missing element: ' + ${target});
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        if (parent.tagName === 'DETAILS' && element !== parent.querySelector(':scope > summary')) {
          parent.open = true;
        }
      }
      element.scrollIntoView({ block: 'center' });
      const { x, y, width, height } = element.getBoundingClientRect();
      if (!width || !height) throw Error('hidden element: ' + ${target});
      return { x: x + width / 2, y: y + height / 2 };
    })()`);
    for (const type of ['mousePressed', 'mouseReleased']) {
      await command('Input.dispatchMouseEvent', {
        type,
        button: 'left',
        clickCount: 1,
        ...point,
      });
    }
  }

  async function close() {
    if (socket?.readyState === WebSocket.OPEN) {
      try {
        await command('Browser.close');
      } catch {
        // Chrome may close before acknowledging the command.
      }
    }
    socket?.close();
    if (chrome?.exitCode === null) chrome.kill('SIGTERM');
    await sleep(300);
    await rm(profile, { recursive: true, force: true });
  }

  try {
    await mkdir(downloadDir);
    chrome = spawn(executable, [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-component-update',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    let spawnError;
    chrome.on('error', (error) => { spawnError = error; });
    chrome.stderr.on('data', (data) => {
      chromeErrors = (chromeErrors + data.toString()).slice(-3000);
    });
    let port;
    try {
      port = await until(async () => {
        const contents = await readFile(join(profile, 'DevToolsActivePort'), 'utf8');
        return Number(contents.split('\n')[0]);
      }, 'Chrome failed to start');
    } catch (error) {
      throw new Error([error.message, spawnError?.message, chromeErrors].filter(Boolean).join('\n'));
    }
    const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, {
      method: 'PUT',
    })).json();
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data);
      if (message.id) {
        const response = pending.get(message.id);
        pending.delete(message.id);
        if (!response) return;
        if (message.error) response.reject(new Error(message.error.message));
        else response.resolve(message.result);
      } else {
        handlers.get(message.method)?.(message.params);
      }
    });

    handlers.set('Runtime.exceptionThrown', ({ exceptionDetails }) => {
      runtimeErrors.push(exceptionDetails.text);
    });
    await command('Runtime.enable');
    await command('Page.enable');
    await command('Network.enable');
    const mobile = viewport === 'mobile';
    const deviceMetrics = {
      width: mobile ? 390 : 1440,
      height: mobile ? 844 : 1000,
      deviceScaleFactor: 1,
      mobile,
    };
    await command('Emulation.setDeviceMetricsOverride', deviceMetrics);
    await command('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Jakarta' });
    await command('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDir });
    return {
      command,
      evaluate,
      click,
      until,
      close,
      downloadDir,
      deviceMetrics,
      runtimeErrors,
      on(method, handler) {
        handlers.set(method, handler);
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
