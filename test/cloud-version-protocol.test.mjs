import test from 'node:test';
import assert from 'node:assert/strict';
import { diffClientVersions } from '../src/cloud/client-versions.mjs';
import {
  buildProtocolAnchors,
  diffProtocolAnchors,
  protocolArchiveFor,
} from '../src/cloud/client-version-protocol.mjs';

function macSnapshot(overrides = {}) {
  return {
    surface: 'mac-client',
    appVersion: '2.41.16',
    build: '2.41.16',
    versionCode: '',
    runtimeVersion: '3.50.7',
    chromiumVersion: '147.0.7727.149',
    channel: 'mac_official',
    signerProfile: 'samantha',
    signerVersion: '',
    protocol: { profile: 'mac', endpoint: '/samantha/chat/completion', transport: 'samantha', signing: 'none (samantha)' },
    ...overrides,
  };
}

test('协议 diff：两份相同画像无差异，字段级返回保持向后兼容', () => {
  const prev = macSnapshot();
  const curr = macSnapshot();
  const diff = diffClientVersions(prev, curr);
  assert.equal(diff.changed, false);
  assert.equal(diff.impact, 'none');
  assert.deepEqual(diff.changes, []);
  assert.equal(diff.protocol.changed, false);
  assert.equal(diff.protocol.impact, 'none');
  assert.deepEqual(diff.protocol.findings, []);
});

test('协议 diff：端点 / 签名方式 / signer 画像变化标 high，query 静态锚点变化标 medium', () => {
  const prev = macSnapshot();
  const curr = macSnapshot({
    appVersion: '2.41.17',
    runtimeVersion: '3.50.8',
    chromiumVersion: '147.0.7727.150',
    protocol: { profile: 'mac', endpoint: '/chat/completion', transport: 'mobile-offline', signing: 'android-dynamic-native' },
    signerProfile: 'dcd.android-dynamic-profile/v1',
    signerVersion: '16.2.1',
  });
  const diff = diffClientVersions(prev, curr);
  // 字段级结构未破坏
  assert.equal(diff.changed, true);
  assert.ok(diff.changes.some((c) => c.field === 'appVersion'));
  assert.ok(diff.protocol.changed, 'protocol findings present');
  assert.equal(diff.protocol.impact, 'high');

  const areas = new Set(diff.protocol.findings.map((f) => f.area));
  assert.ok(areas.has('endpoint'));
  assert.ok(areas.has('signing'));
  assert.ok(areas.has('query'));

  const endpoint = diff.protocol.findings.find((f) => f.area === 'endpoint' && f.key === 'endpoint');
  assert.equal(endpoint.severity, 'high');
  assert.equal(endpoint.from, '/samantha/chat/completion');
  assert.equal(endpoint.to, '/chat/completion');

  const signer = diff.protocol.findings.filter((f) => f.area === 'signing');
  assert.ok(signer.every((f) => f.severity === 'high'));
  assert.ok(signer.some((f) => f.key === 'signerProfile'));
  assert.ok(signer.some((f) => f.key === 'signerVersion'));

  const runtimeQuery = diff.protocol.findings.find((f) => f.area === 'query' && f.key === 'runtime_version');
  assert.equal(runtimeQuery.severity, 'medium');
  assert.equal(runtimeQuery.to, '3.50.8');
});

test('协议 diff：UA 锚点随 pc_version / chromium 变化进入 headers 差异（medium）', () => {
  const prev = buildProtocolAnchors(macSnapshot());
  const curr = buildProtocolAnchors(macSnapshot({ appVersion: '2.42.0', chromiumVersion: '148.0.0.0' }));
  const diff = diffProtocolAnchors(prev, curr);
  const ua = diff.findings.find((f) => f.area === 'headers' && f.key === 'user-agent');
  assert.ok(ua, 'user-agent finding present');
  assert.equal(ua.severity, 'medium');
  assert.ok(ua.from.includes('SamanthaDoubao/2.41.16'));
  assert.ok(ua.to.includes('SamanthaDoubao/2.42.0'));
});

test('协议 diff：跨端档案足迹不同时报告 query/header/body 键增删，且不比较易变身份参数', () => {
  const prev = buildProtocolAnchors({ surface: 'android', appVersion: '16.2.0', signerVersion: '16.2.0', protocol: { profile: 'android', endpoint: '/chat/completion', transport: 'mobile-offline', signing: 'android-dynamic-native' } });
  const curr = buildProtocolAnchors({ surface: 'ios', appVersion: '16.2.1', signerVersion: '16.2.1', protocol: { profile: 'ios', endpoint: '/chat/completion', transport: 'mobile-offline', signing: 'ios-grace' } });
  const diff = diffProtocolAnchors(prev, curr);
  assert.ok(diff.changed);
  const queryFootprint = diff.findings.find((f) => f.area === 'query' && f.kind === 'footprint');
  assert.ok(queryFootprint, 'query footprint finding present');
  // 易变身份键（device_id/iid/tea_uuid/fp/web_tab_id）不进入静态锚点值比较
  const volatileLeak = diff.findings.find((f) => ['device_id', 'iid', 'tea_uuid', 'fp', 'web_tab_id'].includes(f.key));
  assert.equal(volatileLeak, undefined);
});

test('协议档案：四端 query/header/body 键表来自真实协议模块且非空', () => {
  for (const surface of ['mac-client', 'windows-client', 'android', 'ios']) {
    const archive = protocolArchiveFor(surface);
    assert.ok(archive.queryKeys.length > 0, `${surface} query archive`);
    assert.ok(archive.headerKeys.length > 0, `${surface} header archive`);
    assert.ok(archive.bodyKeys.length > 0, `${surface} body archive`);
  }
  assert.ok(protocolArchiveFor('android').queryKeys.includes('version_name'));
  assert.ok(protocolArchiveFor('ios').queryKeys.includes('build_number'));
});
