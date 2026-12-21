// iOS Grace 16.2.1 / SDK v04.10.05-ml-iOS offline request signing.
//
// Scope:
//   - X-Helios (AES-128-OFB envelope, key/iv = ascii MD5(LE32(rand1) || aid))
//   - X-Medusa (hash32 + ksTransform + copy472 + mask4 + 30-byte digest patch)
//   - Grace f13 low-nibble=12 PB field generation
//   - X-Argus / X-Ladon companion headers, X-Khronos time binding
//
// Verified against real iPad Grace captures and offline /chat/completion acceptance
// samples; see docs/ios-grace-16.2.1.md for scope and limitations.
// Keep this module free of credentials: all session material is supplied by the
// caller from a 0600 bundle that never enters the repository.

import crypto from 'node:crypto';
import { IOS_GRACE_HASH32_TABLES } from './ios-grace-tables.mjs';

const M32 = 0xffffffff;
const M64 = (1n << 64n) - 1n;

export const IOS_GRACE_AID = '482431';
export const IOS_GRACE_VERSION = '16.2.1';
export const IOS_GRACE_F13_VARIANT = 12;

const KS_C = Buffer.from('f193c2c63ae2ac1ca69601c04d52937ed86c08d9bbc448f6ab26d08651c451b4', 'hex');
const HEAD_C20 = Buffer.from('050000002d4b4fca49750d433fb5ae2c226dcc56', 'hex');
const HASH32_IV = Buffer.from('383de9ae11d0d96b7d17011b482754ed', 'hex');
const BYTE_POS = [0, 2, 3, 4, 7, 5, 6, 1];
const BIT_POS = [0, 5, 7, 1, 3, 4, 2, 6];

const GRACE_V12_SEED_MOD128 = 119;
const GRACE_V12_SELECTION = [98, 7, 1, 5, 3, 4, 0, 2, 7, 6, 5];
const PAD_SEED = [0xfa, 0x45, 0x61, 0xd7];
const BRANCH0_INIT = [
  0x7aba4fc8, 0x67166507, 0x6403fa00, 0x340f512f,
  984304912, 3005047866, 2874125293, 2152413264,
];
const BRANCH0_TT = [
  0xebb64faf, 0x07aadcc2, 0xcf3187bf, 0xe01138ff, 0x6d0bfcff, 0x5a30a3be, 0xb41ad638, 0x34180eb8,
  0xf233eb6f, 0xb1a584cc, 0xccc30dc7, 0x47d1db51, 0xd55653de, 0x70a84fa1, 0x57473c12, 0xf76f0288,
  0x2c077f0a, 0xda0dcad0, 0xfbb86f6c, 0xfdc4cf00, 0x688a020d, 0xe676c6a6, 0x8cd6338b, 0x1a3c8d0e,
  0xcce8b06b, 0x6ad0ed0b, 0xa0522717, 0xdc71ac83, 0x2285db71, 0xd5b4dda6, 0x736f8650, 0x6560306c,
  0x617ce2a6, 0xe423417e, 0x0a40e143, 0x544e4032, 0x88dffb2a, 0x716c1ae0, 0x4c467a88, 0x05b23bb3,
  0xe1d0b866, 0xbaa3dcb8, 0xae3374d3, 0xc3381a50, 0x1702f75b, 0xfe6da368, 0xf0b4cf48, 0x4e0ffbb8,
  0x72aad10d, 0x26c53a3d, 0xf2bce0f6, 0xb4557581, 0x4a257fdd, 0x8c3182a2, 0xab0b3b86, 0x3d5dfb14,
  0x4f103634, 0xd37b52d7, 0x444eff16, 0xeb0a33d1, 0x6ca86f6e, 0x00284ba7, 0x08387cfa, 0x5fb37586,
];

const HASH32 = IOS_GRACE_HASH32_TABLES.map((entry) => ({
  T: entry.T,
  K1: Buffer.from(entry.K1, 'hex'),
  K4: Buffer.from(entry.K4, 'hex'),
  K6: Buffer.from(entry.K6, 'hex'),
  K7: Buffer.from(entry.K7, 'hex'),
  p2: entry.p2,
  pi: entry.pi,
  colmap: entry.colmap,
}));

const MIX_MATRIX = [
  [2, 3, 1, 1],
  [1, 2, 3, 1],
  [1, 1, 2, 3],
  [3, 1, 1, 2],
];

const toBuffer = (value, name = 'input') => {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === 'string') return Buffer.from(value, 'utf8');
  throw new TypeError(`${name} must be a Buffer, Uint8Array, or string`);
};

const asNonNegativeInt32 = (value, name) => {
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0 || n > M32) {
    throw new Error(`${name} must be a non-negative 32-bit integer (0..4294967295)`);
  }
  return n >>> 0;
};

const le32 = (value) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(Number(value) >>> 0, 0);
  return b;
};

