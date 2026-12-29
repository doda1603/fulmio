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
	"encoding/json"
	"fmt"
	"strings"
	"unicode/utf8"
)

const (
	sealSaltSize = 16
	sealKeySize  = 65 // P-256, uncompressed
	// sealOverhead is what sealing adds: salt, record size, length and key of
	// the sender in front, the end mark and the tag of the cipher behind.
	sealOverhead = sealSaltSize + 4 + 1 + sealKeySize + 1 + 16
	// pushMaxText is what may stand in a message to the apps before it is sealed. FCM
	// and APNs both take 4096 bytes, sealing adds sealOverhead, base64 a third, and
	// the message to Apple a few words around it.
	pushMaxText = 2800
)

// sealPush encrypts a message so that only the device with these keys can read
// it, not the service that carries it there. It is the encryption of web push
// (RFC 8291). For browsers the library does it, always filled up to 4 KB, which
// is more than FCM and APNs take. The other side is PushSeal.java and PushSeal.swift.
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

// pushText writes a message to the apps in the space there is. The list of what still
// waits goes first, an incomplete one would close what is unread. Then the end of the text.
func pushText(payload NotificationPayload) []byte {
	text, _ := json.Marshal(payload)
	if len(text) > pushMaxText {
		payload.Waiting = nil
		text, _ = json.Marshal(payload)
	}
	for len(text) > pushMaxText && payload.Body != "" {
		// What JSON escapes takes more room than it has letters, so in steps
		keep := max(0, len(payload.Body)-max(8, (len(text)-pushMaxText)/6))
		for keep > 0 && !utf8.RuneStart(payload.Body[keep]) {
			keep--
		}
		payload.Body = payload.Body[:keep]
		cut := payload
		if keep > 0 {
			cut.Body += "…"
		}
		text, _ = json.Marshal(cut)
	}
	return text
}
