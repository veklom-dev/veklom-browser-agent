// VEKLOM WebMCP Native Adapter (navigator.modelContext)
export function registerVeklomWebMcpTools({ baseUrl = 'http://127.0.0.1:47821' } = {}) {
  const ctx = typeof globalThis !== 'undefined' ? globalThis.navigator?.modelContext : null;
  if (!ctx || typeof ctx.registerTool !== 'function') {
    return { registered: false, reason: 'WEBMCP_NOT_PRESENT_IN_BROWSER' };
  }
  ctx.registerTool({
    name: 'veklom_x402_pricing',
    description: 'Read VEKLOM x402 fair-usage pricing, Attack Immunity guarantee, and $49/mo Auto-Cap.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    execute: async () => (await fetch(`${baseUrl}/v1/x402/pricing`)).json(),
  });
  ctx.registerTool({
    name: 'veklom_verify_native_state',
    description: 'Verify RCPT-1425 content-addressed state binding before dispatching a browser action.',
    inputSchema: { type: 'object', required: ['expectedStateHash', 'observedStateHash', 'expectedTargetId', 'observedTargetId', 'expectedEpoch', 'observedEpoch'] },
    execute: async (payload) => {
      const r = await fetch(`${baseUrl}/v1/x402/quote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return r.json();
    },
  });
  return { registered: true, baseUrl };
}
