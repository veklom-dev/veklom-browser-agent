// Veklom Browser Agent — bridge client (service worker). Keeps ONE authenticated WebSocket to the local
// vbridge daemon so local tools/CLI/MCP can act on live tabs, and relays human approvals back over HTTP.
// Trust model: the operator token (obtained by one-time pairing) lives only in chrome.storage.local.

const BR_DEFAULT_PORT = 47821;
const BR_ALLOWED_ACTIONS = new Set(['fill', 'select', 'click', 'pressEnter', 'scroll', 'navigate']);

const BR = {
  ws: null,
  status: 'unpaired', // unpaired | disconnected | connecting | connected
  estop: false,
  approvals: [],
  lastError: '',
  backoff: 1000,
  pingTimer: null,
  retryTimer: null,
};

async function brCfg() {
  const { bridge } = await chrome.storage.local.get('bridge');
  return { port: bridge?.port || BR_DEFAULT_PORT, token: bridge?.operatorToken || '' };
}

function brPublicState() {
  return { status: BR.status, estop: BR.estop, approvals: BR.approvals, lastError: BR.lastError };
}

function brEmit() {
  const n = BR.approvals.length;
  try {
    chrome.action.setBadgeText({ text: BR.estop ? 'STOP' : n ? String(n) : '' });
    chrome.action.setBadgeBackgroundColor({ color: BR.estop ? '#D93025' : '#E6A700' });
  } catch {
    /* badge is cosmetic */
  }
  chrome.runtime.sendMessage({ type: 'BRIDGE_EVENT', state: brPublicState() }).catch(() => {});
}

async function brFetch(path, { method = 'GET', body } = {}) {
  const { port, token } = await brCfg();
  if (!token) throw Object.assign(new Error('Not paired with a bridge yet.'), { code: 'unpaired' });
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw Object.assign(new Error(`Cannot reach the bridge on 127.0.0.1:${port}. Is "vbridge serve" running?`), { code: 'daemon_unreachable' });
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.ok === false) {
    throw Object.assign(new Error(json?.error?.message || `Bridge error (HTTP ${res.status})`), { code: json?.error?.code || 'error' });
  }
  return json;
}

// ── Command execution (bridge → browser). Second validation layer: never trust the wire. ──
function brValidateActions(actions) {
  if (!Array.isArray(actions) || actions.length < 1 || actions.length > 20) throw new Error('actions must be an array of 1–20 items.');
  for (const a of actions) {
    if (!a || typeof a !== 'object' || !BR_ALLOWED_ACTIONS.has(a.type)) throw new Error(`Unsupported action type: ${a?.type}`);
    if (a.id !== undefined && !/^v\d{1,4}$/.test(String(a.id))) throw new Error(`Bad element id: ${a.id}`);
    if (a.type === 'navigate' && !isHttpUrl(a.url)) throw new Error('Only http(s) navigation is allowed.');
  }
  if (actions.some((a) => a.type === 'navigate') && actions.length !== 1) throw new Error('navigate must be the only action.');
}

