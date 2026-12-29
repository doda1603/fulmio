import CryptoKit
import Foundation

/// Opens what the server has sealed for this device, so that Apple carries the messages but cannot
/// read them. The encryption is the one of web push (RFC 8291), the other side is `push_seal.go`.
enum PushSeal {
    struct Unreadable: Error {}

    private static let saltSize = 16, pointSize = 65, tagSize = 16
    /// Salt, size of a piece, length of the key, key of the sender
    private static let headSize = saltSize + 4 + 1 + pointSize

    static func open(_ message: Data, own: P256.KeyAgreement.PrivateKey, secret: Data) throws -> Data {
        // A part of other data keeps counting where it was cut out
        let sealed = Data(message)
        guard sealed.count > headSize + tagSize, sealed[saltSize + 4] == UInt8(pointSize) else { throw Unreadable() }
        let salt = Data(sealed.prefix(saltSize)), sender = Data(sealed[(headSize - pointSize)..<headSize])

        let shared = try own.sharedSecretFromKeyAgreement(with: P256.KeyAgreement.PublicKey(x963Representation: sender))
        let material = shared.hkdfDerivedSymmetricKey(
            using: SHA256.self, salt: secret, sharedInfo: Data("WebPush: info\0".utf8) + own.publicKey.x963Representation + sender, outputByteCount: 32)
        func derive(_ info: String, _ count: Int) -> SymmetricKey {
            HKDF<SHA256>.deriveKey(inputKeyMaterial: material, salt: salt, info: Data(info.utf8), outputByteCount: count)
        }
        let nonce = derive("Content-Encoding: nonce\0", 12).withUnsafeBytes { Data($0) }
        let box = try AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: nonce), ciphertext: sealed[headSize..<(sealed.count - tagSize)], tag: sealed.suffix(tagSize))
        var text = try AES.GCM.open(box, using: derive("Content-Encoding: aes128gcm\0", 16))
        // Behind the text stands a 2, and zeros if somebody has filled it up
        while text.last == 0 { text.removeLast() }
        guard text.popLast() == 2 else { throw Unreadable() }
        return text
    }
}

extension Data {
    /// Base64 for addresses, without padding: that is how web push writes its keys.
    init?(base64url text: String) {
        let usual = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        self.init(base64Encoded: usual + String(repeating: "=", count: (4 - usual.count % 4) % 4))
    }

    var base64url: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}
