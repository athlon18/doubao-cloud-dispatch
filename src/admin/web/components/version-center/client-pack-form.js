// 客户端画像包表单组件：新增/编辑预填、JSON 字段解析与 payload 收集。

export function fillPackForm(panel, { mode, surface, pack, catalog }) {
  const wrap = panel.querySelector('[data-pack-form-wrap]');
  const form = panel.querySelector('[data-pack-form]');
  if (!wrap || !form) return;
  const targetSurface = surface || pack?.surface || (catalog?.surfaces?.[0]?.surface) || 'mac-client';
  const surfaceView = (catalog?.surfaces || []).find((s) => s.surface === targetSurface);
  const basePack = pack || (surfaceView?.packs || []).find((p) => p.id === surfaceView.activePackId) || surfaceView?.packs?.[0] || {};
  form.reset();
  form.elements.mode.value = mode;
  form.elements.originalId.value = pack?.id || '';
  form.elements.surface.value = basePack.surface || targetSurface;
  form.elements.surface.disabled = mode === 'edit';
  form.elements.appVersion.value = pack?.appVersion || '';
  form.elements.appVersion.disabled = mode === 'edit';
  form.elements.state.value = basePack.state || 'supported';
  form.elements.label.value = pack?.label || (mode === 'create' ? '' : (basePack.label || ''));
  for (const name of ['build', 'versionCode', 'packageName', 'runtimeVersion', 'chromiumVersion', 'channel', 'signerProfile', 'signerVersion', 'verification', 'verifiedAt', 'lastVerifiedVersion', 'lastVerifiedAt', 'stateReason', 'userAgent']) {
    if (form.elements[name]) form.elements[name].value = basePack[name] || '';
  }
  const proto = basePack.protocol || {};
  for (const key of ['profile', 'endpoint', 'transport', 'signing']) {
    if (form.elements[`protocol.${key}`]) form.elements[`protocol.${key}`].value = proto[key] || '';
  }
  form.elements.capabilities.value = JSON.stringify(basePack.capabilities || {}, null, 2);
  form.elements.requires.value = JSON.stringify(basePack.requires || {}, null, 2);
  wrap.querySelector('[data-pack-form-title]').textContent = mode === 'edit' ? `编辑版本画像：${pack.id}` : '新增版本画像';
  const msg = wrap.querySelector('[data-pack-form-msg]');
  if (msg) msg.textContent = '';
  wrap.hidden = false;
  if (mode === 'create') {
    form.elements.appVersion.value = '';
    form.elements.label.value = '';
    form.elements.stateReason.value = '';
    form.elements.appVersion.focus();
  }
}

function readJsonField(form, name) {
  const raw = String(form.elements[name]?.value || '').trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('必须是 JSON 对象');
    return parsed;
  } catch (err) {
    throw new Error(`${name} 不是合法 JSON 对象：${err?.message || err}`);
  }
}

export function collectPackForm(form) {
  const val = (name) => String(form.elements[name]?.value || '').trim();
  return {
    surface: val('surface'),
    appVersion: val('appVersion'),
    state: val('state'),
    label: val('label'),
    build: val('build'),
    versionCode: val('versionCode'),
    packageName: val('packageName'),
    runtimeVersion: val('runtimeVersion'),
    chromiumVersion: val('chromiumVersion'),
    channel: val('channel'),
    signerProfile: val('signerProfile'),
    signerVersion: val('signerVersion'),
    verification: val('verification'),
    verifiedAt: val('verifiedAt'),
    lastVerifiedVersion: val('lastVerifiedVersion'),
    lastVerifiedAt: val('lastVerifiedAt'),
    stateReason: val('stateReason'),
    userAgent: val('userAgent'),
    protocol: {
      profile: val('protocol.profile'),
      endpoint: val('protocol.endpoint'),
      transport: val('protocol.transport'),
      signing: val('protocol.signing'),
    },
    capabilities: readJsonField(form, 'capabilities'),
    requires: readJsonField(form, 'requires'),
  };
}
