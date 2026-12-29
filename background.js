// Veklom Browser Agent — Manifest V3 Background Service Worker
importScripts('tab-ops.js', 'bridge-client.js');

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
});

chrome.runtime.onStartup.addListener(() => void brConnect());

chrome.action.onClicked.addListener((tab) => {
  if (tab.id && chrome.sidePanel?.open) {
    chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
  }
});

function respond(sendResponse, fn) {
  (async () => {
    try {
      sendResponse(await fn());
    } catch (err) {
      sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err), code: err?.code });
    }
  })();
  return true;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Only our own extension pages (side panel) may drive the worker.
  if (sender.id !== chrome.runtime.id || (sender.tab && sender.url && !sender.url.startsWith(`chrome-extension://${chrome.runtime.id}/`))) {
    return false;
  }

  if (msg?.type === 'SCAN_ACTIVE_TAB') {
    return respond(sendResponse, async () => ({ ok: true, data: await scanTab(msg.tabId) }));
  }

  if (msg?.type === 'EXECUTE_ACTIONS') {
    return respond(sendResponse, async () => {
      const actions = Array.isArray(msg.actions) ? msg.actions : [];
      const out = await runActions(msg.tabId, actions, msg.expect);
      return { ok: true, results: out.results };
    });
  }

  if (typeof msg?.type === 'string' && msg.type.startsWith('BRIDGE_')) {
    return respond(sendResponse, async () => (await brHandlePanelMessage(msg)) || { ok: false, error: 'Unknown bridge message.' });
  }

  return false;
});
