// How the installers are made: a Setup file for Windows, a .deb, an .rpm and an AppImage for Linux, and a .dmg for Macs, each
// for Intel and AMD processors (x64) and for arm64. Everything Atlas needs is inside them: the window, Node.js, every engine
// for that computer, and the NVIDIA and Microsoft libraries.
// Used by .github/workflows/installers.yml. By hand, on the system the installer is for:
//   npm install && ATLAS_ALL_ENGINES=1 npm run engines && npx electron-builder@26.18.0 --config tools/installer/config.cjs --publish never
// Without --x64 or --arm64 it is made for the processor of this computer. Do not change the names of the files: the update
// button of every Atlas out there looks for them (src/core/updates.ts).
// ATLAS_ENGINES_FROM: another folder to take the engines from. ATLAS_VC: the folder with Microsoft's C++ libraries (Windows).
// ATLAS_MAC_IDENTITY: the full name of Apple's certificate for signing (mac-sign.cjs), in a keychain that is open. Without it the app for Macs is signed by nobody.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const engines = process.env.ATLAS_ENGINES_FROM || path.join(ROOT, 'engines');
const has = f => process.argv.includes(f);
const on = has('--win') ? 'win32' : has('--linux') ? 'linux' : has('--mac') ? 'darwin' : process.platform;
const win = on === 'win32', arm = has('--arm64') || (process.arch === 'arm64' && !has('--x64'));
const identity = process.env.ATLAS_MAC_IDENTITY || '';
let build = '';
try { build = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT }).toString().trim(); } catch { /* not kept by git */ }

const all = fs.readdirSync(engines).filter(d => fs.existsSync(path.join(engines, d, '.installed')));
const kinds = on !== 'darwin' ? ['cuda', 'vulkan', 'cpu'] : arm ? ['metal'] : ['cpu'];
for (const kind of kinds) if (!all.some(d => d.startsWith('llama-') && d.endsWith('-' + kind))) throw new Error(`The ${kind} text engine is not in ${engines}. Run: ATLAS_ALL_ENGINES=1 npm run engines`);
// The same three big NVIDIA files serve the text and the picture engine. They travel once; nsis.nsh puts them in both places.
// Only for x64: no picture engine for NVIDIA cards is made for arm64.
const twice = d => (win && /^sd-.*-cuda$/.test(d) ? ['!cublas64_12.dll', '!cublasLt64_12.dll', '!cudart64_12.dll'] : []);

