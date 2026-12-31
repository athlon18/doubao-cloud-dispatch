// 签到汇总通知：支持企业微信 / 钉钉 / 飞书 / 通用 Webhook，未启用时静默跳过。
import { requestJson } from './client.mjs';

export function buildNotifyPayload(kind, title, content) {
  const text = content ? `${title}\n${content}` : title;
  const normalized = String(kind || '').toLowerCase();
  if (normalized === 'feishu' || normalized === 'lark') return { msg_type: 'text', content: { text } };
  if (normalized === 'generic' || normalized === '') return { title, content, text };
  return { msgtype: 'text', text: { content: text } };
}

export async function sendNotification({ cfg, fetchImpl, title, content, timeoutMs = 10000 }) {
  const notify = cfg?.notify || {};
  const webhook = String(notify.webhook || '').trim();
  if (!notify.enabled || !webhook) return { sent: false, skipped: true };
  const payload = buildNotifyPayload(notify.kind, title, content);
  const res = await requestJson(fetchImpl, 'POST', webhook, { 'Content-Type': 'application/json' }, JSON.stringify(payload), { timeoutMs });
  if (res.status < 200 || res.status >= 300) throw new Error(`通知返回 HTTP ${res.status}`);
  return { sent: true };
}
