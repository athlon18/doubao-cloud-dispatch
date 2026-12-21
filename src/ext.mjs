import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { redactDeep, redactSensitiveText } from './cloud/redact.mjs';

const HELP = new Set(['--help', '-h']);
const ID = /^[1-9]\d{11,23}$/u;
const PERMISSIONS = new Map([
  ['FullAccess', 'FullAccess'],
  ['full-access', 'FullAccess'],
  ['always_allow', 'FullAccess'],
  ['AskOnRisk', 'AskOnRisk'],
  ['ask_risky', 'AskOnRisk'],
  ['ask_always', 'AlwaysAsk'],
]);

const APP_HELP = `doubao-ext — Doubao unified execution entry (local native ACP + cloud dispatch)

Usage:
  doubao-ext [--new | --resume <conversationId>] [-C <workspace>] [--json] <prompt>
  doubao-ext --runtime cloud [--new | --resume <conversationId>] [--device <id>] [--json] <prompt>

Runtime:
  local (default)           run prompt through local "doubao acp serve"
  cloud                     create/continue a Doubao Work cloud task and dispatch localTool
                            to the selected device, with CLI-managed session state

Options:
  --runtime <local|cloud>   execution backend (default: local)
  --new                     start a new conversation
  --resume, -r <id>         continue an existing conversation
  -C, --workspace, --cwd    requested workspace directory (local runtime)
  --device <id>             cloud target device id (default: env DCD_DEVICE_ID)
  --app <id>                cloud target app id (default: env DCD_APP_ID)
  --chat                    cloud runtime: use normal chat mode instead of work task (debug)
  --client-profile <p>      cloud runtime: auto|desktop|mac|ios|android (default auto; auto = desktop → mac → Android/iOS offline protocol; mac = Doubao 2 macOS Worklet profile)
  --fallback-profiles <csv> cloud runtime: comma list used by auto (default desktop,mac,ios,android; or env DCD_FALLBACK_PROFILES)
  --list-devices            cloud runtime: list devices and exit
  --list-sessions           cloud runtime: list saved cloud sessions and exit
  --cloud-status            cloud runtime: inspect profile order, cooldown and credential/bundle readiness (no network)
  --clear-cooldown <target> cloud runtime: clear cooldown ledger entries (all|desktop|mac|ios|android)
  --probe                   cloud runtime: opt-in probe each profile once and print result + duration (sends real requests; default off)
  --permission-mode <mode>  FullAccess / AskOnRisk / AlwaysAsk (compat: always_allow)
  --timeout <seconds>       completion timeout (default 3600)
  --json, --output-format   print JSON result
  --model <name|id>         model key (cloud: model_item_key)
  --effort <level>          accepted for compatibility
  --wait                    accepted for compatibility
  --mode work               accepted for compatibility
  --help, -h                show this help

Environment:
  DOUBAO_EXT_CLI            CLI executable for "acp serve" (default: doubao)
  HOME                      selects the account whose native CLI state is used
  JW_WORKSPACE              if set, hard-locks the only allowed workspace directory
  JW_LOCK_WORKSPACE         set to 1 to enforce JW_WORKSPACE (default path: /home/cliworker/work)
  DCD_COOKIE_FILE / DCD_COOKIE, DCD_STATE_FILE, DCD_DEVICE_ID / DCD_APP_ID
                            cloud runtime cookie/session/device overrides
  DCD_IOS_OFFLINE_PROFILE / DCD_ANDROID_OFFLINE_PROFILE
                            offline mobile session bundle JSON (default ~/.config/doubao-cloud-dispatch/mobile-<profile>.json)
  DCD_FALLBACK_PROFILES, DCD_RATE_LIMIT_FILE, DCD_RATE_LIMIT_COOLDOWN_SEC
                            fallback order and per-profile rate-limit cooldown ledger
`;

function valueAfter(argv, index, flag) {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith('-')) throw new Error(`${flag} requires a value`);
  return value;
}

