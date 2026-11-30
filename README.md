# dsh-tui-gitee-panel

Gitee 的 Issue / PR 收件侧栏面板。复用 [dsh-tui-gh-panel](https://github.com/SHYXIN/dsh-tui-gh-panel) 骨架，数据通路走 Gitee API v5 + GITEE_TOKEN（用户级环境变量，reg query 回退导入，token 不进 config 不落盘）。

[dsh-TUI](https://github.com/ccch1mneyyy/dsh-TUI) · 一个为 dsh-TUI 生态打造的插件

## 面板内容

- **Issue / PR**：对名下有存货的仓库逐仓拉 open issues / pulls（每仓一次调用，R-only 下无压力）。
- **仓库速览**：名下仓库（按最近推送排序，行尾可见性 / `+Nd` / 未决 issue 数）+ **Starred 子区**——你 star 过的仓库（行首 `★`，Gitee v5 无星标时间，按 pushed_at 倒序）。
- **交互**（与 gh/cnb 面板一致）：分段滚动折叠、URL 锚定选择、变化标记 `•` / `(+n)`、`f` 过滤、`R` 手刷无轮询。
- 键位：`1`/`2`/`3` 折叠 Issue / PR / 仓库段，`a` 全收全开，`f` 过滤，`Enter` 打开，`R` 刷新。

## 要求

- dsh-TUI（`ctx.tuiPanels` 接缝）
- GITEE_TOKEN：gitee.com → 设置 → 私人令牌（勾 `projects`、`issues`、`notes`），`setx GITEE_TOKEN "<令牌>"` 后重启 dsh-tui

## 安装

```sh
dsh plugin --profile dsh-tui add @theshyxin/dsh-tui-gitee-panel
```

## 已知限制

- Starred 子区上限 50 个 star；Gitee v5 API 对部分账号不返回 star 列表（web 可见但 API 为 0），此时插件自动改读 web 端公开的 star 列表页兜底；Gitee 无星标时间，行内 `+Nd` 锚定仓库最近推送而非星标时间。
- 任何写操作不做（只读）。

## License

MIT
