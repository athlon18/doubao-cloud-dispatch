/** Split a string into SSE delta chunks without cutting UTF-16 surrogate pairs. */
export function splitStreamText(text, size = 1024) {
  const source = String(text ?? '');
  if (!source) return [];
  const chunks = [];
  let start = 0;
  while (start < source.length) {
    let end = Math.min(source.length, start + size);
    if (end < source.length) {
      const code = source.charCodeAt(end - 1);
      if (code >= 0xD800 && code <= 0xDBFF) end -= 1;
      if (end <= start) end = Math.min(source.length, start + 1);
    }
    chunks.push(source.slice(start, end));
    start = end;
  }
  return chunks;
}

export function toolArgumentsText(call) {
  if (call?.kind === 'custom') return JSON.stringify({ input: String(call.input ?? '') });
  if (typeof call?.arguments === 'string') return call.arguments;
  try { return JSON.stringify(call?.arguments ?? {}); } catch { return '{}'; }
}
