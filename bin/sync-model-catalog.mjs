#!/usr/bin/env node
// Sync client-side model catalogs (Qoder CN settings.json / Codex models.json)
// from the gateway's dynamic /v1/models endpoint. The gateway itself reads the
// authoritative Doubao model catalog; this script never hardcodes model ids.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// 仓库内置目录是 reasoning 档位元数据的权威来源；刷新上游动态清单时按 slug 合并回灌，不整份覆盖。
const BUNDLED_MODELS_FILE = path.resolve(HERE, '../config/codex-models.json');
const REASONING_OVERRIDE_FIELDS = ['supported_reasoning_levels', 'default_reasoning_level'];

/** 从仓库内置目录提取 slug → reasoning 档位元数据（只取本脚本负责回灌的字段）。 */
export function loadReasoningOverrides(file = BUNDLED_MODELS_FILE) {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch { return {}; }
  const items = Array.isArray(raw) ? raw : Array.isArray(raw?.models) ? raw.models : [];
  const out = {};
  for (const m of items) {
    const slug = String(m?.slug ?? m?.id ?? '').trim();
    if (!slug) continue;
    const entry = {};
    for (const f of REASONING_OVERRIDE_FIELDS) {
      if (m[f] !== undefined) entry[f] = m[f];
    }
    if (Object.keys(entry).length) out[slug] = entry;
  }
  return out;
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next != null && !next.startsWith('--')) { out[key] = next; i += 1; }
    else out[key] = true;
  }
  return out;
}

function expandHome(p) {
  if (!p) return p;
  if (p.startsWith('~/') || p === '~') return path.join(os.homedir(), p.slice(1));
  return p;
}

async function readGatewayModels({ gateway, key }) {
  const base = String(gateway || 'http://127.0.0.1:18787').replace(/\/+$/, '');
  const url = base.endsWith('/v1') ? `${base}/models` : `${base}/v1/models`;
  const headers = { accept: 'application/json' };
  if (key) headers.authorization = `Bearer ${key}`;
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`GET ${url} failed: HTTP ${res.status} ${await res.text()}`);
  const json = await res.json();
  const models = Array.isArray(json?.data) ? json.data : [];
  if (!models.length) throw new Error('gateway returned an empty model list');
  return { base, models };
}

