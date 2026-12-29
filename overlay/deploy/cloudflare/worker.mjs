// Cloudflare Workers Edge Native discovery & fair-usage pricing endpoint
const PRICING = {
  schema: 'veklom.x402.fair_usage.v1',
  payTo: '0x3a74772e925b54F7dAD7FD95c9Ba30825033f970',
  ens: 'veklom.base.eth',
  freeMonthlyActions: 10000,
  deterministicActionMicroUsdc: 100,
  hybridRoiActionMicroUsdc: 500,
  monthlyAutoCapMicroUsdc: 49000000,
  attackImmunityGuarantee: true,
  billShockProtection: true,
};

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/health') return Response.json({ ok: true, edge: 'cloudflare-workers' });
    if (url.pathname === '/v1/x402/pricing') return Response.json({ ok: true, ...PRICING });
    return Response.json({ ok: false, error: 'Route not found' }, { status: 404 });
  },
};
