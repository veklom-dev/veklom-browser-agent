// Live-Site CDP Benchmark wired directly to runBrowserBatch
// Runs 5 standardized real-world web tasks against live public websites using
// headless Chrome/Edge over raw CDP (no Puppeteer/Playwright, no mocks).
// Verifies actual post-action DOM state on every task.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runBrowserBatch } from '../src/batch-runner.mjs';
import { QuadrantMapCache } from '../src/quadrant-map.mjs';

const CANDIDATE_BROWSERS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

function findBrowser() {
  for (const bin of CANDIDATE_BROWSERS) {
    if (fs.existsSync(bin)) return bin;
  }
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function createCdpClient(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let nextId = 1;
  const pending = new Map();

  const openPromise = new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve(), { once: true });
    ws.addEventListener('error', (err) => reject(err.error || new Error('CDP_WS_ERROR')), { once: true });
  });

  ws.addEventListener('message', (event) => {
    let msg;
    try {
      msg = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject, timer } = pending.get(msg.id);
      clearTimeout(timer);
      pending.delete(msg.id);
      if (msg.error) {
        reject(new Error(`CDP error ${msg.error.code}: ${msg.error.message}`));
      } else {
        resolve(msg.result);
      }
    }
  });

  async function send(method, params = {}, timeoutMs = 15_000) {
    await openPromise;
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP timeout after ${timeoutMs}ms on ${method}`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  function close() {
    try {
      ws.close();
    } catch {
      // ignore close errors
    }
  }

  return { send, close, ready: openPromise };
}

async function launchBrowser(browserBin) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'veklom-cdp-bench-'));
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--remote-debugging-port=0',
    '--window-size=1280,720',
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ];

  const proc = spawn(browserBin, args, { stdio: ['ignore', 'ignore', 'pipe'] });

  const wsBrowserUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('BROWSER_LAUNCH_TIMEOUT')), 20_000);
    proc.stderr.on('data', (chunk) => {
      buf += chunk.toString();
      const match = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('exit', (code) => {
      if (!buf.includes('DevTools listening on')) {
        clearTimeout(timer);
        reject(new Error(`BROWSER_EXITED_EARLY code=${code} stderr=${buf.slice(0, 400)}`));
      }
    });
  });

  const parsed = new URL(wsBrowserUrl);
  const httpBase = `http://${parsed.host}`;

  async function close() {
    try {
      proc.kill('SIGTERM');
    } catch {
      // ignore
    }
    await sleep(300);
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup errors on Windows
    }
  }

  return { proc, wsBrowserUrl, httpBase, close };
}

async function getPageWsUrl(httpBase) {
  for (let i = 0; i < 20; i += 1) {
    const res = await fetch(`${httpBase}/json/list`);
    const targets = await res.json();
    const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (page) return page.webSocketDebuggerUrl;
    await sleep(150);
  }
  const created = await fetch(`${httpBase}/json/new?about:blank`, { method: 'PUT' });
  const target = await created.json();
  return target.webSocketDebuggerUrl;
}