const le16 = (value) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(Number(value) & 0xffff, 0);
  return b;
};

const be32 = (value) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(Number(value) >>> 0, 0);
  return b;
};

const rotl32 = (x, n) => {
  n &= 31;
  const v = x >>> 0;
  return n === 0 ? v : ((v << n) | (v >>> (32 - n))) >>> 0;
};

const ror32 = (x, n) => {
  n &= 31;
  const v = x >>> 0;
  return n === 0 ? v : ((v >>> n) | (v << (32 - n))) >>> 0;
};

const rol64 = (x, n) => {
  const shift = BigInt(n);
  return ((x << shift) | (x >> (64n - shift))) & M64;
};

const xorBuffers = (a, b) => {
  const out = Buffer.alloc(a.length);
  for (let i = 0; i < a.length; i += 1) out[i] = a[i] ^ b[i];
  return out;
};

// ---------------------------------------------------------------------------
// SM3 (GB/T 32905-2016). Kept in-tree so behavior does not depend on whether
// the local OpenSSL build exposes the sm3 digest.
// ---------------------------------------------------------------------------

export function sm3(input) {
  const data = toBuffer(input, 'sm3 input');
  const IV = [
    0x7380166f, 0x4914b2b9, 0x172442d7, 0xda8a0600,
    0xa96f30bc, 0x163138aa, 0xe38dee4d, 0xb0fb0e4e,
  ];
  const p0 = (x) => ((x >>> 0) ^ rotl32(x, 9) ^ rotl32(x, 17)) >>> 0;
  const p1 = (x) => ((x >>> 0) ^ rotl32(x, 15) ^ rotl32(x, 23)) >>> 0;
  const v = IV.slice();

  const rem = data.length % 64;
  const padLen = rem < 56 ? 56 - rem : 120 - rem;
  const padded = Buffer.alloc(data.length + padLen + 8);
  data.copy(padded, 0);
  padded[data.length] = 0x80;
  const bitLen = BigInt(data.length) * 8n;
  padded.writeBigUInt64BE(bitLen, padded.length - 8);

  for (let off = 0; off < padded.length; off += 64) {
    const w = new Uint32Array(68);
    for (let i = 0; i < 16; i += 1) w[i] = padded.readUInt32BE(off + i * 4);
    for (let j = 16; j < 68; j += 1) {
      const x = (w[j - 16] ^ w[j - 9] ^ rotl32(w[j - 3], 15)) >>> 0;
      w[j] = (p1(x) ^ rotl32(w[j - 13], 7) ^ w[j - 6]) >>> 0;
    }
    const w1 = new Uint32Array(64);
    for (let j = 0; j < 64; j += 1) w1[j] = (w[j] ^ w[j + 4]) >>> 0;
    let [a, b, c, d, e, f, g, h] = v;
    for (let j = 0; j < 64; j += 1) {
      const tj = j < 16 ? 0x79cc4519 : 0x7a879d8a;
      const ss1 = rotl32((rotl32(a, 12) + e + rotl32(tj, j)) >>> 0, 7);
      const ss2 = (ss1 ^ rotl32(a, 12)) >>> 0;
      const ff = j < 16 ? (a ^ b ^ c) >>> 0 : ((a & b) | (a & c) | (b & c)) >>> 0;
      const gg = j < 16 ? (e ^ f ^ g) >>> 0 : ((e & f) | ((~e >>> 0) & g)) >>> 0;
      const tt1 = (ff + d + ss2 + w1[j]) >>> 0;
      const tt2 = (gg + h + ss1 + w[j]) >>> 0;
      d = c;
      c = rotl32(b, 9);
      b = a;
      a = tt1;
      h = g;
      g = rotl32(f, 19);
      f = e;
      e = p0(tt2);
    }
    v[0] = (v[0] ^ a) >>> 0;
    v[1] = (v[1] ^ b) >>> 0;
    v[2] = (v[2] ^ c) >>> 0;
    v[3] = (v[3] ^ d) >>> 0;
    v[4] = (v[4] ^ e) >>> 0;
    v[5] = (v[5] ^ f) >>> 0;
    v[6] = (v[6] ^ g) >>> 0;
    v[7] = (v[7] ^ h) >>> 0;
  }
  return Buffer.concat(v.map(be32));
}

// ---------------------------------------------------------------------------
// Grace f13 (variant low nibble = 12)
// ---------------------------------------------------------------------------

export function getIV(iv, data) {
  let v = iv >>> 0;
  const bytes = toBuffer(data, 'getIV data');
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    if ((i & 1) === 0) {
      v = (((v >>> 4) ^ v ^ ((v << 6) >>> 0) ^ b) >>> 0);
    } else {
      const x = ((v >>> 7) ^ v ^ (b | ((v << 12) >>> 0))) >>> 0;
      v = ((~x) >>> 0);
    }
  }
  return v >>> 0;
}