async function brHandleCommand(msg) {
  const reply = (obj) => {
    if (BR.ws && BR.ws.readyState === WebSocket.OPEN) BR.ws.send(JSON.stringify({ t: 'result', id: msg.id, ...obj }));
  };
  try {
    if (BR.estop) throw Object.assign(new Error('Emergency stop is engaged.'), { code: 'estop_engaged' });
    const args = msg.args || {};
    if (args.tabId !== undefined && !Number.isInteger(args.tabId)) throw new Error('tabId must be an integer.');
    let result;
    switch (msg.tool) {
      case 'browser_tabs':
        result = await listTabs();
        break;
      case 'browser_scan':
        result = await scanTab(args.tabId);
        break;
      case 'browser_describe':
        brValidateActions(args.actions);
        result = await describeActions(args.tabId, args.actions);
        break;
      case 'browser_act':
        brValidateActions(args.actions);
        result = await runActions(args.tabId, args.actions, args.expect);
        break;
      case 'browser_attach_asset': {
        const { token } = await brCfg();
        const res = await fetch(args.blobUrl, { headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok) throw new Error(`Failed to stream asset blob (HTTP ${res.status}).`);
        const u8 = new Uint8Array(await res.arrayBuffer());
        // Convert to base64 in 32KB chunks (avoids call-stack overflow & 23M-element JSON IPC crash)
        let bin = '';
        for (let i = 0; i < u8.length; i += 32768) {
          bin += String.fromCharCode(...u8.subarray(i, i + 32768));
        }
        const base64 = btoa(bin);
        result = await attachFileToTab(args.tabId, { selector: args.selector || 'input[type="file"]', fileName: args.fileName, mimeType: args.mimeType || 'video/mp4', base64 });
        break;
      }
      case 'browser_record_start': {
        if (!chrome.tabCapture?.getMediaStreamId) {
          throw new Error('chrome.tabCapture unavailable (reload extension to grant tabCapture permission).');
        }
        const targetTabId = Number.isInteger(args.tabId)
          ? args.tabId
          : (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
        if (!targetTabId) throw new Error('No active browser tab found to record.');
        const streamId = await new Promise((resolve, reject) => {
          chrome.tabCapture.getMediaStreamId({ targetTabId }, (id) => {
            if (chrome.runtime.lastError || !id) reject(new Error(chrome.runtime.lastError?.message || 'tabCapture denied'));
            else resolve(id);
          });
        });
        result = await chrome.runtime.sendMessage({
          type: 'VEKLOM_RECORD_START',
          streamId,
          tabId: targetTabId,
          label: args.label || 'veklom-proof',
        });
        if (!result?.ok) throw new Error(result?.error || 'Side panel must be open to run MediaRecorder.');
        break;
      }
      case 'browser_record_stop': {
        result = await chrome.runtime.sendMessage({ type: 'VEKLOM_RECORD_STOP' });
        if (!result?.ok) throw new Error(result?.error || 'No active recording in side panel.');
        break;
      }
      default:
        throw new Error(`Unknown command: ${msg.tool}`);
    }
    reply({ ok: true, result });
  } catch (err) {
    reply({ ok: false, error: { code: err?.code || 'browser_error', message: err instanceof Error ? err.message : String(err) } });
  }
}

// ── Connection lifecycle ──
function brScheduleRetry() {
  clearTimeout(BR.retryTimer);
  BR.retryTimer = setTimeout(() => void brConnect(), BR.backoff);
  BR.backoff = Math.min(BR.backoff * 2, 15000);
}

async function brConnect() {
  if (BR.ws && (BR.ws.readyState === WebSocket.OPEN || BR.ws.readyState === WebSocket.CONNECTING)) return;
  const { port, token } = await brCfg();
  if (!token) {
    BR.status = 'unpaired';
    brEmit();
    return;
  }
  BR.status = 'connecting';
  brEmit();
  let ws;
  try {
    ws = new WebSocket(`ws://127.0.0.1:${port}/v1/ws`, ['veklom.v1', `bearer.${token}`]);
  } catch (e) {
    BR.status = 'disconnected';
    BR.lastError = String(e?.message || e);
    brEmit();
    return brScheduleRetry();
  }
  BR.ws = ws;
  ws.onopen = () => {
    BR.status = 'connected';
    BR.lastError = '';
    BR.backoff = 1000;
    const ua = navigator.userAgent || '';
    const browserName = /Edg\//.test(ua) ? 'edge' : /Ulaa/i.test(ua) ? 'ulaa' : /OPR\//.test(ua) ? 'opera' : /Brave/i.test(ua) ? 'brave' : /Chrome\//.test(ua) ? 'chrome' : 'chromium';
    ws.send(JSON.stringify({ t: 'hello', browserName, userAgent: ua, extensionVersion: chrome.runtime.getManifest().version }));
    clearInterval(BR.pingTimer);
    BR.pingTimer = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ t: 'ping' })), 20000); // also keeps the MV3 worker alive
    brEmit();
  };
  ws.onmessage = (ev) => {
    let m;
    try {
      m = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (m.t === 'hello') {
      BR.estop = !!m.estop;
      BR.approvals = Array.isArray(m.approvals) ? m.approvals : [];
    } else if (m.t === 'command') {
      void brHandleCommand(m);
      return;
    } else if (m.t === 'approval_request') {
      BR.approvals = [...BR.approvals.filter((a) => a.id !== m.approval.id), m.approval];
      brNotifyApproval(m.approval);
    } else if (m.t === 'approval_resolved') {
      BR.approvals = BR.approvals.filter((a) => a.id !== m.id);
      chrome.notifications?.clear?.(`veklom-ap-${m.id}`);
    } else if (m.t === 'estop') {
      BR.estop = !!m.on;
      if (m.on) BR.approvals = [];
    } else return;
    brEmit();
  };
  ws.onclose = (ev) => {
    clearInterval(BR.pingTimer);
    if (BR.ws === ws) BR.ws = null;
    BR.approvals = [];
    BR.status = 'disconnected';
    if (ev.code === 4000) BR.lastError = 'Another browser took over the bridge link.';
    brEmit();
    void brCfg().then(({ token: t }) => {
      if (!t) {
        BR.status = 'unpaired';
        brEmit();
      } else brScheduleRetry();
    });
  };
  ws.onerror = () => {
    BR.lastError = `Cannot reach the bridge on 127.0.0.1:${port}.`;
  };
}

