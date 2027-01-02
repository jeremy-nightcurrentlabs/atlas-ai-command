// Where data lives on each operating system. Everything system-specific about folders is here.
import os from 'node:os';
import path from 'node:path';
import fs from './rooms/fs.ts';

export function defaultDataDir(): string {
  if (process.env.ATLAS_DATA_DIR) return path.resolve(process.env.ATLAS_DATA_DIR);
  const home = os.homedir();
  if (process.platform === 'win32') {
    return path.join(process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local'), 'Atlas AI Command');
  }
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'Atlas AI Command');
  }
  return path.join(process.env.XDG_DATA_HOME ?? path.join(home, '.local', 'share'), 'atlas-ai-command');
}

export type Paths = {
  root: string; db: string; engines: string; engineCache: string; models: string;
  spaces: string; logs: string; token: string; runtime: string; lock: string;
};

export function makePaths(root: string): Paths {
  const p: Paths = {
    root,
    db: path.join(root, 'atlas.db'),
    engines: path.join(root, 'engines'),
    engineCache: path.join(root, 'engines', 'cache'),
    models: path.join(root, 'models'),
    spaces: path.join(root, 'spaces'),
    logs: path.join(root, 'logs'),
    token: path.join(root, 'token'),
    runtime: path.join(root, 'runtime.json'),
    lock: path.join(root, 'core.lock'),
  };
  for (const d of [p.root, p.engines, p.engineCache, p.models, p.spaces, p.logs]) fs.mkdirSync(d, { recursive: true });
  return p;
}

/** Folder where an Ollama on this machine keeps its model files, if there is one. Read-only use. */
export function ollamaModelsDir(): string | null {
  const candidates = [
    process.env.OLLAMA_MODELS,
    path.join(os.homedir(), '.ollama', 'models'),
    process.platform === 'linux' ? '/usr/share/ollama/.ollama/models' : undefined,
  ].filter(Boolean) as string[];
  for (const c of candidates) if (fs.existsSync(path.join(c, 'manifests'))) return c;
  return null;
}

/** Writes a small file so that it is either the old content or the new, never half of one. */
export function writeFileAtomic(file: string, content: string, mode = 0o600) {
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, content, { mode });
  fs.renameSync(tmp, file);
}
