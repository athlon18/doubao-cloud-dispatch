# 贡献指南

感谢你对 doubao-cloud-dispatch 的关注。本文说明本地开发、提交与 Pull Request 的流程。

## 环境要求

- Node.js 22 或更高版本（见 `package.json` 的 `engines`）
- npm 10+
- Git

## 首次准备

```bash
git clone https://github.com/athlon18/doubao-cloud-dispatch.git
cd doubao-cloud-dispatch
npm ci
```

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm test` | 运行离线单元测试（`test/cloud-*.test.mjs`） |
| `npm run check:legacy` | 守卫已清理的假设备 / 旧版本后台请求不重新混入 |
| `npm run secret:scan` | 高置信度密钥泄漏规则扫描 |
| `npm run check:version` | 桌面客户端版本画像漂移检测 |

> `npm run test:live` 依赖真实登录凭据与线上环境，**不在 CI 中运行**；本地确需验证时请自行准备环境，不要把凭据写入仓库。

## 分支与提交

1. 从最新的 `main` 切出特性分支，命名建议：
   - `feat/<简述>` 新功能
   - `fix/<简述>` 缺陷修复
   - `chore/<简述>` 构建、CI、文档等内部整理
2. 提交信息遵循 [Conventional Commits](https://www.conventionalcommits.org/)，例如：
   - `feat(admin): expose gateway key rotation in console`
   - `fix(gateway): recover failed account before cooling down`
   - `chore(ci): add cross-platform test matrix`
3. 一个提交只做一件事，便于审查；必要时拆分多个提交。

## 代码规范

- 项目为 ESM（`"type": "module"`），新文件使用 `.mjs` / ESM 语法。
- 不新增未经讨论的运行时依赖；工具脚本优先使用 Node 内置模块。
- 不要改动与本次需求无关的业务逻辑、格式或历史记录。
- 凭据红线：Cookie、管理员令牌、API 密钥、设备签名私有材料一律不入库；本地配置走 `.env` 或被 `.gitignore` 忽略的文件。
- 行为改动需补充或更新对应测试；离线可复现的问题应落到 `test/` 用例。

## Pull Request 流程

1. 推送分支并在 GitHub 发起 PR，填写 PR 模板中的改动说明、测试结果与自检项。
2. CI 需通过三端测试矩阵、legacy 守卫与密钥扫描。
3. 等待维护者评审；按意见修订后保持提交历史清晰，不要 force-push 覆盖他人审查过的提交。
4. 合并方式由维护者决定，通常使用 squash merge。

## 报告问题

- 普通缺陷或建议：按 [Bug report](.github/ISSUE_TEMPLATE/bug_report.md) / [Feature request](.github/ISSUE_TEMPLATE/feature_request.md) 提交 Issue。
- 安全相关问题：**不要**公开披露，按 [SECURITY.md](SECURITY.md) 的渠道私下联系。
