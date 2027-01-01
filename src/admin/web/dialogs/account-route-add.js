// 账号添加线路弹窗：iOS / Android 移动端线路都用账号当前登录态一键生成，不再要求导入「真机离线包」。
// 两个端同源：Cookie 中 sessionid 作为移动端 x-Tt-Token；iOS 套共享 iPad 签名模板；Android 由
// 网关向 keyhub 实时握手生成该账号 ee.info（短票 + 长票）并交给部署机原生动态签名侧车。
import { api, toast, showToastError, loadTab, esc } from '../core/shared.js';

const PROFILE_META = [
  { value: 'ios', label: 'iOS 移动端通道（一键生成）', hint: '用账号当前登录态（扫码或手机验证码登录得到的 Cookie）生成独立 iOS 线路：sessionid 作为 x-Tt-Token，套用共享 iPad 签名模板，无需再抓包或导入离线包。' },
  { value: 'android', label: 'Android 移动端通道（一键生成）', hint: '用账号当前登录态生成独立 Android 线路：sessionid 作为 x-Tt-Token，网关向 keyhub 实时握手生成该账号 ee.info 会话票据，并调用部署机的原生动态签名侧车；无需真机抓包或离线包，票据临近过期会自动刷新。' },
  { value: 'mac', label: 'Mac 官方通道', hint: '使用账号已绑定的 Mac 官方客户端身份与 Cookie。' },
  { value: 'desktop', label: '桌面官方通道', hint: '仅当账号当前绑定桌面客户端身份时可直接添加。' },
];

const MOBILE_ACTION_TEXT = {
  ios: { button: '生成 iOS 线路', toastName: 'iOS 线路' },
  android: { button: '生成 Android 线路', toastName: 'Android 线路' },
};

