// Adds this PC's starter brains to the development data folder, if they are not there yet.
import path from 'node:path';
import fs from 'node:fs';
import type { Core } from '../../src/core/core.ts';
import { ollamaStoreModels } from '../../src/core/brains/registry.ts';

export const NAMES = { text: 'Qwen 3.5 4B (built in)', pic: 'Z-Image Turbo (built in)', ollama: 'qwen3.5:4b (Ollama)' };

export async function setupBrains(core: Core, ollamaUrl = 'http://127.0.0.1:11434') {
  const find = (n: string) => core.brains.list().find(b => b.row.name === n);
  const out: Record<string, string | undefined> = {};
  if (!find(NAMES.text)) {
    const m = ollamaStoreModels().find(x => x.name === 'qwen3.5:4b');
    if (m) core.brains.add({ name: NAMES.text, kind: 'builtin-text', config: { modelPath: m.modelPath, ctx: 8192, thinking: false, source: 'model file already downloaded by Ollama' } });
  }
  if (!find(NAMES.pic)) {
    const dir = path.join(core.paths.models, 'zimage');
    const f = (n: string) => path.join(dir, n);
    if (fs.existsSync(f('z_image_turbo-Q4_K.gguf'))) {
      core.brains.add({ name: NAMES.pic, kind: 'builtin-image', config: { diffusionModel: f('z_image_turbo-Q4_K.gguf'), llm: f('Qwen3-4B-Instruct-2507-Q4_K_M.gguf'), vae: f('ae.safetensors'), steps: 9, cfg: 1, sampler: 'euler', scheduler: 'simple', flowShift: 3, width: 1024, height: 1024, offloadToCpu: true } });
    }
  }
  if (!find(NAMES.ollama)) {
    try {
      const r = await fetch(ollamaUrl + '/api/tags', { signal: AbortSignal.timeout(3000) });
      const j: any = await r.json();
      const m = (j.models ?? []).find((x: any) => x.name === 'qwen3.5:4b');
      if (m) core.brains.add({ name: NAMES.ollama, kind: 'ollama', config: { url: ollamaUrl, model: m.name, sizeBytes: m.size, think: false, politeUnload: false } });
    } catch { /* no Ollama on this machine: that is fine */ }
  }
  for (const [k, n] of Object.entries(NAMES)) out[k] = find(n)?.row.id;
  return out as { text?: string; pic?: string; ollama?: string };
}
