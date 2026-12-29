// Config + credential store for the bridge. Fail-closed defaults.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomHex } from './util.mjs';

export const DEFAULT_EXTENSION_ID = 'ogdnphheahbclolpnjfgemllkkekedag';
export const DEFAULT_PORT = 47821;

export function bridgeHome(override) {
  return path.resolve(override || process.env.VEKLOM_BRIDGE_HOME || path.join(process.env.APPDATA || os.homedir(), 'veklom-bridge'));
}

export function defaultConfig() {
  return {
    port: DEFAULT_PORT,
    extensionId: DEFAULT_EXTENSION_ID,
    allowedRoots: [],
    execAllow: ['git', 'where', 'hostname', 'whoami'],
    approvalTimeoutMs: 120000,
    autoApprove: ['browser_act:scroll', 'browser_act:fill'], // Band 1 safe-band: in-browser prep (scroll/fill/select) runs without nagging; clicks/nav/writes/exec still require approval
    maxReadBytes: 262144,
    braveApiKey: null, // optional Brave Search LLM Context API key (or set BRAVE_API_KEY env var)
    googleClientId: null, // optional Google Cloud OAuth 2.0 Client ID (or GOOGLE_CLIENT_ID env var)
    googleClientSecret: null, // optional Google Cloud OAuth 2.0 Client Secret (or GOOGLE_CLIENT_SECRET env var)
    councilUrl: 'http://127.0.0.1:4400/api/council/adjudicate', // terminalclicurrent Council Matrix hub
    councilMode: 'optional', // 'off' | 'optional' (non-interfering when :4400 offline) | 'strict' (fail-closed)
    veklomd: null, // optional absolute path to veklomd.exe for the read-only asset_query tool
    veklomdDb: null,
  };
}

function lockDown(file) {
  // Best-effort: restrict to the current user on Windows; chmod 600 elsewhere (done at write time).
  if (process.platform !== 'win32') return true;
  try {
    const user = process.env.USERNAME;
    if (!user) return false;
    execFileSync('icacls', [file, '/inheritance:r', '/grant:r', `${user}:F`], { stdio: 'ignore', windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

export class Store {
  constructor(home) {
    this.home = home;
    this.configFile = path.join(home, 'config.json');
    this.agentTokenFile = path.join(home, 'agent.token');
    this.operatorTokenFile = path.join(home, 'operator.token');
    this.estopFile = path.join(home, 'estop.flag');
    this.aclHardened = true;
  }

  init() {
    fs.mkdirSync(this.home, { recursive: true });
    this.aclHardened = lockDown(this.home) && this.aclHardened;
    if (!fs.existsSync(this.configFile)) this.saveConfig(defaultConfig());
    for (const f of [this.agentTokenFile, this.operatorTokenFile]) {
      if (!fs.existsSync(f)) {
        fs.writeFileSync(f, randomHex(32), { mode: 0o600 });
        if (!lockDown(f)) this.aclHardened = false;
      }
    }
    return this;
  }

  config() {
    const merged = { ...defaultConfig(), ...JSON.parse(fs.readFileSync(this.configFile, 'utf8')) };
    return merged;
  }

  saveConfig(cfg) {
    fs.writeFileSync(this.configFile, JSON.stringify(cfg, null, 2));
  }

  agentToken() {
    return fs.readFileSync(this.agentTokenFile, 'utf8').trim();
  }
  operatorToken() {
    return fs.readFileSync(this.operatorTokenFile, 'utf8').trim();
  }

  rotateOperatorToken() {
    const t = randomHex(32);
    fs.writeFileSync(this.operatorTokenFile, t, { mode: 0o600 });
    lockDown(this.operatorTokenFile);
    return t;
  }

  estopEngaged() {
    return fs.existsSync(this.estopFile);
  }
  setEstop(on) {
    if (on) fs.writeFileSync(this.estopFile, new Date().toISOString());
    else if (fs.existsSync(this.estopFile)) fs.unlinkSync(this.estopFile);
  }
}
