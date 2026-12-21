#!/usr/bin/env node
/**
 * Android Doubao 16.2.0 reference helpers (not wired into the gateway).
 *
 * Scope:
 *   - ee.info entry key (Base64 96 bytes) -> 32-byte ChaCha20 session key
 *   - ChaCha20 (RFC 8439) XOR at block counter / arbitrary byte offset
 *
 * This file contains no real keys, tickets, cookies, headers, or user IDs.
 * See docs/android-chacha20-16.2.0.md for the reverse-engineering notes.
 */
import crypto from 'node:crypto';

/**
 * @param {string} entryKeyB64 128-char Base64 from ee.info `key`
 * @param {Buffer|Uint8Array} hmacKey 16-byte manager key at [mgr+8]+4
 * @param {Buffer|Uint8Array} aesKey  16-byte manager key at [mgr+4]+4
 * @returns {Buffer} 32-byte session key
 */
export function deriveAndroidSessionKey(entryKeyB64, hmacKey, aesKey) {
  const raw = Buffer.from(entryKeyB64, 'base64');
  if (raw.length !== 96) throw new Error(`ee.info key must decode to 96 bytes, got ${raw.length}`);
  const iv = raw.subarray(0, 16);
  const body = raw.subarray(16, 64);
  const tag = raw.subarray(64, 96);
  const mac = crypto.createHmac('sha256', hmacKey).update(Buffer.concat([iv, body])).digest();
  if (mac.length !== tag.length || !crypto.timingSafeEqual(mac, tag)) {
    throw new Error('ee.info key HMAC verification failed');
  }
  const decipher = crypto.createDecipheriv('aes-128-cbc', aesKey, iv);
  // Node 默认自动去 padding；这里显式关闭后按原生 PKCS#7 规则自行校验。
  decipher.setAutoPadding(false);
  const padded = Buffer.concat([decipher.update(body), decipher.final()]);
  if (padded.length === 0) throw new Error('empty AES plaintext');
  const pad = padded[padded.length - 1];
  if (pad < 1 || pad > 16 || !padded.subarray(-pad).every((b) => b === pad)) {
    throw new Error('invalid PKCS#7 padding');
  }
  const key = padded.subarray(0, padded.length - pad);
  if (key.length !== 32) throw new Error(`session key must be 32 bytes, got ${key.length}`);
  return Buffer.from(key);
}

/**
 * OpenSSL `chacha20` takes a 16-byte IV: little-endian 32-bit counter || 12-byte nonce.
 * @param {Buffer|Uint8Array} key 32 bytes
 * @param {Buffer|Uint8Array} nonce 12 bytes
 * @param {number} counter 32-bit unsigned block counter
 * @param {Buffer|Uint8Array} data
 * @returns {Buffer}
 */
export function chacha20Xor(key, nonce, counter, data) {
  if (key.length !== 32) throw new Error('ChaCha20 key must be 32 bytes');
  if (nonce.length !== 12) throw new Error('ChaCha20 nonce must be 12 bytes');
  const iv = Buffer.alloc(16);
  iv.writeUInt32LE(counter >>> 0, 0);
  Buffer.from(nonce).copy(iv, 4);
  const cipher = crypto.createCipheriv('chacha20', Buffer.from(key), iv);
  return Buffer.concat([cipher.update(Buffer.from(data)), cipher.final()]);
}

/**
 * ChaCha20 stream at an arbitrary byte offset, as used by the response stream:
 * counter = floor(byteOffset / 64), skip = byteOffset % 64.
 * @param {Buffer|Uint8Array} key 32 bytes
 * @param {Buffer|Uint8Array} nonce 12 bytes
 * @param {number} byteOffset non-negative integer byte offset
 * @param {Buffer|Uint8Array} data
 * @returns {Buffer} data XOR keystream starting at byteOffset
 */
export function chacha20XorAtByteOffset(key, nonce, byteOffset, data) {
  if (!Number.isSafeInteger(byteOffset) || byteOffset < 0) throw new Error('invalid byteOffset');
  const blockIndex = Math.floor(byteOffset / 64);
  const skip = byteOffset % 64;
  const ks = chacha20Xor(key, nonce, blockIndex, Buffer.alloc(skip + data.length));
  // discard the first `skip` keystream bytes and XOR with data
  const out = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i++) out[i] = data[i] ^ ks[skip + i];
  return out;
}

export function isMain() {
  return process.argv[1] && new URL(import.meta.url).pathname.endsWith(new URL('file://' + process.argv[1]).pathname);
}

if (isMain()) {
  // Publicly documented ChaCha20 (RFC 8439 §2.3.2) block-output self-check is kept minimal:
  // verify round-trip XOR at offset 0 and at an offset crossing a 64-byte block boundary.
  const key = crypto.createHash('sha256').update('android-chacha20-public-self-test').digest();
  const nonce = Buffer.from('000102030405060708090a0b', 'hex');
  const msg = Buffer.from('Android 16.2.0 ChaCha20 offset self-test payload '.repeat(4));
  const c1 = chacha20Xor(key, nonce, 0, msg);
  const p1 = chacha20Xor(key, nonce, 0, c1);
  if (!p1.equals(msg)) throw new Error('round-trip at counter 0 failed');
  const off = 70;
  const c2 = chacha20XorAtByteOffset(key, nonce, off, msg);
  const p2 = chacha20XorAtByteOffset(key, nonce, off, c2);
  if (!p2.equals(msg)) throw new Error('round-trip at byte offset failed');
  console.log('android-chacha20-reference self-test OK');
}