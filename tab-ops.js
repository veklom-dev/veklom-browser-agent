// Veklom Browser Agent — shared tab operations (service worker, classic script via importScripts).
// Used by both the side panel messages and the local bridge, so there is ONE implementation of scan/act/describe.

const INSPECTABLE = /^https?:\/\//i;

async function resolveTab(tabId) {
  if (Number.isInteger(tabId)) {
    try {
      return await chrome.tabs.get(tabId);
    } catch {
      throw new Error(`Tab ${tabId} does not exist.`);
    }
  }
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const tab = tabs[0] || (await chrome.tabs.query({ active: true }))[0];
  if (!tab) throw new Error('No active tab found.');
  return tab;
}

function assertInspectable(tab) {
  if (!tab?.id) throw new Error('No tab id.');
  if (!tab.url || !INSPECTABLE.test(tab.url)) {
    throw new Error(
      `Cannot inspect "${(tab.url || 'this page').slice(0, 60)}" — only http(s) pages and localhost apps can be scanned (browser-internal, file:// and extension pages are blocked).`
    );
  }
}

async function injectEngine(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['dom-engine.js'] });
}

async function listTabs() {
  const tabs = await chrome.tabs.query({});
  return {
    tabs: tabs
      .filter((t) => t.url && INSPECTABLE.test(t.url))
      .map((t) => ({ id: t.id, windowId: t.windowId, title: (t.title || '').slice(0, 200), url: t.url.slice(0, 500), active: !!t.active })),
  };
}

async function scanTab(tabId) {
  const tab = await resolveTab(tabId);
  assertInspectable(tab);
  await injectEngine(tab.id);
  const res = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => window.__VEKLOM_DOM_ENGINE__?.scanPage() });
  const data = res[0]?.result;
  if (!data) throw new Error('Page scan returned nothing (the page may be restricted).');
  return { ...data, tabId: tab.id };
}

async function describeActions(tabId, actions) {
  const tab = await resolveTab(tabId);
  assertInspectable(tab);
  await injectEngine(tab.id);
  const res = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: (acts) => window.__VEKLOM_DOM_ENGINE__?.describeActions(acts),
    args: [actions],
  });
  return { ...(res[0]?.result || { items: [] }), tabId: tab.id };
}

function waitForTabComplete(tabId, timeoutMs = 15000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(onUpd);
      clearTimeout(timer);
      resolve(v);
    };
    const onUpd = (id, info) => {
      if (id === tabId && info.status === 'complete') finish(true);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpd);
  });
}

function isHttpUrl(u) {
  try {
    const p = new URL(u).protocol;
    return p === 'http:' || p === 'https:';
  } catch {
    return false;
  }
}

/** Execute DOM actions. `expect` (optional) pins each action to the label/tag that was shown to the approver. */
async function runActions(tabId, actions, expect) {
  const nav = actions.find((a) => a.type === 'navigate');
  if (nav) {
    if (!isHttpUrl(nav.url)) throw new Error('Only http(s) navigation is allowed.');
    const tab = await resolveTab(tabId);
    await chrome.tabs.update(tab.id, { url: nav.url });
    const loaded = await waitForTabComplete(tab.id);
    return { tabId: tab.id, results: [{ type: 'navigate', ok: true, detail: `Navigated to ${nav.url}${loaded ? '' : ' (still loading)'}` }] };
  }
  const tab = await resolveTab(tabId);
  assertInspectable(tab);
  await injectEngine(tab.id);
  const res = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: (acts, exp) => window.__VEKLOM_DOM_ENGINE__?.executeActions(acts, exp),
    args: [actions, Array.isArray(expect) ? expect : null],
  });
  return { tabId: tab.id, results: res[0]?.result || [] };
}

/** Attach a verified file (e.g., registered launch video) to a <input type="file"> in the target tab. */
async function attachFileToTab(tabId, { selector, fileName, mimeType, base64, bytes }) {
  const tab = await resolveTab(tabId);
  assertInspectable(tab);
  await injectEngine(tab.id);
  const res = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: (opts) => window.__VEKLOM_DOM_ENGINE__?.attachFile(opts),
    args: [{ selector, fileName, mimeType, base64, bytes }],
  });
  return { tabId: tab.id, ...(res[0]?.result || { ok: false, detail: 'attachFile returned nothing' }) };
}
