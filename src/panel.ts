/**
 * Gitee panel — 三段窗口化：Issue / PR / 仓库速览（Gitee v5 数据）。
 * 仓库速览段内含 Starred 子区（行首 ★，Gitee 无星标时间，按 pushed_at 排序）。
 * 与 gh/cnb 面板统一交互：分段滚动折叠、URL 锚定选择、变化标记、
 * R 手刷无轮询、语义色板。渲染永不抛异常。
 */

import type { FoldState, GiteeStore, Snapshot } from './store.js';
import type { GiteeIssue, GiteePull, GiteeRepo } from './gitee.js';
import { SEM } from './semantics.js';

export interface PanelDeps {
  store: GiteeStore;
  openUrl: (url: string) => void;
  refresh: () => void;
}

interface Row {
  url: string | null;
  kind: 'issue' | 'pr' | 'repo' | 'starred';
  issue?: GiteeIssue;
  pull?: GiteePull;
  repo?: GiteeRepo;
  starred?: GiteeRepo;
}

function relativeDays(updatedAt: string): number {
  if (!updatedAt) return 0;
  return Math.floor((Date.now() - Date.parse(updatedAt)) / 86_400_000);
}

/** Flat selection order: Issue / PR / 仓库速览。 */
function buildAllRows(snap: Snapshot, filterText: string): Row[] {
  const ft = filterText.trim().toLowerCase();
  const match = (s: string) => ft === '' || s.toLowerCase().includes(ft);
  const rows: Row[] = [];
  for (const i of snap.issues) {
    if (match(`${i.repo} ${i.title}`)) rows.push({ url: i.url, kind: 'issue', issue: i });
  }
  for (const p of snap.pulls) {
    if (match(`${p.repo} ${p.title}`)) rows.push({ url: p.url, kind: 'pr', pull: p });
  }
  for (const r of snap.repos) {
    if (match(r.fullName)) rows.push({ url: r.url, kind: 'repo', repo: r });
  }
  for (const s of snap.starred) {
    if (match(s.fullName)) rows.push({ url: s.url, kind: 'starred', starred: s });
  }
  return rows;
}

function rowKey(row: Row): string {
  const at = row.issue?.updatedAt ?? row.pull?.updatedAt ?? row.repo?.pushedAt ?? row.starred?.pushedAt ?? '';
  return `${row.url ?? ''}|${at}`;
}

function scrollRows(deltaY: unknown): number {
  return Math.sign(Number(deltaY) || 0);
}

