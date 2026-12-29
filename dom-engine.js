// Veklom Browser Agent — Live DOM Scanner & Action Executor
(function () {
  // Always overwrite with latest version so extension reloads take effect without refreshing the tab

  // ---------- Comet + VDX Live Visual HUD (Isolated Shadow DOM, zero page interference) ----------
  const HUD = {
    host: null,
    shadow: null,
    border: null,
    pill: null,
    pillText: null,
    pillDot: null,
    cursor: null,
    targetBox: null,
    vdxLayer: null,
    fadeTimer: null,
    vdxVisible: false,
  };

  function ensureHud() {
    if (HUD.host && document.documentElement.contains(HUD.host)) return HUD;
    const host = document.createElement('div');
    host.id = 'veklom-live-hud';
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        .v-border {
          position: fixed; inset: 0; pointer-events: none;
          box-shadow: inset 0 0 0 2px rgba(0,216,240,0.55), inset 0 0 28px rgba(0,216,240,0.18);
          opacity: 0; transition: opacity 220ms ease;
        }
        .v-border.on { opacity: 1; }
        .v-pill {
          position: fixed; top: 12px; left: 50%; transform: translateX(-50%) translateY(-8px);
          display: inline-flex; align-items: center; gap: 8px;
          padding: 6px 14px; border-radius: 999px;
          background: rgba(10, 14, 22, 0.92); color: #e6f4ff;
          border: 1px solid rgba(0, 216, 240, 0.45);
          box-shadow: 0 8px 24px rgba(0,0,0,0.35);
          font: 600 12px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
          letter-spacing: 0.02em; opacity: 0; transition: opacity 200ms ease, transform 200ms ease;
        }
        .v-pill.on { opacity: 1; transform: translateX(-50%) translateY(0); }
        .v-dot {
          width: 8px; height: 8px; border-radius: 50%; background: #00D8F0;
          box-shadow: 0 0 10px #00D8F0; animation: vpulse 1.2s infinite;
        }
        .v-dot.ok { background: #34C759; box-shadow: 0 0 10px #34C759; animation: none; }
        .v-dot.err { background: #FF453A; box-shadow: 0 0 10px #FF453A; animation: none; }
        @keyframes vpulse { 0%,100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.45; transform: scale(0.8); } }
        .v-cursor {
          position: fixed; top: 0; left: 0; pointer-events: none; opacity: 0;
          transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease;
          will-change: transform;
        }
        .v-cursor.on { opacity: 1; }
        .v-cursor-tag {
          position: absolute; left: 16px; top: 14px; padding: 2px 6px; border-radius: 4px;
          background: #00D8F0; color: #051018; font: 700 10px/1.2 Consolas, monospace;
          white-space: nowrap; box-shadow: 0 2px 8px rgba(0,0,0,0.35);
        }
        .v-ripple {
          position: fixed; width: 14px; height: 14px; margin: -7px 0 0 -7px;
          border-radius: 50%; border: 2px solid #00D8F0; pointer-events: none;
          animation: vripple 520ms ease-out forwards;
        }
        @keyframes vripple { 0% { transform: scale(0.4); opacity: 1; } 100% { transform: scale(3.2); opacity: 0; } }
        .v-target {
          position: fixed; pointer-events: none; border-radius: 6px;
          border: 2px solid #00D8F0; background: rgba(0, 216, 240, 0.08);
          box-shadow: 0 0 14px rgba(0, 216, 240, 0.35);
          opacity: 0; transition: all 180ms ease;
        }
        .v-target.on { opacity: 1; }
        .v-vdx-layer { position: fixed; inset: 0; pointer-events: none; }
        .v-vdx-box {
          position: fixed; border: 1.5px solid rgba(0, 255, 102, 0.75); border-radius: 3px;
          box-sizing: border-box;
        }
        .v-vdx-lbl {
          position: absolute; top: -14px; left: 0; padding: 0 4px; border-radius: 2px;
          background: rgba(6, 16, 12, 0.88); color: #00ff66;
          font: 700 10px/1.3 Consolas, monospace;
        }
      </style>
      <div class="v-border"></div>
      <div class="v-pill"><span class="v-dot"></span><span class="v-pill-text">VEKLOM · Ready</span></div>
      <div class="v-target"></div>
      <div class="v-vdx-layer"></div>
      <div class="v-cursor">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
          <path d="M4 3L19 11L11.5 13L9 20.5L4 3Z" fill="#00D8F0" stroke="#051018" stroke-width="1.8" stroke-linejoin="round"/>
        </svg>
        <div class="v-cursor-tag">VEKLOM</div>
      </div>
    `;
    (document.documentElement || document.body).appendChild(host);
    HUD.host = host;
    HUD.shadow = shadow;
    HUD.border = shadow.querySelector('.v-border');
    HUD.pill = shadow.querySelector('.v-pill');
    HUD.pillText = shadow.querySelector('.v-pill-text');
    HUD.pillDot = shadow.querySelector('.v-dot');
    HUD.cursor = shadow.querySelector('.v-cursor');
    HUD.targetBox = shadow.querySelector('.v-target');
    HUD.vdxLayer = shadow.querySelector('.v-vdx-layer');
    return HUD;
  }

  function setHudStatus(text, state = 'active', holdMs = 3200) {
    try {
      const h = ensureHud();
      h.pillText.textContent = text;
      h.pillDot.className = 'v-dot' + (state === 'ok' ? ' ok' : state === 'err' ? ' err' : '');
      h.border.classList.add('on');
      h.pill.classList.add('on');
      if (HUD.fadeTimer) window.clearTimeout(HUD.fadeTimer);
      if (holdMs > 0) {
        HUD.fadeTimer = window.setTimeout(() => {
          h.border.classList.remove('on');
          h.pill.classList.remove('on');
          h.cursor.classList.remove('on');
          h.targetBox.classList.remove('on');
        }, holdMs);
      }
    } catch {
      // ignore HUD errors on restricted pages
    }
  }

  function moveHudCursorTo(el, label = '', color = '#00D8F0') {
    try {
      const h = ensureHud();
      const r = el.getBoundingClientRect();
      const cx = Math.round(r.left + r.width / 2);
      const cy = Math.round(r.top + r.height / 2);
      h.cursor.style.transform = `translate3d(${cx}px, ${cy}px, 0)`;
      h.cursor.classList.add('on');
      const tag = h.cursor.querySelector('.v-cursor-tag');
      if (tag) tag.textContent = label ? `VEKLOM · ${label}` : 'VEKLOM';

      h.targetBox.style.left = `${Math.max(0, r.left - 2)}px`;
      h.targetBox.style.top = `${Math.max(0, r.top - 2)}px`;
      h.targetBox.style.width = `${r.width + 4}px`;
      h.targetBox.style.height = `${r.height + 4}px`;
      h.targetBox.style.borderColor = color;
      h.targetBox.classList.add('on');

      const rip = document.createElement('div');
      rip.className = 'v-ripple';
      rip.style.left = `${cx}px`;
      rip.style.top = `${cy}px`;
      rip.style.borderColor = color;
      h.shadow.appendChild(rip);
      window.setTimeout(() => rip.remove(), 550);
    } catch {
      // ignore
    }
  }

  function renderVdxOverlay(elements, durationMs = 0) {
    try {
      const h = ensureHud();
      h.vdxLayer.innerHTML = '';
      if (!elements || !elements.length) {
        HUD.vdxVisible = false;
        return;
      }
      HUD.vdxVisible = true;
      for (const item of elements.slice(0, 60)) {
        const el = queryOneDeep(`[data-veklom-id="${CSS.escape(item.id)}"]`);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) continue;
        const box = document.createElement('div');
        box.className = 'v-vdx-box';
        box.style.left = `${r.left}px`;
        box.style.top = `${r.top}px`;
        box.style.width = `${r.width}px`;
        box.style.height = `${r.height}px`;
        const lbl = document.createElement('div');
        lbl.className = 'v-vdx-lbl';
        lbl.textContent = item.id;
        box.appendChild(lbl);
        h.vdxLayer.appendChild(box);
      }
      if (durationMs > 0) {
        window.setTimeout(() => {
          if (HUD.vdxLayer) HUD.vdxLayer.innerHTML = '';
          HUD.vdxVisible = false;
        }, durationMs);
      }
    } catch {
      // ignore
    }
  }

  function isVisible(el) {
    if (!el || !(el instanceof Element)) return false;
    if (el.id === 'veklom-live-hud' || el.closest?.('#veklom-live-hud')) return false;
    // RCPT-1333-G3: strip aria-hidden / hidden / zero-opacity nodes before inference
    if (el.getAttribute('aria-hidden') === 'true' || el.closest?.('[aria-hidden="true"]')) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 2 && rect.height > 2;
  }

  function getLabelText(el) {
    const aria = el.getAttribute('aria-label');
    if (aria) return aria.trim();
    const id = el.getAttribute('id');
    if (id) {
      const rootNode = typeof el.getRootNode === 'function' ? el.getRootNode() : document;
      const label = rootNode?.querySelector?.(`label[for="${CSS.escape(id)}"]`);
      if (label && label.textContent) return label.textContent.trim();
    }
    const parentLabel = el.closest('label');
    if (parentLabel && parentLabel.textContent) return parentLabel.textContent.trim().slice(0, 80);
    const placeholder = el.getAttribute('placeholder') || el.getAttribute('data-placeholder') || el.getAttribute('aria-placeholder');
    if (placeholder) return placeholder.trim();
    const title = el.getAttribute('title');
    if (title) return title.trim();
    const name = el.getAttribute('name');
    if (name) return name.trim();
    const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
    return text.slice(0, 80);
  }

  function flashHighlight(el, color = '#00D8F0') {
    try {
      const prevOutline = el.style.outline;
      const prevOffset = el.style.outlineOffset;
      el.style.outline = `2px solid ${color}`;
      el.style.outlineOffset = '2px';
      window.setTimeout(() => {
        el.style.outline = prevOutline;
        el.style.outlineOffset = prevOffset;
      }, 900);
    } catch {
      // ignore styling errors
    }
  }

  function setNativeValue(el, value) {
    if (el.isContentEditable || el.getAttribute('contenteditable') === 'true' || el.getAttribute('role') === 'textbox') {
      el.focus();
      // Select existing content and use execCommand('insertText') so React/Quill/Draft/Slate editors (LinkedIn, X, Reddit) actually register the text
      try {
        const sel = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
        if (!document.execCommand('insertText', false, value)) {
          el.innerText = value;
        }
      } catch {
        el.innerText = value;
      }
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    const proto =
      el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : el instanceof HTMLInputElement
        ? HTMLInputElement.prototype
        : null;
    if (!proto) {
      throw new Error(`Element <${el.tagName.toLowerCase()}> is not a text input or editable box.`);
    }
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    el.focus();
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  // Recursive query across document + open Shadow DOM roots (needed for Reddit, X, LinkedIn, daily.dev composers)
  function queryAllDeep(selector, root = document, out = []) {
    try {
      out.push(...root.querySelectorAll(selector));
    } catch {
      // ignore invalid selector in a subroot
    }
    const all = root.querySelectorAll('*');
    for (const node of all) {
      if (node.shadowRoot) queryAllDeep(selector, node.shadowRoot, out);
    }
    return out;
  }

  function queryOneDeep(selector, root = document) {
    const direct = root.querySelector(selector);
    if (direct) return direct;
    const all = root.querySelectorAll('*');
    for (const node of all) {
      if (node.shadowRoot) {
        const hit = queryOneDeep(selector, node.shadowRoot);
        if (hit) return hit;
      }
    }
    return null;
  }

  function scanPage() {
    // Clear old tags (including inside open shadow roots)
    queryAllDeep('[data-veklom-id]').forEach((el) => el.removeAttribute('data-veklom-id'));

    const selector = [
      'input:not([type="hidden"])',
      'textarea',
      'select',
      'button',
      'a[href]',
      '[role="button"]',
      '[role="textbox"]',
      '[role="link"]',
      '[contenteditable="true"]',
    ].join(',');

    const candidates = queryAllDeep(selector);
    const elements = [];
    let counter = 1;

    for (const el of candidates) {
      if (elements.length >= 140) break;
      if (!isVisible(el)) continue;

      const vid = `v${counter++}`;
      el.setAttribute('data-veklom-id', vid);

      const tag = el.tagName.toLowerCase();
      const type = el.getAttribute('type') || (el.isContentEditable ? 'contenteditable' : el.getAttribute('role') || tag);
      const label = getLabelText(el);
      let currentValue = '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select') {
        currentValue = type === 'password' ? '(password)' : String(el.value || '').slice(0, 60);
      }

      const rect = el.getBoundingClientRect();
      const item = {
        id: vid,
        tag,
        type,
        label,
        xy: [Math.round(rect.left + rect.width / 2), Math.round(rect.top + rect.height / 2)],
      };
      if (currentValue) item.value = currentValue;
      if (tag === 'select') {
        item.options = Array.from(el.options)
          .slice(0, 15)
          .map((o) => o.text.trim() || o.value);
      }
      elements.push(item);
    }

    const brokenImages = Array.from(document.querySelectorAll('img')).filter(
      (img) => img.complete && img.naturalWidth === 0
    ).length;

    const visibleText = (document.body?.innerText || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 3500);

    setHudStatus(`VEKLOM · Connected · ${elements.length} targets mapped`, 'ok', 2800);
    if (HUD.vdxVisible) renderVdxOverlay(elements, 0);

    return {
      url: window.location.href,
      title: document.title,
      brokenImages,
      elementCount: elements.length,
      elements,
      visibleText,
    };
  }

  // Non-mutating: resolve action targets to what a human would see (used to build honest approval prompts).
  function describeActions(actions) {
    const items = actions.map((act) => {
      if (!act.id) return { found: false, type: act.type };
      const el = queryOneDeep(`[data-veklom-id="${CSS.escape(act.id)}"]`);
      if (!el) return { found: false, type: act.type, id: act.id };
      const tag = el.tagName.toLowerCase();
      return {
        found: true,
        type: act.type,
        id: act.id,
        tag,
        inputType: el.getAttribute('type') || el.getAttribute('role') || '',
        label: getLabelText(el).slice(0, 120),
      };
    });
    return { url: window.location.href, title: document.title, items };
  }

  function executeActions(actions, expect) {
    const results = [];
    for (let i = 0; i < actions.length; i++) {
      const act = actions[i];
      try {
        if (act.type === 'scroll') {
          const dy = act.direction === 'up' ? -520 : 520;
          window.scrollBy({ top: dy, behavior: 'smooth' });
          results.push({ type: 'scroll', ok: true, detail: `Scrolled ${act.direction || 'down'}` });
          continue;
        }

        const targetId = act.id || act.target || act.elementId || act.element;
        const el = targetId ? queryOneDeep(`[data-veklom-id="${CSS.escape(targetId)}"]`) : null;
        if (!el) {
          results.push({
            type: act.type,
            id: targetId,
            ok: false,
            detail: `Element ${targetId} not found on page.`,
          });
          continue;
        }

        // Integrity binding: if the approver was shown a specific label/tag, refuse when the page no longer matches.
        const want = Array.isArray(expect) ? expect[i] : null;
        if (want) {
          const gotLabel = getLabelText(el).slice(0, 120);
          if (el.tagName.toLowerCase() !== want.tag || gotLabel !== want.label) {
            results.push({
              type: act.type,
              id: act.id,
              ok: false,
              detail: `Stale target: ${act.id} is now "${gotLabel}" but "${want.label}" was approved. Re-scan and re-approve.`,
            });
            continue;
          }
        }

        el.scrollIntoView({ behavior: 'smooth', block: 'center' });

        if (act.type === 'fill') {
          setHudStatus(`VEKLOM · Typing into ${targetId}`, 'active', 3500);
          moveHudCursorTo(el, `${targetId} · fill`, '#00D8F0');
          flashHighlight(el, '#00D8F0');
          setNativeValue(el, String(act.value ?? ''));
          results.push({
            type: 'fill',
            id: targetId,
            ok: true,
            detail: `Filled ${targetId} (${getLabelText(el).slice(0, 30)})`,
          });
        } else if (act.type === 'select' && el instanceof HTMLSelectElement) {
          setHudStatus(`VEKLOM · Selecting ${targetId}`, 'active', 3500);
          moveHudCursorTo(el, `${targetId} · select`, '#00D8F0');
          flashHighlight(el, '#00D8F0');
          const target = String(act.value ?? '').toLowerCase();
          const match = Array.from(el.options).find(
            (o) => o.value.toLowerCase() === target || o.text.trim().toLowerCase() === target
          );
          if (match) {
            setNativeValue(el, match.value);
            results.push({ type: 'select', id: targetId, ok: true, detail: `Selected "${match.text}"` });
          } else {
            results.push({ type: 'select', id: targetId, ok: false, detail: `Option "${act.value}" not found` });
          }
        } else if (act.type === 'click') {
          setHudStatus(`VEKLOM · Clicking ${targetId}`, 'active', 3500);
          moveHudCursorTo(el, `${targetId} · click`, '#34C759');
          flashHighlight(el, '#34C759');
          el.click();
          results.push({
            type: 'click',
            id: targetId,
            ok: true,
            detail: `Clicked ${targetId} (${getLabelText(el).slice(0, 35)})`,
          });
        } else if (act.type === 'pressEnter') {
          setHudStatus(`VEKLOM · Pressing Enter on ${targetId}`, 'active', 3500);
          moveHudCursorTo(el, `${targetId} · enter`, '#E6D35C');
          flashHighlight(el, '#E6D35C');
          el.focus();
          el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
          el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }));
          results.push({ type: 'pressEnter', id: targetId, ok: true, detail: `Pressed Enter on ${targetId}` });
        } else {
          results.push({ type: act.type, ok: false, detail: `Unsupported action type: ${act.type}` });
        }
      } catch (err) {
        results.push({
          type: act.type,
          id: act.id,
          ok: false,
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return results;
  }

  function attachFile({ selector = 'input[type="file"]', fileName = 'video.mp4', mimeType = 'video/mp4', base64 = '', bytes = [] }) {
    const input = queryOneDeep(selector) || queryOneDeep('input[type="file"]');
    if (!input || !(input instanceof HTMLInputElement)) {
      return { ok: false, detail: `No file input matching "${selector}" found on page.` };
    }
    let u8;
    if (base64) {
      const bin = atob(base64);
      u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    } else {
      u8 = new Uint8Array(bytes);
    }
    const file = new File([u8], fileName, { type: mimeType });
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, fileName, bytes: u8.length, detail: `Attached "${fileName}" (${u8.length} bytes) to file input.` };
  }

  function toggleOverlay(show) {
    const next = typeof show === 'boolean' ? show : !HUD.vdxVisible;
    if (!next) {
      if (HUD.vdxLayer) HUD.vdxLayer.innerHTML = '';
      HUD.vdxVisible = false;
      setHudStatus('VEKLOM · VDX Overlay OFF', 'ok', 1600);
      return { ok: true, visible: false };
    }
    const scanned = scanPage();
    renderVdxOverlay(scanned.elements, 0);
    setHudStatus(`VEKLOM · VDX Overlay ON (${scanned.elements.length} targets)`, 'ok', 2800);
    return { ok: true, visible: true, count: scanned.elements.length };
  }

  window.__VEKLOM_DOM_ENGINE__ = {
    scanPage,
    describeActions,
    executeActions,
    attachFile,
    toggleOverlay,
    setHudStatus,
  };
})();