export function f13Variant(querySm3, bodyMd5, ts) {
  const q = toBuffer(querySm3, 'querySm3');
  const b = toBuffer(bodyMd5, 'bodyMd5');
  if (q.length !== 32) throw new Error('f13Variant: querySm3 must be 32 bytes');
  if (b.length !== 16) throw new Error('f13Variant: bodyMd5 must be 16 bytes');
  let iv = getIV(0x20230928, q);
  iv = getIV(iv, b);
  iv = getIV(iv, le32(ts));
  return iv & 15;
}

function expandWords(data) {
  const di = [];
  for (let off = 0; off + 3 < data.length; off += 4) di.push(data.readUInt32BE(off));
  for (let i = 0; i < 112; i += 1) {
    const di1 = di[i + 1];
    const di14 = di[i + 14];
    const r1 = (rotl32(di1, 14) ^ rotl32(di1, 25) ^ (di1 >>> 3)) >>> 0;
    const r2 = (rotl32(di14, 13) ^ rotl32(di14, 15) ^ (di14 >>> 10)) >>> 0;
    di.push((di[i] + di[i + 9] + r1 + r2) >>> 0);
  }
  return di;
}

function mixRounds(stateInput, rounds, di, tt, base0) {
  let state = stateInput.slice();
  for (let i = 0; i < rounds[0]; i += 1) {
    const base = (base0 + i) >>> 0;
    const w = di[base & 127];
    const t = tt[base & 63];
    const idx = (k) => rounds[k];
    const s1 = state[idx(1)];
    const s2 = state[idx(2)];
    const s3 = state[idx(3)];
    const s4 = state[idx(4)];
    const s5 = state[idx(5)];
    const s6 = state[idx(6)];
    const s7 = state[idx(7)];
    const n1 = ((((s3 ^ s4) >>> 0) & s1) ^ s3) >>> 0;
    const n2 = (rotl32(s1, 26) ^ rotl32(s1, 21) ^ rotl32(s1, 7)) >>> 0;
    const n4 = (w + n1 + n2 + t + s5) >>> 0;
    const n5 = (rotl32(s2, 30) ^ rotl32(s2, 19) ^ rotl32(s2, 10)) >>> 0;
    const n6 = ((s2 & s6) | ((s2 | s6) & s7)) >>> 0;
    const n7 = (n5 + n6) >>> 0;
    const old = state[idx(9)];
    const last = state[state.length - 1];
    const next = [last, ...state.slice(0, -1)];
    next[idx(10)] = (n7 + n4) >>> 0;
    next[idx(8)] = (old + n4) >>> 0;
    state = next;
  }
  return state;
}

export function sumMd5(data) {
  const bytes = toBuffer(data, 'sumMd5 data');
  if (bytes.length < 12) throw new Error('sumMd5: at least 12 bytes required');
  let h = 0x20220420;
  for (let i = 0; i < 12; i += 1) {
    let tmp;
    if ((i & 1) === 0) {
      tmp = ((h >>> 3) ^ h) >>> 0;
      h = (bytes[i] ^ ((h << 7) >>> 0)) >>> 0;
    } else {
      tmp = ((h >>> 5) ^ h) >>> 0;
      h = ((~((bytes[i] | ((h << 11) >>> 0)) >>> 0)) >>> 0);
    }
    h = (h ^ tmp) >>> 0;
  }
  return ((h | 4) ^ 0x01000000) >>> 0;
}

export function f13V12(querySm3, bodyMd5, ts) {
  const q = toBuffer(querySm3, 'querySm3');
  const b = toBuffer(bodyMd5, 'bodyMd5');
  if (q.length !== 32) throw new Error('f13V12: querySm3 must be 32 bytes');
  if (b.length !== 16) throw new Error('f13V12: bodyMd5 must be 16 bytes');
  const timestamp = asNonNegativeInt32(ts, 'ts');
  const count = (GRACE_V12_SEED_MOD128 + timestamp) & 31;
  const pad = Buffer.from(PAD_SEED.map((v) => (((v | (v << 8)) >>> ((count + 2) & 7)) & 0xff)));
  const data = Buffer.concat([q, b, le32(timestamp), pad, Buffer.from('00000000000001a0', 'hex')]);
  const di = expandWords(data);
  const init = BRANCH0_INIT.map((v) => ror32(v, count));
  const tt = BRANCH0_TT.map((v) => ror32(v, (count + 1) & 31));
  const st = mixRounds(init, GRACE_V12_SELECTION, di, tt, GRACE_V12_SEED_MOD128);
  const res = Buffer.concat(st.map((v, i) => be32((v + init[i]) >>> 0)));
  const head = Buffer.alloc(16);
  for (let i = 0; i < 16; i += 1) head[i] = res[i] ^ res[i + 16];
  return Buffer.concat([head, le32(sumMd5(head))]);
}