export function parseExtArgs(argv) {
  const opts = {
    help: false, forceNew: false, resume: null, workspace: undefined,
    json: false, timeoutSec: 3600, timeoutExplicit: false, permission: 'FullAccess', prompt: '',
    model: undefined, effort: undefined, runtime: 'local', device: undefined,
    app: undefined, chat: false, listDevices: false, listSessions: false,
    cloudStatus: false, clearCooldown: null, probe: false,
    clientProfile: 'auto', fallbackProfiles: undefined,
  };
  let explicitResume = false;
  const promptParts = [];
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--') { promptParts.push(...argv.slice(i + 1)); break; }
    if (HELP.has(token)) { opts.help = true; continue; }
    if (token === '--new') { opts.forceNew = true; continue; }
    if (token === '--resume' || token === '-r' || token === '--conversation') {
      const value = valueAfter(argv, i, token);
      if (!ID.test(value)) throw new Error(`invalid conversation id: ${value}`);
      opts.resume = value; explicitResume = true; i += 1; continue;
    }
    if (token === '--mode') {
      const value = valueAfter(argv, i, token);
      if (value !== 'work') throw new Error('doubao-ext only supports work mode');
      i += 1; continue;
    }
    if (token === '--workspace' || token === '-C' || token === '--cwd') {
      opts.workspace = valueAfter(argv, i, token); i += 1; continue;
    }
    if (token === '--json') { opts.json = true; continue; }
    if (token === '--chat') { opts.chat = true; continue; }
    if (token === '--list-devices') { opts.listDevices = true; continue; }
    if (token === '--list-sessions') { opts.listSessions = true; continue; }
    if (token === '--cloud-status' || token === '--channel-status') { opts.cloudStatus = true; continue; }
    if (token === '--probe') { opts.probe = true; continue; }
    if (token === '--clear-cooldown' || token === '--reset-cooldown') {
      const value = valueAfter(argv, i, token).trim().toLowerCase();
      if (!['all', 'desktop', 'mac', 'ios', 'android'].includes(value)) {
        throw new Error(`invalid cooldown target: ${value} (expected all/desktop/mac/ios/android)`);
      }
      opts.clearCooldown = value; i += 1; continue;
    }
    if (token === '--device') { opts.device = valueAfter(argv, i, token); i += 1; continue; }
    if (token === '--app') {
      const value = valueAfter(argv, i, token);
      if (!/^\d+$/u.test(value)) throw new Error(`invalid app id: ${value}`);
      opts.app = Number(value); i += 1; continue;
    }
    if (token === '--output-format') {
      const value = valueAfter(argv, i, token);
      if (value !== 'json' && value !== 'text') throw new Error('doubao-ext supports --output-format json only');
      opts.json = value === 'json'; i += 1; continue;
    }
    if (token === '--permission' || token === '--permission-mode') {
      const value = valueAfter(argv, i, token);
      const mapped = PERMISSIONS.get(value);
      if (!mapped) throw new Error('doubao-ext supports FullAccess / AskOnRisk / AlwaysAsk');
      opts.permission = mapped; i += 1; continue;
    }
    if (token === '--model' || token === '--effort') {
      if (token === '--model') opts.model = valueAfter(argv, i, token);
      else opts.effort = valueAfter(argv, i, token);
      i += 1; continue;
    }
    if (token === '--timeout') {
      const value = valueAfter(argv, i, token);
      if (!/^\d+$/u.test(value) || Number(value) < 1) throw new Error(`invalid timeout: ${value}`);
      opts.timeoutSec = Number(value); opts.timeoutExplicit = true; i += 1; continue;
    }
    if (token === '--runtime') {
      const value = valueAfter(argv, i, token);
      if (!['local', 'cloud'].includes(value)) throw new Error(`invalid runtime: ${value}`);
      opts.runtime = value; i += 1; continue;
    }
    if (token === '--client-profile') {
      const value = valueAfter(argv, i, token);
      if (!['auto', 'desktop', 'mac', 'ios', 'android'].includes(value)) throw new Error(`invalid client profile: ${value}`);
      opts.clientProfile = value === 'mac' ? 'mac' : value; i += 1; continue;
    }
    if (token === '--fallback-profiles') {
      const value = valueAfter(argv, i, token);
      const list = value.split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
      if (!list.length || list.some(x => !['desktop', 'mac', 'ios', 'android'].includes(x))) throw new Error(`invalid fallback profiles: ${value}`);
      opts.fallbackProfiles = [...new Set(list.map(x => x === 'desktop-mac' ? 'mac' : x))]; i += 1; continue;
    }
    if (token === '--wait') continue;
    if (token === '--background' || token === '--async') throw new Error('doubao-ext is synchronous; background is not supported');
    if (token.startsWith('-')) throw new Error(`unsupported option: ${token}`);
    promptParts.push(token);
  }
  if (opts.help) return opts;
  if (opts.forceNew && explicitResume) throw new Error('--new and --resume cannot be used together');
  if (opts.forceNew) opts.resume = null;
  if (opts.probe && opts.runtime !== 'cloud') throw new Error('--probe requires --runtime cloud');
  if (opts.listDevices || opts.listSessions || opts.cloudStatus || opts.clearCooldown) {
    if (opts.runtime !== 'cloud') throw new Error('--list-devices/--list-sessions/--cloud-status/--clear-cooldown require --runtime cloud');
    return opts;
  }
  opts.prompt = promptParts.join(' ');
  if (!opts.prompt && !opts.probe) throw new Error('a prompt is required');
  return opts;
}

