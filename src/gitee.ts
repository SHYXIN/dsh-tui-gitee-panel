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

/** star 列表 web 页上的 UI 专属路径段——不可能是星标仓库。 */
const STAR_UI_JUNK_OWNERS = ['language', 'explore', 'login', 'signup', 'oauth', 'terms', 'about_us', 'help',
  'enterprises', 'gists', 'events', 'notifications', 'static', 'search', 'my', 'dashboard', 'profile',
  'settings', 'admin', 'apidoc', 'api', 'site', 'assets', 'gitee'];
const STAR_OWN_PAGE_REPOS = ['starred', 'watched', 'followers', 'following', 'projects', 'collections',
  'skills', 'collection_endorses', 'stared_projects', 'gists'];

/** 从 /{login}/starred 服务端渲染 HTML 里解析 owner/repo 清单（防御式，解析不出就空）。 */
export function parseStarredHtml(html: string, login: string): string[] {
  const names = new Set<string>();
  for (const m of html.matchAll(/href="\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)"/g)) {
    const [owner, repo] = m[1].split('/');
    if (STAR_UI_JUNK_OWNERS.includes(owner.toLowerCase())) continue;
    if (owner.toLowerCase() === login.toLowerCase() && STAR_OWN_PAGE_REPOS.includes(repo.toLowerCase())) continue;
    names.add(m[1]);
  }
  return [...names];
}

/**
 * 账号 star 过的仓库。实测（2026-11-30）：v5 REST `/user/starred` 与
 * `/users/{login}/starred` 对部分账号恒返回空（web 个人页 Stars 计 23、API
 * 返回 0——官方数据源分裂），所以先走 API 快路径，得到 0 时兜底抓 web 的
 * /{login}/starred 服务端渲染列表（公开页面，无需 token），再用 /repos/{full}
 * 补详情（前 30 个，超出仅名称行）。Gitee 不提供星标时间，按 pushed_at 倒序。
 */
export async function fetchStarred(limit = 50): Promise<GiteeRepo[]> {
  const capped = Math.max(1, Math.min(50, limit));

  let names: string[] = [];
  try {
    const list = await giteeGet<Array<Record<string, unknown>>>(`/user/starred?per_page=${capped}`);
    names = (Array.isArray(list) ? list : [])
      .map(r => str(r.full_name))
      .filter(n => n !== '' && n.includes('/'));
  } catch { /* API 失败时走 web 兜底 */ }

  if (names.length === 0) {
    try {
      const { login } = await fetchUserInfo();
      const maxPages = Math.min(5, Math.ceil(capped / 10) + 1);
      for (let page = 1; page <= maxPages && names.length < capped; page++) {
        const res = await fetch(`https://gitee.com/${login}/starred?page=${page}`, {
          headers: {
            'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) dsh-tui-gitee-panel',
            accept: 'text/html',
          },
          signal: AbortSignal.timeout(20_000),
        });
        if (!res.ok) break;
        const fresh = parseStarredHtml(await res.text(), login).filter(n => !names.includes(n));
        if (fresh.length === 0) break;
        names.push(...fresh.slice(0, capped - names.length));
      }
    } catch { /* 兜底也失败就交给空列表（fail-open） */ }
  }

  const hydrate = names.slice(0, Math.min(30, names.length));
  const details = await Promise.allSettled(
    hydrate.map(n => giteeGet<Record<string, unknown>>(`/repos/${n}`)),
  );
  const rows: GiteeRepo[] = [];
  for (const d of details) {
    if (d.status !== 'fulfilled') continue;
    const r = d.value;
    const fullName = str(r.full_name) || str(r.path_with_namespace);
    if (fullName === '') continue;
    rows.push({
      fullName,
      visibility: (r.private === true ? '私有' : '公开') as '私有' | '公开',
      openIssues: Number(r.open_issues_count) || 0,
      pushedAt: str(r.pushed_at),
      // Gitee 的 html_url 可能带 .git 后缀，浏览器直开会 404，剥掉
      url: (str(r.html_url) || `https://gitee.com/${fullName}`).replace(/\.git$/i, ''),
    });
  }
  const hydratedNames = new Set(rows.map(r => r.fullName));
  for (const n of names) {
    if (!hydratedNames.has(n)) {
      rows.push({ fullName: n, visibility: '公开', openIssues: 0, pushedAt: '', url: `https://gitee.com/${n}` });
    }
  }
  return rows.sort((a, b) => (a.pushedAt < b.pushedAt ? 1 : -1));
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
