// Unified Multi-Domain Surface Router (Priority Stack).
// Routes any task intent to the lowest-overhead safe execution surface:
//   1. API  ->  2. CLI  ->  3. LOCAL_DRIVE  ->  4. DESKTOP_VNCI
//   5. BROWSER_WEBMCP  ->  6. BROWSER_DOM  ->  7. VISUAL_FALLBACK

import { evaluateCascade } from './authority-cascade.mjs';

export const SURFACE_PRIORITY = Object.freeze([
  'API',
  'CLI',
  'LOCAL_DRIVE',
  'DESKTOP_VNCI',
  'BROWSER_WEBMCP',
  'BROWSER_DOM',
  'VISUAL_FALLBACK',
]);

export function selectExecutionSurface(intent = {}) {
  const {
    hasDirectApi = false,
    isCliTask = false,
    isFileTask = false,
    isNativeDesktopApp = false,
    hasWebMcp = false,
    hasDom = false,
    action = '',
    origin = '',
    exposedTo = [],
    readOnlyHint = false,
    consequentialHint = false,
    untrustedContentHint = false,
    eStopActive = false,
    hasValidPermit = false,
  } = intent;

  let surface = 'VISUAL_FALLBACK';
  let adapter = 'vision-fallback';
  let requiresHumanApproval = true;

  if (hasDirectApi) {
    surface = 'API';
    adapter = 'http-api';
    requiresHumanApproval = Boolean(consequentialHint);
  } else if (isCliTask) {
    surface = 'CLI';
    adapter = 'bridge/bin/vbridge.mjs';
    requiresHumanApproval = !readOnlyHint;
  } else if (isFileTask) {
    surface = 'LOCAL_DRIVE';
    adapter = 'bridge/src/tools.mjs';
    requiresHumanApproval = !readOnlyHint;
  } else if (isNativeDesktopApp) {
    surface = 'DESKTOP_VNCI';
    adapter = 'vdx/vdx001_2.py';
    requiresHumanApproval = !readOnlyHint;
  } else if (hasWebMcp) {
    surface = 'BROWSER_WEBMCP';
    adapter = 'document.modelContext';
    requiresHumanApproval = Boolean(consequentialHint);
  } else if (hasDom) {
    surface = 'BROWSER_DOM';
    adapter = 'vdx/vdx002_browser_guard.py';
    requiresHumanApproval = Boolean(consequentialHint);
  }

  const governance = evaluateCascade({
    action,
    origin,
    exposedTo,
    readOnlyHint,
    consequentialHint: consequentialHint || surface === 'VISUAL_FALLBACK',
    untrustedContentHint,
    eStopActive,
    hasValidPermit,
  });

  return {
    surface,
    priorityRank: SURFACE_PRIORITY.indexOf(surface) + 1,
    adapter,
    requiresHumanApproval: governance.requiresApproval || requiresHumanApproval,
    governance,
  };
}
