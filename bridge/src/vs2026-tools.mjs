import fs from 'node:fs';
import path from 'node:path';

/**
 * Read-only VS 2026 Pro skill helpers (compatible with vbridge REST/MCP & extension).
 * Mirrors:
 *   - /vs2026-modernize
 *   - /vs2026-msbuild
 */
export function auditModernizeTarget(targetPath) {
  const abs = path.resolve(targetPath);
  if (!fs.existsSync(abs)) {
    return { ok: false, error: 'TARGET_NOT_FOUND', targetPath: abs };
  }
  const text = fs.readFileSync(abs, 'utf8');
  const findings = [];

  if (/net4[0-9]|net4[0-9][0-9]/i.test(text)) {
    findings.push({ id: 'MOD-TFM-LEGACY', severity: 'high', message: 'Legacy .NET Framework target detected; consider migrating to modern .NET.' });
  }
  if (/<LanguageStandard>stdcpp1[147]<\/LanguageStandard>/i.test(text)) {
    findings.push({ id: 'MOD-CPP-STD', severity: 'medium', message: 'Older C++ standard detected; consider /std:c++20 or /std:c++latest.' });
  }
  if (/strcpy|sprintf|gets\(/i.test(text)) {
    findings.push({ id: 'MOD-UNSAFE-C', severity: 'high', message: 'Unsafe C string/buffer API detected; prefer bounded equivalents.' });
  }

  return {
    ok: true,
    skill: 'vs2026-modernize',
    mode: 'read_only_audit',
    targetPath: abs,
    findingsCount: findings.length,
    findings,
  };
}

export function diagnoseMsbuildProject(targetPath) {
  const abs = path.resolve(targetPath);
  if (!fs.existsSync(abs)) {
    return { ok: false, error: 'TARGET_NOT_FOUND', targetPath: abs };
  }
  const ext = path.extname(abs).toLowerCase();
  const supported = ['.sln', '.csproj', '.vcxproj', '.props', '.targets'];
  if (!supported.includes(ext)) {
    return { ok: false, error: 'UNSUPPORTED_EXTENSION', ext, supported };
  }
  const text = fs.readFileSync(abs, 'utf8');
  const warnings = [];
  const tfmMatch = text.match(/<TargetFramework(?:s)?>([^<]+)<\/TargetFramework(?:s)?>/i);
  const toolsetMatch = text.match(/<PlatformToolset>([^<]+)<\/PlatformToolset>/i);

  if (ext === '.vcxproj' && !toolsetMatch) {
    warnings.push({ id: 'MSB-TOOLSET-MISSING', message: 'No explicit <PlatformToolset> declared in .vcxproj.' });
  }
  if (text.includes('LNK2019') || text.includes('LNK2005')) {
    warnings.push({ id: 'MSB-LINKER-LOG', message: 'Linker error token detected in file content.' });
  }

  return {
    ok: true,
    skill: 'vs2026-msbuild',
    mode: 'read_only_diagnose',
    targetPath: abs,
    extension: ext,
    targetFramework: tfmMatch ? tfmMatch[1] : null,
    platformToolset: toolsetMatch ? toolsetMatch[1] : null,
    warnings,
    recommendedCommand: `msbuild "${abs}" /m /bl /v:minimal`,
  };
}
