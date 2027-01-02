import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  SCHEMA_VERSION,
  validateMind2WebV2Task,
  writeMind2WebV2TaskPack,
} from '../src/online-mind2web-v2.mjs';

const VALID_PNG_HEADER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function samplePayload() {
  return {
    schema_version: SCHEMA_VERSION,
    task: 'Open the pricing table on example.com',
    task_id: 'task_demo_0001',
    agent_final_answer: 'The pricing table is visible.',
    reference_length: 2,
    action_history: [
      {
        step: 0,
        screenshot: '0000.png',
        url: 'https://example.com/',
        action: 'page -> NAVIGATE -> Initial navigation to provided URL',
        action_status: null,
        thought: 'Navigating to the target starting URL.',
      },
      {
        step: 1,
        screenshot: '0001.png',
        url: 'https://example.com/pricing',
        action: 'CLICK coords(120, 40) -> click Pricing link | SUCCESS',
        action_status: 'SUCCESS',
        thought: 'Opening the pricing page.',
      },
    ],
  };
}

test('online-mind2web-v2: accepts valid pack with matching screenshots', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'om2w-v2-'));
  try {
    const res = writeMind2WebV2TaskPack(dir, samplePayload(), {
      '0000.png': VALID_PNG_HEADER,
      '0001.png': VALID_PNG_HEADER,
    });
    assert.equal(res.valid, true);
    assert.equal(fs.existsSync(res.resultPath), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('online-mind2web-v2: rejects missing screenshot file, step gap, and wrong schema', () => {
  const bad = samplePayload();
  bad.schema_version = 'online-mind2web-v1';
  bad.action_history[1].step = 2;
  const check = validateMind2WebV2Task(bad);
  assert.equal(check.valid, false);
  assert.ok(check.errors.some((e) => e.startsWith('INVALID_SCHEMA_VERSION')));
  assert.ok(check.errors.some((e) => e.startsWith('STEP_INDEX_MISMATCH_AT_1')));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'om2w-v2-miss-'));
  try {
    assert.throws(
      () => writeMind2WebV2TaskPack(dir, samplePayload(), { '0000.png': VALID_PNG_HEADER }),
      /MISSING_SCREENSHOT_FILE_AT_1/
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
