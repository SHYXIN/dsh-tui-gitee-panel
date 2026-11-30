/**
 * Gitee API v5 data layer — native fetch（Node 24 内置），GITEE_TOKEN 从
 * Windows 用户级环境变量导入（reg query 回退），token 不落盘不进 config。
 *
 * 通路已实测：/user 200、/user/repos 200。issue/pull 的 JSON 形状按 Gitee
 * v5 文档常见命名做防御式读取，出现偏差时改 normalize 函数即可。
 */

import { execFile, execFileSync } from 'node:child_process';

const API = 'https://gitee.com/api/v5';

function run(cmd: string, args: string[], timeoutMs = 10_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        const detail = (stderr || err.message || '').toString().trim().split('\n')[0];
        reject(new Error(`${cmd}: ${detail || 'failed'}`));
        return;
      }
      resolve(stdout.toString());
    });
  });
}

let tokenCache: string | null | undefined;

/** GITEE_TOKEN 解析：进程 env 优先，回退 Windows 用户级环境变量。 */
export async function giteeToken(): Promise<string | undefined> {
  if (process.env.GITEE_TOKEN) return process.env.GITEE_TOKEN;
  if (tokenCache !== undefined) return tokenCache === null ? undefined : tokenCache;
  if (process.platform !== 'win32') {
    tokenCache = null;
    return undefined;
  }
  try {
    const out = await run('reg', ['query', 'HKCU\\Environment', '/v', 'GITEE_TOKEN'], 10_000);
    const m = out.match(/GITEE_TOKEN\s+REG_SZ\s+(.+)/);
    tokenCache = m ? m[1].trim() : null;
  } catch {
    tokenCache = null;
  }
  return tokenCache === null ? undefined : tokenCache;
}

let probe: boolean | null = null;

export async function giteeTokenValid(): Promise<boolean> {
  const token = await giteeToken();
  if (!token) return false;
  if (probe !== null) return probe;
  try {
    const res = await fetch(`${API}/user?access_token=${encodeURIComponent(token)}`, {
      signal: AbortSignal.timeout(15_000),
    });
    probe = res.ok;
  } catch {
    probe = false;
  }
  return probe;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** 带鉴权的 Gitee v5 GET，返回 data（校验 HTTP 状态）。 */
async function giteeGet<T>(path: string, timeoutMs = 20_000): Promise<T> {
  const token = await giteeToken();
  if (!token) throw new Error('GITEE_TOKEN 未设置 — gitee.com → 设置 → 私人令牌');
  const sep = path.includes('?') ? '&' : '?';
  const res = await fetch(`${API}${path}${sep}access_token=${encodeURIComponent(token)}`, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const j = (await res.json()) as { message?: string };
      if (j?.message) detail = `HTTP ${res.status}: ${j.message}`;
    } catch { /* body 非 JSON 时忽略 */ }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

export interface GiteeUser {
  login: string;
  name: string;
}

export async function fetchUserInfo(): Promise<GiteeUser> {
  const u = await giteeGet<Record<string, unknown>>('/user');
  return { login: str(u.login), name: str(u.name) || str(u.login) };
}

export interface GiteeRepo {
  fullName: string;
  visibility: '私有' | '公开';
  openIssues: number;
  pushedAt: string;
  url: string;
}

/** 名下仓库（含组织），按最近推送排序。 */
export async function fetchRepos(limit = 20): Promise<GiteeRepo[]> {
  const capped = Math.max(1, Math.min(50, limit));
  const list = await giteeGet<Array<Record<string, unknown>>>(
    `/user/repos?sort=pushed&per_page=${capped}&type=all`,
  );
  return (list ?? [])
    .map(r => ({
      fullName: str(r.full_name),
      visibility: (r.private === true ? '私有' : '公开') as '私有' | '公开',
      openIssues: Number(r.open_issues_count) || 0,
      pushedAt: str(r.pushed_at),
      url: str(r.html_url),
    }))
    .filter(r => r.fullName !== '')
    .sort((a, b) => (a.pushedAt < b.pushedAt ? 1 : -1));
}

/**
 * 账号 star 过的仓库。Gitee v5 不返回星标时间，排序退化为 pushed_at
 * 倒序（与仓库速览同锚点）；公开路由 /users/{user}/starred 不存在（404），
 * 只能拉自己的 /user/starred。
 */
export async function fetchStarred(limit = 50): Promise<GiteeRepo[]> {
  const capped = Math.max(1, Math.min(50, limit));
  const list = await giteeGet<Array<Record<string, unknown>>>(
    `/user/starred?per_page=${capped}`,
  );
  return (Array.isArray(list) ? list : [])
    .map(r => ({
      fullName: str(r.full_name),
      visibility: (r.private === true ? '私有' : '公开') as '私有' | '公开',
      openIssues: Number(r.open_issues_count) || 0,
      pushedAt: str(r.pushed_at),
      url: str(r.html_url),
    }))
    .filter(r => r.fullName !== '' && r.url !== '')
    .sort((a, b) => (a.pushedAt < b.pushedAt ? 1 : -1));
}

export interface GiteeIssue {
  number: number;
  title: string;
  url: string;
  updatedAt: string;
  repo: string;
  author: string;
}

/** 仓库的 open issues。 */
export async function fetchRepoIssues(repo: string): Promise<GiteeIssue[]> {
  const j = await giteeGet<Array<Record<string, unknown>>>(
    `/repos/${repo}/issues?state=open&per_page=20&sort=updated`,
  );
  return (j ?? [])
    .map(it => {
      const number = Number(it.number);
      const title = str(it.title);
      const url = str(it.html_url);
      if (!Number.isFinite(number) || !title) return null;
      const authorOf = it.user as Record<string, unknown> | undefined;
      return {
        number,
        title,
        url,
        updatedAt: str(it.updated_at),
        repo,
        author: str(authorOf?.login),
      } as GiteeIssue;
    })
    .filter((i): i is GiteeIssue => i !== null);
}

export interface GiteePull {
  number: number;
  title: string;
  url: string;
  updatedAt: string;
  repo: string;
  author: string;
}

/** 仓库的 open pulls。 */
export async function fetchRepoPulls(repo: string): Promise<GiteePull[]> {
  const j = await giteeGet<Array<Record<string, unknown>>>(
    `/repos/${repo}/pulls?state=open&per_page=20&sort=updated`,
  );
  return (j ?? [])
    .map(it => {
      const number = Number(it.number);
      const title = str(it.title);
      const url = str(it.html_url);
      if (!Number.isFinite(number) || !title) return null;
      const authorOf = it.user as Record<string, unknown> | undefined;
      return {
        number,
        title,
        url,
        updatedAt: str(it.updated_at),
        repo,
        author: str(authorOf?.login),
      } as GiteePull;
    })
    .filter((p): p is GiteePull => p !== null);
}

export interface RemoteInfo {
  host: string;
  path: string;
}

/** 工作区 remote 里指向 gitee.com 的仓库 slug。 */
export function detectGiteeRemote(cwd?: string): RemoteInfo | null {
  try {
    const out = execFileSync('git', ['remote', '-v'], {
      cwd: cwd ?? process.cwd(),
      timeout: 5_000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).toString();
    for (const line of out.split('\n')) {
      const m = line.match(/gitee\.com[/:]([^\s]+?)(?:\.git)?\s/);
      if (m) return { host: 'gitee.com', path: m[1] };
    }
    return null;
  } catch {
    return null;
  }
}
