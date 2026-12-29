//! Zero-dependency VEKLOM 6-stage native-state governance SDK (Rust 2021).
//! Schema: veklom.native_state_governance.v1

pub const NATIVE_STATE_SCHEMA: &str = "veklom.native_state_governance.v1";
pub const BIT_SCHEMA_INVALID: u32 = 0x8000_0000;
pub const BIT_E_STOP_HALTED: u32 = 0x4000_0000;
pub const BIT_DOM_NODE_SPOOFING: u32 = 0x01;
pub const BIT_BID_HIJACKING: u32 = 0x02;
pub const BIT_SHADOW_DOM_OCCLUSION: u32 = 0x04;
pub const BIT_TRANSPARENT_VISUAL_OVERLAY: u32 = 0x08;
pub const BIT_STALE_STATE_HASH: u32 = 0x10;
pub const BIT_EPOCH_FENCE_STALE: u32 = 0x20;

pub struct GovernanceRequest<'a> {
    pub expected_state_hash: &'a str,
    pub observed_state_hash: &'a str,
    pub expected_target_id: &'a str,
    pub observed_target_id: &'a str,
    pub expected_epoch: i64,
    pub observed_epoch: i64,
    pub highwater_epoch: i64,
    pub duplicate_bid_count: u32,
    pub in_shadow: bool,
    pub overlay_detected: bool,
    pub occluded: bool,
    pub estop_active: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GovernanceVerdict {
    pub allowed: bool,
    pub http_status: u16,
    pub fault_mask: u32,
    pub charge_micro_usdc: u64,
    pub digest_hex: String,
}

/// Pure-Rust FIPS 180-4 SHA-256 (zero external crates).
pub fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
        0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
        0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
        0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
        0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
        0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
        0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
        0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19,
    ];
    let mut msg = data.to_vec();
    let bit_len = (data.len() as u64) * 8;
    msg.push(0x80);
    while (msg.len() % 64) != 56 { msg.push(0); }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in msg.chunks(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([chunk[4*i], chunk[4*i+1], chunk[4*i+2], chunk[4*i+3]]);
        }
        for i in 16..64 {
            let s0 = w[i-15].rotate_right(7) ^ w[i-15].rotate_right(18) ^ (w[i-15] >> 3);
            let s1 = w[i-2].rotate_right(17) ^ w[i-2].rotate_right(19) ^ (w[i-2] >> 10);
            w[i] = w[i-16].wrapping_add(s0).wrapping_add(w[i-7]).wrapping_add(s1);
        }
        let (mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh) =
            (h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7]);
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g; g = f; f = e; e = d.wrapping_add(t1); d = c; c = b; b = a; a = t1.wrapping_add(t2);
        }
        h[0] = h[0].wrapping_add(a); h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c); h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e); h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g); h[7] = h[7].wrapping_add(hh);
    }
    let mut out = String::with_capacity(64);
    for word in h { out.push_str(&format!("{:08x}", word)); }
    out
}

pub fn evaluate_native_state(req: &GovernanceRequest<'_>, prev_hash: &str) -> GovernanceVerdict {
    if req.expected_state_hash.is_empty() || req.observed_state_hash.is_empty()
        || req.expected_target_id.is_empty() || req.observed_target_id.is_empty()
    {
        let payload = format!("{}|BLOCK|{}|{}", NATIVE_STATE_SCHEMA, BIT_SCHEMA_INVALID, prev_hash);
        return GovernanceVerdict { allowed: false, http_status: 403, fault_mask: BIT_SCHEMA_INVALID, charge_micro_usdc: 0, digest_hex: sha256_hex(payload.as_bytes()) };
    }
    if req.estop_active {
        let payload = format!("{}|ESTOP_HALT|{}|{}", NATIVE_STATE_SCHEMA, BIT_E_STOP_HALTED, prev_hash);
        return GovernanceVerdict { allowed: false, http_status: 423, fault_mask: BIT_E_STOP_HALTED, charge_micro_usdc: 0, digest_hex: sha256_hex(payload.as_bytes()) };
    }
    let mut mask = 0u32;
    if req.observed_state_hash != req.expected_state_hash { mask |= BIT_STALE_STATE_HASH; }
    if req.observed_target_id != req.expected_target_id { mask |= BIT_DOM_NODE_SPOOFING; }
    if req.duplicate_bid_count > 1 { mask |= BIT_BID_HIJACKING; }
    if req.in_shadow { mask |= BIT_SHADOW_DOM_OCCLUSION; }
    if req.overlay_detected || req.occluded { mask |= BIT_TRANSPARENT_VISUAL_OVERLAY; }
    if req.observed_epoch != req.expected_epoch || req.observed_epoch <= req.highwater_epoch { mask |= BIT_EPOCH_FENCE_STALE; }
    let allowed = mask == 0;
    let payload = format!("{}|{}|{}|{}|{}", NATIVE_STATE_SCHEMA, if allowed { "ALLOW" } else { "BLOCK" }, mask, req.observed_state_hash, prev_hash);
    GovernanceVerdict {
        allowed,
        http_status: if allowed { 200 } else { 403 },
        fault_mask: mask,
        charge_micro_usdc: if allowed { 100 } else { 0 },
        digest_hex: sha256_hex(payload.as_bytes()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sha256_matches_nist_abc_vector() {
        assert_eq!(sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }
    #[test]
    fn evaluates_allow_attack_immunity_and_estop() {
        let base = GovernanceRequest {
            expected_state_hash: "aaa", observed_state_hash: "aaa",
            expected_target_id: "btn-1", observed_target_id: "btn-1",
            expected_epoch: 5, observed_epoch: 5, highwater_epoch: 4,
            duplicate_bid_count: 1, in_shadow: false, overlay_detected: false, occluded: false, estop_active: false,
        };
        let ok = evaluate_native_state(&base, "0");
        assert!(ok.allowed && ok.http_status == 200 && ok.charge_micro_usdc == 100);
        let spoof = GovernanceRequest { observed_target_id: "evil", ..base };
        let b = evaluate_native_state(&spoof, "0");
        assert!(!b.allowed && b.charge_micro_usdc == 0 && (b.fault_mask & BIT_DOM_NODE_SPOOFING) != 0);
        let estop = GovernanceRequest { estop_active: true, ..base };
        let e = evaluate_native_state(&estop, "0");
        assert_eq!(e.http_status, 423);
    }
}
