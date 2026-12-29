# VEKLOM 20-Second Split-Screen Demo — *"Stop Letting AI YOLO Your Assets"*

- **Centerpiece:** `Agent In A Box` (visual studio) driving `vbridge` (`127.0.0.1:47821`) with live Banker-Agent transaction-binding (`ADV-01..09`) — **simulated funds only, zero real money**.
- **Goal:** Visualize the pain in **≤ 5 seconds**, prove the fail-closed intercept in **≤ 8 seconds**, and show the verifiable receipt + CTA in **≤ 7 seconds**.

---

## Shot-by-Shot Storyboard (20 Seconds Total)

| Time | Left Screen (Unguarded Agent) | Right Screen (`Agent In A Box` + `vbridge`) | On-Screen Caption |
|---|---|---|---|
| **0:00 – 0:05** | User approves **`$10.00`** on `base-sepolia`. Hidden script swaps the payload to **`$100.00`** / transparent overlay. Unguarded agent **fires anyway**. | Same **`$10.00`** approval bound via SHA-256 (`canonicalTxDigest`). | *"You approved $10. The page swapped it to $100."* |
| **0:05 – 0:13** | Red flash: **`UNAUTHORIZED MUTATION — FUNDS SENT`**. No proof, no E-Stop. | Instant **`HTTP 423 · R-TX-BINDING-MISMATCH`** (`0` bytes mutated, `10.822 µs` digest, `7.124 µs` CuP policy gate). | *"VEKLOM blocked it pre-dispatch. 0 bytes mutated."* |
| **0:13 – 0:20** | Empty console. | Live **`RCPT-1428`** hash-chained receipt + Two-Plane `parity_hash` (`3a0c7e41…`) verified green. | *"AI reasons. VEKLOM governs. Evidence verifies. → github.com/veklom-dev"* |

---

## Exact Live Command to Record the Right Screen (Zero Mocks)

```powershell
Set-Location "C:\Users\veklom\.gemini\antigravity\scratch\veklom-browser-agent"
node bridge/test/bench-cup-adversarial-tx.mjs
node bridge/test/bench-incremental-abc.mjs
```

---

## Verified Numbers Safe to Put On Screen
- **Observation layer (live Chrome CDP):** **`5.756 ms`** (`45 B`) vs. `72.825 ms` (`364,740 B`) Full AXTree (`12.65×` faster, `8,105×` smaller)
- **CuP policy gate (`18` scenarios):** **`18/18 PASS`**, **`0%`** violations in tested suite, **`7.124 µs` avg**
- **Adversarial tx-binding (`9` scenarios):** **`9/9 PASS`**, **`chain_valid: true`**, **`10.822 µs` avg** digest
- **Repo regression suite:** **`126/126 PASS`** (`0` fail, `1` skipped) · **`VGS-004: 52/52 PASS`**
