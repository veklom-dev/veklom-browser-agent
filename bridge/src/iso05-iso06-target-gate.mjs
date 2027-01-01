/**
 * VEKLOM RCPT-1413 — ISO-05 Compact Target Shard & ISO-06 Kinetic Proofreading Gate
 * Schema: veklom.iso05_iso06_target_index.v1
 *
 * Zero-dependency reference module transferring the browser ISO-05/ISO-06 pattern
 * across browser, cli, mcp, api, and subagent target descriptors.
 *
 * Slot binary layout (64-byte fixed header, little-endian):
 *   0..3   u32  magic            (0x354F5349 = "ISO5")
 *   4..5   u16  schemaVersion    (1)
 *   6      u8   domainCode       (0=browser,1=cli,2=mcp,3=api,4=subagent)
 *   7      u8   flags            (bit0=interactive, bit1=mutable, bit2=cursorPointer, bit3=obfuscatedClass)
 *   8..11  u32  slotId           (numeric offset / index in shard)
 *   12..15 u32  epoch            (monotonic observation epoch)
 *   16..23 u64  kindHash         (FNV-1a 64-bit truncated to u32 x2 of kind/tag)
 *   24..31 u64  classHash        (FNV-1a 64-bit of authority/class)
 *   32..39 u64  labelHash        (FNV-1a 64-bit of bounded visible label)
 *   40..47 u64  semanticHash     (FNV-1a 64-bit of domain|kind|interactive|mutable|label — obfuscation-resilient)
 *   48..51 u32  bidOrHandle      (numeric handle hash)
 *   52..55 u32  metaLength       (byte length of bounded UTF-8 label metadata following header)
 *   56..63 u64  reserved         (0)
 */

export const ISO05_MAGIC = 0x354f5349; // "ISO5"
export const ISO05_SCHEMA_VERSION = 1;
export const ISO05_HEADER_BYTES = 64;
export const ISO05_MAX_LABEL_BYTES = 64;
export const ISO05_SCHEMA_ID = "veklom.iso05_iso06_target_index.v1";

export const DOMAIN_CODES = Object.freeze({
  browser: 0,
  cli: 1,
  mcp: 2,
  api: 3,
  subagent: 4,
});

const CODE_TO_DOMAIN = Object.freeze(
  Object.fromEntries(Object.entries(DOMAIN_CODES).map(([k, v]) => [v, k]))
);

export function fnv1a64(input) {
  const str = String(input ?? "");
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < str.length; i += 1) {
    h ^= BigInt(str.charCodeAt(i));
    h = (h * prime) & mask;
  }
  return h;
}

export function fnv1a32(input) {
  const str = String(input ?? "");
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function normalizeLabel(label) {
  return String(label ?? "").trim().replace(/\s+/g, " ").slice(0, ISO05_MAX_LABEL_BYTES);
}

function packFlags(desc) {
  let flags = 0;
  if (desc.interactive) flags |= 1 << 0;
  if (desc.mutable) flags |= 1 << 1;
  if (desc.cursorPointer) flags |= 1 << 2;
  if (desc.obfuscatedClass) flags |= 1 << 3;
  return flags;
}

export function normalizeDescriptor(raw) {
  const domain = String(raw?.domain ?? "browser").toLowerCase();
  if (!(domain in DOMAIN_CODES)) {
    throw new Error(`ISO05_INVALID_DOMAIN:${domain}`);
  }
  const kind = String(raw?.kind ?? "").trim().toLowerCase();
  const authorityClass = String(raw?.authorityClass ?? raw?.className ?? "").trim();
  const label = normalizeLabel(raw?.label ?? raw?.text ?? "");
  const interactive = Boolean(raw?.interactive ?? true);
  const mutable = Boolean(raw?.mutable ?? false);
  const cursorPointer = Boolean(raw?.cursorPointer ?? false);
  const obfuscatedClass = Boolean(raw?.obfuscatedClass ?? false);
  const epoch = Number.isInteger(raw?.epoch) && raw.epoch >= 0 ? raw.epoch : 0;
  const handle = String(raw?.handle ?? raw?.bid ?? "");
  return {
    domain,
    kind,
    authorityClass,
    label,
    interactive,
    mutable,
    cursorPointer,
    obfuscatedClass,
    epoch,
    handle,
  };
}

/**
 * Encode a target descriptor into a fixed 64-byte ISO-05 slot header plus bounded UTF-8 label bytes.
 */
export function encodeIso05Slot(slotId, rawDescriptor) {
  const d = normalizeDescriptor(rawDescriptor);
  const labelBytes = new TextEncoder().encode(d.label).slice(0, ISO05_MAX_LABEL_BYTES);
  const buf = new ArrayBuffer(ISO05_HEADER_BYTES + labelBytes.length);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  const kindHash = fnv1a64(d.kind);
  const classHash = fnv1a64(d.authorityClass);
  const labelHash = fnv1a64(d.label.toLowerCase());
  const semanticHash = fnv1a64(
    `${d.domain}|${d.kind}|${d.interactive ? 1 : 0}|${d.mutable ? 1 : 0}|${d.cursorPointer ? 1 : 0}|${d.label.toLowerCase()}`
  );

  view.setUint32(0, ISO05_MAGIC, true);
  view.setUint16(4, ISO05_SCHEMA_VERSION, true);
  view.setUint8(6, DOMAIN_CODES[d.domain]);
  view.setUint8(7, packFlags(d));
  view.setUint32(8, slotId >>> 0, true);
  view.setUint32(12, d.epoch >>> 0, true);
  view.setBigUint64(16, kindHash, true);
  view.setBigUint64(24, classHash, true);
  view.setBigUint64(32, labelHash, true);
  view.setBigUint64(40, semanticHash, true);
  view.setUint32(48, fnv1a32(d.handle), true);
  view.setUint32(52, labelBytes.length, true);
  view.setBigUint64(56, 0n, true);
  bytes.set(labelBytes, ISO05_HEADER_BYTES);

  return bytes;
}

export function decodeIso05Slot(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < ISO05_HEADER_BYTES) {
    throw new Error("ISO05_TRUNCATED_SLOT");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== ISO05_MAGIC) {
    throw new Error("ISO05_BAD_MAGIC");
  }
  const flags = view.getUint8(7);
  const metaLength = view.getUint32(52, true);
  const labelSlice = bytes.subarray(ISO05_HEADER_BYTES, ISO05_HEADER_BYTES + metaLength);
  return {
    schema: ISO05_SCHEMA_ID,
    schemaVersion: view.getUint16(4, true),
    domain: CODE_TO_DOMAIN[view.getUint8(6)] ?? "unknown",
    interactive: Boolean(flags & (1 << 0)),
    mutable: Boolean(flags & (1 << 1)),
    cursorPointer: Boolean(flags & (1 << 2)),
    obfuscatedClass: Boolean(flags & (1 << 3)),
    slotId: view.getUint32(8, true),
    epoch: view.getUint32(12, true),
    kindHash: view.getBigUint64(16, true).toString(16).padStart(16, "0"),
    classHash: view.getBigUint64(24, true).toString(16).padStart(16, "0"),
    labelHash: view.getBigUint64(32, true).toString(16).padStart(16, "0"),
    semanticHash: view.getBigUint64(40, true).toString(16).padStart(16, "0"),
    handleHash: view.getUint32(48, true).toString(16).padStart(8, "0"),
    metaLength,
    label: new TextDecoder().decode(labelSlice),
  };
}

