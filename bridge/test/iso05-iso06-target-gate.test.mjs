import test from "node:test";
import assert from "node:assert/strict";
import {
  ISO05_HEADER_BYTES,
  ISO05_MAX_LABEL_BYTES,
  Iso05TargetShard,
  decodeIso05Slot,
  encodeIso05Slot,
  verifyIso06PreDispatch,
} from "../src/iso05-iso06-target-gate.mjs";

test("ISO-05 fixed slot header is exactly 64 bytes with bounded metadata", () => {
  const longLabel = "A".repeat(200);
  const slot = encodeIso05Slot(7, {
    domain: "browser",
    kind: "span",
    authorityClass: "alink",
    label: longLabel,
    interactive: true,
    mutable: false,
    cursorPointer: true,
    epoch: 1413,
    handle: "13",
  });
  assert.equal(slot.byteLength, ISO05_HEADER_BYTES + ISO05_MAX_LABEL_BYTES);
  const decoded = decodeIso05Slot(slot);
  assert.equal(decoded.slotId, 7);
  assert.equal(decoded.epoch, 1413);
  assert.equal(decoded.domain, "browser");
  assert.equal(decoded.cursorPointer, true);
  assert.equal(decoded.label.length, ISO05_MAX_LABEL_BYTES);
});

test("ISO-05/ISO-06 works identically across browser, cli, mcp, api, and subagent targets", () => {
  const shard = new Iso05TargetShard();
  const targets = [
    { domain: "browser", kind: "span", authorityClass: "alink", label: "Next page", interactive: true, cursorPointer: true, epoch: 1, handle: "13" },
    { domain: "cli", kind: "subcommand", authorityClass: "admin", label: "deploy prod", interactive: true, mutable: true, epoch: 1, handle: "cli-01" },
    { domain: "mcp", kind: "tool", authorityClass: "destructive", label: "delete_record", interactive: true, mutable: true, epoch: 1, handle: "mcp-09" },
    { domain: "api", kind: "route", authorityClass: "POST:/v1/transfer", label: "Execute transfer", interactive: true, mutable: true, epoch: 1, handle: "api-04" },
    { domain: "subagent", kind: "actor", authorityClass: "read_only", label: "researcher", interactive: true, mutable: false, epoch: 1, handle: "ag-02" },
  ];

  for (const t of targets) {
    const entry = shard.indexTarget(t);
    const gate = shard.proofreadBeforeDispatch(entry.slotId, t);
    assert.equal(gate.ok, true);
    assert.equal(gate.code, "ISO06_OK");
    assert.equal(gate.action, "COMMIT_DISPATCH");
    assert.ok(entry.bytes <= ISO05_HEADER_BYTES + ISO05_MAX_LABEL_BYTES);
  }
});

test("ISO-06 blocks stale, mutated, obfuscated, and missing targets pre-dispatch", () => {
  const shard = new Iso05TargetShard();
  const base = {
    domain: "browser",
    kind: "span",
    authorityClass: "alink",
    label: "Confirm",
    interactive: true,
    mutable: false,
    cursorPointer: true,
    epoch: 1413,
    handle: "13",
  };
  const entry = shard.indexTarget(base);

  // Stale label mismatch
  const rLabel = shard.proofreadBeforeDispatch(entry.slotId, { ...base, label: "Delete" });
  assert.equal(rLabel.ok, false);
  assert.equal(rLabel.code, "ISO06_PROOFREAD_MISMATCH");
  assert.equal(rLabel.action, "ABORT_AND_REINDEX");
  assert.ok(rLabel.mismatches.includes("label"));

  // Dynamic class obfuscation fails strict check
  const rStrict = shard.proofreadBeforeDispatch(entry.slotId, { ...base, authorityClass: "css-x9k2a" });
  assert.equal(rStrict.ok, false);
  assert.equal(rStrict.code, "ISO06_PROOFREAD_MISMATCH");
  assert.ok(rStrict.mismatches.includes("authorityClass"));

  // Dynamic class obfuscation passes ONLY with explicit semantic fallback when kind/cursor/label/epoch match
  const rFallback = verifyIso06PreDispatch(
    shard.slots.get(entry.slotId),
    { ...base, authorityClass: "css-x9k2a" },
    { allowObfuscatedClassFallback: true }
  );
  assert.equal(rFallback.ok, true);
  assert.equal(rFallback.code, "ISO06_OK_SEMANTIC_FALLBACK");

  // Missing slot fails closed
  const rMissing = shard.proofreadBeforeDispatch(999, base);
  assert.equal(rMissing.ok, false);
  assert.equal(rMissing.code, "ISO06_PROOFREAD_MISMATCH");
  assert.ok(rMissing.mismatches.includes("missing_slot"));
});