function appendQueryParam(url, name, value) {
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}${name}=${encodeURIComponent(String(value))}`;
}

function rawQueryOf(url) {
  const idx = url.indexOf('?');
  return idx >= 0 ? url.slice(idx + 1) : '';
}

// Grace variant 12 is selected by solving for a harmless query suffix. The real
// client also accepts duplicate _rticket parameters; keep the same search order.
export function findGraceV12Query(baseUrl, bodyMd5, ts, { maxAttempts = 50000, param = '_rticket' } = {}) {
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) throw new Error('maxAttempts must be a positive integer');
  const md5Bytes = toBuffer(bodyMd5, 'bodyMd5');
  if (md5Bytes.length !== 16) throw new Error('findGraceV12Query: bodyMd5 must be 16 bytes');
  const timestamp = asNonNegativeInt32(ts, 'ts');
  for (let i = 0; i < maxAttempts; i += 1) {
    const candidateUrl = appendQueryParam(baseUrl, param, i);
    const querySm3 = sm3(rawQueryOf(candidateUrl));
    if (f13Variant(querySm3, md5Bytes, timestamp) === IOS_GRACE_F13_VARIANT) {
      return { url: candidateUrl, suffix: i, querySm3 };
    }
  }
  throw new Error(`unable to find Grace f13 variant 12 within ${maxAttempts} query suffixes`);
}

// ---------------------------------------------------------------------------
// X-Helios
// ---------------------------------------------------------------------------

export function buildIosHelios(rand1, kh) {
  const r1 = le32(asNonNegativeInt32(rand1, 'rand1'));
  const khValue = asNonNegativeInt32(kh, 'kh');
  const md5Hex = crypto.createHash('md5').update(Buffer.concat([r1, Buffer.from(IOS_GRACE_AID, 'ascii')])).digest('hex');
  const key = Buffer.from(md5Hex.slice(0, 16), 'ascii');
  const iv = Buffer.from(md5Hex.slice(16), 'ascii');
  let plain = Buffer.from(`${khValue}-183875662-${IOS_GRACE_AID}`, 'ascii');
  const pad = 32 - plain.length;
  if (!(pad > 0 && pad < 32)) throw new Error(`buildIosHelios: unexpected plaintext length ${plain.length}`);
  plain = Buffer.concat([plain, Buffer.alloc(pad, pad)]);
  const cipher = crypto.createCipheriv('aes-128-ofb', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const raw = Buffer.concat([r1, encrypted]);
  return { raw, header: raw.toString('base64') };
}

// ---------------------------------------------------------------------------
// X-Medusa: mask4 + copy472 + ksTransform + hash32 + 30-byte digest patch
// ---------------------------------------------------------------------------

export function mask4(dyn4) {
  const value = asNonNegativeInt32(dyn4, 'dyn4');
  const L = (value >>> 16) & 0xff;
  const U = (value >>> 24) & 0xff;
  const C = (L ^ U ^ (L << 11) ^ (L >>> 5)) >>> 0;
  const inv = (~C) & 0xffffff;
  return Buffer.from([0xff, (inv >>> 16) & 0xff, (inv >>> 8) & 0xff, inv & 0xff]);
}

export function applyCopy472(b472, dyn4) {
  const src = toBuffer(b472, 'b472');
  if (src.length !== 472) throw new Error('applyCopy472: expected 472 bytes');
  const mask = mask4(dyn4);
  const out = Buffer.alloc(472);
  for (let i = 0; i < 472; i += 1) out[i] = src[471 - i] ^ mask[i & 3];
  return out;
}

export function ksTransform(pb, dyn4) {
  const input = toBuffer(pb, 'pb');
  const padlen = 464 - input.length;
  if (!(padlen >= 1 && padlen <= 255)) {
    throw new Error(`ksTransform: pb length ${input.length} must be between 209 and 463 bytes for 464-byte PKCS#7 pad`);
  }
  const value = asNonNegativeInt32(dyn4, 'dyn4');
  const data = Buffer.concat([input, Buffer.alloc(padlen, padlen)]);
  const seed = sm3(Buffer.concat([KS_C, le32(value), KS_C]));
  const ks = [
    seed.readBigUInt64LE(0),
    seed.readBigUInt64LE(8),
    seed.readBigUInt64LE(16),
    seed.readBigUInt64LE(24),
  ].reverse();
  const out = Buffer.alloc(464);
  for (let off = 0, oi = 0; off < 464; off += 16, oi += 16) {
    let r6 = data.readBigUInt64LE(off);
    let r3 = data.readBigUInt64LE(off + 8);
    for (let i = 0; i < 4; i += 1) {
      const k = ks[i];
      const nextR3 = (r6 ^ rol64(r3, 3) ^ (rol64(r3, 4) & rol64(r3, 5)) ^ k) & M64;
      const nextR6 = r3;
      r3 = nextR3;
      r6 = nextR6;
    }
    out.writeBigUInt64LE(r6, oi);
    out.writeBigUInt64LE(r3, oi + 8);
  }
  return out;
}