function makeCdpDriver(cdp) {
  async function evalJson(expression) {
    const res = await cdp.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`JS_EVAL_ERROR: ${res.exceptionDetails.text}`);
    }
    return res.result?.value;
  }

  async function waitForReady(timeoutMs = 15_000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const state = await evalJson('document.readyState');
        if (state === 'complete' || state === 'interactive') {
          await sleep(250);
          return;
        }
      } catch {
        // page transitioning
      }
      await sleep(100);
    }
  }

  async function clickPoint(x, y) {
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x,
      y,
      button: 'none',
    });
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button: 'left',
      clickCount: 1,
    });
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button: 'left',
      clickCount: 1,
    });
  }

  const driver = {
    evalJson,
    waitForReady,
    async scan({ tabId }) {
      const data = await evalJson(`(() => {
        const selectors = 'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="link"]';
        const nodes = Array.from(document.querySelectorAll(selectors));
        const elements = [];
        for (const el of nodes) {
          const rect = el.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) continue;
          const style = window.getComputedStyle(el);
          if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) continue;
          const tag = el.tagName.toLowerCase();
          const label = (
            el.innerText ||
            el.value ||
            el.getAttribute('aria-label') ||
            el.getAttribute('placeholder') ||
            el.getAttribute('name') ||
            el.id ||
            el.getAttribute('title') ||
            ''
          ).trim().replace(/\\s+/g, ' ').slice(0, 80);
          elements.push({
            role: el.getAttribute('role') || (tag === 'a' ? 'link' : tag === 'input' ? 'input' : tag),
            label,
            x: rect.left,
            y: rect.top,
            w: rect.width,
            h: rect.height,
          });
        }
        return {
          url: location.href,
          viewport: { width: window.innerWidth || 1280, height: window.innerHeight || 720 },
          elements,
        };
      })()`);
      return { tabId, ...data };
    },

    async act({ tabId, action }) {
      if (action.type === 'navigate') {
        await cdp.send('Page.navigate', { url: action.url }, 20_000);
        await waitForReady(20_000);
        const url = await evalJson('location.href');
        return { tabId, url };
      }

      if (action.type === 'click') {
        if (!action.center) throw new Error('CLICK_REQUIRES_CENTER');
        await clickPoint(action.center.x, action.center.y);
        await sleep(120);
        const url = await evalJson('location.href');
        return { tabId, url };
      }

      if (action.type === 'fill' || action.type === 'type') {
        if (!action.center) throw new Error('FILL_REQUIRES_CENTER');
        await clickPoint(action.center.x, action.center.y);
        await evalJson(`(() => {
          const el = document.activeElement;
          if (el && ('value' in el)) {
            el.value = '';
            el.dispatchEvent(new Event('input', { bubbles: true }));
          }
        })()`);
        await cdp.send('Input.insertText', { text: String(action.value ?? '') });
        await evalJson(`(() => {
          const el = document.activeElement;
          if (el) {
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          }
        })()`);
        const url = await evalJson('location.href');
        return { tabId, url };
      }

      if (action.type === 'wait') {
        await sleep(Number(action.value) || 250);
        const url = await evalJson('location.href');
        return { tabId, url };
      }

      const url = await evalJson('location.href');
      return { tabId, url };
    },
  };

  return driver;
}

function findElementId(map, predicate) {
  const found = map.elements.find(predicate);
  return found ? found.id : null;
}

