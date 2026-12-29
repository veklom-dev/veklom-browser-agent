import Foundation
import CryptoKit

public let veklomNativeStateSchema = "veklom.native_state_governance.v1"
public let veklomBitSchemaInvalid: UInt32 = 0x8000_0000
public let veklomBitEStopHalted: UInt32 = 0x4000_0000

public struct VeklomNativeStateRequest: Sendable {
    public let expectedStateHash: String
    public let observedStateHash: String
    public let expectedTargetId: String
    public let observedTargetId: String
    public let expectedEpoch: Int64
    public let observedEpoch: Int64
    public let highwaterEpoch: Int64
    public let duplicateBidCount: Int
    public let inShadow: Bool
    public let overlayDetected: Bool
    public let occluded: Bool
    public let estopActive: Bool
}

public struct VeklomNativeStateVerdict: Sendable {
    public let allowed: Bool
    public let httpStatus: Int
    public let faultMask: UInt32
    public let chargeMicroUsdc: UInt64
    public let digestHex: String
}

public func evaluateVeklomNativeState(_ req: VeklomNativeStateRequest, prevHash: String = String(repeating: "0", count: 64)) -> VeklomNativeStateVerdict {
    if req.estopActive {
        let d = SHA256.hash(data: Data("\(veklomNativeStateSchema)|ESTOP_HALT|\(prevHash)".utf8))
        return VeklomNativeStateVerdict(allowed: false, httpStatus: 423, faultMask: veklomBitEStopHalted, chargeMicroUsdc: 0, digestHex: d.map { String(format: "%02x", $0) }.joined())
    }
    var mask: UInt32 = 0
    if req.observedStateHash != req.expectedStateHash { mask |= 0x10 }
    if req.observedTargetId != req.expectedTargetId { mask |= 0x01 }
    if req.duplicateBidCount > 1 { mask |= 0x02 }
    if req.inShadow { mask |= 0x04 }
    if req.overlayDetected || req.occluded { mask |= 0x08 }
    if req.observedEpoch != req.expectedEpoch || req.observedEpoch <= req.highwaterEpoch { mask |= 0x20 }
    let allowed = mask == 0
    let d = SHA256.hash(data: Data("\(veklomNativeStateSchema)|\(allowed ? "ALLOW" : "BLOCK")|\(mask)|\(req.observedStateHash)|\(prevHash)".utf8))
    return VeklomNativeStateVerdict(allowed: allowed, httpStatus: allowed ? 200 : 403, faultMask: mask, chargeMicroUsdc: allowed ? 100 : 0, digestHex: d.map { String(format: "%02x", $0) }.joined())
}
