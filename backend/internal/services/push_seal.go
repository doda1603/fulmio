package services

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"fmt"
	"strings"
)

const (
	sealSaltSize = 16
	sealKeySize  = 65 // P-256, uncompressed
	// sealOverhead is what sealing adds: salt, record size, length and key of
	// the sender in front, the end mark and the tag of the cipher behind.
	sealOverhead = sealSaltSize + 4 + 1 + sealKeySize + 1 + 16
)

// sealPush encrypts a message so that only the device with these keys can read
// it, not the service that carries it there. It is the encryption of web push
// (RFC 8291). For browsers the library does it, always filled up to 4 KB, which
// is more than FCM takes. The other side is PushSeal.java.
func sealPush(p256dh, auth string, message []byte) ([]byte, error) {
	sender, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return nil, fmt.Errorf("seal push: %w", err)
	}
	salt := make([]byte, sealSaltSize)
	rand.Read(salt)
	return sealPushWith(sender, salt, p256dh, auth, message)
}

func sealPushWith(sender *ecdh.PrivateKey, salt []byte, p256dh, auth string, message []byte) ([]byte, error) {
	deviceKey, err := pushKey(p256dh)
	if err != nil {
		return nil, fmt.Errorf("seal push: key of the device: %w", err)
	}
	authSecret, err := pushKey(auth)
	if err != nil || len(authSecret) != 16 {
		return nil, fmt.Errorf("seal push: secret of the device is not 16 bytes")
	}
	device, err := ecdh.P256().NewPublicKey(deviceKey)
	if err != nil {
		return nil, fmt.Errorf("seal push: key of the device: %w", err)
	}
	shared, err := sender.ECDH(device)
	if err != nil {
		return nil, fmt.Errorf("seal push: %w", err)
	}
	senderKey := sender.PublicKey().Bytes()

	material, err := hkdf.Key(sha256.New, shared, authSecret, "WebPush: info\x00"+string(deviceKey)+string(senderKey), 32)
	if err != nil {
		return nil, fmt.Errorf("seal push: %w", err)
	}
	contentKey, err := hkdf.Key(sha256.New, material, salt, "Content-Encoding: aes128gcm\x00", 16)
	if err != nil {
		return nil, fmt.Errorf("seal push: %w", err)
	}
	nonce, err := hkdf.Key(sha256.New, material, salt, "Content-Encoding: nonce\x00", 12)
	if err != nil {
		return nil, fmt.Errorf("seal push: %w", err)
	}
	block, err := aes.NewCipher(contentKey)
	if err != nil {
		return nil, fmt.Errorf("seal push: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, fmt.Errorf("seal push: %w", err)
	}

	sealed := make([]byte, 0, len(message)+sealOverhead)
	sealed = append(sealed, salt...)
	sealed = binary.BigEndian.AppendUint32(sealed, 4096)
	sealed = append(sealed, sealKeySize)
	sealed = append(sealed, senderKey...)
	// 2 marks the last piece, there is only one
	return gcm.Seal(sealed, nonce, append(append([]byte{}, message...), 2), nil), nil
}

// pushKey reads the keys of a device: browsers write them in base64 with or without
// the padding, in the alphabet for addresses or the usual one.
func pushKey(text string) ([]byte, error) {
	return base64.RawURLEncoding.DecodeString(strings.NewReplacer("+", "-", "/", "_", "=", "").Replace(text))
}
