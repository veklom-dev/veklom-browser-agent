// Veklom Native Coinbase CLI + MCP Governed Bridge
// Enforces fail-closed read/write separation, --dry-run pre-checks, x402 max_amount ceilings,
// and zero-secret stdio MCP launcher configuration for @coinbase/coinbase-cli.

import { existsSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const READ_SUBCOMMANDS = new Set([
  'balance',
  'fees',
  'env',
  'products',
  'version',
  '--version',
  'portfolios list',
  'portfolios get',
  'orders list',
  'orders get',
  'orders fills',
  'orders preview',
  'convert quote',
  'convert get',
  'x402 resources',
]);

const WRITE_SUBCOMMANDS = new Set([
  'orders create',
  'orders edit',
  'orders cancel',
  'orders close-position',
  'convert execute',
  'transfer',
  'portfolios create',
  'portfolios edit',
  'portfolios delete',
  'x402 fetch',
  'x402 pay',
  'feedback',
]);

const UNSAFE_ARG_RE = /[;&|`$<>\r\n]/;
export const DEFAULT_X402_MAX_ATOMIC_USDC = 1_000_000; // 1.00 USDC (6 decimals)

export function classifyCoinbaseArgs(args) {
  if (!Array.isArray(args) || args.length === 0) {
    return { kind: 'blocked', reason: 'Empty coinbase arguments.' };
  }
  for (const a of args) {
    if (typeof a !== 'string' || UNSAFE_ARG_RE.test(a)) {
      return { kind: 'blocked', reason: `Unsafe argument rejected: ${String(a)}` };
    }
  }
  const two = args.length >= 2 ? `${args[0]} ${args[1]}`.toLowerCase() : '';
  const one = String(args[0]).toLowerCase();
  const isDryRun = args.includes('--dry-run') || args.includes('--template');

  if (WRITE_SUBCOMMANDS.has(two) || WRITE_SUBCOMMANDS.has(one)) {
    if (isDryRun) {
      return { kind: 'read', command: two || one, dryRun: true };
    }
    return { kind: 'write', command: two || one, dryRun: false };
  }
  if (READ_SUBCOMMANDS.has(two) || READ_SUBCOMMANDS.has(one)) {
    return { kind: 'read', command: two || one, dryRun: isDryRun };
  }
  return { kind: 'blocked', reason: `Unrecognized coinbase subcommand: ${two || one}` };
}

export function validateX402Ceiling(args, maxAtomicUsdc = DEFAULT_X402_MAX_ATOMIC_USDC) {
  const two = args.length >= 2 ? `${args[0]} ${args[1]}`.toLowerCase() : '';
  if (two !== 'x402 fetch' && two !== 'x402 pay') return { ok: true };
  if (args.includes('--dry-run') || args.includes('--template')) return { ok: true };

  const maxArg = args.find((a) => a.startsWith('max_amount='));
  if (!maxArg) {
    return {
      ok: false,
      reason: `x402 payment requires explicit max_amount=<atomic_usdc> (ceiling <= ${maxAtomicUsdc}).`,
    };
  }
  const val = Number(maxArg.slice('max_amount='.length));
  if (!Number.isFinite(val) || val <= 0 || val > maxAtomicUsdc) {
    return {
      ok: false,
      reason: `x402 max_amount=${val} exceeds governed ceiling (${maxAtomicUsdc} atomic USDC).`,
    };
  }
  return { ok: true, maxAmount: val };
}

export async function runCoinbaseCli(args, { approved = false, maxAtomicUsdc = DEFAULT_X402_MAX_ATOMIC_USDC, timeoutMs = 15_000 } = {}) {
  const cls = classifyCoinbaseArgs(args);
  if (cls.kind === 'blocked') {
    throw new Error(`BLOCKED: ${cls.reason}`);
  }
  const ceiling = validateX402Ceiling(args, maxAtomicUsdc);
  if (!ceiling.ok) {
    throw new Error(`BLOCKED: ${ceiling.reason}`);
  }
  if (cls.kind === 'write' && !approved) {
    throw new Error(`APPROVAL_REQUIRED: "${cls.command}" is a state-changing Coinbase action. Run with --dry-run first or supply human approval.`);
  }

  // Launch the npm entry point directly. Windows .cmd shims require a shell.
  let bin = 'coinbase';
  let argv = args;
  if (process.platform === 'win32') {
    const prefix = (process.env.PATH || '').split(delimiter).find(dir =>
      isAbsolute(dir) && existsSync(join(dir, 'coinbase.cmd')));
    if (!prefix) throw new Error('Coinbase npm CLI missing from PATH');
    const entry = join(prefix, 'node_modules', '@coinbase', 'coinbase-cli', 'dist', 'index.js');
    if (!existsSync(entry)) throw new Error('Coinbase npm entry point unavailable');
    bin = process.execPath;
    argv = [entry, ...args];
  }
  const { stdout, stderr } = await execFileAsync(bin, argv, {
    timeout: timeoutMs,
    windowsHide: true,
    shell: false,
  });
  return {
    ok: true,
    kind: cls.kind,
    command: cls.command,
    stdout: String(stdout || '').trim(),
    stderr: String(stderr || '').trim(),
  };
}

export function getCoinbaseMcpConfig(envName = null) {
  const args = envName ? ['--env', String(envName), 'mcp'] : ['mcp'];
  return {
    mcpServers: {
      coinbase: {
        command: 'coinbase',
        args,
      },
    },
  };
}
