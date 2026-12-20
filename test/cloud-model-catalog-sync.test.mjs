import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { syncQoder, syncCodex } from '../bin/sync-model-catalog.mjs';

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
        baseUrl: 'http://192.168.0.11:18787/v1', protocol: 'anthropic', apiKey: 'secret-value',
        model: 'old-model',
        models: [{ model: 'old-model', displayName: 'Old', contextWindow: 100000, maxOutputTokens: 4096, capabilities: { vision: false, thinking: { modes: [], supportsEffort: false, supportedEffortLevels: [] } } }],
      },
    },
  }));
  const out = syncQoder({ models, gateway: 'http://192.168.0.11:18787', args: { settings: file } });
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
