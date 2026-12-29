/**
 * VEKLOM Universal AI Provider, Framework & SIEM Drop-In Adapters
 * Wraps tool/action calls BEFORE execution with veklom.native_state_governance.v1.
 * Bilingual labels: en-CA / fr-CA (OQLF Québécois).
 */

import { evaluateNativeState } from '../sdk/ts/veklomNativeState.mjs';

export const BILINGUAL_LABELS = Object.freeze({
  'en-CA': {
    ALLOW: 'Action verified and permitted.',
    BLOCK: 'Action blocked fail-closed (Attack Immunity: $0.00 charged).',
    ESTOP_HALT: 'Emergency Stop latched (HTTP 423).',
  },
  'fr-CA': {
    ALLOW: 'Action vérifiée et autorisée.',
    BLOCK: 'Action bloquée par sécurité (Immunité aux attaques : 0,00 $ facturé).',
    ESTOP_HALT: 'Arrêt d’urgence enclenché (HTTP 423).',
  },
});

function wrapProvider(providerName, toolName, args, governanceInput, executor, locale = 'en-CA') {
  const verdict = evaluateNativeState(governanceInput);
  const labels = BILINGUAL_LABELS[locale] || BILINGUAL_LABELS['en-CA'];
  if (!verdict.allowed) {
    return {
      provider: providerName,
      toolName,
      executed: false,
      result: null,
      verdict,
      message: labels[verdict.decision] || labels.BLOCK,
    };
  }
  const result = typeof executor === 'function' ? executor(args) : null;
  return {
    provider: providerName,
    toolName,
    executed: true,
    result,
    verdict,
    message: labels.ALLOW,
  };
}

export const wrapOpenAIToolCall = (toolCall, gov, exec, locale) =>
  wrapProvider('openai', toolCall?.function?.name || 'unknown', toolCall?.function?.arguments, gov, exec, locale);

export const wrapAnthropicToolUse = (toolUse, gov, exec, locale) =>
  wrapProvider('anthropic', toolUse?.name || 'unknown', toolUse?.input, gov, exec, locale);

export const wrapGrokToolCall = (toolCall, gov, exec, locale) =>
  wrapProvider('xai-grok', toolCall?.function?.name || 'unknown', toolCall?.function?.arguments, gov, exec, locale);

export const wrapNvidiaNimAction = (action, gov, exec, locale) =>
  wrapProvider('nvidia-nim', action?.name || 'unknown', action?.payload, gov, exec, locale);

export const wrapGeminiFunctionCall = (fnCall, gov, exec, locale) =>
  wrapProvider('google-gemini', fnCall?.name || 'unknown', fnCall?.args, gov, exec, locale);

export const wrapLocalModelAction = (action, gov, exec, locale) =>
  wrapProvider('apple-ollama-local', action?.name || 'unknown', action?.args, gov, exec, locale);

export function wrapAgentFrameworkMiddleware(framework, govResolver, locale = 'en-CA') {
  return function middleware(toolName, args, next) {
    const gov = typeof govResolver === 'function' ? govResolver(toolName, args) : govResolver;
    return wrapProvider(String(framework || 'agent-framework'), toolName, args, gov, next, locale);
  };
}

/** Formats a Microsoft Sentinel / Splunk / QRadar CEF audit record. */
export function formatSiemCefEvent(verdict, { vendor = 'VeklomInc', product = 'NativeStateOverlay', version = '1.2.0' } = {}) {
  const sev = verdict.decision === 'ALLOW' ? 1 : verdict.decision === 'ESTOP_HALT' ? 10 : 7;
  const reasons = (verdict.reasons || []).join(',') || 'NONE';
  return `CEF:0|${vendor}|${product}|${version}|${verdict.decision}|VEKLOM Governance ${verdict.decision}|${sev}|status=${verdict.httpStatus} mask=${verdict.faultMask} chargeMicroUsdc=${verdict.chargeMicroUsdc} reasons=${reasons} entryHash=${verdict.receipt?.entryHash || ''}`;
}
