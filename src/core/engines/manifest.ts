// The engine builds this version of Atlas AI Command uses, pinned to exact files with their
// fingerprints (SHA-256, as published by the engines' own release pages on 2026-12-20).
// Moving to a newer build is a deliberate edit of this file followed by the evidence script.

export type Backend = 'cuda' | 'vulkan' | 'cpu' | 'metal';
export type EngineName = 'llama' | 'sd';

export type EngineFile = { url: string; sha256: string };
export type EngineBuild = {
  engine: EngineName; build: string; backend: Backend; platform: string;   // platform = `${process.platform}-${process.arch}`
  files: EngineFile[];           // every archive is unpacked into the same folder
  exe: string;                   // program name inside the folder
};

const L = 'https://github.com/ggml-org/llama.cpp/releases/download/b13528/';
const S = 'https://github.com/leejet/stable-diffusion.cpp/releases/download/master-1266-da36a8e/';
export const LLAMA_BUILD = 'b13528';
export const SD_BUILD = 'master-1266-da36a8e';

const CUDART_WIN: EngineFile = { url: L + 'cudart-llama-bin-win-cuda-12.4-x64.zip', sha256: '8c79a9b226de4b3cacfd1f83d24f962d0773be79f1e7b75c6af4ded7e32ae1d6' };

export const BUILDS: EngineBuild[] = [
  // ---- text engine (llama.cpp llama-server)
  { engine: 'llama', build: LLAMA_BUILD, backend: 'cuda', platform: 'win32-x64', exe: 'llama-server.exe', files: [
    { url: L + 'llama-b13528-bin-win-cuda-12.4-x64.zip', sha256: 'bdbbadc356316fdec8b64a5384bc22fc05472c4d20003bff3536c536613b6613' }, CUDART_WIN ] },
  { engine: 'llama', build: LLAMA_BUILD, backend: 'vulkan', platform: 'win32-x64', exe: 'llama-server.exe', files: [
    { url: L + 'llama-b13528-bin-win-vulkan-x64.zip', sha256: 'edeb03795d53cf4150749a99e7e0eb57ed569c39e9856c00ec9b112a1bb52066' } ] },
  { engine: 'llama', build: LLAMA_BUILD, backend: 'cpu', platform: 'win32-x64', exe: 'llama-server.exe', files: [
    { url: L + 'llama-b13528-bin-win-cpu-x64.zip', sha256: 'd8905ace0685b369a556fa16a517b3b4936eaf1bc50df801f40e886eaabe9346' } ] },
  { engine: 'llama', build: LLAMA_BUILD, backend: 'cuda', platform: 'linux-x64', exe: 'llama-server', files: [
    { url: L + 'llama-b13528-bin-ubuntu-cuda-12.8-x64.tar.gz', sha256: '27a9953a58448eb29f90c93b334afffb5f8a03f3f850e8e4945cd686641f56db' },
    { url: L + 'cudart-llama-b13528-bin-ubuntu-cuda-12.8-x64.tar.gz', sha256: '54850295f07c2227224543adb049f99194dc799b8a82d18c32520362d9a3f0d3' } ] },
  { engine: 'llama', build: LLAMA_BUILD, backend: 'vulkan', platform: 'linux-x64', exe: 'llama-server', files: [
    { url: L + 'llama-b13528-bin-ubuntu-vulkan-x64.tar.gz', sha256: 'ead4c9e4cc95077be9229688bb1bfca8ebf36fe3f15dd9cbdfd1af5577ab7dec' } ] },
  { engine: 'llama', build: LLAMA_BUILD, backend: 'cpu', platform: 'linux-x64', exe: 'llama-server', files: [
    { url: L + 'llama-b13528-bin-ubuntu-x64.tar.gz', sha256: 'c52f2992d66ee6f05624a51817b9b3a0fe8fd9a8f8aaa9bc74cffd34d15804ab' } ] },
  { engine: 'llama', build: LLAMA_BUILD, backend: 'metal', platform: 'darwin-arm64', exe: 'llama-server', files: [
    { url: L + 'llama-b13528-bin-macos-arm64.tar.gz', sha256: 'f629446f319edee6c033ee2962b35676947682bb71cf8b9fb19a2b415412275e' } ] },

  // ---- picture engine (stable-diffusion.cpp sd-server)
  { engine: 'sd', build: SD_BUILD, backend: 'cuda', platform: 'win32-x64', exe: 'sd-server.exe', files: [
    { url: S + 'sd-master-da36a8e-bin-win-cuda12-x64.zip', sha256: 'd8798dad2d6badc28f52ee4b8179df44e8cd70cd5bdb2610cb2f0dc7dca46d44' }, CUDART_WIN ] },
  { engine: 'sd', build: SD_BUILD, backend: 'vulkan', platform: 'win32-x64', exe: 'sd-server.exe', files: [
    { url: S + 'sd-master-da36a8e-bin-win-vulkan-x64.zip', sha256: 'e69d8e7c373b6881cea1c31779c5957b05da5b06ee6389d8e61810053e3c7da4' } ] },
  { engine: 'sd', build: SD_BUILD, backend: 'cpu', platform: 'win32-x64', exe: 'sd-server.exe', files: [
    { url: S + 'sd-master-da36a8e-bin-win-cpu-x64.zip', sha256: 'f9c116ec84d3975222b1f183f526584802ad5b63efcf760c2ad36720b57bb0d8' } ] },
  // No ready-made Linux CUDA build of the picture engine is published; Vulkan is used on Linux.
  { engine: 'sd', build: SD_BUILD, backend: 'vulkan', platform: 'linux-x64', exe: 'sd-server', files: [
    { url: S + 'sd-master-da36a8e-bin-Linux-Ubuntu-24.04-x86_64-vulkan.zip', sha256: 'b6e36b95c8806613eac304244002d67334df2096a066d770b9606b135a1ea216' } ] },
  { engine: 'sd', build: SD_BUILD, backend: 'cpu', platform: 'linux-x64', exe: 'sd-server', files: [
    { url: S + 'sd-master-da36a8e-bin-Linux-Ubuntu-24.04-x86_64.zip', sha256: '0e3b4078ea75fc76d6cfb315d96a1501c806b3a85601488d9a1207a1afacbcb1' } ] },
  { engine: 'sd', build: SD_BUILD, backend: 'metal', platform: 'darwin-arm64', exe: 'sd-server', files: [
    { url: S + 'sd-master-da36a8e-bin-Darwin-macOS-26.7.3-arm64.zip', sha256: 'eeeede13600ab0d67f2a09e5fceee4331f23d476ac16fe47bf307ad1a5855968' } ] },
];

export function platformKey(): string { return `${process.platform}-${process.arch}`; }

/** Which backends to try, best first, for the kind of graphics hardware found. */
export function backendOrder(gpuKind: 'nvidia' | 'amd' | 'intel' | 'other' | 'apple' | 'system', engine: EngineName): Backend[] {
  if (process.platform === 'darwin') return ['metal'];
  if (gpuKind === 'nvidia') return engine === 'sd' && process.platform === 'linux' ? ['vulkan', 'cpu'] : ['cuda', 'vulkan', 'cpu'];
  return ['vulkan', 'cpu'];
}

export function findBuild(engine: EngineName, backend: Backend, platform = platformKey()): EngineBuild | undefined {
  return BUILDS.find(b => b.engine === engine && b.backend === backend && b.platform === platform);
}
