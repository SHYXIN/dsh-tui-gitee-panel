/**
 * Gitee API v5 data layer — v0 只做令牌与环境探测，v1 取数待令牌就绪后实现。
 *
 * 认证：GITEE_TOKEN（Windows 用户级环境变量，reg query 回退读取——与
 * cnb-panel 的 CNB_TOKEN 同套路）。Gitee v5 的 access_token 走 query 参数，
 * 属于敏感信息：只用于本插件进程内的 API 调用，不落盘、不进 config。
 */

import { execFile } from 'node:child_process';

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

/** Gitee API 可达性 + token 有效性探测（v0 一次性，失败即引导）。 */
export async function giteeTokenValid(): Promise<boolean> {
  const token = await giteeToken();
  if (!token) return false;
  if (probe !== null) return probe;
  try {
    const res = await fetch(`https://gitee.com/api/v5/user?access_token=${encodeURIComponent(token)}`, {
      signal: AbortSignal.timeout(15_000),
    });
    probe = res.ok;
  } catch {
    probe = false;
  }
  return probe;
}
