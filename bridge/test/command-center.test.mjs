import test from 'node:test';
import assert from 'node:assert/strict';
import { CommandCenter } from '../src/command-center.mjs';
import { SkillDagRegistry } from '../src/skills-dag.mjs';

test('CommandCenter: routes browser, computer, drive, and cli planes cleanly', async () => {
  const seen = [];
  const dag = new SkillDagRegistry();
  const cc = new CommandCenter({
    skillsDag: dag,
    dispatchTool: async (tool, args) => {
      seen.push(tool);
      return { tool, args, ok: true };
    },
  });

  const r1 = await cc.dispatch({ plane: 'browser', tool: 'browser_scan', cartridgeId: 'mochi-puff-companion' });
  const r2 = await cc.dispatch({ plane: 'drive', tool: 'fs_list', args: { path: '.' }, cartridgeId: 'mochi-puff-companion' });
  const r3 = await cc.dispatch({ plane: 'cli', tool: 'coinbase_read', args: { args: ['balance'] }, cartridgeId: 'tickr-financial-agent' });
  const r4 = await cc.dispatch({ plane: 'computer', tool: 'sys_info', cartridgeId: 'mochi-puff-companion' });

  assert.equal(r1.plane, 'browser');
  assert.equal(r2.plane, 'drive');
  assert.equal(r3.plane, 'cli');
  assert.equal(r4.plane, 'computer');
  assert.deepEqual(seen, ['browser_scan', 'fs_list', 'coinbase_read', 'sys_info']);
  assert.equal(cc.status().factoryCartridges >= 8, true);
});

test('CommandCenter: blocks cross-plane escalation, out-of-cartridge tools, and E-STOP', async () => {
  const dag = new SkillDagRegistry();
  const cc = new CommandCenter({
    skillsDag: dag,
    dispatchTool: async () => ({ ok: true }),
  });

  // Browser plane trying to call Coinbase CLI -> BLOCKED
  await assert.rejects(
    () => cc.dispatch({ plane: 'browser', tool: 'coinbase_write' }),
    /BLOCKED_CROSS_PLANE/
  );

  // Mochi Puff companion trying to execute Coinbase trade -> BLOCKED by cartridge scope
  await assert.rejects(
    () => cc.dispatch({ plane: 'cli', tool: 'coinbase_write', cartridgeId: 'mochi-puff-companion' }),
    /BLOCKED_CARTRIDGE_SCOPE/
  );

  // E-STOP halts all planes immediately
  cc.triggerEstop('test_halt');
  await assert.rejects(
    () => cc.dispatch({ plane: 'browser', tool: 'browser_scan' }),
    /HTTP_423_ESTOP/
  );
  cc.resumeEstop();
  const ok = await cc.dispatch({ plane: 'browser', tool: 'browser_scan' });
  assert.equal(ok.plane, 'browser');
});