function gfMul(a, b) {
  let x = a & 0xff;
  let y = b & 0xff;
  let result = 0;
  for (let i = 0; i < 8; i += 1) {
    if (y & 1) result ^= x;
    const hi = x & 0x80;
    x = (x << 1) & 0xff;
    if (hi) x ^= 0x1b;
    y >>= 1;
  }
  return result;
}

function mixColumn(v) {
  const out = Buffer.alloc(4);
  for (let r = 0; r < 4; r += 1) {
    let value = 0;
    for (let c = 0; c < 4; c += 1) value ^= gfMul(MIX_MATRIX[r][c], v[c]);
    out[r] = value & 0xff;
  }
  return out;
}

function t3(s3, colmap) {
  const out = Buffer.alloc(16);
  for (let g = 0; g < 4; g += 1) {
    const y = mixColumn([s3[g], s3[g + 4], s3[g + 8], s3[g + 12]]);
    const h = colmap[g];
    for (let r = 0; r < 4; r += 1) out[h + 4 * r] = y[r];
  }
  return out;
}

function eTab(block, tab) {
  const q = HASH32[tab];
  let s = Buffer.alloc(16);
  for (let i = 0; i < 16; i += 1) s[i] = block[i] ^ q.K1[i];
  let t = Buffer.alloc(16);
  for (let i = 0; i < 16; i += 1) t[i] = q.T[s[q.p2[i]]];
  s = Buffer.alloc(16);
  for (let i = 0; i < 16; i += 1) s[i] = t[q.pi[i]];
  s = t3(s, q.colmap);
  for (let i = 0; i < 16; i += 1) s[i] ^= q.K4[i];
  t = Buffer.alloc(16);
  for (let i = 0; i < 16; i += 1) t[i] = q.T[s[q.p2[i]]];
  s = Buffer.alloc(16);
  for (let i = 0; i < 16; i += 1) s[i] = t[q.pi[i]];
  for (let i = 0; i < 16; i += 1) s[i] ^= q.K6[i] ^ q.K7[i];
  return s;
}

export function hash32(plain30, kh) {
  const plain = toBuffer(plain30, 'plain30');
  if (plain.length !== 30) throw new Error('hash32: plain30 must be 30 bytes');
  const tab = asNonNegativeInt32(kh, 'kh') & 3;
  const p0 = plain.subarray(0, 16);
  const p1 = Buffer.concat([plain.subarray(16, 30), Buffer.from([0x02, 0x02])]);
  const c0 = eTab(xorBuffers(p0, HASH32_IV), tab);
  const c1 = eTab(xorBuffers(p1, c0), tab);
  return Buffer.concat([c0, c1]);
}

export function buildIosGraceSeed8(f13, f14, seq3) {
  const f13Bytes = toBuffer(f13, 'f13');
  const f14Bytes = toBuffer(f14, 'f14');
  if (f13Bytes.length < 1 || f14Bytes.length < 1) throw new Error('buildIosGraceSeed8: f13/f14 must be non-empty');
  const tail = Buffer.from([
    0x01,
    (f13Bytes[0] & 0x3f) | ((f14Bytes[0] & 0x03) << 6),
    0x10 | ((f14Bytes[0] >>> 2) & 0x0f),
    0x18,
  ]);
  return Buffer.concat([le32(asNonNegativeInt32(seq3, 'seq3')), tail]);
}

export function extractPlain30(pre) {
  const input = toBuffer(pre, 'pre');
  if (input.length !== 483) throw new Error('extractPlain30: expected 483 bytes');
  const out = Buffer.alloc(30);
  for (let w = 0; w < 30; w += 1) {
    let b = 0;
    for (let j = 0; j < 8; j += 1) {
      const bit = (input[8 * w + BYTE_POS[j]] >>> BIT_POS[j]) & 1;
      b |= bit << j;
    }
    out[w] = b;
  }
  return out;
}

export function patchBody(pre, digest) {
  const body = Buffer.from(toBuffer(pre, 'pre'));
  const h = toBuffer(digest, 'digest');
  if (body.length !== 483) throw new Error('patchBody: expected 483 bytes');
  if (h.length !== 32) throw new Error('patchBody: digest must be 32 bytes');
  for (let w = 0; w < 30; w += 1) {
    for (let j = 0; j < 8; j += 1) {
      const idx = 8 * w + BYTE_POS[j];
      const bit = BIT_POS[j];
      if ((h[w] >>> j) & 1) body[idx] |= (1 << bit);
      else body[idx] &= (~(1 << bit)) & 0xff;
    }
  }
  return body;
}

