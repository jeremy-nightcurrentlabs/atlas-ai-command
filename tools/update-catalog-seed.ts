// For maintainers: rebuilds the model list that ships with Atlas (src/core/catalog/seed.json)
// from Hugging Face.   node tools/update-catalog-seed.ts [--keep-text | --only-experts | --only-video]
// --only-video: leaves the list as it is, and only reads again which files the video models are made of.
// --only-experts: leaves the list as it is, and only reads again how the models of experts are made up.
// Sends nothing but the public questions "what does publisher X offer" and "what files are in repository Y".
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readGguf } from '../src/core/engines/gguf.ts';
import { fetchAbliterated, fetchCatalog, HELPER, type Entry, type Variant } from '../src/core/catalog.ts';

const HF = 'https://huggingface.co', SEED = new URL('../src/core/catalog/seed.json', import.meta.url);
const trees = new Map<string, any[]>();
async function tree(repo: string): Promise<any[]> {
  if (!trees.has(repo)) {
    const r = await fetch(`${HF}/api/models/${repo}/tree/main?recursive=true`, { headers: { 'User-Agent': 'atlas-ai-command' }, redirect: 'follow' });
    if (!r.ok) throw new Error(`${repo}: ${r.status}`);
    trees.set(repo, await r.json() as any[]);
  }
  return trees.get(repo)!;
}
async function pick(repo: string, file: string, quant: string, elsewhere = false): Promise<Variant> {
  const f = (await tree(repo)).find(x => x.path === file);
  if (!f?.lfs?.oid) throw new Error(`${repo}/${file} was not found`);
  return { file, quant, sizeBytes: f.size, sha256: f.lfs.oid, ...(elsewhere ? { repo } : {}) };
}

