#!/usr/bin/env node
// 预拉取并校验 bdms-sdk.js 到缓存目录（~/.cache/doubao-cloud-dispatch）
import { ensureBdmsSdk, BDMS_SDK_URL, BDMS_SDK_SHA256 } from '../src/cloud/sdk.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';

const force = process.argv.includes('--force');
const p = await ensureBdmsSdk({ force });
const buf = fs.readFileSync(p);
console.log('path:   ', p);
console.log('url:    ', BDMS_SDK_URL);
console.log('sha256: ', crypto.createHash('sha256').update(buf).digest('hex'));
console.log('pinned: ', BDMS_SDK_SHA256);
console.log('size:   ', buf.length, 'bytes');
