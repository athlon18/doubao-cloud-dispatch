// 客户端画像包表单视图（纯渲染）：新增/编辑版本画像的静态字段模板。
import { esc } from '../../core/shared.js';

const PACK_SURFACE_LABELS = { 'mac-client': 'macOS', 'windows-client': 'Windows', android: 'Android', ios: 'iOS' };

export function packFormHtml(catalog) {
  const surfaces = Array.isArray(catalog?.surfaces) && catalog.surfaces.length
    ? catalog.surfaces
    : Object.keys(PACK_SURFACE_LABELS).map((surface) => ({ surface, label: PACK_SURFACE_LABELS[surface] }));
  const surfaceOptions = surfaces.map((s) => `<option value="${esc(s.surface)}">${esc(s.label || PACK_SURFACE_LABELS[s.surface] || s.surface)} (${esc(s.surface)})</option>`).join('');
  const field = (name, label, attrs = '') => `<label class="cp-field"><span>${esc(label)}</span><input type="text" name="${esc(name)}" ${attrs}></label>`;
  return `
    <div data-pack-form-wrap="1" class="cp-form-panel" hidden>
      <div class="cp-form-head">
        <div><b data-pack-form-title="1">新增版本画像</b><div class="cp-form-desc">写入 <span class="mono">config-dir/client-packs/&lt;surface&gt;/&lt;version&gt;.json</span>；仅保存公开版本元数据，禁止 Cookie / device_id / iid / fp / token 等凭据字段。</div></div>
        <button class="btn sm" type="button" data-pack-form-cancel="1">收起</button>
      </div>
      <form data-pack-form="1" class="cp-form">
        <input type="hidden" name="mode" value="create"><input type="hidden" name="originalId" value="">
        <div class="cp-form-section">基本信息</div>
        <div class="cp-form-grid">
          <label class="cp-field"><span>平台</span><select name="surface">${surfaceOptions}</select></label>
          ${field('appVersion', '版本号（如 2.42.13）', 'required placeholder="2.42.13"')}
          <label class="cp-field"><span>状态</span><select name="state"><option value="supported">supported</option><option value="deprecated">deprecated</option><option value="blocked">blocked</option></select></label>
          ${field('label', '显示名')}
          ${field('stateReason', '状态原因（blocked/deprecated 时填写）')}
        </div>
        <div class="cp-form-section">版本与文件</div>
        <div class="cp-form-grid">
          ${field('build', 'build')}
          ${field('versionCode', 'versionCode')}
          ${field('packageName', 'packageName')}
          ${field('runtimeVersion', 'runtimeVersion')}
          ${field('chromiumVersion', 'chromiumVersion')}
          ${field('channel', 'channel')}
          ${field('signerProfile', 'signerProfile')}
          ${field('signerVersion', 'signerVersion')}
        </div>
        <div class="cp-form-section">校验信息</div>
        <div class="cp-form-grid">
          ${field('verification', 'verification（如 live-verified）')}
          ${field('verifiedAt', 'verifiedAt')}
          ${field('lastVerifiedVersion', 'lastVerifiedVersion')}
          ${field('lastVerifiedAt', 'lastVerifiedAt')}
        </div>
        <div class="cp-form-section">协议</div>
        <div class="cp-form-grid">
          ${field('protocol.profile', 'protocol.profile')}
          ${field('protocol.endpoint', 'protocol.endpoint')}
          ${field('protocol.transport', 'protocol.transport')}
          ${field('protocol.signing', 'protocol.signing')}
        </div>
        <div class="cp-form-section">请求头与能力</div>
        <label class="cp-field"><span>userAgent</span><textarea name="userAgent" rows="2" class="cp-mono"></textarea></label>
        <div class="cp-form-grid">
          <label class="cp-field"><span>capabilities（JSON，如 {"context_length":{"supported":true,"options":["256k","1m"]}}）</span><textarea name="capabilities" rows="6" class="cp-mono"></textarea></label>
          <label class="cp-field"><span>requires（JSON 依赖约束）</span><textarea name="requires" rows="6" class="cp-mono"></textarea></label>
        </div>
        <div class="cp-form-actions">
          <button class="btn primary" type="submit" data-pack-submit="1">保存</button>
          <button class="btn" type="button" data-pack-form-cancel="1">取消</button>
          <span class="help" data-pack-form-msg="1"></span>
        </div>
      </form>
    </div>`;
}
