// 兼容层：旧 /api/admin/qoder/* 路径经 checkin hub 路由到 Qoder 提供方。
// 新代码统一走 /api/admin/checkin/<provider>/*。
import { handleQoderAdmin } from '../checkin/providers/qoder-admin.mjs';

export async function handleQoderAdminRequest(args) {
  const raw = args.sub || '';
  const sub = raw === '/qoder' ? '' : raw.startsWith('/qoder/') ? raw.slice('/qoder'.length) : raw;
  return handleQoderAdmin({ ...args, sub });
}
