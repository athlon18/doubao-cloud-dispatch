// 低层请求构造的通用兜底；真实模型参数由官方模型目录动态下发（src/cloud/model-catalog.mjs）。
export const DEFAULT_MODEL_EXTRA_PARAMS = Object.freeze({
  memory_profile: '300k_230',
  total_window_size: '300000',
});

export function modelExtraParamsFor(_modelKey, extra) {
  if (extra && typeof extra === 'object' && !Array.isArray(extra) && Object.keys(extra).length > 0) return { ...extra };
  return { ...DEFAULT_MODEL_EXTRA_PARAMS };
}
