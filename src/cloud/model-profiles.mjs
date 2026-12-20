// 云端模型目录参数：上游 /alice/slot/action_bar_v3/brief_list 返回的模型能力并非完全一致，
// 不能把所有 model_item_key 都硬编码成同一个上下文窗口。
export const DEFAULT_MODEL_EXTRA_PARAMS = Object.freeze({
  memory_profile: '300k_230',
  total_window_size: '300000',
});

export const MODEL_EXTRA_PARAMS = Object.freeze({
  'person-deepseek-v4-1-flash-261017': Object.freeze({
    memory_profile: '300k_230',
    total_window_size: '300000',
  }),
  'seed-lite-7b': Object.freeze({
    memory_profile: '256k',
    total_window_size: '256000',
  }),
});

export const MODEL_DISPLAY_NAMES = Object.freeze({
  'person-deepseek-v4-1-flash-261017': 'DeepSeek V4.1 Flash',
  'seed-lite-7b': '豆包 2.1 Lite',
});

export function modelExtraParamsFor(modelKey) {
  const key = String(modelKey || '').trim();
  return { ...(MODEL_EXTRA_PARAMS[key] || DEFAULT_MODEL_EXTRA_PARAMS) };
}

export function modelDisplayNameFor(modelKey) {
  const key = String(modelKey || '').trim();
  return MODEL_DISPLAY_NAMES[key] || key;
}
