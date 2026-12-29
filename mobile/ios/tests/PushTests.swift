// Runs on the Mac, without Xcode project and simulator: ./test.sh
import CryptoKit
import Foundation

var failures = 0
func check(_ right: Bool, _ what: String) {
    print(right ? "ok    \(what)" : "WRONG \(what)")
    if !right { failures += 1 }
}

@main
struct PushTests {
    static func main() throws {
        // The example of RFC 8291, section 5. push_fcm_test.go seals the same one.
        let sealed = "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
        let own = try P256.KeyAgreement.PrivateKey(rawRepresentation: Data(base64url: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94")!)
        let secret = Data(base64url: "BTBZMqHH6r4Tts7J_aSIgg")!
        let raw = Data(base64url: sealed)!
        check(raw.base64url == sealed, "writes base64 as it reads it")
        check(String(decoding: try PushSeal.open(raw, own: own, secret: secret), as: UTF8.self) == "When I grow up, I want to be a watermelon", "opens what the server seals")
        check((try? PushSeal.open((Data([1, 2, 3]) + raw).dropFirst(3), own: own, secret: secret)) != nil, "opens a part cut out of other data")
        for (what, message, key) in [("for somebody else", raw, P256.KeyAgreement.PrivateKey()), ("changed", raw.dropLast() + [raw.last! ^ 1], own), ("too short", raw.prefix(100), own), ("empty", Data(), own)] {
            check((try? PushSeal.open(message, own: key, secret: secret)) == nil, "refuses what is \(what)")
        }

        let waiting = ["crew-1234abcd", "crew-request-77"]
        for (tag, done) in [("crew-1234abcd-0000", false), ("crew-request-77-1", false), ("crew-9999ffff-0000", true), ("crew-invitation-5", true), ("crew-voice-9999ffff", false), ("crew-accepted-5", false), ("weather-report", false)] {
            check(PushMessage.isDone(tag, begin: waiting) == done, "\(tag) is \(done ? "" : "not ")done")
        }
        check(PushMessage(["m": sealed, "t": 5], keys: PushKeys(own: own.rawRepresentation, secret: secret)) == nil, "a text that is no message")
        check(PushMessage(["m": sealed], keys: nil) == nil, "nothing without keys")

        exit(failures == 0 ? 0 : 1)
    }
}
