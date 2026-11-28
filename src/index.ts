/**
 * gitee-panel — v0 scaffold（接入引导态）。
 *
 * Declarative cordis inject（三面板统一准入模型）。fail-open。
 */

import { execFile } from 'node:child_process';
import Schema from '@deepseek-ai/schemastery';
import { createPanel } from './panel.js';
import { GiteeStore } from './store.js';

export const name = 'gitee-panel';

/** Declarative inject: grants access to the panel seam and defers activation. */
export const inject = ['tuiPanels'];

export const Config = Schema.object({
  project: Schema.string()
    .default('')
    .description('默认项目 owner/name（v1）'),
  limit: Schema.number()
    .default(20)
    .description('Max rows per bucket (v1).'),
});

export function apply(ctx: any, config: any): void {
  const logger = ctx?.logger;
  const panels = ctx?.tuiPanels;
  if (!panels || typeof panels.register !== 'function') {
    logger?.warn?.('gitee-panel: ctx.tuiPanels unavailable despite inject — idling.');
    return;
  }

  const store = new GiteeStore(config ?? {});
  const deps = {
    store,
    openUrl: (url: string) => {
      execFile('cmd', ['/c', 'start', '', url], { windowsHide: true, timeout: 10_000 }, () => undefined);
    },
    refresh: () => {
      void store.refresh();
    },
  };

  try {
    const component = createPanel(deps);
    const dispose = panels.register({
      apiVersion: 1,
      id: 'gitee-inbox',
      title: 'Gitee',
      icon: '▣',
      component,
    });
    if (typeof dispose === 'function') {
      ctx.on('dispose', () => dispose());
    }
  } catch (error) {
    logger?.warn?.(`gitee-panel: panel registration failed: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }

  void store.refresh();
  logger?.info?.('gitee-panel: v0 scaffold registered');
}
