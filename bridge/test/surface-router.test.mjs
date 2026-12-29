import test from 'node:test';
import assert from 'node:assert/strict';
import { selectExecutionSurface } from '../src/surface-router.mjs';

test('selectExecutionSurface respects strict priority order', () => {
  assert.equal(selectExecutionSurface({ hasDirectApi: true, hasDom: true, readOnlyHint: true }).surface, 'API');
  assert.equal(selectExecutionSurface({ isCliTask: true, isFileTask: true, readOnlyHint: true }).surface, 'CLI');
  assert.equal(selectExecutionSurface({ isFileTask: true, hasDom: true, readOnlyHint: true }).surface, 'LOCAL_DRIVE');
  assert.equal(selectExecutionSurface({ isNativeDesktopApp: true, hasDom: true, readOnlyHint: true }).surface, 'DESKTOP_VNCI');
  assert.equal(selectExecutionSurface({ hasWebMcp: true, hasDom: true, readOnlyHint: true }).surface, 'BROWSER_WEBMCP');
  assert.equal(selectExecutionSurface({ hasDom: true, readOnlyHint: true }).surface, 'BROWSER_DOM');

  const fb = selectExecutionSurface({ readOnlyHint: true });
  assert.equal(fb.surface, 'VISUAL_FALLBACK');
  assert.equal(fb.requiresHumanApproval, true);
});

test('selectExecutionSurface blocks E-Stop on every surface', () => {
  const res = selectExecutionSurface({
    isNativeDesktopApp: true,
    action: 'click_button',
    readOnlyHint: true,
    eStopActive: true,
  });
  assert.equal(res.governance.tier, 'TIER_3_FORBIDDEN');
  assert.equal(res.governance.allow, false);
});
