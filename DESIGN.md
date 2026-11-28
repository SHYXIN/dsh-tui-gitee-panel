# dsh-tui-gitee-panel — 设计规格

> 状态：**v0 接入引导态** — 令牌就绪后 v1 按「前置清单 → 实测 API 形状 → 实现」推进。
> 姊妹项目：dsh-tui-gh-panel / dsh-tui-gitlab-panel / dsh-tui-cnb-panel（框架复制改造）。

## 一句话

Gitee 的 Issue / PR 收件侧栏面板：数据通路走 **Gitee API v5 + GITEE_TOKEN**（token 从用户级环境变量导入，不进 config、不落盘）。

## 数据通路

| 项 | 结论 |
| --- | --- |
| 无官方 CLI | Gitee v5 是纯 REST API（文档稳定），Node 24 原生 fetch 直调，零依赖 |
| 认证 | GITEE_TOKEN（用户级环境变量，reg query 回退导入——与 cnb-panel 的 CNB_TOKEN 同套路） |
| token 敏感性 | access_token 走 query 参数（Gitee v5 惯例），只在本插件进程内使用，不进 config 不落盘 |

## v1 范围提案（令牌就绪后按实测 API 定稿）

1. **Issue 收件箱**：assigned / created 两桶（Gitee v5 issue API 的全局过滤语义待实测——v5 的 issue 列表 API 是否支持跨仓库 assigned 查询需验证，不行则按仓库逐个拉）
2. **PR 段**：当前项目 open pulls（Gitee 的 Pull Requests）
3. **仓库速览**：/user/repos（跳转 + 可见性）
4. 交互全复用 gh-panel 模式：分段滚动折叠 / URL 锚定 / 变化标记 / R 手刷无轮询 / 语义色板

## 前置清单（接入时）

1. gitee.com → 设置 → **私人令牌**：勾选 `projects`、`issues`、`notes`（读权限即可起步）
2. `setx GITEE_TOKEN "<令牌>"`
3. 重启 dsh-tui → 面板切 v1 取数

## 明确不做

- 任何写操作
- Gitee Go 流水线（API 覆盖待验证，二期评估）
- 多账号

## v0 现状（本仓库已提交）

- 可构建骨架：manifest + Config + 注册接缝（declarative inject）+ 引导态面板（token 存在性/API 有效性/工作区 remote 三项状态 + checklist）
- GITEE_TOKEN 探测与 API 有效性验证已实现（giteeTokenValid）
