/**
 * Persistent convenience state (`~/.dsh-tui/gitee-panel.json`): 折叠布局。
 * 失败静默——偏好文件不能弄坏激活。
 */

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

export interface GiteePanelState {
  fold?: { issue: boolean; pr: boolean; repo: boolean };
}

export function stateFilePath(): string {
  return path.join(homedir(), '.dsh-tui', 'gitee-panel.json');
}

export async function loadState(): Promise<GiteePanelState> {
  try {
    const raw = await readFile(stateFilePath(), 'utf8');
    const parsed = JSON.parse(raw) as GiteePanelState;
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

export async function saveState(partial: GiteePanelState): Promise<void> {
  try {
    const state = { ...await loadState(), ...partial };
    await mkdir(path.dirname(stateFilePath()), { recursive: true });
    await writeFile(stateFilePath(), `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  } catch {
    // Convenience state only — never fail the plugin over it.
  }
}
