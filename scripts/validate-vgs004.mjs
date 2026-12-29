#!/usr/bin/env node
/**
 * VEKLOM VGS-004 Automated Repository Compliance Validator (zero external deps).
 * Enforces:
 *   1. All 21 required VGS-004 sections present in README.md
 *   2. Zero broken M365/Copilot chat links or stray HTML <span> artifacts
 *   3. Zero secret patterns in README.md or veklom.yaml
 *   4. veklom.yaml required top-level blocks + VGS-004 header
 *   5. No VERIFIED capability without non-empty evidence_ids
 *   6. execution_authority_granted: false & rights_granted_by_manifest: false
 *   7. government_endorsement_claimed: false & regulatory_certification_claimed: false
 */
import fs from "node:fs";
import path from "node:path";

const targetDir = path.resolve(process.argv[2] || ".");
const readmePath = path.join(targetDir, "README.md");
const yamlPath = path.join(targetDir, "veklom.yaml");

const errors = [];
const checks = [];

function check(id, ok, detail) {
  checks.push({ id, passed: Boolean(ok), detail });
  if (!ok) errors.push(`${id}: ${detail}`);
}

if (!fs.existsSync(readmePath)) {
  console.error(`FAIL: Missing ${readmePath}`);
  process.exit(1);
}
if (!fs.existsSync(yamlPath)) {
  console.error(`FAIL: Missing ${yamlPath}`);
  process.exit(1);
}

const readme = fs.readFileSync(readmePath, "utf8");
const yaml = fs.readFileSync(yamlPath, "utf8");

// 1. All 21 numbered sections in README.md
for (let i = 1; i <= 21; i++) {
  const num = String(i).padStart(2, "0");
  const re = new RegExp(`^#\\s+${num}\\.\\s+`, "m");
  check(`readme_section_${num}`, re.test(readme), `Section # ${num}. present`);
}

// 2. No leaked Copilot links or HTML span residue
check(
  "readme_no_m365_copilot_links",
  !readme.includes("cr.m365copilotapp.svc.cloud.microsoft"),
  "No broken M365 Copilot chat links"
);
check(
  "readme_no_attribution_spans",
  !/<span\s+attribution=/i.test(readme),
  "No pasted HTML attribution spans"
);

// 3. Secret scan
const secretRe = /(sk_test_[A-Za-z0-9]{10,}|sk_live_[A-Za-z0-9]{10,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY)/;
check("no_secrets_readme", !secretRe.test(readme), "No secret patterns in README.md");
check("no_secrets_yaml", !secretRe.test(yaml), "No secret patterns in veklom.yaml");

// 4. Required top-level YAML blocks
const requiredBlocks = [
  "schema",
  "organization",
  "product",
  "repository",
  "capabilities",
  "limitations",
  "architecture",
  "distribution",
  "verification",
  "security",
  "privacy",
  "intellectual_property",
  "licensing",
  "commercial",
  "discovery",
  "governance",
  "roadmap",
  "support",
  "contributions",
  "legal",
  "manifest",
];
for (const b of requiredBlocks) {
  check(`yaml_block_${b}`, new RegExp(`^${b}:`, "m").test(yaml), `Top-level block '${b}:' present`);
}

// 5. VGS-004 ID and non-authorization / disclaimer invariants
check("yaml_schema_vgs004", /id:\s*"VGS-004"/.test(yaml), 'schema.id == "VGS-004"');
check(
  "yaml_no_execution_authority",
  /execution_authority_granted:\s*false/.test(yaml),
  "execution_authority_granted must be false"
);
check(
  "yaml_no_rights_granted",
  /rights_granted_by_manifest:\s*false/.test(yaml),
  "rights_granted_by_manifest must be false"
);
check(
  "yaml_no_gov_endorsement",
  /government_endorsement_claimed:\s*false/.test(yaml),
  "government_endorsement_claimed must be false"
);
check(
  "yaml_no_reg_cert",
  /regulatory_certification_claimed:\s*false/.test(yaml),
  "regulatory_certification_claimed must be false"
);

// 6. Fail closed if any capability is marked VERIFIED with empty evidence_ids: []
const capSectionMatch = yaml.match(/^capabilities:\s*\r?\n([\s\S]*?)(?=^[a-z_]+:|$(?!\r?\n))/m);
const capSection = capSectionMatch ? capSectionMatch[1] : "";
const capBlocks = capSection.split(/\r?\n\s*-\s+id:\s*/).slice(1);
let unsupportedVerified = [];
for (const block of capBlocks) {
  const idMatch = block.match(/^"?([^"\r\n]+)"?/);
  const capId = idMatch ? idMatch[1] : "UNKNOWN";
  const statusMatch = block.match(/status:\s*"?([A-Z_]+)"?/);
  const status = statusMatch ? statusMatch[1] : "";
  if (status === "VERIFIED") {
    const emptyInline = /evidence_ids:\s*\[\s*\]/.test(block);
    const hasListItem = /evidence_ids:\s*\r?\n\s*-\s+/.test(block);
    const hasNonEmptyInline = /evidence_ids:\s*\[\s*[^\s\]]/.test(block);
    if (emptyInline || (!hasListItem && !hasNonEmptyInline)) {
      unsupportedVerified.push(capId);
    }
  }
}
check(
  "yaml_verified_capabilities_have_evidence",
  unsupportedVerified.length === 0,
  unsupportedVerified.length === 0
    ? "No unsupported VERIFIED capability claims"
    : `Unsupported VERIFIED without evidence_ids: ${unsupportedVerified.join(", ")}`
);

const report = {
  schema: "veklom.vgs004_validation.v1",
  target: targetDir,
  ok: errors.length === 0,
  passed_checks: checks.filter((c) => c.passed).length,
  failed_checks: errors.length,
  total_checks: checks.length,
  errors,
};

console.log(JSON.stringify(report, null, 2));
process.exit(errors.length === 0 ? 0 : 1);
