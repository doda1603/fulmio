import CryptoKit
import Foundation
import Security

/// What the messages for this device are sealed with. It lies in the keychain, where the extension that
/// opens them finds it as well (Notify.entitlements), also while the iPhone is locked. It never leaves the device.
struct PushKeys: Codable {
    let own: Data
    let secret: Data

    static func make() -> PushKeys {
        PushKeys(own: P256.KeyAgreement.PrivateKey().rawRepresentation, secret: SymmetricKey(size: .bits128).withUnsafeBytes { Data($0) })
    }

    func privateKey() throws -> P256.KeyAgreement.PrivateKey {
        try P256.KeyAgreement.PrivateKey(rawRepresentation: own)
    }

    private static let place: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: "fulmio-push", kSecAttrAccount: "keys"]

    func save() throws {
        Self.delete()
        var item = Self.place
        item[kSecValueData] = try JSONEncoder().encode(self)
        item[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
    }

    static func load() -> PushKeys? {
        var query = place
        query[kSecReturnData] = true
        var found: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess, let data = found as? Data else { return nil }
        return try? JSONDecoder().decode(PushKeys.self, from: data)
    }

    static func delete() {
        SecItemDelete(place as CFDictionary)
    }
}
