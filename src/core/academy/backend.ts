import { readdirSync } from 'node:fs';
import path from 'node:path';
import { interpreter } from './worker.ts';
import { MODEL } from './night-worker.ts';

// One possible LoRA stack. These are package hints, not a compatibility test.
const stack = ['torch', 'transformers', 'peft'] as const;
const packages = [...stack, 'numpy', 'accelerate', 'safetensors', 'bitsandbytes', 'gguf'];

function inventory(sitePackages: string) {
  if (!path.isAbsolute(sitePackages)) return;
  const versions: Record<string, string[]> = {};
  try {
    for (const entry of readdirSync(sitePackages, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const match = /^([a-z]+)-([0-9][a-z0-9.+_!]*)\.dist-info$/i.exec(entry.name);
      if (!match) continue;
      const name = match[1].toLowerCase();
      if (packages.includes(name)) (versions[name] ??= []).push(match[2]);
    }
    return versions;
  } catch {
    return;
  }
}

/** Supply the trusted runtime's absolute site-packages directory. Only lists names,
 * without starting Python, importing packages or inspecting weights or hardware. */
export function internalLayerPreflight(sitePackages: string) {
  const versions = inventory(sitePackages);
  const missing = versions ? stack.filter((name) => !versions[name]) : null;
  const blockers = [
    'The output.weight trainer and forward-only layer search do not provide full backpropagation.',
    'No verified differentiable qwen4exp loader for full transformer training.',
  ];
  if (!missing) blockers.push('Python package inventory unavailable. Supply an absolute, readable site-packages directory.');
  else if (missing.length) blockers.push('Missing distribution metadata for ' + missing.join(', ') + ' in the proposed LoRA stack.');
  return {
    base: { file: 'Qwen4-35B-A3B-Q4_K_M.gguf', sha256: MODEL, architecture: 'qwen4exp' },
    forwardSearch: { layers: [31,35,39], rank: 8, method: 'coordinate search on low-rank attention updates' },
    ready: false as const, // Full backpropagation only.
    check: 'Optional full backpropagation backend',
    versions: versions ?? null,
    missing,
    blockers,
  };
}

// Optional local diagnostic. Never install dependencies or open the base model.
if (import.meta.main) {
  const python = interpreter(path.resolve('.data/academy'));
  const site = python ? path.join(path.dirname(python), 'Lib', 'site-packages') : '';
  console.log(JSON.stringify(internalLayerPreflight(site), null, 2));
}
