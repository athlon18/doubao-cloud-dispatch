// API 密钥管理页：生成、显示/隐藏、启用停用、设为当前与删除。
import { $, api, esc, icon, maskKey, fmtTime, toast, showToastError, state, loadTab } from '../core/shared.js';
import { confirmAction, promptAction } from '../core/dialog.js';

  async function renderKeys(c) {
    const data = await api('/keys'); state.keys = data;
    const rows = (data.keys || []).map((k) => `
      <tr>
        <td><b>${esc(k.label)}</b>${k.id === data.activeKeyId ? ' <span class="badge brand">当前</span>' : ''}<div class="muted small mono">${esc(k.id)}</div></td>
        <td><span class="mono key-text">${esc(maskKey(k.key))}</span><div class="row" style="margin-top:6px"><button class="btn sm" data-copy="${esc(k.key)}">${icon('copy', 'sm')}复制</button><button class="btn sm" data-reveal="${esc(k.id)}" data-shown="0">显示</button></div></td>
        <td><span class="badge ${k.enabled ? 'ok' : ''}">${k.enabled ? '启用' : '停用'}</span></td>
        <td class="small muted">${esc(fmtTime(k.createdAt))}</td>
        <td><div class="row" style="gap:6px">
          <button class="btn sm" data-key-action="active" data-id="${esc(k.id)}" ${!k.enabled || k.id === data.activeKeyId ? 'disabled' : ''}>设为当前</button>
          <button class="btn sm" data-key-action="toggle" data-id="${esc(k.id)}" data-enabled="${k.enabled ? '0' : '1'}">${k.enabled ? '停用' : '启用'}</button>
          <button class="btn sm" data-key-action="rename" data-id="${esc(k.id)}" data-label="${esc(k.label)}">重命名</button>
          <button class="btn sm danger" data-key-action="delete" data-id="${esc(k.id)}" data-label="${esc(k.label)}">删除</button>
        </div></td>
      </tr>`).join('');
    c.innerHTML = `
      ${data.legacyKeyConfigured ? '<div class="alert info" style="margin-bottom:14px">检测到旧版环境变量/文件中的 API Key，仍可用于鉴权。建议在下方生成新密钥，然后在客户端里替换。</div>' : ''}
      <div class="card">
        <div class="card-head"><div><h2>API 密钥</h2><div class="desc">每个客户端可以使用独立密钥；停用或删除后立即失效</div></div><span class="badge">${data.keys.length} 个密钥</span></div>
        <form id="keyForm" class="inline" style="margin:0 0 16px">
          <div class="field" style="max-width:340px"><label for="keyLabel">新密钥备注</label><input id="keyLabel" type="text" placeholder="例如：codex / qoder / 测试机" maxlength="80"></div>
          <button class="btn primary" type="submit" id="keyAddBtn">${icon('plus', 'sm')}生成密钥</button>
        </form>
        ${rows ? '<div class="table-wrap"><table><thead><tr><th>备注</th><th>密钥</th><th>状态</th><th>创建时间</th><th>操作</th></tr></thead><tbody>' + rows + '</tbody></table></div>' : '<div class="empty">还没有网关 API 密钥。生成一个后配置到客户端即可。</div>'}
      </div>`;
    const form = $('#keyForm', c);
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); const btn = $('#keyAddBtn'); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> 生成中';
      try { const r = await api('/keys', { method: 'POST', body: { label: $('#keyLabel').value.trim() } }); await navigator.clipboard?.writeText(r.key.key).catch(() => {}); toast('已生成并尝试复制到剪贴板：' + maskKey(r.key.key)); await loadTab('keys'); }
      catch (err) { showToastError(err); btn.disabled = false; btn.textContent = '生成密钥'; }
    });
    c.onclick = async (e) => {
      const reveal = e.target.closest('[data-reveal]');
      if (reveal) {
        const id = reveal.dataset.reveal; const k = data.keys.find((x) => x.id === id);
        if (k) {
          const text = reveal.closest('td').querySelector('.key-text');
          const shown = reveal.dataset.shown === '1';
          text.textContent = shown ? maskKey(k.key) : k.key;
          reveal.dataset.shown = shown ? '0' : '1';
          reveal.textContent = shown ? '显示' : '隐藏';
        }
        return;
      }
      const btn = e.target.closest('button[data-key-action]'); if (!btn) return;
      const id = btn.dataset.id, act = btn.dataset.keyAction;
      if (act === 'rename') {
        const label = await promptAction({ title: '重命名密钥', label: '密钥备注', value: btn.dataset.label || '', placeholder: '输入新的密钥备注', confirmText: '重命名', maxLength: 80 });
        if (label == null) return;
        btn.disabled = true; try { await api('/keys/' + encodeURIComponent(id), { method: 'PATCH', body: { label: label.trim() } }); toast('已重命名'); await loadTab('keys'); } catch (err) { showToastError(err); btn.disabled = false; }
      }
      else if (act === 'toggle') { btn.disabled = true; try { await api('/keys/' + encodeURIComponent(id), { method: 'PATCH', body: { enabled: btn.dataset.enabled === '1' } }); toast('已更新密钥状态'); await loadTab('keys'); } catch (err) { showToastError(err); btn.disabled = false; } }
      else if (act === 'active') { btn.disabled = true; try { await api('/keys/' + encodeURIComponent(id), { method: 'PATCH', body: { active: true } }); toast('已设为当前密钥'); await loadTab('keys'); } catch (err) { showToastError(err); btn.disabled = false; } }
      else if (act === 'delete') {
        const ok = await confirmAction({ title: '删除 API 密钥', message: '确认删除密钥「' + (btn.dataset.label || id) + '」？使用此密钥的客户端会立即失效。', confirmText: '删除', danger: true });
        if (!ok) return;
        btn.disabled = true; try { await api('/keys/' + encodeURIComponent(id), { method: 'DELETE' }); toast('密钥已删除'); await loadTab('keys'); } catch (err) { showToastError(err); btn.disabled = false; }
      }
    };
  }

export { renderKeys };
