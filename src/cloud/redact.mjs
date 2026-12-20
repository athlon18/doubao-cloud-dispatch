// 云派单错误/回执脱敏：任何对外输出（stderr、JSON、频道摘要）都不能带
// Cookie / x-tt-token / ticket / sessionid 等凭据值。只脱敏敏感键/常见凭据形态，
// 不把错误码（如 710022002）或普通文本误伤。

export const REDACTED = '[REDACTED]';

const SENSITIVE_KEYS = [
  'cookie', 'set-cookie', 'authorization', 'proxy-authorization',
  'x-tt-token', 'x-tt-token-supplement', 'x-tt-e-token', 'x-tt-e-k',
  'x-tt-passport-mfa-token', 'x-tt-e-b', 'x-ttnet-request-api-type', 'x-ttnet-req-biz-id',
  'bd-ticket-guard-client-data', 'bd-ticket-guard-web-signature', 'bd-ticket-guard-key-sign',
  'bd-ticket-guard-ree-public-key', 'bd-ticket-guard-version',
  'x-ss-cookie', 'x-ss-req-ticket', 'sessionid', 'sessionid_ss', 'sid_tt', 'sid_guard', 'uid_tt', 'uid_tt_ss',
  'passport_csrf_token', 'passport_csrf_token_default', 'csrf_token', 'csrf-token', 'csrftoken',
  'mstoken', 'ticket', 'ticketguard', 'hmackeyb64', 'hmac_key_b64', 'ts_sign_ree', 'tssignree',
  'token', 'access_token', 'refresh_token', 'api_key', 'apikey', 'password', 'passwd', 'secret',
];

const KEY_ALT = SENSITIVE_KEYS
  .slice()
  .sort((a, b) => b.length - a.length)
  .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  .join('|');

const SENSITIVE_KEY_RE = new RegExp(`^(?:${KEY_ALT})$`, 'i');
const JSON_STRING_RE = new RegExp(`((["']?(?:${KEY_ALT})["']?)\\s*[:=]\\s*)(["'])(?:\\\\.|(?!\\3)[\\s\\S])*\\3`, 'gi');
const JSON_UNQUOTED_RE = new RegExp(`((["']?(?:${KEY_ALT})["']?)\\s*[:=]\\s*)(?!["'])([^\\s,}&;]+)`, 'gi');
const LINE_HEADER_RE = new RegExp(`^(\\s*(?:${KEY_ALT})\\s*:\\s*).*$`, 'gim');
const QUERY_PAIR_RE = new RegExp(`\\b(${KEY_ALT})=(?!\\[REDACTED\\])([^&\\s;"',}\\]]+)`, 'gi');
const BEARER_RE = /\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const KNOWN_TOKEN_RE = /\b(?:sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{10,}|AKIA[0-9A-Z]{8,}|SHA256:[A-Za-z0-9+/=]{10,})\b/g;

export function redactSensitiveText(input) {
  if (input === null || input === undefined) return input;
  let text = String(input);
  // JSON/对象文本里的带引号敏感值
  text = text.replace(JSON_STRING_RE, (m, prefix, key, quote) => `${prefix}${quote}${REDACTED}${quote}`);
  // 未加引号的 key=value / key:value（不跨空白分隔符）
  text = text.replace(JSON_UNQUOTED_RE, (m, prefix) => `${prefix}${REDACTED}`);
  // 多行 Header 形态：Cookie: ... 整行
  text = text.replace(LINE_HEADER_RE, (m, prefix) => `${prefix}${REDACTED}`);
  // URL query / cookie 串里的 key=value（兜底）
  text = text.replace(QUERY_PAIR_RE, (m, key) => `${key}=${REDACTED}`);
  text = text.replace(BEARER_RE, `$1 ${REDACTED}`);
  text = text.replace(KNOWN_TOKEN_RE, REDACTED);
  return text;
}

export function isSensitiveKey(key) {
  return SENSITIVE_KEY_RE.test(String(key || ''));
}

export function redactDeep(value, seen = new WeakSet()) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactSensitiveText(value);
  if (typeof value !== 'object') return value;
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, seen));
  if (value instanceof Error) {
    return {
      name: value.name,
      code: value.code ?? undefined,
      status: value.status ?? undefined,
      message: redactSensitiveText(value.message || String(value)),
    };
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (isSensitiveKey(k)) out[k] = REDACTED;
    else out[k] = redactDeep(v, seen);
  }
  return out;
}

export function safeErrorSnippet(err, maxLen = 500) {
  const raw = err && typeof err === 'object' ? (err.message || String(err)) : String(err ?? '');
  const red = redactSensitiveText(raw).replace(/\s+/g, ' ').trim();
  return maxLen > 0 ? red.slice(0, maxLen) : red;
}