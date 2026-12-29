import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatSiemCefEvent,
  wrapAgentFrameworkMiddleware,
  wrapAnthropicToolUse,
  wrapGeminiFunctionCall,
  wrapGrokToolCall,
  wrapLocalModelAction,
  wrapNvidiaNimAction,
  wrapOpenAIToolCall,
} from './adapters.mjs';

const goodGov = (p = {}) => ({
  expectedStateHash: 'a'.repeat(64),
  observedStateHash: 'a'.repeat(64),
  expectedTargetId: 'btn-ok',
  observedTargetId: 'btn-ok',
  expectedEpoch: 2,
  observedEpoch: 2,
  highwaterEpoch: 1,
  ...p,
});

test('All 6 AI provider wrappers + framework middleware + CEF SIEM + fr-CA labels work cleanly', () => {
  let runs = 0;
  const exec = () => { runs += 1; return 'executed'; };

  assert.equal(wrapOpenAIToolCall({ function: { name: 'click', arguments: {} } }, goodGov(), exec).executed, true);
  assert.equal(wrapAnthropicToolUse({ name: 'click', input: {} }, goodGov(), exec).executed, true);
  assert.equal(wrapGrokToolCall({ function: { name: 'click', arguments: {} } }, goodGov(), exec).executed, true);
  assert.equal(wrapNvidiaNimAction({ name: 'guard', payload: {} }, goodGov(), exec).executed, true);
  assert.equal(wrapGeminiFunctionCall({ name: 'click', args: {} }, goodGov(), exec).executed, true);
  assert.equal(wrapLocalModelAction({ name: 'click', args: {} }, goodGov(), exec).executed, true);
  assert.equal(runs, 6);

  // Blocked call never invokes executor & returns fr-CA message + $0.00 charge
  const blocked = wrapOpenAIToolCall(
    { function: { name: 'transfer', arguments: {} } },
    goodGov({ observedTargetId: 'spoofed' }),
    exec,
    'fr-CA'
  );
  assert.equal(blocked.executed, false);
  assert.equal(runs, 6);
  assert.equal(blocked.verdict.chargeMicroUsdc, 0);
  assert.match(blocked.message, /Immunité aux attaques/);

  const mw = wrapAgentFrameworkMiddleware('langchain', () => goodGov());
  assert.equal(mw('search', { q: 'x' }, exec).executed, true);
  assert.equal(runs, 7);

  const cef = formatSiemCefEvent(blocked.verdict);
  assert.match(cef, /^CEF:0\|VeklomInc\|NativeStateOverlay\|1\.2\.0\|BLOCK\|/);
  assert.match(cef, /chargeMicroUsdc=0/);
});
