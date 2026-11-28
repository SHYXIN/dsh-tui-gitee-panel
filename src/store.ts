/**
 * Gitee store — v0 接入状态探测（token 存在性 + API 有效性 + 工作区 remote）。
 * v1 取数（Issue/PR 收件箱）按 DESIGN.md 在令牌就绪后实现。
 */

import { detectRemote, giteeToken, giteeTokenValid } from './gitee.js';

export interface Snapshot {
  /** GITEE_TOKEN 是否已设置 */
  tokenSet: boolean;
  /** token 是否通过 API 有效性验证（null = 未验证） */
  tokenOk: boolean | null;
  /** 工作区 remote 的 Gitee 识别（host + path） */
  remote: { host: string; path: string } | null;
  lastError: string | null;
}

const EMPTY: Snapshot = {
  tokenSet: false, tokenOk: null, remote: null, lastError: null,
};

export class GiteeStore {
  snapshot: Snapshot = { ...EMPTY };
  private listeners = new Set<() => void>();
  private inflight = false;
  private config: { project?: unknown };

  constructor(config: { project?: unknown }) {
    this.config = config ?? {};
  }

  setVisible(_v: boolean): void {
    // 无轮询，占位
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): Snapshot => this.snapshot;

  private set(partial: Partial<Snapshot>): void {
    this.snapshot = { ...this.snapshot, ...partial };
    this.listeners.forEach(l => l());
  }

  async refresh(): Promise<void> {
    if (this.inflight) return;
    this.inflight = true;
    try {
      const token = await giteeToken();
      const tokenSet = Boolean(token);
      const tokenOk = tokenSet ? await giteeTokenValid() : null;
      // 工作区 remote 里的 gitee.com 识别
      let remote: Snapshot['remote'] = null;
      try {
        const { execFileSync } = await import('node:child_process');
        const out = execFileSync('git', ['remote', '-v'], {
          cwd: process.cwd(), timeout: 5_000, windowsHide: true,
          stdio: ['ignore', 'pipe', 'ignore'],
        }).toString();
        for (const line of out.split('\n')) {
          const m = line.match(/gitee\.com[/:]([^\s]+?)(?:\.git)?\s/);
          if (m) {
            const path = m[1];
            remote = { host: 'gitee.com', path: path.includes('/') ? path : `${'?'}/${path}` };
            break;
          }
        }
      } catch {
        // 无 remote 也是合法状态
      }
      this.set({ tokenSet, tokenOk, remote, lastError: null });
    } catch (e) {
      this.set({ lastError: e instanceof Error ? e.message : String(e) });
    } finally {
      this.inflight = false;
    }
  }
}
