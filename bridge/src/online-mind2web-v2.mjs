// Online-Mind2Web v2 submission schema validator & packager.
// Schema: online-mind2web-v2
// Enforces factual-only action_history, contiguous step indices, and screenshot presence.
import fs from 'node:fs';
import path from 'node:path';

export const SCHEMA_VERSION = 'online-mind2web-v2';

export function validateMind2WebV2Task(payload, options = {}) {
  const errors = [];
  if (!payload || typeof payload !== 'object') {
    return { valid: false, errors: ['PAYLOAD_NOT_OBJECT'] };
  }
  if (payload.schema_version !== SCHEMA_VERSION) {
    errors.push(`INVALID_SCHEMA_VERSION:${String(payload.schema_version)}`);
  }
  for (const field of ['task', 'task_id', 'agent_final_answer']) {
    if (typeof payload[field] !== 'string' || payload[field].trim() === '') {
      errors.push(`MISSING_OR_EMPTY_${field.toUpperCase()}`);
    }
  }
  if (!Number.isInteger(payload.reference_length) || payload.reference_length < 0) {
    errors.push('INVALID_REFERENCE_LENGTH');
  }
  if (!Array.isArray(payload.action_history) || payload.action_history.length === 0) {
    errors.push('EMPTY_ACTION_HISTORY');
    return { valid: false, errors };
  }

  payload.action_history.forEach((step, idx) => {
    if (!step || typeof step !== 'object') {
      errors.push(`STEP_${idx}_NOT_OBJECT`);
      return;
    }
    if (step.step !== idx) {
      errors.push(`STEP_INDEX_MISMATCH_AT_${idx}:got_${step.step}`);
    }
    if (typeof step.screenshot !== 'string' || !/^\d{4}\.png$/.test(step.screenshot)) {
      errors.push(`INVALID_SCREENSHOT_NAME_AT_${idx}:${step.screenshot}`);
    }
    if (typeof step.url !== 'string' || !/^https?:\/\//.test(step.url)) {
      errors.push(`INVALID_URL_AT_${idx}:${step.url}`);
    }
    if (typeof step.action !== 'string' || step.action.trim() === '') {
      errors.push(`MISSING_ACTION_AT_${idx}`);
    }
    if (typeof step.thought !== 'string' || step.thought.trim() === '') {
      errors.push(`MISSING_THOUGHT_AT_${idx}`);
    }
    if (options.trajectoryDir) {
      const shotPath = path.join(options.trajectoryDir, step.screenshot || '');
      if (!fs.existsSync(shotPath)) {
        errors.push(`MISSING_SCREENSHOT_FILE_AT_${idx}:${step.screenshot}`);
      }
    }
  });

  return { valid: errors.length === 0, errors };
}

export function writeMind2WebV2TaskPack(baseDir, payload, screenshotBuffers = {}) {
  const taskDir = path.join(baseDir, payload.task_id);
  const trajDir = path.join(taskDir, 'trajectory');
  fs.mkdirSync(trajDir, { recursive: true });
  for (const [filename, buf] of Object.entries(screenshotBuffers)) {
    fs.writeFileSync(path.join(trajDir, filename), buf);
  }
  const check = validateMind2WebV2Task(payload, { trajectoryDir: trajDir });
  if (!check.valid) {
    throw new Error(`INVALID_MIND2WEB_V2_PACK:${check.errors.join(',')}`);
  }
  const resultPath = path.join(taskDir, 'result.json');
  fs.writeFileSync(resultPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  return { taskDir, resultPath, trajDir, valid: true };
}
