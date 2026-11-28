/**
 * Gitee panel — v0 接入引导态（与 gh/cnb/gitlab 面板统一设计语法）。
 * 令牌就绪后 v1 按 DESIGN.md 补齐 Issue/PR 收件箱取数。
 */

import type { GiteeStore } from './store.js';
import { SEM } from './semantics.js';

export interface PanelDeps {
  store: GiteeStore;
  refresh: () => void;
}

export function createPanel(deps: PanelDeps) {
  const { store } = deps;

  return function GiteePanel(props: any) {
    const React = props.React;
    const ui = props.ui ?? {};
    const host = props.host ?? {};
    const focused = Boolean(props.focused);
    const h = React.createElement;
    const { Box, Text } = ui;

    const snap = React.useSyncExternalStore(
      store.subscribe, store.getSnapshot, store.getSnapshot,
    );

    const primedRef = React.useRef(false);
    React.useEffect(() => {
      if (props.visible && !primedRef.current) {
        primedRef.current = true;
        deps.refresh();
      }
    }, [props.visible]);

    const height = Number(props.height) || 20;
    const width = Number(props.width) || 40;
    const showFooter = height >= 4;

    const line = (children: any[], key: string, extra: any = {}) =>
      h(Box, { key, height: 1, flexShrink: 0, overflow: 'hidden', ...extra }, ...children);

    const mark = (ok: boolean | null) =>
      ok === null ? h(Text, { key: 'm', dimColor: true }, '· ')
        : ok ? h(Text, { key: 'm', color: SEM.checkPass }, '✓ ')
          : h(Text, { key: 'm', color: SEM.checkFail }, '✗ ');

    const children: any[] = [];

    children.push(line([
      h(Text, { color: SEM.brand, bold: true }, '▣ Gitee'),
      h(Text, { dimColor: true }, ' v0 骨架 — 待令牌接入'),
    ], 'header', { width }));

    children.push(line(
      [mark(snap.tokenSet), h(Text, { color: snap.tokenSet ? undefined : SEM.checkFail, wrap: 'truncate-end' },
        snap.tokenSet ? 'GITEE_TOKEN 已设置' : 'GITEE_TOKEN 未设置 — gitee.com → 设置 → 私人令牌')],
      'st-token', { width },
    ));
    children.push(line(
      [mark(snap.tokenOk), h(Text, { color: snap.tokenOk === false ? SEM.checkFail : undefined, wrap: 'truncate-end' },
        snap.tokenOk === null ? 'token 有效性：未验证' : snap.tokenOk ? 'Gitee API v5 认证通过' : 'token 无效 — 检查 scope 与过期时间')],
      'st-valid', { width },
    ));
    children.push(line(
      [h(Text, { wrap: 'truncate-end' }, snap.remote
        ? `工作区 remote: ${snap.remote.host}/${snap.remote.path}`
        : '工作区 remote: 未识别')],
      'st-remote', { width },
    ));

    // 接入 checklist
    children.push(line([h(Text, { bold: true, dimColor: true }, '接入 checklist（见 DESIGN.md）')], 'cl-head', { width }));
    const steps = [
      '1. gitee.com → 设置 → 私人令牌（勾 projects/issues）',
      '2. setx GITEE_TOKEN "<令牌>"',
      '3. 重启 dsh-tui → 本面板切 v1 取数',
    ];
    for (const s of steps) {
      children.push(line([h(Text, { dimColor: true, wrap: 'truncate-end' }, `  ${s}`)], `cl-${s.charCodeAt(0)}`, { width }));
    }

    if (snap.lastError) {
      children.push(line(
        [h(Text, { color: SEM.error, wrap: 'truncate-end' }, `✗ ${snap.lastError}`)],
        'error', { width },
      ));
    }

    if (showFooter) {
      children.push(line(
        [h(Text, { dimColor: true, wrap: 'truncate-end' }, focused ? 'v0 引导态 — 令牌就绪后按 DESIGN.md v1 取数' : 'Ctrl+B 聚焦后可用键盘')],
        'footer', { width },
      ));
    }

    return h(Box, { flexDirection: 'column', height, width }, ...children);
  };
}
