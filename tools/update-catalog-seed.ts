// For maintainers: rebuilds the model list that ships with Atlas (src/core/catalog/seed.json)
// from Hugging Face.   node tools/update-catalog-seed.ts
// Sends nothing but the public questions "what does publisher X offer" and "what files are in repository Y".
import fs from 'node:fs';
import { fetchCatalog, type Entry, type Variant } from '../src/core/catalog.ts';

const HF = 'https://huggingface.co';
const tree = async (repo: string) => (await (await fetch(`${HF}/api/models/${repo}/tree/main?recursive=true`, { headers: { 'User-Agent': 'atlas-ai-command' }, redirect: 'follow' })).json()) as any[];
const pick = (files: any[], file: string, quant: string, repo?: string): Variant => {
  const f = files.find(x => x.path === file);
  if (!f?.lfs?.oid) throw new Error(`${file} was not found`);
  return { file, quant, sizeBytes: f.size, sha256: f.lfs.oid, ...(repo ? { repo } : {}) };
};

const text = await fetchCatalog(HF, m => console.log(' ', m));

// Picture models are sets of files that have to match, so they are listed by hand and only after
// being run on a real card. Z-Image Turbo: proven on an 8 GB NVIDIA card (the project's own test runs).
const z = await tree('leejet/Z-Image-Turbo-GGUF'), enc = await tree('unsloth/Qwen3-4B-Instruct-2507-GGUF'), vae = await tree('Comfy-Org/Z-Image-Turbo');
const pictures: Entry[] = [{
  id: 'leejet/Z-Image-Turbo-GGUF', kind: 'picture', name: 'Z-Image Turbo', publisher: 'leejet', base: 'Tongyi-MAI/Z-Image-Turbo', licence: 'apache-2.0',
  tasks: ['pictures'], downloads: 0, likes: 0, createdAt: '2025-11-27',
  variants: [pick(z, 'z_image_turbo-Q8_0.gguf', 'Q8_0'), pick(z, 'z_image_turbo-Q6_K.gguf', 'Q6_K'), pick(z, 'z_image_turbo-Q4_K.gguf', 'Q4_K_M')],
  extras: [{ ...pick(enc, 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf', 'Q4_K_M', 'unsloth/Qwen3-4B-Instruct-2507-GGUF'), role: 'llm' }, { ...pick(vae, 'split_files/vae/ae.safetensors', 'vae', 'Comfy-Org/Z-Image-Turbo'), role: 'vae' }],
  recipe: { steps: 9, cfg: 1, sampler: 'euler', scheduler: 'simple', flowShift: 3, width: 1024, height: 1024 }, workingMb: 2300,
  note: 'Makes a 1024 by 1024 picture in about 25 seconds on an 8 GB card. Three files are downloaded together.',
}];
fs.mkdirSync(new URL('../src/core/catalog/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('../src/core/catalog/seed.json', import.meta.url), JSON.stringify({ updatedAt: new Date().toISOString(), entries: [...text, ...pictures] }, null, 1) + '\n');
console.log(`${text.length} text models and ${pictures.length} picture model written.`);
