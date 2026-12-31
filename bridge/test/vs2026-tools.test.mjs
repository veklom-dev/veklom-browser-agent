import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { auditModernizeTarget, diagnoseMsbuildProject } from '../src/vs2026-tools.mjs';

test('vs2026-modernize: flags legacy net48 and older C++ standard', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vklm-vs2026-'));
  try {
    const file = path.join(dir, 'App.vcxproj');
    fs.writeFileSync(file, '<Project><TargetFramework>net48</TargetFramework><LanguageStandard>stdcpp14</LanguageStandard></Project>');
    const res = auditModernizeTarget(file);
    assert.equal(res.ok, true);
    assert.equal(res.skill, 'vs2026-modernize');
    assert.equal(res.findingsCount, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('vs2026-msbuild: extracts targetFramework and recommends /bl command', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vklm-msb-'));
  try {
    const file = path.join(dir, 'App.csproj');
    fs.writeFileSync(file, '<Project><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>');
    const res = diagnoseMsbuildProject(file);
    assert.equal(res.ok, true);
    assert.equal(res.skill, 'vs2026-msbuild');
    assert.equal(res.targetFramework, 'net8.0');
    assert.match(res.recommendedCommand, /\/bl/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('vs2026-tools: fails closed on missing target', () => {
  assert.equal(auditModernizeTarget('Z:\\does-not-exist\\nope.csproj').ok, false);
  assert.equal(diagnoseMsbuildProject('Z:\\does-not-exist\\nope.csproj').ok, false);
});
