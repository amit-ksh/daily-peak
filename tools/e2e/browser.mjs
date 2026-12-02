// A very small Chrome DevTools driver, so the E2E suite needs no extra dependency.
// Always a throwaway profile, never the user's own.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export async function until(check, what, limit = 12_000) {
  const end = Date.now() + limit;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(120);
  }
}

// Effects the game sends to Reddit are recorded, since there is no Reddit to receive them.
const RECORD = `globalThis.__effects = [];
addEventListener('message', (event) => {
  const data = event.data;
  if (data && data.type !== 'devvit-message') globalThis.__effects.push(JSON.stringify(data));
});`;

export async function launch() {
  const profile = mkdtempSync(join(tmpdir(), 'game-e2e-'));
  const chrome = spawn(
    CHROME,
    [
      '--headless=new',
      `--user-data-dir=${profile}`,
      '--remote-debugging-port=0',
      '--remote-debugging-address=127.0.0.1',
      '--no-first-run',
      '--no-default-browser-check',
      '--mute-audio',
      '--enable-unsafe-swiftshader',
      '--use-angle=swiftshader',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      'about:blank',
    ],
    { stdio: 'ignore' }
  );
  const address = await until(() => {
    try {
      const [port, path] = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').trim().split('\n');
      return path ? `ws://127.0.0.1:${port}${path}` : null;
    } catch {
      return null;
    }
  }, 'Chrome');

  const socket = new WebSocket(address);
  await new Promise((done) => socket.addEventListener('open', done, { once: true }));
  let nextId = 0;
  const waiting = new Map();
  const listeners = new Map();
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    } else {
      listeners.get(message.sessionId)?.(message);
    }
  });
  const send = (method, params = {}, sessionId = undefined) =>
    new Promise((done, fail) => {
      const id = ++nextId;
      const timer = setTimeout(() => {
        waiting.delete(id);
        fail(new Error(`${method} timed out`));
      }, 45_000);
      waiting.set(id, (message) => {
        clearTimeout(timer);
        if (message.error) fail(new Error(`${method}: ${message.error.message}`));
        else done(message.result);
      });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });

  async function page({ width = 390, height = 780, calm = false, touch = width < 760, block = [] } = {}) {
    // A fresh browser context each time: no shared storage between players.
    const { browserContextId } = await send('Target.createBrowserContext');
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const on = (method, params) => send(method, params, sessionId);

    const problems = [];
    const extra = new Set();
    listeners.set(sessionId, ({ method, params }) => {
      for (const fn of extra) fn(method, params);
      if (method === 'Runtime.exceptionThrown') {
        const { exceptionDetails: e } = params;
        problems.push(`exception: ${e.exception?.description ?? e.text}`);
      } else if (method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(params.type)) {
        problems.push(`${params.type}: ${params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 300)}`);
      }
    });
    await on('Page.enable');
    await on('Runtime.enable');
    await on('Network.enable');
    if (block.length) await on('Network.setBlockedURLs', { urls: block });
    await on('Page.addScriptToEvaluateOnNewDocument', { source: RECORD });
    if (calm) {
      await on('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
      });
    }

    const tab = {
      problems,
      on,
      /** Wait for one CDP event on this tab, e.g. Emulation.virtualTimeBudgetExpired. */
      once(event, limit = 45_000) {
        return new Promise((done, fail) => {
          const timer = setTimeout(() => {
            extra.delete(fn);
            fail(new Error(`${event} timed out`));
          }, limit);
          const fn = (method, params) => {
            if (method !== event) return;
            clearTimeout(timer);
            extra.delete(fn);
            done(params);
          };
          extra.add(fn);
        });
      },
      async size(w, h, withTouch = w < 760) {
        await on('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: withTouch ? 2 : 1, mobile: withTouch });
        await on('Emulation.setTouchEmulationEnabled', { enabled: withTouch, maxTouchPoints: withTouch ? 5 : 1 });
        tab.touch = withTouch;
      },
      async open(url) {
        await on('Page.navigate', { url });
        await sleep(250);
      },
      async js(expression) {
        const { result, exceptionDetails } = await on('Runtime.evaluate', {
          expression,
          awaitPromise: true,
          returnByValue: true,
        });
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value;
      },
      text: (selector) => tab.js(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`),
      waitText: (selector, pattern, limit) =>
        until(async () => pattern.test(await tab.text(selector)), `${selector} to match ${pattern}`, limit),
      async click(label) {
        // Cards rise in with a short animation; tap where the button ends up, not where it is mid-flight.
        await tab.js(`Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})))`);
        const found = await until(
          () =>
            tab.js(`(() => {
              const open = document.querySelector('dialog[open]');
              const button = [...(open ?? document).querySelectorAll('button')].find(
                (b) => b.getClientRects().length && !b.disabled && b.textContent.trim().startsWith(${JSON.stringify(label)})
              );
              if (!button) return null;
              const r = button.getBoundingClientRect();
              button.scrollIntoView({ block: 'nearest' });
              const now = button.getBoundingClientRect();
              return { x: now.x + now.width / 2, y: now.y + now.height / 2 };
            })()`),
          `button "${label}"`
        );
        await tab.tap(found.x, found.y);
      },
      async tap(x, y) {
        if (tab.touch) {
          await on('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
          await sleep(60);
          await on('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        } else {
          await on('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
          await on('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
          await sleep(60);
          await on('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
        }
        await sleep(350);
      },
      async key(key) {
        const code = { Enter: 13, Escape: 27, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }[key];
        await on('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: code });
        await on('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: code });
      },
      async shot(path) {
        await send('Target.activateTarget', { targetId });
        const { data } = await on('Page.captureScreenshot', { format: 'png' });
        writeFileSync(path, Buffer.from(data, 'base64'));
      },
      async close() {
        listeners.delete(sessionId);
        await send('Target.disposeBrowserContext', { browserContextId });
      },
    };
    await tab.size(width, height, touch);
    return tab;
  }

  return {
    page,
    async close() {
      await send('Browser.close').catch(() => undefined);
      socket.close();
      await sleep(700);
      try {
        rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
      } catch {
        // Windows can hold the profile a moment longer. It is in the temp folder.
      }
    },
  };
}

/**
 * Visible text must pass WCAG AA, fit its box, and buttons must be finger sized.
 * Runs inside the page.
 */
export const LAYOUT_CHECK = `(() => {
  const issues = [];
  const scope = document.querySelector('dialog[open]') ?? document.body;
  const parse = (value) => (value.match(/[\\d.]+/g) ?? []).map(Number);
  const light = ([r, g, b]) => [r, g, b]
    .map((v) => v / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const behind = (node) => {
    for (let n = node; n; n = n.parentElement) {
      const c = parse(getComputedStyle(n).backgroundColor);
      if (c.length === 3 || c[3] >= 0.99) return c;
    }
    return [39, 174, 96];
  };
  if (document.documentElement.scrollWidth > innerWidth) issues.push('page scrolls sideways');
  for (const node of scope.querySelectorAll('*')) {
    if (!node.getClientRects().length || node.closest('[hidden]')) continue;
    const ownText = [...node.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
    const label = node.textContent.trim().slice(0, 36);
    if (node.tagName === 'BUTTON') {
      const r = node.getBoundingClientRect();
      if (r.width < 43.5 || r.height < 43.5) issues.push('small button: ' + label);
      if (node.scrollWidth > node.clientWidth + 2) issues.push('clipped button: ' + label);
      if (scope === document.body && (r.left < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1)) {
        issues.push('button off screen: ' + label);
      }
    }
    if (!ownText || node.closest('button:disabled') || ['SCRIPT', 'STYLE', 'TITLE'].includes(node.tagName)) continue;
    const style = getComputedStyle(node);
    const [a, b] = [light(parse(style.color)), light(behind(node))];
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const size = parseFloat(style.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
    if (ratio < (large ? 3 : 4.5)) issues.push('contrast ' + ratio.toFixed(2) + ': ' + label);
  }
  return issues;
})()`;
