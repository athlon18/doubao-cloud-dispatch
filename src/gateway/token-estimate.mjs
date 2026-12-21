// 本地 token 估算：上游 SSE 不提供精确 usage，因此按文本长度做保守估算并标注为“估算”。
// 中文/CJK 字符约等于 1 token；其余字符（英文、数字、空白、符号）按 4 字符约 1 token。
export function estimateTokens(value) {
  const text = typeof value === 'string' ? value : String(value ?? '');
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if ((cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf) || (cp >= 0xf900 && cp <= 0xfaff)) cjk += 1;
    else other += 1;
  }
  return Math.max(1, Math.ceil(cjk + other / 4));
}

/** 组装统一的估算用量：token 数与字符数一起返回，便于账本/日志/响应口径一致。 */
export function estimatedTokenUsage({ promptText = '', completionText = '', promptTokens, completionTokens } = {}) {
  const promptChars = String(promptText ?? '').length;
  const completionChars = String(completionText ?? '').length;
  const pt = Number.isFinite(Number(promptTokens)) && Number(promptTokens) >= 0 ? Math.round(Number(promptTokens)) : estimateTokens(promptText);
  const ct = Number.isFinite(Number(completionTokens)) && Number(completionTokens) >= 0 ? Math.round(Number(completionTokens)) : estimateTokens(completionText);
  return {
    promptTokens: pt,
    completionTokens: ct,
    totalTokens: pt + ct,
    promptChars,
    completionChars,
    estimated: true,
  };
}

/** 从 chat 结果中取估算用量（优先用账号池 meta.tokenUsage，缺省按文本长度估算）。 */
export function usageFromResult(result, promptText = '') {
  const tu = result?.meta?.tokenUsage;
  const completionText = result?.text ?? '';
  if (tu && Number.isFinite(Number(tu.promptTokens)) && Number.isFinite(Number(tu.completionTokens))) {
    return {
      promptTokens: Math.round(Number(tu.promptTokens)),
      completionTokens: Math.round(Number(tu.completionTokens)),
      totalTokens: Math.round(Number(tu.totalTokens || (Number(tu.promptTokens) + Number(tu.completionTokens)))),
      promptChars: Number.isFinite(Number(tu.promptChars)) ? Number(tu.promptChars) : String(promptText ?? '').length,
      completionChars: Number.isFinite(Number(tu.completionChars)) ? Number(tu.completionChars) : String(completionText ?? '').length,
      estimated: tu.estimated !== false,
    };
  }
  return estimatedTokenUsage({ promptText, completionText });
}
