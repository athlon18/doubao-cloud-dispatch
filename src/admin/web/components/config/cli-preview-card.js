// 等效 CLI 预览卡片：只负责命令文本展示、展开/收起与复制交互。
import { copyText, icon, toast, showToastError } from '../../core/shared.js';
import { Card } from '../ui/index.js';
import { buildCliText } from './gateway-config-form.js';

export function mountCliPreviewCard({ container }) {
  container.innerHTML = Card({
    title: '等效 CLI 命令',
    desc: '页面保存的参数都可以用 CLI 一键配置',
    className: 'config-cli-card',
    tight: true,
    actions: `<button class="btn sm" type="button" id="cfgCliToggle" aria-expanded="false" style="display:none">展开</button><button class="btn sm" type="button" id="cfgCopyCli">${icon('copy', 'sm')}复制</button>`,
    body: '<div class="cfg-preview" id="cfgCliPreview"></div>',
  });
  const preview = container.querySelector('#cfgCliPreview');
  const toggle = container.querySelector('#cfgCliToggle');
  const copyBtn = container.querySelector('#cfgCopyCli');

  function syncToggle() {
    const expanded = preview.classList.contains('expanded');
    toggle.style.display = (expanded || preview.scrollHeight > preview.clientHeight + 2) ? '' : 'none';
  }
  toggle.addEventListener('click', () => {
    const expanded = preview.classList.toggle('expanded');
    toggle.textContent = expanded ? '收起' : '展开';
    toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    syncToggle();
  });
  copyBtn.addEventListener('click', async () => {
    try {
      await copyText(preview.textContent);
      toast('已复制 CLI 命令');
    } catch (err) {
      showToastError(err);
    }
  });

  return {
    update(pairs) {
      preview.textContent = buildCliText(pairs);
      syncToggle();
    },
    preview,
    toggle,
  };
}
