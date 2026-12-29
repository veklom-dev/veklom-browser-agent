// Portable MV3 background worker connecting browser extensions to local VEKLOM sidecar.
const SIDECAR_URLS = ['http://127.0.0.1:47821/health', 'http://127.0.0.1:4730/api/health'];

async function probeSidecar() {
  for (const url of SIDECAR_URLS) {
    try {
      const res = await fetch(url, { method: 'GET' });
      if (res.ok) return { ok: true, endpoint: url };
    } catch { /* try next loopback sidecar */ }
  }
  return { ok: false, endpoint: null };
}

chrome.runtime.onInstalled.addListener(() => {
  probeSidecar().then((state) => chrome.storage.local.set({ veklomOverlayState: state }));
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'VEKLOM_PROBE') {
    probeSidecar().then(sendResponse);
    return true;
  }
  return false;
});
