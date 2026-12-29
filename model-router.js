// Veklom model router — decides WHERE a prompt may be sent (local model vs cloud API).
// Pure functions, no I/O, so they are unit-tested in Node and reused unchanged by the side panel.
// Policy (fail closed): sensitive context never silently falls back to the cloud.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VeklomRouter = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const PAYMENT_LABEL = /(card\s*number|credit\s*card|cvv|cvc|security\s*code|iban|routing\s*number|account\s*number|\bssn\b|social\s*security|\bsin\b|passport|date\s*of\s*birth|one[-\s]?time\s*code|2fa|verification\s*code)/i;

  function hostMatches(url, list) {
    let host = '';
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      return null;
    }
    for (const raw of list || []) {
      const h = String(raw).trim().toLowerCase().replace(/^\*\./, '');
      if (h && (host === h || host.endsWith('.' + h))) return h;
    }
    return null;
  }

  /** Inspect a page scan and decide whether its content is too sensitive for a third-party API. */
  function classifySensitivity(scan, opts = {}) {
    const reasons = [];
    const els = (scan && scan.elements) || [];
    if (els.some((e) => e.type === 'password')) reasons.push('page has a password field');
    const pay = els.find((e) => PAYMENT_LABEL.test(e.label || ''));
    if (pay) reasons.push(`page asks for sensitive data ("${String(pay.label).slice(0, 40)}")`);
    const h = hostMatches(scan && scan.url, opts.sensitiveHosts);
    if (h) reasons.push(`host ${h} is on your always-local list`);
    return { sensitive: reasons.length > 0, reasons };
  }

  /**
   * mode: 'cloud' | 'local' | 'auto'
   * returns { target: 'local' | 'cloud' | 'blocked', reason }
   */
  function chooseRoute({ mode = 'auto', sensitive = false, localAvailable = false, cloudKeyPresent = false } = {}) {
    if (mode === 'local') {
      return localAvailable ? { target: 'local', reason: 'routing is set to local-only' } : { target: 'blocked', reason: 'local-only mode but no local model is reachable' };
    }
    if (mode === 'cloud') {
      if (!cloudKeyPresent) return { target: 'blocked', reason: 'cloud mode but no API key is saved' };
      return { target: 'cloud', reason: 'routing is set to cloud' };
    }
    // auto
    if (sensitive) {
      return localAvailable
        ? { target: 'local', reason: 'sensitive page kept on the local model' }
        : { target: 'blocked', reason: 'sensitive page and no local model reachable — refusing to send to the cloud' };
    }
    if (cloudKeyPresent) return { target: 'cloud', reason: 'non-sensitive page, cloud model' };
    if (localAvailable) return { target: 'local', reason: 'no cloud key; using local model' };
    return { target: 'blocked', reason: 'no cloud key saved and no local model reachable' };
  }

  /** Remove obvious secrets from text before it leaves for any model (defence in depth, not a guarantee). */
  function redact(text) {
    return String(text)
      .replace(/\b(sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{30,}|ghp_[A-Za-z0-9]{30,}|xox[abp]-[A-Za-z0-9-]{10,})\b/g, '[REDACTED_KEY]')
      .replace(/\b(?:\d[ -]?){13,19}\b/g, (m) => (luhn(m.replace(/\D/g, '')) ? '[REDACTED_CARD]' : m));
  }

  function luhn(num) {
    if (num.length < 13 || num.length > 19) return false;
    let sum = 0;
    let alt = false;
    for (let i = num.length - 1; i >= 0; i--) {
      let d = Number(num[i]);
      if (alt) {
        d *= 2;
        if (d > 9) d -= 9;
      }
      sum += d;
      alt = !alt;
    }
    return sum % 10 === 0;
  }

  return { classifySensitivity, chooseRoute, redact, hostMatches };
});