export function buildIosMedusaHeader(digest, kh, dyn4) {
  const h = toBuffer(digest, 'digest');
  if (h.length !== 32) throw new Error('buildIosMedusaHeader: digest must be 32 bytes');
  const khBytes = le32(asNonNegativeInt32(kh, 'kh'));
  const c20 = Buffer.alloc(20);
  for (let i = 0; i < 20; i += 1) c20[i] = HEAD_C20[i] ^ khBytes[i % 4];
  return Buffer.concat([c20, le16(dyn4), Buffer.from([0x01, 0x02]), h.subarray(30, 32)]);
}

export function buildIosMedusa(pb, dyn4, kh, seed8) {
  const input = toBuffer(pb, 'pb');
  const dynValue = asNonNegativeInt32(dyn4, 'dyn4');
  const seed = toBuffer(seed8, 'seed8');
  if (seed.length !== 8) throw new Error('buildIosMedusa: seed8 must be 8 bytes');
  const out464 = ksTransform(input, dynValue);
  const b472 = Buffer.concat([Buffer.from('0801000000000000', 'hex'), out464]);
  const copy472 = applyCopy472(b472, dynValue);
  const pre = Buffer.concat([
    Buffer.from([0xce]),
    seed,
    copy472,
    le16((dynValue >>> 16) & 0xffff),
  ]);
  if (pre.length !== 483) throw new Error(`buildIosMedusa: internal pre length ${pre.length} != 483`);
  const plain30 = extractPlain30(pre);
  const digest = hash32(plain30, kh);
  const body = patchBody(pre, digest);
  const header = buildIosMedusaHeader(digest, kh, dynValue);
  const raw = Buffer.concat([header, body]);
  return { raw, header, body, pre, plain30, digest };
}

// ---------------------------------------------------------------------------
// Protobuf field rewrite (wire-compatible, preserves unknown fields/order)
// ---------------------------------------------------------------------------

function readVarint(buf, start) {
  let result = 0n;
  let shift = 0n;
  let i = start;
  while (true) {
    if (i >= buf.length) throw new Error('protobuf: truncated varint');
    const b = buf[i];
    i += 1;
    result |= BigInt(b & 0x7f) << shift;
    if ((b & 0x80) === 0) return [result, i];
    shift += 7n;
    if (shift > 70n) throw new Error('protobuf: varint too long');
  }
}

function writeVarint(value) {
  let x = BigInt(value);
  if (x < 0n) throw new Error('protobuf: negative varint value');
  const out = [];
  do {
    let b = Number(x & 0x7fn);
    x >>= 7n;
    if (x) b |= 0x80;
    out.push(b);
  } while (x);
  return Buffer.from(out);
}

function parseIosGracePbFields(raw) {
  const fields = [];
  let i = 0;
  while (i < raw.length) {
    const [tag, afterTag] = readVarint(raw, i);
    const fn = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    const field = { fn, wire, start: i };
    if (wire === 0) {
      const [v, end] = readVarint(raw, afterTag);
      field.varint = v;
      field.end = end;
    } else if (wire === 2) {
      const [len, afterLen] = readVarint(raw, afterTag);
      const n = Number(len);
      if (!Number.isSafeInteger(n) || n < 0 || afterLen + n > raw.length) throw new Error('protobuf: invalid length-delimited field');
      field.bytes = raw.subarray(afterLen, afterLen + n);
      field.end = afterLen + n;
    } else if (wire === 5) {
      if (afterTag + 4 > raw.length) throw new Error('protobuf: truncated fixed32 field');
      field.end = afterTag + 4;
    } else if (wire === 1) {
      if (afterTag + 8 > raw.length) throw new Error('protobuf: truncated fixed64 field');
      field.end = afterTag + 8;
    } else {
      throw new Error(`protobuf: unsupported wire type ${wire} for field ${fn}`);
    }
    fields.push(field);
    i = field.end;
  }
  return fields;
}

function getIosGraceTemplateClockOffset(templatePb) {
  const raw = toBuffer(templatePb, 'templatePb');
  let fields;
  try {
    fields = parseIosGracePbFields(raw);
  } catch {
    return null;
  }
  const f12 = fields.find((f) => f.fn === 12 && f.wire === 0);
  const f23 = fields.find((f) => f.fn === 23 && f.wire === 2);
  if (!f12 || !f23 || (f12.varint & 1n) !== 0n) return null;
  let inner;
  try {
    inner = parseIosGracePbFields(f23.bytes);
  } catch {
    return null;
  }
  const f1 = inner.find((f) => f.fn === 1 && f.wire === 0);
  if (!f1) return null;
  return f12.varint - f1.varint;
}