// Picture models are sets of files that have to match, so they are listed by hand: only kinds the picture engine that
// ships with Atlas can run, with the files and settings its guide and the model's makers give. Best choice first.
// Z-Image Turbo is proven on an 8 GB NVIDIA card (the project's own test runs). The others carry "untried" until they
// have been run on a real card; their workingMb is an estimate until then.
type Extra = [role: 'llm' | 'vae', repo: string, file: string];
type Set = Omit<Entry, 'kind' | 'publisher' | 'tasks' | 'downloads' | 'likes' | 'variants' | 'extras'> & { files: [quant: string, file: string][]; with: Extra[] };
const QWEN3VL_4B: Extra = ['llm', 'Qwen/Qwen3-VL-4B-Instruct-GGUF', 'Qwen3VL-4B-Instruct-Q4_K_M.gguf'];
const FLUX2_VAE: Extra = ['vae', 'Comfy-Org/flux2-klein-4B', 'split_files/vae/flux2-vae.safetensors'];
const Z_WITH: Extra[] = [['llm', 'unsloth/Qwen3-4B-Instruct-2507-GGUF', 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf'], ['vae', 'Comfy-Org/Z-Image-Turbo', 'split_files/vae/ae.safetensors']];
const gguf = (stem: string, quants = ['Q8_0', 'Q6_K', 'Q5_K_M', 'Q4_K_M']): [string, string][] => quants.map(q => [q, `${stem}-${q}.gguf`]);
const size = { width: 1024, height: 1024 };
const SETS: Set[] = [
  { id: 'leejet/Z-Image-Turbo-GGUF', name: 'Z-Image Turbo', base: 'Tongyi-MAI/Z-Image-Turbo', licence: 'apache-2.0', createdAt: '2025-11-27',
    files: [['Q8_0', 'z_image_turbo-Q8_0.gguf'], ['Q6_K', 'z_image_turbo-Q6_K.gguf'], ['Q4_K_M', 'z_image_turbo-Q4_K.gguf']], with: Z_WITH,
    recipe: { steps: 9, cfg: 1, sampler: 'euler', scheduler: 'simple', flowShift: 3, ...size }, workingMb: 2300,
    note: 'Makes a 1024 by 1024 picture in about 25 seconds on an 8 GB card. Three files are downloaded together.' },
  { id: 'unsloth/Qwen-Image-2.1-Turbo-GGUF', name: 'Qwen Image 2.1 Turbo', base: 'Qwen/Qwen-Image-2.1-Turbo', licence: 'qwen-research', createdAt: '2026-10-10', untried: true,
    files: gguf('qwen-image-2.1-turbo'), with: [['llm', 'Qwen/Qwen3-VL-8B-Instruct-GGUF', 'Qwen3VL-8B-Instruct-Q4_K_M.gguf'], ['vae', 'Comfy-Org/Qwen-Image-2.1', 'vae/qwen_image_2.1_vae_bf16.safetensors']],
    recipe: { steps: 8, cfg: 1, sampler: 'euler', sigmas: [1, 0.978453, 0.95418, 0.926626, 0.89508, 0.845148, 0.704534, 0.414568, 0], ...size }, workingMb: 4000,
    note: 'One of the most used picture models. Works in 8 quick steps. Three files are downloaded together.', terms: 'Licence: for research and trying out only, not for business.' },
  { id: 'unsloth/flux-3-image-klein-GGUF', name: 'FLUX 3 Image Klein', base: 'black-forest-labs/flux-3-image-klein', licence: 'flux-kommunity-license', createdAt: '2026-10-16', untried: true,
    files: gguf('flux-3-image-klein'), with: [QWEN3VL_4B, FLUX2_VAE], recipe: { steps: 16, cfg: 1, sampler: 'euler', ...size }, workingMb: 3000,
    note: 'Works in 16 steps. Three files are downloaded together.', terms: 'Licence: free for personal use. Pictures for business only if it earns less than 5 million dollars a year, with conditions.' },
  { id: 'unsloth/FLUX.2-klein-4B-GGUF', name: 'FLUX.2 Klein 4B', base: 'black-forest-labs/FLUX.2-klein-4B', licence: 'apache-2.0', createdAt: '2026-01-15', untried: true,
    files: gguf('flux-2-klein-4b'), with: [['llm', 'unsloth/Qwen3-4B-GGUF', 'Qwen3-4B-Q4_K_M.gguf'], FLUX2_VAE], recipe: { steps: 4, cfg: 1, sampler: 'euler', ...size }, workingMb: 3000,
    note: 'Small, and needs only 4 steps. Three files are downloaded together.' },
  { id: 'realrebelai/KREA-2_GGUFs', name: 'Krea 2 Turbo', base: 'krea/Krea-2-Turbo', licence: 'krea-2-community-license', createdAt: '2026-06-23', untried: true,
    files: gguf('TURBO/Krea-2-Turbo', ['Q8_0', 'Q6_K', 'Q4_K_M']), with: [QWEN3VL_4B, ['vae', 'Comfy-Org/Wan_2.1_ComfyUI_repackaged', 'split_files/vae/wan_2.1_vae.safetensors']],
    recipe: { steps: 8, cfg: 1, sampler: 'euler', ...size }, workingMb: 4000,
    note: 'A large model, known for lifelike photos. Works in 8 steps. Three files are downloaded together.', terms: 'Licence: free for personal use, and for a business that earns less than 1 million dollars a year.' },
  { id: 'unsloth/ERNIE-Image-Turbo-GGUF', name: 'ERNIE Image Turbo', base: 'baidu/ERNIE-Image-Turbo', licence: 'apache-2.0', createdAt: '2026-04-14', untried: true,
    files: gguf('ernie-image-turbo'), with: [['llm', 'unsloth/Ministral-3-3B-Instruct-2512-GGUF', 'Ministral-3-3B-Instruct-2512-Q4_K_M.gguf'], FLUX2_VAE], recipe: { steps: 8, cfg: 1, sampler: 'euler', ...size }, workingMb: 3000,
    note: 'Works in 8 steps. Three files are downloaded together.' },
  { id: 'Comfy-Org/Mage-Flow', name: 'Mage Flow Turbo', base: 'microsoft/Mage-Flow', licence: 'mit', createdAt: '2026-07-24', untried: true,
    files: [['BF16', 'diffusion_models/mage_flow_turbo_bf16.safetensors'], ['INT8', 'diffusion_models/mage_flow_turbo_int8_convrot.safetensors']], with: [QWEN3VL_4B, ['vae', 'Comfy-Org/Mage-Flow', 'vae/mage_flow_vae_bf16.safetensors']],
    recipe: { steps: 4, cfg: 1, sampler: 'euler', ...size }, workingMb: 3000,
    note: 'From Microsoft. Small, and needs only 4 steps. Three files are downloaded together.' },
  { id: 'unsloth/Z-Image-GGUF', name: 'Z-Image (full)', base: 'Tongyi-MAI/Z-Image', licence: 'apache-2.0', createdAt: '2026-01-27', untried: true,
    files: gguf('z-image'), with: Z_WITH, recipe: { steps: 30, cfg: 5, sampler: 'euler', ...size }, workingMb: 2800,
    note: 'The slower, more varied sister of Z-Image Turbo: expect several times the wait. Three files are downloaded together.' },
  { id: 'circlestone-labs/Anima', name: 'Anima Turbo', base: 'circlestone-labs/Anima', licence: 'circlestone-labs-non-commercial-license', createdAt: '2026-01-29', untried: true,
    files: [['BF16', 'split_files/diffusion_models/anima-turbo-v1.2.safetensors']], with: [['llm', 'circlestone-labs/Anima', 'split_files/text_encoders/qwen_3_06b_base.safetensors'], ['vae', 'circlestone-labs/Anima', 'split_files/vae/qwen_image_vae.safetensors']],
    recipe: { steps: 10, cfg: 1, sampler: 'euler', ...size }, workingMb: 4000,
    note: 'For anime and drawings, not for photos. Three files are downloaded together.', terms: 'Licence: the model is for non-commercial use only. The pictures you make may be used for business too.' },
];
// Video models: sets of files again, for the same engine, with the settings its guide gives (docs/models/wan.md there).
// None of them has been run on a real card by this project yet, so all are "untried" and workingMb is an estimate.
type VideoSet = Omit<Set, 'files' | 'with'> & { files: [quant: string, file: string, first?: string][]; with: [role: 't5xxl' | 'vae', repo: string, file: string][] };
const UMT5: VideoSet['with'][number] = ['t5xxl', 'city96/umt5-xxl-encoder-gguf', 'umt5-xxl-encoder-Q5_K_M.gguf'];
const WAN22_VAE: VideoSet['with'][number] = ['vae', 'Comfy-Org/Wan_2.2_ComfyUI_Repackaged', 'split_files/vae/wan2.2_vae.safetensors'];
const WAN21_VAE: VideoSet['with'][number] = ['vae', 'Comfy-Org/Wan_2.1_ComfyUI_repackaged', 'split_files/vae/wan_2.1_vae.safetensors'];
const VIDEO_SETS: VideoSet[] = [
  { id: 'QuantStack/Wan2.2-TI2V-5B-GGUF', name: 'Wan 2.2 5B', base: 'Wan-AI/Wan2.2-TI2V-5B', licence: 'apache-2.0', createdAt: '2025-07-28', untried: true, paramsB: 5,
    files: gguf('Wan2.2-TI2V-5B'), with: [UMT5, WAN22_VAE], recipe: { steps: 20, cfg: 5, sampler: 'euler', flowShift: 5, width: 1280, height: 704, frames: 73, fps: 24 }, workingMb: 4000,
    note: 'Sharp, smooth videos of a few seconds. A good first choice. Expect to wait many minutes for each one. Three files are downloaded together.' },
  { id: 'FastVideo/FastWan2.2-TI2V-5B-FullAttn-Diffusers', name: 'FastWan 2.2 5B', base: 'Wan-AI/Wan2.2-TI2V-5B', licence: 'apache-2.0', createdAt: '2025-08-02', untried: true, paramsB: 5,
    files: [['F16', 'transformer/diffusion_pytorch_model.safetensors']], with: [UMT5, WAN22_VAE], recipe: { steps: 3, cfg: 1, sampler: 'lcm', sigmas: [1, 0.757, 0.522, 0], width: 832, height: 480, frames: 81, fps: 16 }, workingMb: 3000,
    note: 'The quick sister of Wan 2.2 5B: works in 3 steps in place of 20. Three files are downloaded together.' },
  { id: 'QuantStack/Wan2.2-T2V-A14B-GGUF', name: 'Wan 2.2 14B', base: 'Wan-AI/Wan2.2-T2V-A14B', licence: 'apache-2.0', createdAt: '2025-07-28', untried: true, paramsB: 14,
    files: ['Q6_K', 'Q5_K_M', 'Q4_K_M', 'Q3_K_M'].map(q => [q, `LowNoise/Wan2.2-T2V-A14B-LowNoise-${q}.gguf`, `HighNoise/Wan2.2-T2V-A14B-HighNoise-${q}.gguf`]), with: [UMT5, WAN21_VAE],
    recipe: { steps: 20, cfg: 3, sampler: 'euler', flowShift: 12, moeBoundary: 0.875, width: 832, height: 480, frames: 81, fps: 16 }, workingMb: 4000,
    note: 'The most capable one here, and the slowest: two large models take turns. Needs a lot of ordinary memory. Four files are downloaded together.' },
  { id: 'Comfy-Org/Wan_2.1_ComfyUI_repackaged', name: 'Wan 2.1 1.3B', base: 'Wan-AI/Wan2.1-T2V-1.3B', licence: 'apache-2.0', createdAt: '2025-02-25', untried: true, paramsB: 1.3,
    files: [['F16', 'split_files/diffusion_models/wan2.1_t2v_1.3B_fp16.safetensors']], with: [UMT5, WAN21_VAE], recipe: { steps: 20, cfg: 6, sampler: 'euler', flowShift: 3, width: 832, height: 480, frames: 81, fps: 16 }, workingMb: 3000,
    note: 'Small, for graphics cards with 8 GB. Simpler videos than the larger ones. Three files are downloaded together.' },
];
async function videoEntries(): Promise<Entry[]> {
  const out: Entry[] = [];
  for (const { files, with: extras, ...s } of VIDEO_SETS) {
    const e: Entry = { ...s, kind: 'video', publisher: s.id.split('/')[0], tasks: ['videos'], downloads: 0, likes: 0, variants: [], extras: [] };
    for (const [q, f, first] of files) {
      const v = await pick(s.id, f, q);
      if (first) { const { file, sizeBytes, sha256 } = await pick(s.id, first, q); v.first = { file, sizeBytes, sha256 }; }
      e.variants.push(v);
    }
    for (const [role, repo, f] of extras) e.extras!.push({ ...await pick(repo, f, role, true), role });
    out.push(e);
  }
  return out;
}
if (process.argv.includes('--only-video')) {
  const seed = JSON.parse(fs.readFileSync(SEED, 'utf8')) as { updatedAt: string; entries: Entry[] };
  seed.entries = [...seed.entries.filter(e => e.kind !== 'video'), ...await videoEntries()];
  fs.writeFileSync(SEED, JSON.stringify(seed, null, 1) + '\n');
  process.exit(0);
}
/** Models made of experts: how much of each file they are. Only the start of a file is read (a few MB), never the model. */
async function addExperts(entries: Entry[]) {
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-seed-')), 'start.gguf');
  let got = 0;
  const part = async (e: Entry, v: Variant, from: number, to: number) => {
    const res = await fetch(`${HF}/${v.repo ?? e.id}/resolve/main/${v.file.split('/').map(encodeURIComponent).join('/')}`, { headers: { 'User-Agent': 'atlas-ai-command', Range: `bytes=${from}-${to - 1}` }, redirect: 'follow' });
    if (res.status !== 206) { await res.body?.cancel(); throw new Error(`${e.id}/${v.file}: ${res.status}`); }
    const b = Buffer.from(await res.arrayBuffer()); got += b.length; return b;
  };
  const read = (b: Buffer, v: Variant) => { fs.writeFileSync(tmp, b); return readGguf(tmp, v.sizeBytes); };
  for (const e of entries) {
    if (e.kind !== 'text') continue;
    let first: Buffer | null = null, at = 0, end = 0;
    for (const v of e.variants) {
      try {
        let b: Buffer, info: ReturnType<typeof readGguf> | null = null;
        if (first && (await part(e, v, 0, 24)).equals(first.subarray(0, 24))) {      // as many parts and as many lines about the model
          // The files of one model differ only in the list of parts, which starts at the same place in each.
          b = Buffer.concat([first.subarray(0, at), await part(e, v, at, end + 65_536)]);
          try { info = read(b, v); } catch { /* it starts elsewhere after all: read it from the beginning */ }
        }
        if (!info?.experts) {
          b = await part(e, v, 0, 131_072);
          if (!b.includes('.expert_count')) break;
          for (;;) { try { info = read(b, v); break; } catch (x) { if (b.length > 40e6) throw x; } b = Buffer.concat([b, await part(e, v, b.length, b.length + 4_000_000)]); }
          first = b; at = info!.partsStart; end = info!.headerBytes;
        }
        if (info!.experts) v.experts = info!.experts; else delete v.experts;
        console.log(' ', e.name, v.quant, JSON.stringify(v.experts));
      } catch (x) { console.log('  not read:', (x as Error).message); }
    }
  }
  fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
  console.log(`  ${(got / 1e6).toFixed(0)} MB read`);
}
if (process.argv.includes('--only-experts')) {
  const seed = JSON.parse(fs.readFileSync(SEED, 'utf8')) as { updatedAt: string; entries: Entry[] };
  for (const e of seed.entries) e.variants = e.variants.filter(v => !HELPER.test(v.file));
  seed.entries = seed.entries.filter(e => e.variants.length);
  await addExperts(seed.entries);
  fs.writeFileSync(SEED, JSON.stringify(seed, null, 1) + '\n');
  process.exit(0);
}

const pictures: Entry[] = [];
for (const { files, with: extras, ...s } of SETS) {
  const e: Entry = { ...s, kind: 'picture', publisher: s.id.split('/')[0], tasks: ['pictures'], downloads: 0, likes: 0, variants: [], extras: [] };
  for (const [q, f] of files) e.variants.push(await pick(s.id, f, q));
  for (const [role, repo, f] of extras) e.extras!.push({ ...await pick(repo, f, role, true), role });
  pictures.push(e);
}

const videos = await videoEntries();

const old = process.argv.includes('--keep-text') ? JSON.parse(fs.readFileSync(SEED, 'utf8')) as { updatedAt: string; entries: Entry[] } : null;
const text = old ? old.entries.filter(e => e.kind === 'text' && !e.abliterated) : await fetchCatalog(HF, m => console.log(' ', m));
const abliterated = await fetchAbliterated(HF, m => console.log(' ', m));
if (!text.length || !abliterated.length) throw new Error('Hugging Face sent nothing: the list was left as it was');
await addExperts([...text, ...abliterated]);
fs.writeFileSync(SEED, JSON.stringify({ updatedAt: old?.updatedAt ?? new Date().toISOString(), entries: [...text, ...abliterated, ...pictures, ...videos] }, null, 1) + '\n');
console.log(`${text.length} text, ${abliterated.length} abliterated, ${pictures.length} picture and ${videos.length} video models written.`);