async function runTask(name, fn) {
  const start = Date.now();
  try {
    const out = await fn();
    return {
      name,
      pass: Boolean(out.pass),
      durationMs: Date.now() - start,
      snapshots: out.snapshots ?? 0,
      cacheHits: out.cacheHits ?? 0,
      receipts: out.receipts ?? 0,
      evidence: out.evidence ?? null,
      error: out.pass ? null : (out.error || 'VERIFICATION_FAILED'),
    };
  } catch (err) {
    return {
      name,
      pass: false,
      durationMs: Date.now() - start,
      snapshots: 0,
      cacheHits: 0,
      receipts: 0,
      evidence: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function main() {
  const browserBin = findBrowser();
  if (!browserBin) {
    console.error('NO_BROWSER_BINARY_FOUND');
    process.exit(1);
  }

  let browser;
  let cdp;
  try {
    browser = await launchBrowser(browserBin);
    const pageWsUrl = await getPageWsUrl(browser.httpBase);
    cdp = createCdpClient(pageWsUrl);
    await cdp.ready;
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const driver = makeCdpDriver(cdp);
    const results = [];

    // Task 1: DOM CRUD (the-internet.herokuapp.com/add_remove_elements/)
    results.push(await runTask('1. DOM CRUD (Add 5 / Delete 5)', async () => {
      const cache = new QuadrantMapCache();
      let snapshots = 0;
      let cacheHits = 0;
      let receipts = 0;

      const rNav = await runBrowserBatch({
        driver, cache, tabId: 1, initialUrl: '',
        steps: [{ type: 'navigate', url: 'https://the-internet.herokuapp.com/add_remove_elements/' }],
      });
      snapshots += rNav.snapshots; cacheHits += rNav.cacheHits; receipts += rNav.receipts.length;

      const map1 = cache.getMap({ tabId: 1, url: await driver.evalJson('location.href') });
      const addId = findElementId(map1, (e) => /add element/i.test(e.label));
      if (!addId) return { pass: false, snapshots, cacheHits, receipts, error: 'ADD_BUTTON_NOT_FOUND' };

      const rAdd = await runBrowserBatch({
        driver, cache, tabId: 1, initialUrl: map1.url,
        steps: Array.from({ length: 5 }, () => ({ type: 'click', targetId: addId })),
      });
      snapshots += rAdd.snapshots; cacheHits += rAdd.cacheHits; receipts += rAdd.receipts.length;
      const countAfterAdd = await driver.evalJson(`document.querySelectorAll('.added-manually').length`);

      // Force fresh scan to map the new Delete buttons
      const snapDel = await driver.scan({ tabId: 1 });
      snapshots += 1;
      const mapDel = cache.recordSnapshot({
        tabId: 1,
        url: snapDel.url,
        width: snapDel.viewport.width,
        height: snapDel.viewport.height,
        elements: snapDel.elements,
      });
      const delId = findElementId(mapDel, (e) => /^delete$/i.test(e.label));
      if (!delId) return { pass: false, snapshots, cacheHits, receipts, error: 'DELETE_BUTTON_NOT_FOUND' };

      const rDel = await runBrowserBatch({
        driver, cache, tabId: 1, initialUrl: mapDel.url,
        steps: Array.from({ length: 5 }, () => ({ type: 'click', targetId: delId })),
      });
      snapshots += rDel.snapshots; cacheHits += rDel.cacheHits; receipts += rDel.receipts.length;
      const countAfterDel = await driver.evalJson(`document.querySelectorAll('.added-manually').length`);

      const pass = countAfterAdd === 5 && countAfterDel === 0 && rAdd.ok && rDel.ok;
      return { pass, snapshots, cacheHits, receipts, evidence: { countAfterAdd, countAfterDel } };
    }));

    // Task 2: Form Auth (the-internet.herokuapp.com/login)
    results.push(await runTask('2. Form Auth (Login /secure)', async () => {
      const cache = new QuadrantMapCache();
      let snapshots = 0;
      let cacheHits = 0;
      let receipts = 0;

      const rNav = await runBrowserBatch({
        driver, cache, tabId: 1, initialUrl: '',
        steps: [{ type: 'navigate', url: 'https://the-internet.herokuapp.com/login' }],
      });
      snapshots += rNav.snapshots; cacheHits += rNav.cacheHits; receipts += rNav.receipts.length;

      const map = cache.getMap({ tabId: 1, url: await driver.evalJson('location.href') });
      const userId = findElementId(map, (e) => /username/i.test(e.label));
      const passId = findElementId(map, (e) => /password/i.test(e.label));
      const loginId = findElementId(map, (e) => /login/i.test(e.label) && e.role === 'button');
      if (!userId || !passId || !loginId) {
        return { pass: false, snapshots, cacheHits, receipts, error: 'LOGIN_CONTROLS_NOT_FOUND' };
      }

      const rAct = await runBrowserBatch({
        driver, cache, tabId: 1, initialUrl: map.url,
        steps: [
          { type: 'fill', targetId: userId, value: 'tomsmith' },
          { type: 'fill', targetId: passId, value: 'SuperSecretPassword!' },
          { type: 'click', targetId: loginId },
        ],
      });
      snapshots += rAct.snapshots; cacheHits += rAct.cacheHits; receipts += rAct.receipts.length;

      // Wait briefly for redirect to /secure
      const deadline = Date.now() + 8_000;
      let state = { path: '', flash: '' };
      while (Date.now() < deadline) {
        state = await driver.evalJson(`({
          path: location.pathname,
          flash: (document.querySelector('#flash')?.innerText || '').trim(),
        })`);
        if (state.path === '/secure' && state.flash.includes('You logged into a secure area')) break;
        await sleep(150);
      }

      const pass = rAct.ok && state.path === '/secure' && state.flash.includes('You logged into a secure area');
      return { pass, snapshots, cacheHits, receipts, evidence: state };
    }));

    // Task 3: Async Dynamic Wait (the-internet.herokuapp.com/dynamic_loading/1)
    results.push(await runTask('3. Async Dynamic Wait (#finish)', async () => {
      const cache = new QuadrantMapCache();
      let snapshots = 0;
      let cacheHits = 0;
      let receipts = 0;

      const rNav = await runBrowserBatch({
        driver, cache, tabId: 1, initialUrl: '',
        steps: [{ type: 'navigate', url: 'https://the-internet.herokuapp.com/dynamic_loading/1' }],
      });
      snapshots += rNav.snapshots; cacheHits += rNav.cacheHits; receipts += rNav.receipts.length;

      const map = cache.getMap({ tabId: 1, url: await driver.evalJson('location.href') });
      const startId = findElementId(map, (e) => /^start$/i.test(e.label));
      if (!startId) return { pass: false, snapshots, cacheHits, receipts, error: 'START_BUTTON_NOT_FOUND' };

      const rClick = await runBrowserBatch({
        driver, cache, tabId: 1, initialUrl: map.url,
        steps: [{ type: 'click', targetId: startId }],
      });
      snapshots += rClick.snapshots; cacheHits += rClick.cacheHits; receipts += rClick.receipts.length;

      // Observe -> Verify -> Retry loop: if #loading/#finish does not appear, re-trigger #start button
      const deadline = Date.now() + 12_000;
      let finishText = '';
      let visible = false;
      let retried = false;
      while (Date.now() < deadline) {
        const res = await driver.evalJson(`(() => {
          const el = document.querySelector('#finish');
          const loading = document.querySelector('#loading');
          const loadingStyle = loading ? window.getComputedStyle(loading) : null;
          if (!el) return { visible: false, text: '', loadingVisible: Boolean(loadingStyle && loadingStyle.display !== 'none') };
          const st = window.getComputedStyle(el);
          return {
            visible: st.display !== 'none' && st.visibility !== 'hidden',
            text: (el.innerText || '').trim(),
            loadingVisible: Boolean(loadingStyle && loadingStyle.display !== 'none'),
          };
        })()`);
        if (res.visible && res.text.includes('Hello World!')) {
          visible = res.visible;
          finishText = res.text;
          break;
        }
        if (!res.loadingVisible && !retried) {
          retried = true;
          await driver.evalJson(`(() => { const btn = document.querySelector('#start button'); if (btn) btn.click(); })()`);
        }
        await sleep(200);
      }

      const pass = rClick.ok && visible && finishText.includes('Hello World!');
      return { pass, snapshots, cacheHits, receipts, evidence: { visible, finishText, retried } };
    }));

    // Task 4: Multi-Page Navigation & Extraction (books.toscrape.com)
    results.push(await runTask('4. Multi-Page Nav & Extract (Books)', async () => {
      const cache = new QuadrantMapCache();
      let snapshots = 0;
      let cacheHits = 0;
      let receipts = 0;

      const rNav = await runBrowserBatch({
        driver, cache, tabId: 1, initialUrl: '',
        steps: [{ type: 'navigate', url: 'https://books.toscrape.com/' }],
      });
      snapshots += rNav.snapshots; cacheHits += rNav.cacheHits; receipts += rNav.receipts.length;

      const map = cache.getMap({ tabId: 1, url: await driver.evalJson('location.href') });
      const catId = findElementId(map, (e) => /^(travel|mystery)$/i.test(e.label));
      if (!catId) return { pass: false, snapshots, cacheHits, receipts, error: 'CATEGORY_LINK_NOT_FOUND' };

      const rClick = await runBrowserBatch({
        driver, cache, tabId: 1, initialUrl: map.url,
        steps: [{ type: 'click', targetId: catId }],
      });
      snapshots += rClick.snapshots; cacheHits += rClick.cacheHits; receipts += rClick.receipts.length;

      await driver.waitForReady(10_000);
      const data = await driver.evalJson(`({
        url: location.href,
        heading: (document.querySelector('.page-header h1')?.innerText || '').trim(),
        books: Array.from(document.querySelectorAll('article.product_pod')).slice(0, 3).map((b) => ({
          title: b.querySelector('h3 a')?.getAttribute('title') || '',
          price: (b.querySelector('.price_color')?.innerText || '').trim(),
        })),
      })`);

      const pass = rClick.ok && /category\/books\/(travel|mystery)/i.test(data.url) && data.books.length === 3;
      return { pass, snapshots, cacheHits, receipts, evidence: data };
    }));

    // Task 5: Live Dynamic Feed Scan (news.ycombinator.com)
    results.push(await runTask('5. Live Feed Scan (Hacker News)', async () => {
      const cache = new QuadrantMapCache();
      let snapshots = 0;
      let cacheHits = 0;
      let receipts = 0;

      const rNav = await runBrowserBatch({
        driver, cache, tabId: 1, initialUrl: '',
        steps: [{ type: 'navigate', url: 'https://news.ycombinator.com/' }],
      });
      snapshots += rNav.snapshots; cacheHits += rNav.cacheHits; receipts += rNav.receipts.length;

      const currentUrl = await driver.evalJson('location.href');
      const map = cache.getMap({ tabId: 1, url: currentUrl });
      const topStories = await driver.evalJson(`Array.from(document.querySelectorAll('.titleline > a')).slice(0, 3).map((a) => a.innerText.trim())`);
      const quadCounts = {
        Q1: map.quadrants.Q1.length,
        Q2: map.quadrants.Q2.length,
        Q3: map.quadrants.Q3.length,
        Q4: map.quadrants.Q4.length,
      };
      const pass = rNav.ok && map.count >= 20 && topStories.length === 3;
      return {
        pass,
        snapshots,
        cacheHits,
        receipts,
        evidence: { url: currentUrl, totalMapped: map.count, quadCounts, topStories },
      };
    }));

    const passed = results.filter((r) => r.pass).length;
    const summary = {
      schema: 'veklom.live_site_benchmark.v1',
      timestamp: new Date().toISOString(),
      host: `${os.platform()}-${os.arch()}`,
      node: process.version,
      browser: browserBin,
      passed,
      total: results.length,
      totalDurationMs: results.reduce((acc, r) => acc + r.durationMs, 0),
      totalSnapshots: results.reduce((acc, r) => acc + r.snapshots, 0),
      totalCacheHits: results.reduce((acc, r) => acc + r.cacheHits, 0),
      totalReceipts: results.reduce((acc, r) => acc + r.receipts, 0),
      results,
    };

    console.log('=== VEKLOM LIVE-SITE CDP BENCHMARK ===');
    console.log(`Host: ${summary.host} | Node ${summary.node} | Browser: ${path.basename(browserBin)}`);
    for (const r of results) {
      console.log(
        `${r.pass ? 'PASS' : 'FAIL'} | ${r.name.padEnd(36)} | ${String(r.durationMs).padStart(6)} ms | snaps=${r.snapshots} hits=${r.cacheHits} rcpts=${r.receipts}${r.error ? ` | err=${r.error}` : ''}`,
      );
    }
    console.log(`\nTotal: ${passed}/${results.length} PASS | ${summary.totalDurationMs} ms | snapshots=${summary.totalSnapshots} | cacheHits=${summary.totalCacheHits} | receipts=${summary.totalReceipts}\n`);
    console.log(JSON.stringify(summary, null, 2));

    if (passed !== results.length) {
      process.exitCode = 1;
    }
  } finally {
    cdp?.close();
    if (browser) await browser.close();
  }
}

main().catch((err) => {
  console.error('BENCH_FATAL:', err);
  process.exit(1);
});
