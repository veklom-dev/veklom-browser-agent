// Veklom OpenAI BrowserDriver Adapter
// Implements OpenAI's official BrowserToolset / ResponsesToolRunner BrowserDriver contract
// over the local governed VEKLOM vbridge daemon (127.0.0.1:47821).

const ROLE_MAP = {
  button: 'button',
  a: 'button',
  link: 'button',
  input: 'textbox',
  textarea: 'textbox',
  textbox: 'textbox',
  contenteditable: 'textbox',
  select: 'combobox',
  combobox: 'combobox',
  checkbox: 'checkbox',
  radio: 'radio',
  range: 'slider',
  slider: 'slider',
  listbox: 'listbox',
};

function sanitizeOrigin(rawUrl) {
  if (!rawUrl) return 'about:blank';
  if (rawUrl === 'about:blank') return 'about:blank';
  try {
    const u = new URL(rawUrl);
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return `${u.protocol}//${u.host}`;
    }
    return u.protocol;
  } catch {
    return 'about:blank';
  }
}

function mapRole(el) {
  const t = String(el?.type || '').toLowerCase();
  const tag = String(el?.tag || '').toLowerCase();
  if (t === 'checkbox') return 'checkbox';
  if (t === 'radio') return 'radio';
  if (t === 'range') return 'slider';
  return ROLE_MAP[t] || ROLE_MAP[tag] || 'button';
}

export class VeklomOpenAIBrowserDriver {
  /**
   * @param {object} opts
   * @param {(tool: string, args: object) => Promise<any>} opts.callTool - bridge tool invoker
   * @param {string[]} [opts.allowedOrigins] - optional strict origin allowlist for urlPolicy
   * @param {(ctx: object) => boolean|Promise<boolean>} [opts.confirm] - optional human confirmation hook
   */
  constructor({ callTool, allowedOrigins = [], confirm = null } = {}) {
    if (typeof callTool !== 'function') {
      throw new Error('VeklomOpenAIBrowserDriver requires a callTool(name, args) function.');
    }
    this.callTool = callTool;
    this.allowedOrigins = new Set(allowedOrigins.map((o) => sanitizeOrigin(o)));
    this.confirmHook = confirm;
    this.grants = new Map(); // grant_id -> { assetId, platform, used: boolean, expiresAt: number }
  }

  /** Register a single-use file transfer grant (maps to OpenAI upload_file(grant_id)). */
  issueFileGrant({ grantId, assetId, platform = 'linkedin', ttlMs = 120_000 }) {
    if (!grantId || typeof grantId !== 'string' || grantId.length > 256) {
      throw new Error('grantId must be a non-empty string (<= 256 bytes).');
    }
    this.grants.set(grantId, {
      assetId,
      platform,
      used: false,
      expiresAt: Date.now() + ttlMs,
    });
    return grantId;
  }

  /** Strict URL policy (compares protocol, hostname, port — never string prefix). */
  urlPolicy(_ctx, rawUrl) {
    if (rawUrl === null || rawUrl === undefined) return true;
    try {
      const u = new URL(rawUrl);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
      if (this.allowedOrigins.size === 0) return true;
      return this.allowedOrigins.has(`${u.protocol}//${u.host}`);
    } catch {
      return false;
    }
  }

  /** OpenAI BrowserDriver.state() — returns sanitized origins & active tab. */
  async state() {
    const res = await this.callTool('browser_tabs', {});
    const tabs = (res?.tabs || []).map((t) => ({
      id: String(t.id),
      title: String(t.title || '').slice(0, 1024),
      url: sanitizeOrigin(t.url),
      active: Boolean(t.active),
    }));
    return { tabs };
  }

  /** OpenAI BrowserDriver.read_page() — returns BrowserReadV1. */
  async read_page(args = {}) {
    const tabId = args?.tab_id != null ? Number(args.tab_id) : undefined;
    const scan = await this.callTool('browser_scan', tabId ? { tabId } : {});
    const elements = (scan?.elements || [])
      .filter((el) => el && el.id)
      .map((el) => {
        const out = {
          ref: String(el.id).slice(0, 256),
          role: mapRole(el),
          label: String(el.label || el.tag || el.id).slice(0, 256),
        };
        if (el.value && el.value !== '(password)') {
          out.value = String(el.value).slice(0, 512);
        }
        return out;
      });
    return {
      version: 1,
      text: String(scan?.visibleText || ''),
      elements,
      omitted: [],
    };
  }

  /** OpenAI BrowserDriver.get_page_text() — BrowserReadV1 with empty elements[]. */
  async get_page_text(args = {}) {
    const tabId = args?.tab_id != null ? Number(args.tab_id) : undefined;
    const scan = await this.callTool('browser_scan', tabId ? { tabId } : {});
    return {
      version: 1,
      text: String(scan?.visibleText || ''),
      elements: [],
      omitted: [],
    };
  }

  /** OpenAI BrowserDriver.click() */
  async click(args) {
    if (!args?.target) throw new Error('click requires target ref.');
    const tabId = args?.tab_id != null ? Number(args.tab_id) : undefined;
    const payload = { actions: [{ type: 'click', id: String(args.target) }] };
    if (tabId) payload.tabId = tabId;
    await this.callTool('browser_act', payload);
  }

  /** OpenAI BrowserDriver.type() — refuses null target to prevent focus-hijack TOCTOU. */
  async type(args) {
    if (!args?.target) throw new Error('Refused: type requires an explicit target ref (null target disabled).');
    const tabId = args?.tab_id != null ? Number(args.tab_id) : undefined;
    const payload = { actions: [{ type: 'fill', id: String(args.target), value: String(args.text ?? '') }] };
    if (tabId) payload.tabId = tabId;
    await this.callTool('browser_act', payload);
  }

  /** OpenAI BrowserDriver.scroll() */
  async scroll(args) {
    const direction = args?.direction === 'up' ? 'up' : 'down';
    const tabId = args?.tab_id != null ? Number(args.tab_id) : undefined;
    const payload = { actions: [{ type: 'scroll', direction }] };
    if (tabId) payload.tabId = tabId;
    await this.callTool('browser_act', payload);
  }

  /** OpenAI BrowserDriver.select_option() */
  async select_option(args) {
    if (!args?.target || !Array.isArray(args?.values) || !args.values.length) {
      throw new Error('select_option requires target and non-empty values.');
    }
    const tabId = args?.tab_id != null ? Number(args.tab_id) : undefined;
    const payload = { actions: [{ type: 'select', id: String(args.target), value: String(args.values[0]) }] };
    if (tabId) payload.tabId = tabId;
    await this.callTool('browser_act', payload);
  }

  /** OpenAI BrowserDriver.upload_file({ grant_id }) — single-use 0->1 BrowserFileOutcome. */
  async upload_file(args) {
    const grantId = args?.grant_id;
    const grant = this.grants.get(grantId);
    if (!grant || grant.used || Date.now() > grant.expiresAt) {
      return { version: 1, status: 'refused', effect: 'none', cleanup: 'completed' };
    }
    grant.used = true; // 0 -> 1 atomic consumption
    try {
      const res = await this.callTool('browser_attach_asset', {
        assetId: grant.assetId,
        platform: grant.platform,
      });
      if (res && res.ok !== false) {
        return { version: 1, status: 'completed', effect: 'completed', cleanup: 'completed' };
      }
      return { version: 1, status: 'refused', effect: 'none', cleanup: 'completed' };
    } catch {
      return { version: 1, status: 'unknown', effect: 'unknown', cleanup: 'pending' };
    }
  }
}