function stateFile(home) {
  return path.join(home, '.local/share/doubao_cli/ext-state.json');
}

function lockedWorkspaceRoot() {
  if (process.env.JW_WORKSPACE) return process.env.JW_WORKSPACE;
  if (process.env.JW_LOCK_WORKSPACE === '1') return '/home/cliworker/work';
  return null;
}

async function resolveLockedWorkspace(requested) {
  const lockRoot = lockedWorkspaceRoot();
  if (!lockRoot) return { workspace: undefined, locked: false };
  const rootAbs = path.resolve(lockRoot);
  const requestedAbs = requested ? path.resolve(requested) : rootAbs;
  let rootReal;
  let targetReal;
  try {
    await fs.mkdir(rootAbs, { recursive: true });
    rootReal = await fs.realpath(rootAbs);
  } catch (error) {
    throw acpError('workspace_invalid', `workspace root unavailable: ${error.message}`);
  }
  try {
    await fs.mkdir(requestedAbs, { recursive: true });
    targetReal = await fs.realpath(requestedAbs);
  } catch (error) {
    throw acpError('workspace_invalid', `workspace unavailable: ${error.message}`);
  }
  const rel = path.relative(rootReal, targetReal);
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw acpError('workspace_locked', `workspace is locked to ${rootReal}; refused ${requestedAbs}`);
  }
  return { workspace: targetReal, locked: true, root: rootReal };
}

export async function currentConversation() {
  try {
    const home = process.env.HOME || '';
    const state = JSON.parse(await fs.readFile(stateFile(home), 'utf8'));
    return ID.test(state?.currentConversationId || '') ? state.currentConversationId : null;
  } catch { return null; }
}