async function brPair(code, port) {
  const p = Number(port) || BR_DEFAULT_PORT;
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${p}/v1/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
  } catch {
    throw new Error(`Cannot reach the bridge on 127.0.0.1:${p}. Start it with: vbridge serve`);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.operatorToken) throw new Error(json?.error?.message || `Pairing failed (HTTP ${res.status}).`);
  await chrome.storage.local.set({ bridge: { port: p, operatorToken: json.operatorToken } });
  BR.backoff = 1000;
  await brConnect();
}

async function brUnpair() {
  await chrome.storage.local.remove('bridge');
  clearTimeout(BR.retryTimer);
  BR.approvals = [];
  if (BR.ws) BR.ws.close(1000);
  BR.status = 'unpaired';
  brEmit();
}

// ── Messages from the side panel ──
async function brHandlePanelMessage(msg) {
  switch (msg.type) {
    case 'BRIDGE_STATE': {
      let info = null;
      if (BR.status === 'connected') info = await brFetch('/v1/status').catch(() => null);
      return { ok: true, state: brPublicState(), info };
    }
    case 'BRIDGE_PAIR':
      await brPair(String(msg.code || '').trim(), msg.port);
      return { ok: true, state: brPublicState() };
    case 'BRIDGE_UNPAIR':
      await brUnpair();
      return { ok: true, state: brPublicState() };
    case 'BRIDGE_DECIDE':
      await brFetch(`/v1/approvals/${encodeURIComponent(msg.id)}`, { method: 'POST', body: { decision: msg.decision === 'approve' ? 'approve' : 'deny' } });
      BR.approvals = BR.approvals.filter((a) => a.id !== msg.id);
      brEmit();
      return { ok: true };
    case 'BRIDGE_ESTOP':
      await brFetch('/v1/estop', { method: 'POST' });
      BR.estop = true;
      BR.approvals = [];
      brEmit();
      return { ok: true };
    case 'BRIDGE_RESUME':
      await brFetch('/v1/resume', { method: 'POST' });
      BR.estop = false;
      brEmit();
      return { ok: true };
    case 'BRIDGE_TOOLS':
      return { ok: true, tools: (await brFetch('/v1/tools')).tools };
    case 'BRIDGE_CALL': {
      // Panel-originated tool call (e.g. the in-panel agent reading a local file). Same policy + approval gates.
      const r = await brFetch('/v1/tools/call', { method: 'POST', body: { tool: msg.tool, args: msg.args || {} } });
      return { ok: true, result: r.result, meta: r.meta };
    }
    case 'BRIDGE_AUDIT':
      return { ok: true, entries: (await brFetch('/v1/audit?limit=15')).entries };
    default:
      return null;
  }
}

// Native OS notification with 1-click Approve / Deny buttons (works on Windows Action Center, macOS, Linux)
function brNotifyApproval(ap) {
  if (!chrome.notifications?.create) return;
  try {
    chrome.notifications.create(`veklom-ap-${ap.id}`, {
      type: 'basic',
      iconUrl: 'icons/icon-128.png',
      title: `${ap.critical ? '⚠ ' : ''}Veklom: Approve ${ap.tool}?`,
      message: String(ap.summary || '').slice(0, 220),
      priority: 2,
      requireInteraction: true,
      buttons: [{ title: 'Approve' }, { title: 'Deny' }],
    });
  } catch {
    /* ignore notification errors */
  }
}

chrome.notifications?.onButtonClicked?.addListener((notifId, btnIdx) => {
  if (!notifId.startsWith('veklom-ap-')) return;
  const id = notifId.slice('veklom-ap-'.length);
  const decision = btnIdx === 0 ? 'approve' : 'deny';
  void brFetch(`/v1/approvals/${encodeURIComponent(id)}`, { method: 'POST', body: { decision } })
    .then(() => {
      BR.approvals = BR.approvals.filter((a) => a.id !== id);
      chrome.notifications.clear(notifId);
      brEmit();
    })
    .catch(() => {});
});

chrome.windows?.onFocusChanged?.addListener((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  if (BR.ws && BR.ws.readyState === WebSocket.OPEN) {
    BR.ws.send(JSON.stringify({ t: 'focus' }));
  }
});

chrome.tabs?.onActivated?.addListener(() => {
  if (BR.ws && BR.ws.readyState === WebSocket.OPEN) {
    BR.ws.send(JSON.stringify({ t: 'focus' }));
  }
});

chrome.alarms.create('veklom-bridge-keepalive', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'veklom-bridge-keepalive') void brConnect();
});
void brConnect();