function backupAndWrite(file, data) {
  if (fs.existsSync(file)) {
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    fs.copyFileSync(file, `${file}.bak-${stamp}`);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

export function syncQoder({ models, gateway, args }) {
  const settingsFile = path.resolve(expandHome(args.settings || '~/.qoder-cn/settings.json'));
  if (!fs.existsSync(settingsFile)) throw new Error(`Qoder settings not found: ${settingsFile}`);
  const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8').replace(/^\uFEFF/, ''));
  const providers = settings.providers || {};
  const wantBase = `${gateway}/v1`.replace(/([^:]\/)\/+/g, '$1');
  let providerId = args['provider-id'];
  if (!providerId) {
    const matches = Object.entries(providers).filter(([, p]) => String(p.baseUrl || '').replace(/\/+$/, '') === wantBase);
    if (matches.length === 1) providerId = matches[0][0];
    else if (matches.length > 1) throw new Error(`multiple providers match ${wantBase}; pass --provider-id`);
  }
  const provider = providers[providerId];
  if (!provider) throw new Error(`Qoder provider not found for ${wantBase}; pass --provider-id`);
  const oldModels = Array.isArray(provider.models) ? provider.models : provider.models ? [provider.models] : [];
  const template = oldModels[0] || {
    maxOutputTokens: 8192,
    capabilities: { vision: false, thinking: { modes: [], supportsEffort: false, supportedEffortLevels: [] } },
  };
  const nextModels = models.map((m) => ({
    model: String(m.id),
    displayName: `${m.display_name || m.id} (Doubao)`,
    contextWindow: Number(m.context_window) || Number(template.contextWindow) || 128000,
    maxOutputTokens: Number(template.maxOutputTokens) || 8192,
    capabilities: template.capabilities || { vision: false, thinking: { modes: [], supportsEffort: false, supportedEffortLevels: [] } },
  }));
  provider.models = nextModels;
  if (!nextModels.some((m) => m.model === provider.model)) provider.model = nextModels[0].model;
  if (args['dry-run']) return { file: settingsFile, providerId, count: nextModels.length, models: nextModels.map((m) => m.model) };
  backupAndWrite(settingsFile, settings);
  return { file: settingsFile, providerId, count: nextModels.length, models: nextModels.map((m) => m.model) };
}

export function syncCodex({ models, args, overrides } = {}) {
  const modelsFile = path.resolve(expandHome(args.models || '~/.codex/models.json'));
  const templateFile = args.template ? path.resolve(expandHome(args.template)) : modelsFile;
  let template;
  if (fs.existsSync(templateFile)) {
    const old = JSON.parse(fs.readFileSync(templateFile, 'utf8').replace(/^\uFEFF/, ''));
    template = Array.isArray(old?.models) ? old.models[0] : undefined;
  }
  if (!template) {
    template = {
      slug: 'placeholder', display_name: 'placeholder', description: '', default_reasoning_level: null,
      supported_reasoning_levels: [], shell_type: 'shell_command', apply_patch_tool_type: 'freeform',
      visibility: 'list', supported_in_api: true, priority: 0,
      base_instructions: 'You are Codex, a coding agent working with the user in a shared workspace. Work autonomously until the user\'s request is completely handled.',
      supports_reasoning_summaries: false, supports_reasoning_summary_parameter: false, default_reasoning_summary: 'none',
      support_verbosity: false, truncation_policy: { mode: 'tokens', limit: 10000 }, context_window: 128000,
      max_context_window: 128000, effective_context_window_percent: 95, supports_parallel_tool_calls: true,
      experimental_supported_tools: [], input_modalities: ['text'], supports_search_tool: false,
      web_search_tool_type: 'text', tool_mode: 'direct', use_responses_lite: false, prefer_websockets: false,
    };
  }
  const nextModels = models.map((m, i) => {
    const name = m.display_name || m.id;
    const ctx = Number(m.context_window) || Number(template.context_window) || 128000;
    const slug = String(m.id);
    const next = {
      ...template,
      slug,
      display_name: `${name} (Doubao Cloud)`,
      description: `${name} via Doubao Cloud Gateway (${Math.round(ctx / 1000)}K context, text input, function/custom tool bridge).`,
      priority: i,
      context_window: ctx,
      max_context_window: ctx,
    };
    // 按 slug 回灌仓库内置 reasoning 元数据；上下文变体沿用基础模型的 reasoning 档位。
    const ov = overrides?.[slug] || (m.base_model ? overrides?.[String(m.base_model)] : undefined);
    if (ov) {
      for (const f of REASONING_OVERRIDE_FIELDS) {
        if (ov[f] !== undefined) next[f] = ov[f];
      }
    }
    return next;
  });
  const data = { models: nextModels };
  if (args['dry-run']) return { file: modelsFile, count: nextModels.length, models: nextModels.map((m) => m.slug) };
  backupAndWrite(modelsFile, data);
  return { file: modelsFile, count: nextModels.length, models: nextModels.map((m) => m.slug) };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args.h) {
    console.log('Usage: sync-model-catalog.mjs --target qoder|codex|all [--gateway URL] [--key KEY|--key-file FILE] [--settings PATH] [--models PATH] [--provider-id ID] [--dry-run]');
    return;
  }
  const targets = String(args.target || 'all').split(',').map((s) => s.trim()).filter(Boolean);
  const gateway = String(args.gateway || process.env.DOUBAO_GATEWAY_URL || 'http://127.0.0.1:18787').replace(/\/+$/, '');
  let key = args.key || process.env.DOUBAO_GATEWAY_API_KEY || '';
  if (!key && args['key-file']) key = fs.readFileSync(path.resolve(expandHome(String(args['key-file']))), 'utf8').trim();
  const { models } = await readGatewayModels({ gateway, key });
  const reasoningOverrides = loadReasoningOverrides();
  const results = [];
  if (targets.includes('qoder') || targets.includes('all')) results.push({ target: 'qoder', ...syncQoder({ models, gateway, args }) });
  if (targets.includes('codex') || targets.includes('all')) results.push({ target: 'codex', ...syncCodex({ models, args, overrides: reasoningOverrides }) });
  console.log(JSON.stringify({ gateway, modelCount: models.length, results }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(err?.message || String(err)); process.exitCode = 1; });
}