async function saveConversation(conversationId) {
  if (!ID.test(conversationId || '')) return;
  try {
    const home = process.env.HOME || '';
    const file = stateFile(home);
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.tmp-${process.pid}`;
    await fs.writeFile(tmp, JSON.stringify({ version: 3, backend: 'native-acp', currentConversationId: conversationId }, null, 2) + '\n', { mode: 0o600 });
    await fs.rename(tmp, file);
  } catch {}
}

export function acpModeForPermission(permission) {
  if (permission === 'FullAccess') return 'bypass_permissions';
  if (permission === 'AskOnRisk') return 'auto';
  return 'default';
}

async function decodeStoredValue(value) {
  let decoded = value;
  for (let i = 0; i < 2 && typeof decoded === 'string'; i += 1) {
    try {
      const parsed = JSON.parse(decoded);
      if (parsed === decoded) break;
      decoded = parsed;
    } catch { break; }
  }
  return decoded;
}

async function loadAcpMaps(home) {
  const sidToConv = new Map();
  const convToSid = new Map();
  const base = path.join(home, '.local', 'share', 'doubao_cli', 'doubao-cli-pc-login');
  let entries = [];
  try {
    entries = await fs.readdir(base, { withFileTypes: true });
  } catch { return { sidToConv, convToSid }; }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const file = path.join(base, entry.name, 'db_storage.json');
    let data;
    try { data = JSON.parse(await fs.readFile(file, 'utf8')); } catch { continue; }
    const values = data?.values && typeof data.values === 'object' ? data.values : data;
    if (!values || typeof values !== 'object') continue;
    for (const [key, value] of Object.entries(values)) {
      if (key.startsWith('acp:session:')) {
        const sid = key.slice('acp:session:'.length);
        try {
          const session = await decodeStoredValue(value);
          if (session && typeof session === 'object' && session.conversationId) {
            const conv = String(session.conversationId);
            sidToConv.set(sid, conv);
            convToSid.set(conv, sid);
          }
        } catch {}
      } else if (key.startsWith('acp:conversation:')) {
        const conv = key.slice('acp:conversation:'.length);
        const sid = await decodeStoredValue(value);
        if (typeof sid === 'string' && sid) {
          convToSid.set(conv, sid);
          sidToConv.set(sid, conv);
        }
      }
    }
  }
  return { sidToConv, convToSid };
}

async function resolveConversationId(sessionId, resumeId, home) {
  if (resumeId) return resumeId;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const { sidToConv, convToSid } = await loadAcpMaps(home);
    const fromSession = sidToConv.get(sessionId);
    if (ID.test(fromSession || '')) return fromSession;
    for (const [conv, sid] of convToSid) {
      if (sid === sessionId && ID.test(conv)) return conv;
    }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  const fallback = sessionId.startsWith('conversation-') ? sessionId.slice('conversation-'.length) : '';
  return ID.test(fallback) ? fallback : sessionId;
}

function extractText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(extractText).join('');
  if (content && typeof content === 'object') {
    if (typeof content.text === 'string') return content.text;
    if (content.content !== undefined) return extractText(content.content);
  }
  return '';
}

function acpError(code, message) {
  const error = new Error(message || code);
  error.code = code;
  return error;
}

function rpcError(error, fallback) {
  if (!error) return acpError(fallback, fallback);
  const data = error.data;
  let code = fallback;
  if (data && typeof data === 'object' && typeof data.reason === 'string' && data.reason) {
    code = data.reason;
  }
  if (fallback === 'session_load_failed' && /not found/iu.test(error.message || '')) code = 'conversation_not_found';
  const err = acpError(code, error.message || fallback);
  err.rpc = error;
  return err;
}

class AcpClient {
  constructor(child, { deadline, permission }) {
    this.child = child;
    this.deadline = deadline;
    this.permission = permission;
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = '';
    this.stderrTail = '';
    this.replyChunks = [];
    this.exited = false;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => this.onStdout(chunk));
    child.stderr.on('data', chunk => {
      this.stderrTail = (this.stderrTail + chunk).slice(-4096);
    });
    child.on('error', error => this.onExit(null, null, error));
    child.on('exit', (code, signal) => this.onExit(code, signal));
    child.stdin.on('error', () => {});
  }

  remaining() {
    return Math.max(1, this.deadline - Date.now());
  }

  onExit(code, signal, error) {
    if (this.exited) return;
    this.exited = true;
    const tail = this.stderrTail.trim().split('\n').slice(-3).join(' | ');
    let message = error ? error.message : `doubao acp serve exited (${code ?? 'signal'} ${signal ?? ''})`.trim();
    if (tail) message += `: ${tail}`;
    for (const item of this.pending.values()) {
      clearTimeout(item.timer);
      item.reject(acpError('acp_exited', message));
    }
    this.pending.clear();
  }

  onStdout(chunk) {
    this.buffer += chunk;
    let index;
    while ((index = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      this.onMessage(message);
    }
  }

  onMessage(message) {
    if (!message || typeof message !== 'object') return;
    if (message.id !== undefined && message.method === undefined) {
      const item = this.pending.get(message.id);
      if (!item) return;
      this.pending.delete(message.id);
      clearTimeout(item.timer);
      if (message.error) item.reject(item.onError ? item.onError(message.error) : rpcError(message.error, 'acp_error'));
      else item.resolve(message.result);
      return;
    }
    if (message.method === 'session/update') {
      const update = message.params?.update;
      if (update?.sessionUpdate === 'agent_message_chunk') {
        const text = extractText(update.content);
        if (text) this.replyChunks.push(text);
      }
      return;
    }
    if (message.id !== undefined) {
      this.onServerRequest(message);
    }
  }

  onServerRequest(message) {
    if (message.method === 'session/request_permission') {
      const options = Array.isArray(message.params?.options) ? message.params.options : [];
      let selected = null;
      if (this.permission === 'FullAccess') {
        selected = options.find(option => option.kind === 'allow_always')
          || options.find(option => String(option.kind || '').startsWith('allow'))
          || options.find(option => /allow|允许/iu.test(`${option.kind || ''} ${option.name || ''}`));
      }
      const result = selected
        ? { outcome: { outcome: 'selected', optionId: selected.optionId } }
        : { outcome: { outcome: 'cancelled' } };
      this.write({ jsonrpc: '2.0', id: message.id, result });
      return;
    }
    if (message.method === 'elicitation/create') {
      this.write({ jsonrpc: '2.0', id: message.id, result: { action: 'cancel' } });
      return;
    }
    this.write({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'client method not supported by doubao-ext' } });
  }

  write(message) {
    if (this.exited) return;
    try {
      this.child.stdin.write(JSON.stringify(message) + '\n');
    } catch {}
  }

  request(method, params, onError, timeoutMs = null) {
    return new Promise((resolve, reject) => {
      if (this.exited) {
        reject(acpError('acp_exited', this.stderrTail.trim().split('\n').slice(-1)[0] || 'doubao acp serve exited'));
        return;
      }
      const id = this.nextId;
      this.nextId += 1;
      const limit = timeoutMs ?? this.remaining();
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(acpError('timeout', `timed out waiting for ${method}`));
      }, Math.max(1, Math.min(limit, this.remaining())));
      this.pending.set(id, { resolve, reject, timer, onError });
      this.write({ jsonrpc: '2.0', id, method, params });
    });
  }

  clearReply() {
    this.replyChunks = [];
  }

  replyText() {
    return this.replyChunks.join('');
  }

  async close() {
    try { this.child.stdin.end(); } catch {}
    await waitForExit(this.child, 1200);
    if (this.child.exitCode === null && this.child.signalCode === null) {
      try { process.kill(-this.child.pid, 'SIGTERM'); } catch { try { this.child.kill('SIGTERM'); } catch {} }
      await waitForExit(this.child, 1200);
    }
    if (this.child.exitCode === null && this.child.signalCode === null) {
      try { process.kill(-this.child.pid, 'SIGKILL'); } catch { try { this.child.kill('SIGKILL'); } catch {} }
    }
  }
}

function waitForExit(child, ms) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise(resolve => {
    const timer = setTimeout(() => { child.removeListener('exit', done); resolve(false); }, ms);
    function done() { clearTimeout(timer); resolve(true); }
    child.once('exit', done);
  });
}

async function existingDir(dir) {
  try {
    const info = await fs.stat(dir);
    return info.isDirectory();
  } catch { return false; }
}

export async function runNativeAcp(opts) {
  const home = process.env.HOME || '';
  const lock = await resolveLockedWorkspace(opts.workspace || (lockedWorkspaceRoot() ? undefined : process.cwd()));
  const workspace = lock.locked ? lock.workspace : path.resolve(opts.workspace || process.cwd());
  if (lock.locked && !(await existingDir(workspace))) {
    throw acpError('workspace_invalid', `workspace is not a directory: ${workspace}`);
  }
  const timeoutMs = Math.max(30_000, opts.timeoutSec * 1000);
  const deadline = Date.now() + timeoutMs;
  const bin = process.env.DOUBAO_EXT_CLI || 'doubao';
  let resumeSessionId = null;
  if (opts.resume) {
    const { convToSid } = await loadAcpMaps(home);
    resumeSessionId = convToSid.get(opts.resume) || `conversation-${opts.resume}`;
  }
  if (lock.locked && !(await existingDir(workspace))) {
    throw acpError('workspace_invalid', `workspace is not a directory: ${workspace}`);
  }
  const child = spawn(bin, ['acp', 'serve'], {
    cwd: workspace,
    env: { ...process.env, JW_LOCKED_WORKSPACE: workspace, JW_WORKSPACE_LOCKED: '1' },
    detached: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const client = new AcpClient(child, { deadline, permission: opts.permission });
  let result;
  try {
    await client.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: { name: 'doubao-ext', version: '1' },
    }, error => rpcError(error, 'acp_initialize_failed'));

    let sessionId;
    if (resumeSessionId) {
      await client.request('session/load', {
        sessionId: resumeSessionId,
        cwd: workspace,
        mcpServers: [],
      }, error => rpcError(error, 'session_load_failed'));
      sessionId = resumeSessionId;
    } else {
      const newSession = await client.request('session/new', {
        cwd: workspace,
        mcpServers: [],
      }, error => rpcError(error, 'session_new_failed'));
      if (!newSession?.sessionId) throw acpError('session_new_failed', 'ACP session/new did not return a session id');
      sessionId = newSession.sessionId;
    }

    const modeId = acpModeForPermission(opts.permission);
    try {
      await client.request('session/set_mode', { sessionId, modeId }, error => rpcError(error, 'set_mode_failed'));
    } catch (error) {
      if (opts.permission === 'FullAccess') throw error;
    }

    client.clearReply();
    let promptResult;
    try {
      promptResult = await client.request('session/prompt', {
        sessionId,
        prompt: [{ type: 'text', text: opts.prompt }],
      }, error => rpcError(error, 'acp_prompt_failed'));
    } catch (error) {
      if (error.code === 'timeout') {
        try { await client.request('session/cancel', { sessionId }, null, 500); } catch {}
      }
      throw error;
    }
    const replyText = client.replyText();
    const stopReason = promptResult?.stopReason || 'unknown';
    result = { sessionId, replyText, stopReason };
  } finally {
    await client.close();
  }
  const conversationId = await resolveConversationId(result.sessionId, opts.resume, home);
  return { conversationId, workspace, ...result };
}

function cloudFailure(opts, conversationId, error) {
  const attempts = Array.isArray(error?.attempts) ? redactDeep(error.attempts) : undefined;
  const out = {
    schemaVersion: 2,
    platform: 'cloud-dispatch',
    runtime: 'cloud',
    conversationId: conversationId || null,
    status: 'failed',
    reply: null,
    error: error?.code || error?.name || 'cloud_dispatch_error',
    message: redactSensitiveText(error?.message || String(error)),
    ...(attempts ? { attempts } : {}),
  };
  if (opts.json) process.stdout.write(JSON.stringify(out, null, 2) + '\n');
  else process.stderr.write((out.message || out.error) + '\n');
  process.exitCode = 1;
}

export async function runCloudExt(opts) {
  let cloud;
  let conversationId = null;
  try {
    cloud = await import('./cloud/index.mjs');
    const {
      dispatchWithFallback, probeCloudProfiles, listDevices, createSigner, rememberDispatch,
      resolveSession, listSessions, defaultStateFile, resolveTarget, collectCloudStatus,
      clearProfileCooldowns, resolveProfileChain, normalizeCloudAttempts,
      CLOUD_RECEIPT_SCHEMA_VERSION,
    } = cloud;
    const schemaVersion = CLOUD_RECEIPT_SCHEMA_VERSION;
    const stateFile = defaultStateFile();

    if (opts.cloudStatus) {
      const status = collectCloudStatus({
        clientProfile: opts.clientProfile,
        fallbackProfiles: opts.fallbackProfiles,
        env: process.env,
      });
      if (opts.json) {
        process.stdout.write(JSON.stringify(status, null, 2) + '\n');
      } else {
        process.stdout.write(`profile order: ${status.fallbackOrder.join(' → ')}\n`);
        process.stdout.write(`recommended: ${status.recommendedProfile || '(none)'}\n`);
        for (const p of status.profiles) {
          const manual = p.blocked && p.cooldown?.requiresManualVerification === true;
          const state = p.availableNow ? 'ready' : (p.blocked ? (manual ? `manual-verify${p.cooldown?.subtype ? '(' + p.cooldown.subtype + ')' : ''}` : `cooldown ${Math.ceil((p.cooldown?.remainingMs || 0) / 1000)}s`) : 'not-ready');
          const detail = p.blocked
            ? ` code=${p.cooldown?.code ?? '-'} kind=${p.cooldown?.kind ?? '-'}`
            : (p.issues.length ? ` issues=${p.issues.join(',')}` : '');
          const b = p.checks?.bundle?.ok ? p.checks.bundle : null;
          const bundleDetail = b
            ? ` age=${b.ageDays == null ? '?' : b.ageDays + 'd'} mode=${b.mode ?? '?'}${b.expired ? ' EXPIRED' : ''}` +
              ((p.warnings || []).length ? ` warnings=${p.warnings.join(',')}` : '')
            : '';
          process.stdout.write(`- ${p.profile}: ${state}${detail}${bundleDetail}\n`);
        }
      }
      return;
    }

    if (opts.clearCooldown) {
      const cleared = clearProfileCooldowns({ target: opts.clearCooldown, env: process.env });
      if (opts.json) {
        process.stdout.write(JSON.stringify({ schemaVersion, platform: 'cloud-dispatch', runtime: 'cloud', status: 'cleared', ...cleared }, null, 2) + '\n');
      } else {
        process.stdout.write(`cleared cooldowns: ${cleared.cleared.length ? cleared.cleared.join(', ') : '(none)'}\n`);
      }
      return;
    }

    if (opts.listSessions) {
      const rows = listSessions(stateFile);
      if (opts.json) process.stdout.write(JSON.stringify({ schemaVersion, platform: 'cloud-dispatch', runtime: 'cloud', file: stateFile, sessions: rows }, null, 2) + '\n');
      else if (!rows.length) process.stdout.write(`(暂无保存的云会话) ${stateFile}\n`);
      else for (const s of rows) process.stdout.write(`${s.conversationId}\tlast=${s.lastMessageIndex}\tturns=${s.turns || 0}\tupdated=${s.updatedAt || ''}\t${s.title || ''}\n`);
      return;
    }

    if (opts.listDevices) {
      const r = await listDevices({});
      if (opts.json) { process.stdout.write(JSON.stringify(r, null, 2) + '\n'); return; }
      const arr = r?.data?.devices || r?.data?.device_list || r?.devices || (Array.isArray(r?.data) ? r.data : []);
      if (!arr.length) { process.stdout.write(JSON.stringify(r, null, 2).slice(0, 2000) + '\n'); return; }
      for (const d of arr) {
        const id = d.device_id || d.deviceId || d.id || '-';
        const name = d.device_name || d.deviceName || d.name || '';
        const osName = d.os_version || d.os || d.platform || '';
        process.stdout.write(`${id}\t${name}\t${osName}\t${d.authorized === false ? '未授权' : '已授权'}\tapp=${d.app_id || d.appId || ''}\n`);
      }
      return;
    }

    if (opts.probe) {
      const target = resolveTarget({
        selectedDeviceId: opts.device,
        selectedAppId: opts.app,
        modelItemKey: opts.model,
      });
      const chain = resolveProfileChain({
        clientProfile: opts.clientProfile,
        fallbackProfiles: opts.fallbackProfiles,
        env: process.env,
      }).chain;
      const startedAt = Date.now();
      const probeTimeoutSec = opts.timeoutExplicit ? opts.timeoutSec : 30;
      const probe = await probeCloudProfiles({
        profiles: chain,
        text: opts.prompt || '只回复 OK',
        timeoutSec: probeTimeoutSec,
        env: process.env,
        now: startedAt,
        dispatchArgs: {
          selectedDeviceId: target.selectedDeviceId,
          selectedAppId: target.selectedAppId,
          modelItemKey: target.modelItemKey,
          workTask: !opts.chat,
          workspace: opts.workspace || '',
        },
      });
      const ok = probe.some((r) => r.status === 'ok');
      const out = {
        schemaVersion,
        platform: 'cloud-dispatch',
        runtime: 'cloud',
        status: ok ? 'completed' : 'failed',
        mode: 'probe',
        profileOrder: chain,
        probe,
        durationMs: Date.now() - startedAt,
        generatedAt: new Date(startedAt).toISOString(),
      };
      if (opts.json) {
        process.stdout.write(JSON.stringify(out, null, 2) + '\n');
      } else {
        process.stdout.write(`probe -> ${out.status} (${out.durationMs}ms)\n`);
        for (const r of probe) {
          const extra = r.status === 'ok'
            ? (r.conversationId ? ` conversation=${r.conversationId}` : '')
            : `${r.code ? ` code=${r.code}` : ''}${r.reason ? ` reason=${r.reason}` : ''}`;
          process.stdout.write(`- ${r.profile}: ${r.status} ${r.durationMs}ms${extra}\n`);
        }
      }
      process.exitCode = ok ? 0 : 1;
      return;
    }

    const last = opts.forceNew ? null : (opts.resume ? null : resolveSession('last', stateFile));
    conversationId = opts.forceNew ? null : (opts.resume || last?.conversationId || null);
    const session = conversationId ? resolveSession(conversationId, stateFile) : null;
    if (conversationId && !session) {
      const err = new Error(`no local cloud session state for ${conversationId}（先 --new 新建，或用已保存的会话 id）`);
      err.code = 'conversation_not_found';
      throw err;
    }

    const target = resolveTarget({
      selectedDeviceId: opts.device,
      selectedAppId: opts.app,
      modelItemKey: opts.model,
    });
    // 显式 ios/android 且不含 desktop 后备时不创建桌面 signer/cookie
    const explicitProfile = opts.clientProfile || 'auto';
    const needsDesktop = explicitProfile === 'auto' || explicitProfile === 'desktop' || explicitProfile === 'mac' ||
      (Array.isArray(opts.fallbackProfiles) && (opts.fallbackProfiles.includes('desktop') || opts.fallbackProfiles.includes('mac')));
    const signer = needsDesktop ? await createSigner(explicitProfile === 'mac' ? { platform: 'mac' } : {}) : null;
    try {
      const res = await dispatchWithFallback({
        text: opts.prompt,
        conversationId: conversationId || undefined,
        lastSectionId: session?.sectionId,
        lastMessageIndex: session?.lastMessageIndex,
        signer,
        selectedDeviceId: target.selectedDeviceId,
        selectedAppId: target.selectedAppId,
        modelItemKey: target.modelItemKey,
        workTask: !opts.chat,
        timeoutMs: opts.timeoutSec * 1000,
        clientProfile: opts.clientProfile,
        fallbackProfiles: opts.fallbackProfiles,
        workspace: opts.workspace || '',
        timeoutSec: opts.timeoutSec,
      });
      const saved = ((res.profile === 'desktop' || res.profile === 'mac') && res.conversationId && res.lastMessageIndex != null)
        ? rememberDispatch(res, {
          file: stateFile,
          prompt: opts.prompt,
          deviceId: target.selectedDeviceId,
          appId: target.selectedAppId,
          modelItemKey: target.modelItemKey,
        }) : null;
      const replyText = res.text || res.brief || '';
      const ok = res.ok === true;
      if (opts.json) {
        const out = {
          schemaVersion,
          platform: 'cloud-dispatch',
          runtime: 'cloud',
          conversationId: (res.profile === 'desktop' || res.profile === 'mac') ? (res.conversationId || conversationId || null) : (res.conversationId || null),
          workspace: opts.workspace || null,
          sectionId: res.sectionId,
          lastMessageIndex: saved ? saved.lastMessageIndex : (res.lastMessageIndex ?? null),
          profile: res.profile || 'desktop',
          attempts: normalizeCloudAttempts(res.attempts || []),
          status: ok ? 'completed' : 'failed',
          reply: ok ? { text: replyText } : (replyText ? { text: replyText } : null),
          toolCalls: res.toolCalls || [],
          finishReason: res.finishReason || '',
          durationMs: res.durationMs,
          ...(ok ? {} : { error: res.finishReason || 'cloud_dispatch_failed', message: redactSensitiveText(replyText || 'cloud dispatch did not complete') }),
        };
        process.stdout.write(JSON.stringify(out, null, 2) + '\n');
      } else if (ok) {
        process.stdout.write(replyText.endsWith('\n') ? replyText : `${replyText}\n`);
      } else {
        process.stderr.write(`${redactSensitiveText(replyText || 'cloud dispatch did not complete')}\n`);
      }
      process.exitCode = ok ? 0 : 1;
    } finally {
      signer?.close?.();
    }
  } catch (error) {
    cloudFailure(opts, conversationId, error);
  }
}

export async function runExt(argv) {
  let opts;
  try {
    opts = parseExtArgs(argv);
  } catch (error) {
    process.stdout.write(JSON.stringify({
      platform: 'native-acp', conversationId: null, status: 'failed', reply: null,
      error: 'invalid_arguments', message: error.message,
    }, null, 2) + '\n');
    process.exitCode = 2;
    return;
  }
  if (opts.help) {
    process.stdout.write(APP_HELP);
    return;
  }
  if (opts.runtime === 'cloud') {
    await runCloudExt(opts);
    return;
  }

  let result;
  const conversationId = opts.resume || (!opts.forceNew ? await currentConversation() : null);
  try {
    result = await runNativeAcp({
      workspace: opts.workspace,
      resume: conversationId,
      prompt: opts.prompt,
      permission: opts.permission,
      timeoutSec: opts.timeoutSec,
    });
  } catch (error) {
    const out = {
      platform: 'native-acp',
      conversationId: conversationId || null,
      status: 'failed',
      reply: null,
      error: error.code || 'acp_error',
      message: redactSensitiveText(error.message || String(error)),
    };
    if (opts.json) process.stdout.write(JSON.stringify(out, null, 2) + '\n');
    else process.stderr.write((out.message || out.error) + '\n');
    process.exitCode = 1;
    return;
  }

  const replyText = result.replyText || '';
  const ok = result.stopReason === 'end_turn';
  if (ok) await saveConversation(result.conversationId);
  if (opts.json) {
    const out = {
      platform: 'native-acp',
      conversationId: result.conversationId,
      workspace: result.workspace,
      status: ok ? 'completed' : 'failed',
      reply: ok ? { text: replyText } : (replyText ? { text: replyText } : null),
      ...(ok ? {} : { error: result.stopReason || 'acp_failed', message: replyText || `ACP stopped with ${result.stopReason || 'unknown'}` }),
    };
    process.stdout.write(JSON.stringify(out, null, 2) + '\n');
  } else if (ok) {
    process.stdout.write(replyText.endsWith('\n') ? replyText : `${replyText}\n`);
  } else {
    process.stderr.write(`${replyText || `ACP stopped with ${result.stopReason || 'unknown'}`}\n`);
  }
  process.exitCode = ok ? 0 : 1;
}