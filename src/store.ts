/**
 * Gitee store — 三段数据源（Issue / PR / 仓库速览），R-only 手动刷新
 * （gh-panel 同哲学）。单段失败不吞其它段。
 */

import {
  detectGiteeRemote, fetchRepoIssues, fetchRepoPulls, fetchRepos, fetchStarred, fetchUserInfo, giteeTokenValid,
  type GiteeIssue, type GiteePull, type GiteeRepo,
} from './gitee.js';

export interface FoldState {
  issue: boolean;
  pr: boolean;
  repo: boolean;
}

export interface Snapshot {
  username: string | null;
  repos: GiteeRepo[];
  starred: GiteeRepo[];
  pulls: GiteePull[];
  issues: GiteeIssue[];
  fold: FoldState;
  lastUpdated: string | null;
  loading: boolean;
  error: string | null;
}

export interface StoreConfig {
  project?: unknown;
  limit?: unknown;
}

const EMPTY: Snapshot = {
  username: null, repos: [], starred: [], pulls: [], issues: [],
  fold: { issue: false, pr: false, repo: false },
  lastUpdated: null, loading: false, error: null,
};

export class GiteeStore {
  snapshot: Snapshot = { ...EMPTY };
  private listeners = new Set<() => void>();
  private inflight = false;
  private config: StoreConfig;

  constructor(config: StoreConfig) {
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

  toggleFold(key: keyof FoldState): void {
    const fold = { ...this.snapshot.fold, [key]: !this.snapshot.fold[key] };
    this.set({ fold });
    void import('./state.js').then(({ saveState }) => saveState({ fold }));
  }

  collapseAll(): void {
    const fold = { issue: true, pr: true, repo: true };
    this.set({ fold });
    void import('./state.js').then(({ saveState }) => saveState({ fold }));
  }

  expandAll(): void {
    const fold = { issue: false, pr: false, repo: false };
    this.set({ fold });
    void import('./state.js').then(({ saveState }) => saveState({ fold }));
  }

  async refresh(): Promise<void> {
    if (this.inflight) return;
    this.inflight = true;
    this.set({ loading: true, error: null });
    const errors: string[] = [];
    try {
      if (!(await giteeTokenValid())) {
        this.set({
          loading: false,
          error: 'GITEE_TOKEN 未设置或无效 — gitee.com → 设置 → 私人令牌（勾 projects/issues）',
          lastUpdated: new Date().toISOString(),
        });
        return;
      }

      const limit = typeof this.config.limit === 'number' ? this.config.limit : 20;
      const [user, repos, starred] = await Promise.all([
        import('./gitee.js').then(m => m.fetchUserInfo()),
        fetchRepos(20).catch(e => {
          errors.push(`仓库列表失败：${e instanceof Error ? e.message : String(e)}`);
          return [] as GiteeRepo[];
        }),
        fetchStarred(50).catch(() => [] as GiteeRepo[]),
      ]);

      // Issue / PR：只对有存货的仓库逐仓拉取（每仓一次调用，R-only 下无压力）
      const issueRepos = repos.filter(r => r.openIssues > 0).slice(0, 10);
      const issueLists = await Promise.allSettled(issueRepos.map(r => fetchRepoIssues(r.fullName)));
      const issues: GiteeIssue[] = [];
      let issueFailures = 0;
      for (const result of issueLists) {
        if (result.status === 'fulfilled') issues.push(...result.value);
        else issueFailures += 1;
      }

      const pullRepos = repos.slice(0, 10);
      const pullLists = await Promise.allSettled(pullRepos.map(r => fetchRepoPulls(r.fullName)));
      const pulls: GiteePull[] = [];
      let pullFailures = 0;
      for (const result of pullLists) {
        if (result.status === 'fulfilled') pulls.push(...result.value);
        else pullFailures += 1;
      }

      let error = errors.length ? errors.join('；') : null;
      if (issueFailures > 0) error = `${error ? `${error}；` : ''}${issueFailures} 个仓库的 Issue 本轮失败`;
      if (pullFailures > 0) error = `${error ? `${error}；` : ''}${pullFailures} 个仓库的 PR 本轮失败`;

      this.set({
        username: user.login, repos, starred, pulls, issues,
        error,
        lastUpdated: new Date().toISOString(),
        loading: false,
      });
    } catch (e) {
      this.set({
        loading: false,
        error: e instanceof Error ? e.message : String(e),
        lastUpdated: new Date().toISOString(),
      });
    } finally {
      this.inflight = false;
    }
  }
}
