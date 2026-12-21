import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectSecrets, scanRepository, SCAN_RULES } from '../scripts/secret-scan.mjs';

// 样例密钥在运行时拼接生成，避免完整密钥字面量入库触发仓库推送保护。
const pemHeader = '-----BEGIN ' + 'PRIVATE KEY-----';
const plantedSamples = [
  'aws access key: AKIA' + 'A'.repeat(16),
  'token ghp_' + '0'.repeat(36),
  'slack xoxb-' + '1'.repeat(10) + '-' + 'a'.repeat(12),
  'openai sk-' + 'b'.repeat(24),
  'anthropic sk-ant-' + 'c'.repeat(28),
  'google AIza' + 'd'.repeat(35),
  'stripe sk_live_' + 'e'.repeat(28),
  pemHeader,
].join('\n');

test('规则集合包含全部高置信度检测器', () => {
  const ids = SCAN_RULES.map((rule) => rule.id);
  for (const expected of ['aws-access-key', 'github-token', 'slack-token', 'openai-key',
    'anthropic-key', 'google-api-key', 'stripe-live-key', 'private-key']) {
    assert.ok(ids.includes(expected), `missing rule: ${expected}`);
  }
});

test('能识别植入的高置信度密钥模式', () => {
  const findings = detectSecrets(plantedSamples);
  const ruleIds = new Set(findings.map((f) => f.rule));
  for (const expected of ['aws-access-key', 'github-token', 'slack-token', 'openai-key',
    'anthropic-key', 'google-api-key', 'stripe-live-key', 'private-key']) {
    assert.ok(ruleIds.has(expected), `未识别到规则: ${expected}`);
  }
});

test('占位符与示例行不误报', () => {
  const benign = [
    '# 贡献说明',
    '请把 your-key 放在本地配置，不要入库。',
    'placeholder: xxxxxx',
    'mock token: dummy value',
    'sample: example-secret-123',
    'redact 后的摘要已脱敏。',
  ];
  assert.equal(detectSecrets(benign.join('\n')).length, 0);
});

test('当前仓库快照不含高置信度密钥', () => {
  const findings = scanRepository();
  assert.deepEqual(findings, [], `发现可疑密钥: ${JSON.stringify(findings, null, 2)}`);
});
