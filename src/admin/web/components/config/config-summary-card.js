// 配置摘要卡片：根据表单控制器与字段 schema 动态计算摘要，不持有页面全局状态。
import { esc } from '../../core/shared.js';
import { Card, SummaryPill } from '../ui/index.js';

export function mountConfigSummaryCard({ container, cfgRes, gateway, configDir }) {
  const boundHost = cfgRes.bound?.host || gateway.host;
  const boundPort = cfgRes.bound?.port || gateway.port;
  container.innerHTML = Card({
    title: '当前配置摘要',
    className: 'config-summary-card',
    tight: true,
    body: `<div class="cfg-summary-pills" id="cfgSummaryPills"></div>
      <dl class="kv config-kv">
        <dt>监听地址</dt><dd>当前进程绑定 <span class="mono">${esc(boundHost)}:${esc(boundPort)}</span></dd>
        <dt>配置目录</dt><dd class="mono">${esc(configDir || '~/.config/doubao-cloud-dispatch')}</dd>
        <dt>通道切换</dt><dd>账号在输出前失败可自动切换；输出开始后不重试</dd>
      </dl>`,
  });
  const pillHost = container.querySelector('#cfgSummaryPills');
  return {
    update(form) {
      const { fields, fieldByKey } = form;
      const protocolFields = fields.filter((f) => f.endpoint);
      const protocolCount = protocolFields.filter((f) => form.readChecked(f.key)).length;
      const routingField = fieldByKey.routingStrategy;
      const routingValue = form.readValue('routingStrategy');
      const routingLabel = routingField?.options?.find((o) => o.value === routingValue)?.summaryLabel || routingValue;
      const fallbackCount = form.readValue('fallbackModels').split(',').map((x) => x.trim()).filter(Boolean).length;
      const pills = [
        { label: '流式输出', value: form.readChecked('streamEnabled') ? '已开启' : '已关闭', ok: form.readChecked('streamEnabled') },
        { label: '非流式输出', value: form.readChecked('nonStreamEnabled') ? '已开启' : '已关闭', ok: form.readChecked('nonStreamEnabled') },
        { label: '路由策略', value: routingLabel, ok: true },
        { label: '会话粘性', value: form.readChecked('sessionStickyEnabled') ? '开启' : '关闭', ok: form.readChecked('sessionStickyEnabled') },
        { label: '上下文续聊', value: form.readChecked('contextReuseEnabled') ? '开启' : '关闭', ok: form.readChecked('contextReuseEnabled') },
        { label: '故障切换', value: form.readChecked('failoverEnabled') ? '开启' : '关闭', ok: form.readChecked('failoverEnabled') },
        { label: '模型备选', value: fallbackCount + ' 个', ok: fallbackCount > 0 },
        { label: '协议端点', value: protocolCount + ' / ' + protocolFields.length, ok: protocolCount > 0 },
      ];
      pillHost.innerHTML = pills.map((p) => SummaryPill(p)).join('');
    },
  };
}