export async function openAddRouteDialog(account) {
  // 账号列表摘要暴露的是 hasSession（Cookie 中是否含 sessionid）；兼容测试/旧数据的 hasCookie 字段。
  const hasLoginCookie = account.hasCookie === true || account.hasSession === true;
  const existing = new Set((account.routes || []).map((r) => r.profile));
  const officialBound = new Set([
    account.profile,
    String(account.identity?.profile || '').replace(/-client$/, ''),
    String(account.identity?.surface || '').replace(/-client$/, ''),
  ].filter(Boolean));
  const candidates = PROFILE_META.filter((p) => !existing.has(p.value) && (p.value === 'ios' || p.value === 'android' || officialBound.has(p.value)));
  if (!candidates.length) { toast('该账号已配置全部通道线路'); return; }

  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', `为 ${account.label} 添加线路`);
  const profileOpts = candidates.map((p) => `<option value="${p.value}">${esc(p.label)}</option>`).join('');
  dialog.innerHTML = `<form method="dialog" class="modal-card" id="routeAddForm">
    <div class="modal-head"><h2>添加线路 · ${esc(account.label)}</h2><button class="btn sm icon-only ghost" type="button" data-route-close aria-label="关闭">✕</button></div>
    <div class="modal-body">
      <div class="field">
        <label for="routeAddProfile">线路类型</label>
        <select id="routeAddProfile">${profileOpts}</select>
        <div class="help" id="routeAddProfileHelp"></div>
      </div>
      <div class="field" id="routeAddLoginField">
        <label>账号登录态</label>
        <div class="alert info" style="margin:0">
          <b>${esc(hasLoginCookie ? '已检测到账号登录 Cookie' : '账号当前未检测到登录 Cookie')}</b><br>
          移动端线路不需要「真机离线包」：账号登录 Cookie 的 <span class="mono">sessionid</span> 会作为 <span class="mono">x-Tt-Token</span>；iOS 使用共享 iPad 签名模板，Android 通过 keyhub 握手自动生成 <span class="mono">ee.info</span> 并调用原生动态签名侧车。
          ${hasLoginCookie ? '' : '请先在账号池用扫码或手机验证码更新该账号登录态。'}
        </div>
        <div class="help">登录 Cookie 若已过期，请先用账号现有登录入口扫码/验证码更新，再回来生成移动端线路。</div>
      </div>
      <div class="field">
        <label for="routeAddLabel">线路名称（可选）</label>
        <input id="routeAddLabel" type="text" maxlength="60" placeholder="留空使用默认名称">
        <div class="help">例如显示为「iOS 移动端通道」或「Android 移动端通道」；仅用于展示，不影响实际协议。</div>
      </div>
      <div class="alert info" id="routeAddHint"></div>
    </div>
    <div class="modal-foot">
      <button class="btn" type="button" data-route-close>取消</button>
      <button class="btn primary" type="submit" id="routeAddSaveBtn">添加线路</button>
    </div>
  </form>`;
  document.body.appendChild(dialog);

  const profileEl = dialog.querySelector('#routeAddProfile');
  const loginField = dialog.querySelector('#routeAddLoginField');
  const helpEl = dialog.querySelector('#routeAddProfileHelp');
  const hintEl = dialog.querySelector('#routeAddHint');
  const saveBtn = dialog.querySelector('#routeAddSaveBtn');

  const buttonTextFor = (profile) => MOBILE_ACTION_TEXT[profile]?.button || '添加线路';
  const toastNameFor = (profile) => MOBILE_ACTION_TEXT[profile]?.toastName || '线路';

  function sync() {
    const meta = PROFILE_META.find((p) => p.value === profileEl.value) || PROFILE_META[0];
    helpEl.textContent = meta.hint;
    const isMobile = meta.value === 'ios' || meta.value === 'android';
    loginField.classList.toggle('hidden', !isMobile);
    if (isMobile) {
      saveBtn.disabled = !hasLoginCookie;
      saveBtn.textContent = buttonTextFor(meta.value);
      if (!hasLoginCookie) {
        hintEl.textContent = '账号没有登录 Cookie，无法生成；请先扫码或手机验证码登录该账号。';
      } else if (meta.value === 'ios') {
        hintEl.textContent = '生成时会读取账号当前登录 Cookie 的 sessionid，并写入该账号独立的 mobile-ios-<账号后缀>.json（0600）；添加后 iOS 线路优先尝试，原 Mac 线路兜底。';
      } else {
        hintEl.textContent = '生成时会读取账号当前登录 Cookie 的 sessionid，并向 keyhub 握手生成该账号独立的 mobile-android-<账号后缀>.json（0600）；ee.info 票据临近过期时会在派发前自动刷新，原 Mac 线路继续兜底。';
      }
    } else {
      saveBtn.disabled = false;
      saveBtn.textContent = '添加线路';
      hintEl.textContent = '该线路使用账号已绑定的客户端身份与 Cookie；若账号当前绑定的是其他端身份，会被拒绝。';
    }
  }
  profileEl.addEventListener('change', sync);
  sync();

  function close() { if (dialog.open) dialog.close(); dialog.remove(); }
  dialog.addEventListener('click', (e) => { if (e.target === dialog || e.target.closest('[data-route-close]')) close(); });
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  dialog.querySelector('#routeAddForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const profile = profileEl.value;
    const label = dialog.querySelector('#routeAddLabel').value.trim();
    saveBtn.disabled = true;
    saveBtn.innerHTML = '<span class="spinner"></span> 生成中';
    try {
      if (profile === 'ios' || profile === 'android') {
        const res = await api('/accounts/' + encodeURIComponent(account.id) + '/routes/' + profile, { method: 'POST', body: { label } });
        close();
        toast(`${toastNameFor(profile)}已生成${res?.generated?.offlineFile ? '：' + res.generated.offlineFile : ''}`);
        await loadTab('accounts');
      } else {
        const payload = { routeAdd: { profile } };
        if (label) payload.routeAdd.label = label;
        await api('/accounts/' + encodeURIComponent(account.id), { method: 'PATCH', body: payload });
        close();
        toast('线路已添加');
        await loadTab('accounts');
      }
    } catch (err) {
      showToastError(err);
      saveBtn.disabled = false;
      saveBtn.textContent = buttonTextFor(profile);
    }
  });
  dialog.showModal();
}
