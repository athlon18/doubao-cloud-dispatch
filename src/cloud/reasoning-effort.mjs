// 思考档位归一化（协议构造器共享，单一实现）。
// 线侧（Responses/Chat Completions）思考档位词表，顺序由低到高；
// 词表来自上游模型目录元数据（supported_reasoning_levels.effort）。
// 原生 /chat/completion 的 reasoning_effort 为数值（抓包样本与默认值均为 5）。
// 数值阶梯 1..5 为推断映射，1..4 尚未经上游实测确认；未知档位回退默认 5。
export const DEFAULT_REASONING_EFFORT = 5;

export const REASONING_LEVEL_NUMERIC = {
  minimal: 1,
  low: 1,
  medium: 2,
  high: 3,
  xhigh: 4,
  max: 5,
  ultra: 5,
  persistent: 5,
};

/**
 * 归一化思考档位：接受线侧档位字符串或原生数值；非法/未知值回退默认。
 * 返回原生数值档位（1..5）。
 */
export function normalizeReasoningEffort(input) {
  if (input == null || input === '') return DEFAULT_REASONING_EFFORT;
  if (typeof input === 'number' || /^\s*\d+\s*$/.test(String(input))) {
    const n = Number(input);
    if (Number.isInteger(n) && n >= 1 && n <= 5) return n;
    return DEFAULT_REASONING_EFFORT;
  }
  const level = String(input).trim().toLowerCase();
  return REASONING_LEVEL_NUMERIC[level] ?? DEFAULT_REASONING_EFFORT;
}
