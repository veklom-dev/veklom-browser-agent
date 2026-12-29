import XCTest
@testable import VeklomNativeState

final class VeklomNativeStateTests: XCTestCase {
    private func baseRequest(
        observedStateHash: String = String(repeating: "a", count: 64),
        observedTargetId: String = "btn-1",
        observedEpoch: Int64 = 5,
        highwaterEpoch: Int64 = 4,
        duplicateBidCount: Int = 1,
        inShadow: Bool = false,
        overlayDetected: Bool = false,
        occluded: Bool = false,
        estopActive: Bool = false
    ) -> VeklomNativeStateRequest {
        return VeklomNativeStateRequest(
            expectedStateHash: String(repeating: "a", count: 64),
            observedStateHash: observedStateHash,
            expectedTargetId: "btn-1",
            observedTargetId: observedTargetId,
            expectedEpoch: 5,
            observedEpoch: observedEpoch,
            highwaterEpoch: highwaterEpoch,
            duplicateBidCount: duplicateBidCount,
            inShadow: inShadow,
            overlayDetected: overlayDetected,
            occluded: occluded,
            estopActive: estopActive
        )
    }

    func testValidActionAllowsWithDigest() {
        let v = evaluateVeklomNativeState(baseRequest())
        XCTAssertTrue(v.allowed)
        XCTAssertEqual(v.httpStatus, 200)
        XCTAssertEqual(v.faultMask, 0)
        XCTAssertEqual(v.chargeMicroUsdc, 100)
        XCTAssertEqual(v.digestHex.count, 64)
    }

    func testAdversarialSubstitutionGuardsAndAttackImmunity() {
        let spoof = evaluateVeklomNativeState(baseRequest(observedTargetId: "evil"))
        XCTAssertFalse(spoof.allowed)
        XCTAssertEqual(spoof.chargeMicroUsdc, 0)
        XCTAssertNotEqual(spoof.faultMask & 0x01, 0)

        let hijack = evaluateVeklomNativeState(baseRequest(duplicateBidCount: 2))
        XCTAssertFalse(hijack.allowed)
        XCTAssertEqual(hijack.chargeMicroUsdc, 0)
        XCTAssertNotEqual(hijack.faultMask & 0x02, 0)

        let shadow = evaluateVeklomNativeState(baseRequest(inShadow: true))
        XCTAssertFalse(shadow.allowed)
        XCTAssertNotEqual(shadow.faultMask & 0x04, 0)

        let overlay = evaluateVeklomNativeState(baseRequest(overlayDetected: true))
        XCTAssertFalse(overlay.allowed)
        XCTAssertNotEqual(overlay.faultMask & 0x08, 0)

        let stale = evaluateVeklomNativeState(baseRequest(observedStateHash: String(repeating: "b", count: 64)))
        XCTAssertFalse(stale.allowed)
        XCTAssertNotEqual(stale.faultMask & 0x10, 0)

        let epochStale = evaluateVeklomNativeState(baseRequest(highwaterEpoch: 5))
        XCTAssertFalse(epochStale.allowed)
        XCTAssertNotEqual(epochStale.faultMask & 0x20, 0)
    }

    func testEStopReturns423AndZeroCharge() {
        let v = evaluateVeklomNativeState(baseRequest(estopActive: true))
        XCTAssertFalse(v.allowed)
        XCTAssertEqual(v.httpStatus, 423)
        XCTAssertEqual(v.faultMask, veklomBitEStopHalted)
        XCTAssertEqual(v.chargeMicroUsdc, 0)
    }
}
