import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { syncQoder, syncCodex, loadReasoningOverrides } from '../bin/sync-model-catalog.mjs';

const models = [
  { id: 'model-a', display_name: 'Model A', context_window: 300000 },
  { id: 'model-b', display_name: 'Model B', context_window: 256000 },
];

test('syncQoder updates only matching gateway provider models from dynamic list', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qoder-sync-'));
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({
    theme: 'dark',
    providers: {
      other: { baseUrl: 'http://127.0.0.1:8686/v1', models: [] },
      custom: {
        baseUrl: 'http://127.0.0.1:18787/v1', protocol: 'anthropic', apiKey: 'secret-value',
        model: 'old-model',
        models: [{ model: 'old-model', displayName: 'Old', contextWindow: 100000, maxOutputTokens: 4096, capabilities: { vision: false, thinking: { modes: [], supportsEffort: false, supportedEffortLevels: [] } } }],
      },
    },
  }));
  const out = syncQoder({ models, gateway: 'http://127.0.0.1:18787', args: { settings: file } });
  assert.equal(out.providerId, 'custom');
  assert.equal(out.count, 2);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(saved.theme, 'dark');
  assert.equal(saved.providers.custom.apiKey, 'secret-value');
  assert.equal(saved.providers.custom.model, 'model-a');
  assert.deepEqual(saved.providers.custom.models.map((m) => m.model), ['model-a', 'model-b']);
  assert.deepEqual(saved.providers.custom.models.map((m) => m.contextWindow), [300000, 256000]);
  assert.equal(saved.providers.custom.models[0].displayName, 'Model A (Doubao)');
  assert.equal(saved.providers.custom.models[0].maxOutputTokens, 4096);
});

test('syncCodex regenerates full catalog from dynamic list using first entry as template', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-sync-'));
  const file = path.join(dir, 'models.json');
  fs.writeFileSync(file, JSON.stringify({ models: [{ slug: 'old', display_name: 'Old', base_instructions: 'keep me', apply_patch_tool_type: 'freeform', context_window: 100000 }] }));
  const out = syncCodex({ models, args: { models: file } });
  assert.equal(out.count, 2);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(saved.models.map((m) => m.slug), ['model-a', 'model-b']);
  assert.deepEqual(saved.models.map((m) => m.context_window), [300000, 256000]);
  assert.equal(saved.models[0].base_instructions, 'keep me');
  assert.equal(saved.models[0].priority, 0);
  assert.equal(saved.models[1].priority, 1);
});

test('loadReasoningOverrides 只提取内置目录的 reasoning 字段并按 slug 建表', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-overrides-'));
  const file = path.join(dir, 'codex-models.json');
  fs.writeFileSync(file, JSON.stringify({
    models: [
      { slug: 'seed-lite-7b', display_name: 'Lite', default_reasoning_level: 'max', supported_reasoning_levels: [{ effort: 'max' }], context_window: 256000 },
      { slug: 'plain-model', display_name: 'Plain', context_window: 128000 },
    ],
  }));
  const ov = loadReasoningOverrides(file);
  assert.deepEqual(ov['seed-lite-7b'], { default_reasoning_level: 'max', supported_reasoning_levels: [{ effort: 'max' }] });
  assert.equal(ov['plain-model'], undefined);
});

test('syncCodex 按 slug 回灌内置 reasoning 元数据，其余模型沿用模板默认', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-reasoning-merge-'));
  const file = path.join(dir, 'models.json');
  fs.writeFileSync(file, JSON.stringify({ models: [{ slug: 'old', base_instructions: 'keep me', default_reasoning_level: null, supported_reasoning_levels: [] }] }));
  const overrides = {
    'model-a': { default_reasoning_level: 'max', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'max' }] },
  };
  const out = syncCodex({ models, args: { models: file }, overrides });
  assert.equal(out.count, 2);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  const bySlug = Object.fromEntries(saved.models.map((m) => [m.slug, m]));
  assert.equal(bySlug['model-a'].default_reasoning_level, 'max');
  assert.deepEqual(bySlug['model-a'].supported_reasoning_levels, [{ effort: 'low' }, { effort: 'max' }]);
  assert.equal(bySlug['model-b'].default_reasoning_level, null);
  assert.deepEqual(bySlug['model-b'].supported_reasoning_levels, []);
  assert.equal(bySlug['model-a'].base_instructions, 'keep me');
});
