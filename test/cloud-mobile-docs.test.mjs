import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IOS_GRACE_AID, IOS_GRACE_F13_VARIANT, IOS_GRACE_VERSION } from '../src/cloud/ios-grace.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function checkRequired(schema, value, at = '$') {
  if (schema.type === 'object') {
    for (const key of schema.required || []) {
      assert.ok(Object.hasOwn(value, key), `missing required field ${at}.${key}`);
      checkRequired(schema.properties?.[key] || {}, value[key], `${at}.${key}`);
    }
    for (const [key, sub] of Object.entries(schema.properties || {})) {
      if (Object.hasOwn(value, key)) checkRequired(sub, value[key], `${at}.${key}`);
    }
  }
  if (schema.type === 'array' && Array.isArray(value) && schema.items) {
    value.forEach((item, i) => checkRequired(schema.items, item, `${at}[${i}]`));
  }
}

function localMarkdownLinks(markdown) {
  const links = [];
  const re = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let m;
  while ((m = re.exec(markdown))) {
    const target = m[1];
    if (/^(?:https?:|mailto:|#)/i.test(target)) continue;
    links.push(target.split('#')[0]);
  }
  return links.filter(Boolean);
}

test('Android dynamic manifest schema and example template stay aligned', () => {
  const schema = JSON.parse(read('scripts/android-dynamic-manifest.schema.json'));
  const example = JSON.parse(read('scripts/android-dynamic-manifest.example.json'));
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.equal(schema.properties.schema.const, 'dcd.android-dynamic-profile/v1');
  assert.equal(example.schema, schema.properties.schema.const);
  assert.equal(example.$schema, './android-dynamic-manifest.schema.json');
  checkRequired(schema, example);
  assert.match(example.library.sha256, /^REPLACE_WITH_[A-Z0-9_]+$/);
  assert.equal(example.app.versionName, '16.2.0');
  assert.equal(example.app.versionCode, 16020040);
  assert.doesNotMatch(JSON.stringify(example), /[a-f0-9]{64}/i);
});

test('mobile documentation index, version matrix and local links are present', () => {
  const readme = read('README.md');
  for (const link of ['docs/README.md', 'docs/mobile-offline-overview.md', 'docs/mobile-versioning.md', 'CHANGELOG.md']) {
    assert.ok(readme.includes(link), `README missing ${link}`);
  }
  const docsIndex = read('docs/README.md');
  for (const doc of [
    'mobile-offline-overview.md', 'mobile-versioning.md', 'android-dynamic-signer.md',
    'android-chacha20-16.2.0.md', 'android-chat-mode.md', 'ios-grace-16.2.1.md',
  ]) {
    assert.ok(fs.existsSync(path.join(ROOT, 'docs', doc)), `missing docs/${doc}`);
    assert.ok(docsIndex.includes(doc), `docs/README.md missing ${doc}`);
  }
  const overview = read('docs/mobile-offline-overview.md');
  const versioning = read('docs/mobile-versioning.md');
  for (const token of ['verified-live', 'verified-offline', 'experimental', 'unadapted']) {
    assert.ok(overview.includes(token), `overview missing status ${token}`);
    assert.ok(versioning.includes(token), `versioning doc missing status ${token}`);
  }
  for (const version of ['16.2.0', '16020040', '16.2.1']) {
    assert.ok(overview.includes(version), `overview missing version ${version}`);
  }
  assert.ok(versioning.includes(IOS_GRACE_VERSION));
  assert.ok(versioning.includes(IOS_GRACE_AID));
  assert.ok(versioning.includes(String(IOS_GRACE_F13_VARIANT)));
  assert.ok(read('CHANGELOG.md').includes('Unreleased'));
});

test('relative links in the new mobile documentation resolve to files', () => {
  for (const rel of ['docs/README.md', 'docs/mobile-offline-overview.md', 'docs/mobile-versioning.md']) {
    const file = path.join(ROOT, rel);
    for (const link of localMarkdownLinks(fs.readFileSync(file, 'utf8'))) {
      const target = path.resolve(path.dirname(file), decodeURIComponent(link));
      assert.ok(fs.existsSync(target), `${rel} has broken local link: ${link}`);
    }
  }
});