function rangeHint(total: number, from: number, to: number, show: number): string {
  return total > show ? `(${from + 1}-${to}/${total})` : '';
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

    const snap: Snapshot = React.useSyncExternalStore(
      store.subscribe, store.getSnapshot, store.getSnapshot,
    );

    // Filter mode (`f`): live substring over Issue/PR/仓库 rows.
    const [filter, setFilter] = React.useState({ open: false, text: '' });
    const lastFilterRef = React.useRef('');
    const filterRef = React.useRef(filter);
    filterRef.current = filter;
    const ftext = filter.text.trim().toLowerCase();

    const rows: Row[] = React.useMemo(() => buildAllRows(snap, ftext), [snap, ftext]);

    const height = Number(props.height) || 20;
    const width = Number(props.width) || 40;
    const showFooter = height >= 4;
    const errorLine = snap.error ? 1 : 0;
    const capacity = Math.max(1, height - 1 - errorLine - (showFooter ? 1 : 0));

    const issueRows = rows.filter(r => r.kind === 'issue');
    const prRows = rows.filter(r => r.kind === 'pr');
    const repoRows = rows.filter(r => r.kind === 'repo');
    const starRows = rows.filter(r => r.kind === 'starred');
    const repoAll = [...repoRows, ...starRows];
    const filterNoMatch = ftext !== '' && rows.length === 0;

    const fold = snap.fold;
    const sections: Array<{ key: keyof FoldState; rows: Row[] }> = [
      { key: 'issue', rows: issueRows },
      { key: 'pr', rows: prRows },
      { key: 'repo', rows: repoAll },
    ];
    const visibleSections: Array<{ key: keyof FoldState; rows: Row[]; visOffset: number }> = [];
    let vacc = 0;
    for (const def of sections) {
      if (!fold[def.key] && def.rows.length > 0) {
        visibleSections.push({ key: def.key, rows: def.rows, visOffset: vacc });
        vacc += def.rows.length;
      }
    }
    const visibleRows: Row[] = React.useMemo(
      () => sections.filter(d => !fold[d.key] && d.rows.length > 0).flatMap(d => d.rows),
      [rows, fold.issue, fold.pr, fold.repo],
    );

    const [sel, setSel] = React.useState(0);
    const [hover, setHover] = React.useState(null);
    const selRef = React.useRef(0);
    selRef.current = sel;
    const rowsRef = React.useRef(visibleRows);
    rowsRef.current = visibleRows;
    const sectionsRef = React.useRef(visibleSections);
    sectionsRef.current = visibleSections;
    const selected = Math.min(sel, Math.max(0, visibleRows.length - 1));

    // URL-anchored selection.
    const lastUrlRef = React.useRef(null);
    lastUrlRef.current = visibleRows[selected]?.url ?? null;
    React.useEffect(() => {
      const url = lastUrlRef.current;
      if (!url) return;
      const idx = rowsRef.current.findIndex((r: Row) => r.url === url);
      if (idx >= 0 && idx !== selRef.current) setSel(idx);
    }, [rows]);

    // Seen-set: leaving marks seen; changes while away render with markers.
    const seenRef = React.useRef(new Set());
    const primedRef = React.useRef(false);
    React.useEffect(() => {
      if (!props.visible) {
        for (const r of rowsRef.current) seenRef.current.add(rowKey(r));
        return;
      }
      if (!primedRef.current && snap.lastUpdated) {
        for (const r of rowsRef.current) seenRef.current.add(rowKey(r));
        primedRef.current = true;
      }
    }, [props.visible, snap.lastUpdated]);
    const isNewRow = (row: Row) => !seenRef.current.has(rowKey(row));
    const newCountOf = (sectionRows: Row[]) =>
      sectionRows.reduce((n, r) => n + (isNewRow(r) ? 1 : 0), 0);

    // 段标题常驻：三个段头固定渲染（空段在标题内标 (空)）。
    const headerLines = 3 + (ftext !== '' || filter.open ? 1 : 0);
    const listBudget = Math.max(0, capacity - headerLines);

    const startRefs = React.useRef({ issue: 0, pr: 0, repo: 0 });
    let remaining = listBudget;
    const showOf: { [key: string]: number } = { issue: 0, pr: 0, repo: 0 };
    for (let i = 0; i < visibleSections.length; i++) {
      const def = visibleSections[i];
      const left = visibleSections.length - i;
      const share = remaining > 0 ? Math.max(1, Math.floor(remaining / left)) : 0;
      const show = Math.min(def.rows.length, share);
      showOf[def.key] = show;
      remaining = Math.max(0, remaining - show);
    }

    for (const def of visibleSections) {
      const start = startRefs.current[def.key] ?? 0;
      const show = showOf[def.key];
      const local = selected - def.visOffset;
      if (show > 0 && local >= 0 && local < def.rows.length) {
        let next = start;
        if (local < next) next = local;
        if (local >= next + show) next = local - show + 1;
        startRefs.current[def.key] = Math.max(0, Math.min(next, Math.max(0, def.rows.length - show)));
      } else {
        startRefs.current[def.key] = Math.max(0, Math.min(start, Math.max(0, def.rows.length - show)));
      }
    }

    const sliceOf = (key: keyof FoldState) => {
      const def = visibleSections.find(d => d.key === key);
      if (!def) return { from: 0, rows: [] as Row[] };
      const from = startRefs.current[key] ?? 0;
      return { from, rows: def.rows.slice(from, from + showOf[key]) };
    };
    const issueWin = sliceOf('issue');
    const prWin = sliceOf('pr');
    const repoWin = sliceOf('repo');

    const visibleRef = React.useRef(false);
    React.useEffect(() => {
      const wasVisible = visibleRef.current;
      visibleRef.current = Boolean(props.visible);
      if (!wasVisible && props.visible && !snap.lastUpdated && !snap.loading) deps.refresh();
    }, [props.visible]);

    React.useEffect(() => {
      if (typeof host.onKey !== 'function') return undefined;
      return host.onKey((event: any) => {
        const key = event.key ?? {};
        // Filter mode keeps ↑↓/Enter working.
        if (filterRef.current.open) {
          if (key.upArrow) {
            event.preventDefault();
            setSel((s: number) => Math.max(0, s - 1));
            return;
          }
          if (key.downArrow) {
            event.preventDefault();
            setSel((s: number) => Math.min(Math.max(0, rowsRef.current.length - 1), s + 1));
            return;
          }
          if (key.return) {
            event.preventDefault();
            const row = rowsRef.current[selRef.current];
            if (row?.url) deps.openUrl(row.url);
            return;
          }
          if (key.backspace) {
            event.preventDefault();
            setFilter((f: any) => ({ ...f, text: f.text.slice(0, -1) }));
            return;
          }
          if (key.escape || event.input === 'escape') {
            event.preventDefault();
            lastFilterRef.current = filterRef.current.text;
            setFilter({ open: false, text: '' });
            return;
          }
          const ch = event.input;
          if (typeof ch === 'string' && ch.length === 1 && !key.ctrl && !key.meta) {
            event.preventDefault();
            setFilter((f: any) => ({ ...f, text: f.text + ch }));
          }
          return;
        }
        if (key.upArrow) {
          event.preventDefault();
          setSel((s: number) => Math.max(0, s - 1));
          return;
        }
        if (key.downArrow) {
          event.preventDefault();
          setSel((s: number) => Math.min(Math.max(0, rowsRef.current.length - 1), s + 1));
          return;
        }
        if (event.input >= '1' && event.input <= '3') {
          event.preventDefault();
          const order: Array<keyof FoldState> = ['issue', 'pr', 'repo'];
          store.toggleFold(order[Number(event.input) - 1]);
          return;
        }
        if (event.input === 'a' || event.input === 'A') {
          event.preventDefault();
          const f = store.getSnapshot().fold;
          const allFolded = f.issue && f.pr && f.repo;
          // 语义：还有展开的段 → 全部折叠；全部已折叠 → 全部展开
          if (allFolded) store.expandAll();
          else store.collapseAll();
          return;
        }
        if (event.input === 'f' || event.input === 'F') {
          event.preventDefault();
          setFilter({ open: true, text: lastFilterRef.current });
          return;
        }
        if (key.return) {
          event.preventDefault();
          const row = rowsRef.current[selRef.current];
          if (row?.url) deps.openUrl(row.url);
          return;
        }
        if (event.input === 'r' || event.input === 'R') {
          event.preventDefault();
          deps.refresh();
        }
      });
    }, [host]);

    const openRow = (row: Row | undefined) => {
      if (row?.url) deps.openUrl(row.url);
    };

    const line = (children: any[], key: string, extra: any = {}) =>
      h(Box, { key, height: 1, flexShrink: 0, overflow: 'hidden', ...extra }, ...children);

    const sectionHead = (defKey: keyof FoldState, folded: boolean, inner: any[]) =>
      line(inner, `${defKey}-head`, {
        width,
        onClick: () => store.toggleFold(defKey),
        onMouseOver: () => setHover(-1),
        onMouseOut: () => setHover(null),
      });

    const rowLine = (absIndex: number, row: Row, left: any) => {
      const isSelected = focused && absIndex === selected;
      const isHover = hover === absIndex;
      const isNew = isNewRow(row);
      const cursor = (isSelected || (isHover && !focused)) ? '❯' : isNew ? '•' : ' ';
      const cursorColor = isSelected ? SEM.selected : isNew ? SEM.isNew : undefined;
      const rowColor = isSelected ? SEM.selected : undefined;
      return h(
        Box,
        {
          key: `${row.kind}-${absIndex}-${row.url ?? ''}`,
          height: 1,
          flexShrink: 0,
          overflow: 'hidden',
          onClick: () => openRow(row),
          onMouseOver: () => setHover(absIndex),
          onMouseOut: () => setHover(null),
        },
        h(Text, { color: cursorColor }, cursor),
        left(rowColor),
      );
    };

    const issueRowLine = (absIndex: number, row: Row) => {
      const it = row.issue!;
      const isSelected = focused && absIndex === selected;
      const rowColor = isSelected ? SEM.selected : undefined;
      return rowLine(absIndex, row, () =>
        h(Box, { key: `is-${absIndex}`, width: Math.max(10, width - 2), flexShrink: 1, overflow: 'hidden' }, [
          h(Text, { key: 'ref', dimColor: rowColor ? undefined : true, color: rowColor }, `${it.repo}#${it.number} `),
          h(Box, { key: 'tw', flexGrow: 1, height: 1, overflow: 'hidden' },
            h(Text, { key: 'title', color: rowColor, wrap: 'truncate-end' }, it.title)),
        ]),
      );
    };

    const children: any[] = [];

    // Header
    const updated = snap.lastUpdated
      ? ` ${new Date(snap.lastUpdated).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })} 刷`
      : '';
    children.push(line([
      h(Text, { color: SEM.brand, bold: true }, '▣ Gitee'),
      h(Text, { dimColor: true }, snap.username ? ` ${snap.username} ·` : ' ·'),
      snap.loading
        ? h(Text, { color: SEM.loading }, ' 刷新中…')
        : h(Text, { dimColor: true }, updated || ' 按 R 更新'),
    ], 'header', { width }));

    if (snap.error) {
      children.push(line(
        [h(Text, { color: SEM.error, wrap: 'truncate-end' }, `✗ ${snap.error}`)],
        'error', { width },
      ));
    }

    // Filter indicator
    if (ftext !== '' || filter.open) {
      children.push(line([
        h(Text, { color: SEM.filter, bold: true }, [
          h(Text, { key: 'w', color: SEM.filter, bold: true }, `⌕ "${filter.text}${filter.open ? '▏' : ''}"`),
        ]),
        h(Text, { dimColor: true }, filter.open ? ' 输入即过滤 · Esc 清空退出' : '（f 编辑 · Esc 清空）'),
      ], 'filter-line', { width }));
    }

    // Issue
    {
      const folded = fold.issue;
      const issueNew = newCountOf(issueRows);
      children.push(sectionHead('issue', folded, [
        h(Text, { bold: true }, `${folded ? '▶' : '▼'} Issue ${issueRows.length}`),
        ...(issueNew > 0 ? [h(Text, { key: 'new', color: SEM.isNew }, ` (+${issueNew})`)] : []),
        ...(folded ? [] : [h(Text, { key: 'range', dimColor: true }, rangeHint(issueRows.length, issueWin.from, issueWin.from + showOf.issue, showOf.issue))]),
        ...(empty2(issueRows.length) ? [h(Text, { key: 'empty', dimColor: true }, ' （空）')] : []),
      ]));
      if (!folded) {
        const prCount = 0;
        for (let i = 0; i < issueWin.rows.length; i++) {
          children.push(issueRowLine(prCount + issueWin.from + i, issueWin.rows[i]));
        }
      }
    }

    // PR
    {
      const folded = fold.pr;
      const prNew = newCountOf(prRows);
      children.push(sectionHead('pr', folded, [
        h(Text, { bold: true }, `${folded ? '▶' : '▼'} PR ${prRows.length}`),
        ...(prNew > 0 ? [h(Text, { key: 'new', color: SEM.isNew }, ` (+${prNew})`)] : []),
        ...(folded ? [] : [h(Text, { key: 'range', dimColor: true }, rangeHint(prRows.length, prWin.from, prWin.from + showOf.pr, showOf.pr))]),
        ...(empty2(prRows.length) ? [h(Text, { key: 'empty', dimColor: true }, ' （空）')] : []),
      ]));
      if (!folded) {
        const base = issueRows.length;
        for (let i = 0; i < prWin.rows.length; i++) {
          const row = prWin.rows[i];
          const abs = base + prWin.from + i;
          const p = row.pull!;
          children.push(rowLine(abs, row, (rowColor?: string) =>
            h(Box, { key: `pr-${abs}`, width: Math.max(10, width - 2), flexShrink: 1, overflow: 'hidden' }, [
              h(Text, { key: 'ref', dimColor: rowColor ? undefined : true, color: rowColor }, `${p.repo}#${p.number} `),
              h(Box, { key: 'tw', flexGrow: 1, height: 1, overflow: 'hidden' },
                h(Text, { key: 'title', color: rowColor, wrap: 'truncate-end' }, p.title)),
            ]),
          ));
        }
      }
    }

    // 仓库速览
    {
      const folded = fold.repo;
      const repoNew = newCountOf(repoAll);
      children.push(sectionHead('repo', folded, [
        h(Text, { bold: true }, `${folded ? '▶' : '▼'} 仓库 ${repoRows.length}${starRows.length > 0 ? ` ★${starRows.length}` : ''}`),
        ...(repoNew > 0 ? [h(Text, { key: 'new', color: SEM.isNew }, ` (+${repoNew})`)] : []),
        ...(folded ? [] : [h(Text, { key: 'range', dimColor: true }, rangeHint(repoAll.length, repoWin.from, repoWin.from + showOf.repo, showOf.repo))]),
        ...(empty2(repoAll.length) ? [h(Text, { key: 'empty', dimColor: true }, ' （空）')] : []),
      ]));
      if (!folded) {
        const base = issueRows.length + prRows.length;
        for (let i = 0; i < repoWin.rows.length; i++) {
          const row = repoWin.rows[i];
          const abs = base + repoWin.from + i;
          const isStar = row.kind === 'starred';
          const r = isStar ? row.starred! : row.repo!;
          const isSelected = focused && abs === selected;
          const rowColor = isSelected ? SEM.selected : undefined;
          const days = relativeDays(r.pushedAt);
          children.push(rowLine(abs, row, () =>
            h(Box, { key: `${isStar ? 'st' : 'rp'}-${abs}`, width: Math.max(8, width - 4), flexShrink: 1, overflow: 'hidden' }, [
              ...(isStar ? [h(Text, { key: 'star', dimColor: true }, '★ ')] : []),
              h(Text, { key: 'name', color: rowColor }, r.fullName),
              h(Text, { key: 'info', dimColor: true }, ` · ${r.visibility}${days >= 1 ? ` · +${days}d` : ''} · I ${r.openIssues} ↗`),
            ]),
          ));
        }
      }
    }

    // Footer
    if (showFooter) {
      children.push(line(
        [h(Text, { dimColor: true, wrap: 'truncate-end' }, filter.open
          ? '输入即过滤 · Backspace 删除 · Esc 清空退出 · ↑↓/Enter 照常'
          : focused ? '1-3 折叠 · a 全收 · f 过滤 · Enter 打开 · R 更新' : 'Ctrl+B 聚焦后可用键盘 · R 更新')],
        'footer', { width },
      ));
    }

    return h(Box, {
      flexDirection: 'column',
      height,
      width,
      onWheel: (event: any) => {
        const delta = scrollRows(event?.deltaY);
        if (!delta) return;
        setSel((s: number) => Math.min(Math.max(0, rowsRef.current.length - 1), s + delta));
      },
    }, ...children);
  };
}

function empty2(len: number): boolean {
  return len === 0;
}