/**
 * ISO-06 Kinetic Proofreading Pre-Dispatch Gate.
 * Compares the indexed ISO-05 slot against the live target descriptor before any side effect.
 * If allowObfuscatedClassFallback is true, a changed authority/class name is permitted ONLY when
 * kind, interactive/mutable/cursor flags, epoch (unless allowEpochAdvance), and visible label still match.
 */
export function verifyIso06PreDispatch(indexedSlotBytes, liveRawDescriptor, options = {}) {
  const { allowObfuscatedClassFallback = false, allowEpochAdvance = false } = options;
  const expected = decodeIso05Slot(indexedSlotBytes);
  const liveBytes = encodeIso05Slot(expected.slotId, liveRawDescriptor);
  const live = decodeIso05Slot(liveBytes);

  const mismatches = [];
  if (expected.domain !== live.domain) mismatches.push("domain");
  if (expected.kindHash !== live.kindHash) mismatches.push("kind");
  if (expected.interactive !== live.interactive) mismatches.push("interactive");
  if (expected.mutable !== live.mutable) mismatches.push("mutable");
  if (expected.cursorPointer !== live.cursorPointer) mismatches.push("cursorPointer");
  if (expected.labelHash !== live.labelHash) mismatches.push("label");
  if (!allowEpochAdvance && expected.epoch !== live.epoch) mismatches.push("epoch");

  const classChanged = expected.classHash !== live.classHash;
  if (classChanged && !allowObfuscatedClassFallback) {
    mismatches.push("authorityClass");
  }

  if (mismatches.length > 0) {
    return {
      ok: false,
      code: "ISO06_PROOFREAD_MISMATCH",
      action: "ABORT_AND_REINDEX",
      mismatches,
      expectedSemanticHash: expected.semanticHash,
      liveSemanticHash: live.semanticHash,
    };
  }

  return {
    ok: true,
    code: classChanged ? "ISO06_OK_SEMANTIC_FALLBACK" : "ISO06_OK",
    action: "COMMIT_DISPATCH",
    mismatches: [],
    expectedSemanticHash: expected.semanticHash,
    liveSemanticHash: live.semanticHash,
    headerBytes: ISO05_HEADER_BYTES,
    totalBytes: indexedSlotBytes.byteLength,
  };
}

export class Iso05TargetShard {
  constructor() {
    this.slots = new Map();
    this.nextId = 1;
  }

  indexTarget(descriptor) {
    const slotId = this.nextId++;
    const encoded = encodeIso05Slot(slotId, descriptor);
    this.slots.set(slotId, encoded);
    return { slotId, bytes: encoded.byteLength, decoded: decodeIso05Slot(encoded) };
  }

  proofreadBeforeDispatch(slotId, liveDescriptor, options = {}) {
    const encoded = this.slots.get(slotId);
    if (!encoded) {
      return {
        ok: false,
        code: "ISO06_PROOFREAD_MISMATCH",
        action: "ABORT_AND_REINDEX",
        mismatches: ["missing_slot"],
      };
    }
    return verifyIso06PreDispatch(encoded, liveDescriptor, options);
  }
}
