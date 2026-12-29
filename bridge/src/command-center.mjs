// VEKLOM 3-Tier Unified Agent Command Center
// Tier 1: Command Center (Governor, JIT Leases, Audit)
// Tier 2: 4 Isolated Specialist Planes (agent-browser, agent-computer, agent-drive, agent-cli)
// Tier 3: Factory Cartridges (Mochi Puff Companion, TICKR Financial Agent, RCPT-1330 Guard)

export const PLANES = Object.freeze({
  browser: {
    id: 'agent-browser',
    title: 'Browser Agent (Chrome/Edge + Comet/VDX HUD + OpenAI BrowserDriver)',
    tools: ['browser_tabs', 'browser_scan', 'browser_act', 'browser_attach_asset', 'browser_record_start', 'browser_record_stop'],
  },
  computer: {
    id: 'agent-computer',
    title: 'Computer Agent (VDX-001.1 Windows UIA Exoskeleton)',
    tools: ['vdx_sense', 'vdx_act', 'vdx_overlay', 'sys_info'],
  },
  drive: {
    id: 'agent-drive',
    title: 'Drive Agent (Root-Jailed Local Drive Organizer & Indexer)',
    tools: ['fs_list', 'fs_read', 'fs_write', 'asset_query'],
  },
  cli: {
    id: 'agent-cli',
    title: 'CLI & Markets Agent (Coinbase CLI/MCP + x402 + Allowlisted Exec)',
    tools: ['coinbase_read', 'coinbase_write', 'exec_run'],
  },
});

const TOOL_TO_PLANE = new Map();
for (const [planeKey, def] of Object.entries(PLANES)) {
  for (const t of def.tools) TOOL_TO_PLANE.set(t, planeKey);
}

export class CommandCenter {
  /**
   * @param {object} opts
   * @param {(tool: string, args: object) => Promise<any>} opts.dispatchTool
   * @param {object} [opts.skillsDag] - SkillDagRegistry instance
   * @param {string[]} [opts.enabledPlanes] - subset of ['browser','computer','drive','cli']
   */
  constructor({ dispatchTool, skillsDag = null, enabledPlanes = ['browser', 'computer', 'drive', 'cli'] } = {}) {
    if (typeof dispatchTool !== 'function') {
      throw new Error('CommandCenter requires a dispatchTool(tool, args) function.');
    }
    this.dispatchTool = dispatchTool;
    this.skillsDag = skillsDag;
    this.enabledPlanes = new Set(enabledPlanes);
    this.estop = false;
    this.history = [];
  }

  planeOf(toolName) {
    return TOOL_TO_PLANE.get(toolName) || null;
  }

  triggerEstop(reason = 'operator_estop') {
    this.estop = true;
    this.history.push({ ts: new Date().toISOString(), event: 'estop_on', reason });
  }

  resumeEstop() {
    this.estop = false;
    this.history.push({ ts: new Date().toISOString(), event: 'estop_off' });
  }

  /**
   * Dispatch a tool call strictly within an authorized plane (and optional cartridge scope).
   * Fails closed on E-STOP, disabled plane, cross-plane violation, or unknown tool.
   */
  async dispatch({ plane, tool, args = {}, cartridgeId = null }) {
    if (this.estop) {
      throw new Error('HTTP_423_ESTOP: Command Center is halted by E-STOP.');
    }
    const ownerPlane = this.planeOf(tool);
    if (!ownerPlane) {
      throw new Error(`BLOCKED: Tool "${tool}" is not registered in any Command Center plane.`);
    }
    if (plane && plane !== ownerPlane) {
      throw new Error(`BLOCKED_CROSS_PLANE: Plane "${plane}" cannot invoke "${tool}" (owned by "${ownerPlane}").`);
    }
    if (!this.enabledPlanes.has(ownerPlane)) {
      throw new Error(`BLOCKED_PLANE_DISABLED: Plane "${ownerPlane}" is disabled in Command Center.`);
    }
    if (cartridgeId && this.skillsDag) {
      const node = typeof this.skillsDag.get === 'function'
        ? this.skillsDag.get(cartridgeId)
        : this.skillsDag.nodes?.get?.(cartridgeId);
      if (!node) throw new Error(`BLOCKED_UNKNOWN_CARTRIDGE: "${cartridgeId}" not mounted in Factory DAG.`);
      if (!node.allowedTools.includes(tool)) {
        throw new Error(`BLOCKED_CARTRIDGE_SCOPE: "${tool}" is not leased by cartridge "${cartridgeId}".`);
      }
    }

    const started = Date.now();
    const result = await this.dispatchTool(tool, args);
    const entry = {
      ts: new Date().toISOString(),
      plane: ownerPlane,
      tool,
      cartridgeId,
      ms: Date.now() - started,
      ok: true,
    };
    this.history.push(entry);
    return { plane: ownerPlane, tool, result, ms: entry.ms };
  }

  status() {
    return {
      tier: '3-tier-command-center',
      estop: this.estop,
      planes: Object.entries(PLANES).map(([key, def]) => ({
        key,
        id: def.id,
        title: def.title,
        enabled: this.enabledPlanes.has(key),
        toolCount: def.tools.length,
      })),
      factoryCartridges: this.skillsDag ? this.skillsDag.summary().count : 0,
      merkleRoot: this.skillsDag ? this.skillsDag.summary().merkleRoot : null,
      dispatchedCount: this.history.length,
    };
  }
}