module.exports = {
  appId: 'com.atlas-ai-command.app',
  productName: 'Atlas AI Command',
  copyright: 'NightCurrent Labs LLC. MIT licence.',
  extraMetadata: { sourceCommit: build },
  directories: { output: 'dist', buildResources: 'src/ui/brand' },
  // The core is a program of its own, run by the Node.js inside the window's program, so its files stay ordinary files.
  asar: false,
  npmRebuild: false,
  files: ['package.json', 'LICENSE', 'THIRD-PARTY-NOTICES.md', 'src/**/*', 'tools/service.ts', 'tools/service/**/*', 'tools/confine/**/*', 'tools/card/**/*'],
  extraResources: all.map(d => ({ from: path.join(engines, d), to: `app/engines/${d}`, filter: ['**/*', ...twice(d)] })),
  electronLanguages: ['en-US'],
  win: {
    target: ['nsis'],
    icon: 'src/ui/brand/app-icon-512.png',
    // Beside the program, where Windows looks first: a new PC may not have Microsoft's C++ libraries yet.
    extraFiles: [{ from: 'tools/installer/atlas-server.cmd', to: 'atlas-server.cmd' }, ...(process.env.ATLAS_VC ? [{ from: process.env.ATLAS_VC, to: '.', filter: ['*.dll'] }] : [])],
  },
  nsis: {
    oneClick: true, perMachine: false, runAfterFinish: true, deleteAppDataOnUninstall: false, differentialPackage: false,
    artifactName: `Atlas-Setup-\${version}${arm ? '-arm64' : ''}.\${ext}`, shortcutName: 'Atlas AI Command', include: 'tools/installer/nsis.nsh',
  },
  // Signs the engines and writes down their new fingerprints, before the app around them is signed.
  afterPack: path.join(__dirname, 'mac-sign.cjs'),
  mac: {
    target: ['dmg'],
    icon: 'src/ui/brand/app-icon-512.png', category: 'public.app-category.productivity', minimumSystemVersion: '13.3',
    artifactName: 'Atlas-${version}-mac-${arch}.${ext}',
    // "-": signed by nobody. A Mac with an Apple chip starts no program without at least that.
    identity: identity.replace('Developer ID Application: ', '') || '-', hardenedRuntime: !!identity, gatekeeperAssess: false, notarize: !!identity && !!process.env.APPLE_API_KEY,
    entitlements: 'tools/installer/mac.entitlements', entitlementsInherit: 'tools/installer/mac.entitlements',
    signIgnore: ['/Contents/Resources/app/engines/'],
    extraFiles: [{ from: 'tools/installer/atlas-server', to: 'Resources/atlas-server' }],
    // What the Mac says when it asks whether Atlas may use the microphone.
    extendInfo: { NSMicrophoneUsageDescription: 'Atlas listens when you press the microphone button, and writes down what you say on this Mac.' },
  },
  dmg: { title: 'Atlas AI Command', sign: false },
  linux: {
    target: ['deb', 'AppImage'],
    icon: 'src/ui/brand/app-icon-512.png', category: 'Utility', executableName: 'atlas-ai-command',
    maintainer: 'NightCurrent Labs LLC <noreply@atlasaicommand.com>', synopsis: 'Run AI models on your own computer',
    extraFiles: [{ from: 'tools/installer/atlas-server', to: 'atlas-server' }],
  },
  deb: {
    artifactName: 'Atlas-${version}-${arch}.${ext}', compression: 'gz',
    depends: ['libgtk-3-0', 'libnotify4', 'libnss3', 'libxss1', 'libxtst6', 'xdg-utils', 'libatspi2.0-0', 'libuuid1', 'libsecret-1-0', 'libgbm1', 'libasound2t64 | libasound2', 'libgomp1', 'libvulkan1', 'mesa-vulkan-drivers', 'bubblewrap'],
    recommends: ['git'],
    fpm: [
      path.join(ROOT, 'tools', 'installer', 'atlas-server') + '=/usr/bin/atlas-server',
      // For the update button: what installs a new version, and what the password window says about it (src/core/updates.ts).
      path.join(ROOT, 'tools', 'installer', 'install-update') + '=/usr/lib/atlas-ai-command/install-update',
      path.join(ROOT, 'tools', 'installer', 'com.atlas-ai-command.update.policy') + '=/usr/share/polkit-1/actions/com.atlas-ai-command.update.policy',
    ],
  },
  // Made from the unpacked .deb, only when it is asked for by name (the job "linux-more" in installers.yml).
  rpm: {
    artifactName: 'Atlas-${version}-${arch}.${ext}', compression: 'gzip',
    depends: ['gtk3', 'libnotify', 'nss', '(libXScrnSaver or libXss1)', '(libXtst or libXtst6)', 'xdg-utils', 'at-spi2-core', '(libuuid or libuuid1)', '(libsecret or libsecret-1-0)', '(mesa-libgbm or libgbm1)', '(alsa-lib or libasound2)', '(libgomp or libgomp1)', '(vulkan-loader or libvulkan1)', 'bubblewrap'],
    fpm: [path.join(ROOT, 'tools', 'installer', 'atlas-server') + '=/usr/bin/atlas-server'],
  },
  appImage: { artifactName: 'Atlas-${version}-${arch}.${ext}' },
  toolsets: { appimage: '1.0.3' },
};
