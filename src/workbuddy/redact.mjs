// WorkBuddy 日志与错误摘要脱敏：禁止 access_token / refresh_token / Bearer 凭证明文落盘或回传前端。
const SECRET_RE = /(bearer\s+|access_token["'\s:=]+|refresh_token["'\s:=]+)[A-Za-z0-9._~+/-]{6,}/gi;

export function redactSecrets(text) {
  return String(text ?? '').replace(SECRET_RE, (_m, prefix) => `${prefix}***`);
}

export function safeSnippet(data, limit = 0) {
  let text;
  if (Buffer.isBuffer(data)) text = data.toString('utf8');
  else if (typeof data === 'string') text = data;
  else if (data === null || data === undefined) text = '';
  else text = JSON.stringify(data);
  text = redactSecrets(text).replace(/\s+/g, ' ').trim();
  if (limit > 0) {
    const chars = Array.from(text);
    if (chars.length > limit) text = `${chars.slice(0, limit).join('')}...`;
  }
  return text;
}

export function maskCredential(value) {
  const text = String(value || '');
  if (!text) return '-';
  if (text.length <= 12) return `${text.slice(0, 2)}***`;
  return `${text.slice(0, 6)}***${text.slice(-4)}`;
}
