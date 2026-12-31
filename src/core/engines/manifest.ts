// The engine builds this version of Atlas AI Command uses, pinned to exact files with their
// fingerprints (SHA-256, as published by the engines' own release pages on 2026-12-20).
// Moving to a newer build is a deliberate edit of this file followed by the evidence script.

export const BACKENDS = ['cuda', 'vulkan', 'metal', 'cpu'] as const;
export type Backend = (typeof BACKENDS)[number];
export type EngineName = 'llama' | 'sd' | 'speech';

export type EngineFile = { url: string; sha256: string };
export type EngineBuild = {
  engine: EngineName; build: string; backend: Backend; platform: string;   // platform = `${process.platform}-${process.arch}`
  files: EngineFile[];           // every archive is unpacked into the same folder
  exe: string;                   // program name inside the folder
};

const L = 'https://github.com/ggml-org/llama.cpp/releases/download/b13528/';
const S = 'https://github.com/leejet/stable-diffusion.cpp/releases/download/master-1266-da36a8e/';
// The ones nobody else publishes, built by .github/workflows/engines.yml from the same versions of the source.
const OWN = 'https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/releases/download/engines-1/';
export const LLAMA_BUILD = 'b13528';
export const SD_BUILD = 'master-1266-da36a8e';
export const SPEECH_BUILD = '2.0.4';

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
  { engine: 'llama', build: LLAMA_BUILD, backend: 'cuda', platform: 'win32-arm64', exe: 'llama-server.exe', files: [
    { url: L + 'llama-b13528-bin-win-cuda-13.5-arm64.zip', sha256: 'e2398c1f8124bf3e3320ff6cb5aa2577bd976064298679e53a812a6569292656' },
    { url: L + 'cudart-llama-bin-win-cuda-13.5-arm64.zip', sha256: 'f89e7b2457f627d052dd99f42205ddfd01964454809754cdc649cffc74320dca' } ] },
  { engine: 'llama', build: LLAMA_BUILD, backend: 'vulkan', platform: 'win32-arm64', exe: 'llama-server.exe', files: [
    { url: L + 'llama-b13528-bin-win-vulkan-arm64.zip', sha256: '7b2b4bfe3be3e63f160fb72f170cd9dd7233577d3993e9bc96df554369c063b0' } ] },
  { engine: 'llama', build: LLAMA_BUILD, backend: 'cpu', platform: 'win32-arm64', exe: 'llama-server.exe', files: [
    { url: L + 'llama-b13528-bin-win-cpu-arm64.zip', sha256: 'f686ff87661c962e0ec3a336bfe4e560194f15d7cb28905b6f16d00a8726fbaf' } ] },
  { engine: 'llama', build: LLAMA_BUILD, backend: 'cuda', platform: 'linux-arm64', exe: 'llama-server', files: [
    { url: L + 'llama-b13528-bin-ubuntu-cuda-13.5-arm64.tar.gz', sha256: 'bfe3aa8c396f35bcd26007aebeef6b33470db1e13d4a0c0f94c4536ec14d51b3' },
    { url: L + 'cudart-llama-b13528-bin-ubuntu-cuda-13.5-arm64.tar.gz', sha256: 'b680107e6d8b4ae5ea0269dffb306f1409199296fc7c9dff7de202281a0fea4e' } ] },
  { engine: 'llama', build: LLAMA_BUILD, backend: 'vulkan', platform: 'linux-arm64', exe: 'llama-server', files: [
    { url: L + 'llama-b13528-bin-ubuntu-vulkan-arm64.tar.gz', sha256: 'bcc3289e56c3e8650b91ea095d4aface7d3afa905fc0748ec071a503dd2e02d7' } ] },
  { engine: 'llama', build: LLAMA_BUILD, backend: 'cpu', platform: 'linux-arm64', exe: 'llama-server', files: [
    { url: L + 'llama-b13528-bin-ubuntu-arm64.tar.gz', sha256: 'bf8de5c416a922892f3aabaeb83298d42ffd8efcec188ec5e6f6e2583298c34f' } ] },
  { engine: 'llama', build: LLAMA_BUILD, backend: 'cpu', platform: 'darwin-x64', exe: 'llama-server', files: [
    { url: OWN + 'llama-b13528-bin-macos-x64.tar.gz', sha256: '27bcf8e4190d79ff0a7fb648856578963723898a42a55ded905ebe93749a519e' } ] },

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
  // The one its makers publish for Apple chips needs macOS 26. This one starts from macOS 13.3.
  { engine: 'sd', build: SD_BUILD, backend: 'metal', platform: 'darwin-arm64', exe: 'sd-server', files: [
    { url: OWN + 'sd-master-da36a8e-bin-macos-arm64.tar.gz', sha256: 'eb711f3fdc6a7f17cc4ddab08b8fb425dfd82474831b7aca164b673385ec37b0' } ] },
  { engine: 'sd', build: SD_BUILD, backend: 'cpu', platform: 'darwin-x64', exe: 'sd-server', files: [
    { url: OWN + 'sd-master-da36a8e-bin-macos-x64.tar.gz', sha256: '1d11b59cf282f7edc2bb27588ed45975af86981b5a60dfcc332a2b630126939a' } ] },
  { engine: 'sd', build: SD_BUILD, backend: 'vulkan', platform: 'linux-arm64', exe: 'sd-server', files: [
    { url: OWN + 'sd-master-da36a8e-bin-linux-arm64-vulkan.tar.gz', sha256: '77112904120810427c4080f9a53681bf931b08b0e502520c85eea93e58b96297' } ] },
  { engine: 'sd', build: SD_BUILD, backend: 'cpu', platform: 'linux-arm64', exe: 'sd-server', files: [
    { url: OWN + 'sd-master-da36a8e-bin-linux-arm64.tar.gz', sha256: 'c7f8a49c71e3ee4cf247770393ab0b31f5307baf70e943b6afe4f258a206e478' } ] },
  { engine: 'sd', build: SD_BUILD, backend: 'vulkan', platform: 'win32-arm64', exe: 'sd-server.exe', files: [
    { url: OWN + 'sd-master-da36a8e-bin-win-vulkan-arm64.zip', sha256: '3dd0927c1df1e2499f7c06d9efc106a7572290daff5959fa5a53ccdc2143992a' } ] },
  { engine: 'sd', build: SD_BUILD, backend: 'cpu', platform: 'win32-arm64', exe: 'sd-server.exe', files: [
    { url: OWN + 'sd-master-da36a8e-bin-win-cpu-arm64.zip', sha256: '1fea184d6b055dac89f9da3590152c024c4c28827bd1cc698b3836fa10cd9e69' } ] },

  // ---- what writes down speech (sherpa-onnx), on the processor alone. A library and not a program: src/core/speech/worker.ts opens it.
  // Published by its makers on npm. Fingerprints taken on 2026-12-31, after a check against the ones npm gives.
  { engine: 'speech', build: SPEECH_BUILD, backend: 'cpu', platform: 'win32-x64', exe: 'sherpa-onnx.node', files: [
    { url: 'https://registry.npmjs.org/sherpa-onnx-win-x64/-/sherpa-onnx-win-x64-2.0.4.tgz', sha256: 'c06fd841b2b3c62b2c4f31b47a5262c4924d30872c2f4b6ba415f8cc40e44cee' } ] },
  { engine: 'speech', build: SPEECH_BUILD, backend: 'cpu', platform: 'win32-arm64', exe: 'sherpa-onnx.node', files: [
    { url: 'https://registry.npmjs.org/sherpa-onnx-win-arm64/-/sherpa-onnx-win-arm64-2.0.4.tgz', sha256: '726746f2ffb97df9586a8be2ef2f188d387ab33476486e5585fb612e6077bd19' } ] },
  { engine: 'speech', build: SPEECH_BUILD, backend: 'cpu', platform: 'linux-x64', exe: 'sherpa-onnx.node', files: [
    { url: 'https://registry.npmjs.org/sherpa-onnx-linux-x64/-/sherpa-onnx-linux-x64-2.0.4.tgz', sha256: '12ea991d3532b9f0780071e52d706ff744b3badacd54600652ea667e9a98c7ab' } ] },
  { engine: 'speech', build: SPEECH_BUILD, backend: 'cpu', platform: 'linux-arm64', exe: 'sherpa-onnx.node', files: [
    { url: 'https://registry.npmjs.org/sherpa-onnx-linux-arm64/-/sherpa-onnx-linux-arm64-2.0.4.tgz', sha256: 'ac29f524c3746ad7f3ec97c5a6ee90fdae5b4bcf74c08aae558f8f89f3d26a19' } ] },
  { engine: 'speech', build: SPEECH_BUILD, backend: 'cpu', platform: 'darwin-arm64', exe: 'sherpa-onnx.node', files: [
    { url: 'https://registry.npmjs.org/sherpa-onnx-darwin-arm64/-/sherpa-onnx-darwin-arm64-2.0.4.tgz', sha256: 'a282cf279c5e437dc66646508952131da7f98c791bdd7c73f7031dcc406c1be0' } ] },
  { engine: 'speech', build: SPEECH_BUILD, backend: 'cpu', platform: 'darwin-x64', exe: 'sherpa-onnx.node', files: [
    { url: 'https://registry.npmjs.org/sherpa-onnx-darwin-x64/-/sherpa-onnx-darwin-x64-2.0.4.tgz', sha256: '59357df99ecbb1ce6a665fd6e848ef8c73336e7c934e8b0078b64dbe2f5df05f' } ] },
];

export function platformKey(): string { return `${process.platform}-${process.arch}`; }

/** Which backends to try, best first, for the kind of graphics hardware found. */
export function backendOrder(gpuKind: 'nvidia' | 'amd' | 'intel' | 'other' | 'apple' | 'system', engine: EngineName, arch: string = process.arch): Backend[] {
  if (process.platform === 'darwin') return arch === 'arm64' ? ['metal'] : ['cpu'];     // the one for Apple chips uses the processor too
  if (gpuKind === 'nvidia') return engine === 'sd' && process.platform === 'linux' ? ['vulkan', 'cpu'] : ['cuda', 'vulkan', 'cpu'];
  return ['vulkan', 'cpu'];
}

export function findBuild(engine: EngineName, backend: Backend, platform = platformKey()): EngineBuild | undefined {
  return BUILDS.find(b => b.engine === engine && b.backend === backend && b.platform === platform);
}