/**
 * Advance the nested telemetry clock `field 23.field 1` in a captured Grace PB
 * template so it stays consistent with a later signing timestamp.
 *
 * Real Grace 16.2.1 PB samples show `field23.field1 = 2*T - C`, where `C` is a
 * per-process constant. A raw capture therefore satisfies
 * `C = field12 - field23.field1` because `field12 = 2*T_capture`. The field is
 * not currently a strict server gate: both a clock-synced template and a
 * deliberately stale-f23.field1 control were accepted on /chat/completion at
 * ~9.5 hours of template age (2026-12-21), on top of earlier ~1.8 hour checks.
 * Keeping it aligned is cheap and avoids leaking an obviously stale monotonic
 * clock when a template is reused.
 *
 * Returns the input unchanged when field 23 is absent or is not nested
 * protobuf (for example, compact synthetic test fixtures or future templates).
 */
export function syncIosGracePbClock(templatePb, timestamp) {
  const raw = toBuffer(templatePb, 'templatePb');
  const ts = asNonNegativeInt32(timestamp, 'timestamp');
  const offset = getIosGraceTemplateClockOffset(raw);
  if (offset === null) return raw;
  const next = 2n * BigInt(ts) - offset;
  if (next < 0n || next > 0xffffffffffffffffn) return raw;
  const fields = parseIosGracePbFields(raw);
  const chunks = [];
  for (const field of fields) {
    if (field.fn !== 23 || field.wire !== 2) {
      chunks.push(raw.subarray(field.start, field.end));
      continue;
    }
    const inner = parseIosGracePbFields(field.bytes);
    const innerChunks = [];
    for (const sub of inner) {
      if (sub.fn === 1 && sub.wire === 0) {
        innerChunks.push(writeVarint(0x08), writeVarint(next));
      } else {
        innerChunks.push(field.bytes.subarray(sub.start, sub.end));
      }
    }
    const body = Buffer.concat(innerChunks);
    chunks.push(writeVarint((23 << 3) | 2), writeVarint(body.length), body);
  }
  return Buffer.concat(chunks);
}

export function rewriteIosGracePb(templatePb, updates) {
  const raw = toBuffer(templatePb, 'templatePb');
  if (!updates || typeof updates !== 'object') throw new Error('rewriteIosGracePb: updates object required');
  const wanted = new Map(Object.entries(updates).map(([k, v]) => [Number(k), v]));
  const seen = new Set();
  const chunks = [];
  let i = 0;
  while (i < raw.length) {
    const [tag, afterTag] = readVarint(raw, i);
    const fn = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    let valueBytes;
    let valueStart;
    let next;
    if (wire === 0) {
      valueStart = afterTag;
      const [v, end] = readVarint(raw, afterTag);
      valueBytes = { kind: 'varint', value: v };
      next = end;
    } else if (wire === 2) {
      const [len, afterLen] = readVarint(raw, afterTag);
      const n = Number(len);
      if (!Number.isSafeInteger(n) || n < 0 || afterLen + n > raw.length) throw new Error('protobuf: invalid length-delimited field');
      valueStart = afterLen;
      valueBytes = { kind: 'bytes', value: raw.subarray(afterLen, afterLen + n) };
      next = afterLen + n;
    } else if (wire === 5) {
      if (afterTag + 4 > raw.length) throw new Error('protobuf: truncated fixed32 field');
      valueStart = afterTag;
      valueBytes = { kind: 'raw', value: raw.subarray(afterTag, afterTag + 4) };
      next = afterTag + 4;
    } else if (wire === 1) {
      if (afterTag + 8 > raw.length) throw new Error('protobuf: truncated fixed64 field');
      valueStart = afterTag;
      valueBytes = { kind: 'raw', value: raw.subarray(afterTag, afterTag + 8) };
      next = afterTag + 8;
    } else {
      throw new Error(`protobuf: unsupported wire type ${wire} for field ${fn}`);
    }
    if (wanted.has(fn)) {
      seen.add(fn);
      const nv = wanted.get(fn);
      if (wire === 0) {
        chunks.push(writeVarint((fn << 3) | 0), writeVarint(typeof nv === 'bigint' ? nv : BigInt(nv)));
      } else if (wire === 2) {
        const b = Buffer.isBuffer(nv) ? nv : (nv instanceof Uint8Array ? Buffer.from(nv) : Buffer.from(String(nv), 'utf8'));
        chunks.push(writeVarint((fn << 3) | 2), writeVarint(b.length), b);
      } else {
        throw new Error(`protobuf: unsupported update for field ${fn} wire ${wire}`);
      }
    } else {
      chunks.push(raw.subarray(i, valueStart), valueBytes.kind === 'varint' ? writeVarint(valueBytes.value) : valueBytes.value);
    }
    i = next;
  }
  const missing = [...wanted.keys()].filter((fn) => !seen.has(fn));
  if (missing.length) throw new Error(`protobuf: template is missing required field(s): ${missing.join(', ')}`);
  return Buffer.concat(chunks);
}

// ---------------------------------------------------------------------------
// High-level iOS Grace request signer
// ---------------------------------------------------------------------------

function normalizeHeaders(headers) {
  const out = {};
  for (const [k, v] of Object.entries(headers || {})) {
    if (v !== undefined && v !== null) out[String(k)] = String(v);
  }
  return out;
}

function deleteHeaderCaseInsensitive(headers, name) {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) delete headers[key];
  }
}

function setHeaderCaseInsensitive(headers, name, value) {
  deleteHeaderCaseInsensitive(headers, name);
  headers[name] = String(value);
}

/**
 * Sign a prepared iOS /chat/completion request fully offline.
 *
 * @param {object} args
 * @param {string} args.url
 * @param {Record<string,string>} args.headers
 * @param {string|Buffer} args.body exact request body bytes
 * @param {Buffer|Uint8Array} args.pbTemplate captured PB template containing fields 12/13/14/17;
 *   a raw capture's nested field 23.field1 telemetry clock is advanced to `kh`
 *   when present, while process-scoped fields (f15/f16/f23 constants/f24) are kept
 * @param {number} [args.nowMs]
 * @param {number} [args.kh] explicit unix seconds override (must match send time)
 * @param {Buffer} [args.pbTemplateRaw] optional pre-decoded alias
 * @param {(size:number)=>Buffer} [args.randomBytes]
 * @param {boolean} [args.randomizeF3]
 * @param {boolean} [args.keepGorgon]
 * @param {number} [args.maxSuffixAttempts]
 */
export function signIosGraceRequest({
  url,
  headers = {},
  body,
  pbTemplate,
  nowMs = Date.now(),
  kh,
  randomBytes = crypto.randomBytes,
  randomizeF3 = false,
  keepGorgon = false,
  maxSuffixAttempts = 50000,
} = {}) {
  if (!url || typeof url !== 'string') throw new Error('signIosGraceRequest: url is required');
  const bodyBuffer = toBuffer(body, 'body');
  const template = toBuffer(pbTemplate, 'pbTemplate');
  const now = Number(nowMs);
  if (!Number.isFinite(now) || now < 0) throw new Error('signIosGraceRequest: nowMs must be a non-negative finite number');
  const derivedSec = Math.floor(now / 1000);
  if (derivedSec > M32) throw new Error('signIosGraceRequest: nowMs seconds exceed uint32 range (4294967295)');
  const timestamp = kh !== undefined ? asNonNegativeInt32(kh, 'kh') : derivedSec;
  const bodyMd5 = crypto.createHash('md5').update(bodyBuffer).digest();
  const selected = findGraceV12Query(url, bodyMd5, timestamp, { maxAttempts: maxSuffixAttempts });
  const f13 = f13V12(selected.querySm3, bodyMd5, timestamp);
  const f14 = selected.querySm3.subarray(0, 6);

  const updates = {
    12: 2 * timestamp,
    13: f13,
    14: f14,
    17: 2 * timestamp,
  };
  if (randomizeF3) updates[3] = randomBytes(4).readUInt32LE(0);
  const clockSyncedTemplate = syncIosGracePbClock(template, timestamp);
  const pb = rewriteIosGracePb(clockSyncedTemplate, updates);
  if (pb.length < 209 || pb.length > 463) {
    throw new Error(`signIosGraceRequest: signed PB length ${pb.length} is outside the 209-463 byte ksTransform range (template ${template.length} bytes)`);
  }

  const draw32 = () => randomBytes(4).readUInt32LE(0);
  const dyn4 = draw32();
  const seq3 = draw32();
  const seq0 = draw32();
  const seed8 = buildIosGraceSeed8(f13, f14, seq3);
  const medusa = buildIosMedusa(pb, dyn4, timestamp, seed8);
  const helios = buildIosHelios(seq0, timestamp);

  const signedHeaders = normalizeHeaders(headers);
  if (!keepGorgon) deleteHeaderCaseInsensitive(signedHeaders, 'X-Gorgon');
  setHeaderCaseInsensitive(signedHeaders, 'X-Khronos', String(timestamp));
  setHeaderCaseInsensitive(signedHeaders, 'X-Helios', helios.header);
  setHeaderCaseInsensitive(signedHeaders, 'X-Medusa', medusa.raw.toString('base64'));
  setHeaderCaseInsensitive(signedHeaders, 'X-Argus', le32(timestamp).toString('base64'));
  setHeaderCaseInsensitive(signedHeaders, 'X-Ladon', 'AAAAAA==');

  return {
    url: selected.url,
    headers: signedHeaders,
    body: bodyBuffer,
    pb,
    f13,
    f14,
    kh: timestamp,
    suffix: selected.suffix,
    querySm3: selected.querySm3,
    dyn4,
    seq3,
    seq0,
    medusa,
    helios,
  };
}