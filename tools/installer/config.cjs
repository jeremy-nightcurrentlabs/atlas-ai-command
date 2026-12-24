// How the installers are made: one Setup file for Windows, and a .deb and an AppImage for Linux. Everything Atlas
// needs is inside them: the window, Node.js, every engine for that system, and the NVIDIA and Microsoft libraries.
// Used by .github/workflows/installers.yml. By hand, on the system the installer is for:
//   npm install && ATLAS_ALL_ENGINES=1 npm run engines && npx electron-builder@26.18.0 --config tools/installer/config.cjs --publish never
// ATLAS_ENGINES_FROM: another folder to take the engines from. ATLAS_VC: the folder with Microsoft's C++ libraries (Windows).
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const engines = process.env.ATLAS_ENGINES_FROM || path.join(ROOT, 'engines');
const win = process.argv.includes('--win') || (process.platform === 'win32' && !process.argv.includes('--linux'));
let build = '';
try { build = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT }).toString().trim(); } catch { /* not kept by git */ }

const all = fs.readdirSync(engines).filter(d => fs.existsSync(path.join(engines, d, '.installed')));
for (const kind of ['cuda', 'vulkan', 'cpu']) if (!all.some(d => d.startsWith('llama-') && d.endsWith('-' + kind))) throw new Error(`The ${kind} text engine is not in ${engines}. Run: ATLAS_ALL_ENGINES=1 npm run engines`);
// The same three big NVIDIA files serve the text and the picture engine. They travel once; nsis.nsh puts them in both places.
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
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: 'src/ui/brand/app-icon-512.png',
    // Beside the program, where Windows looks first: a new PC may not have Microsoft's C++ libraries yet.
    extraFiles: process.env.ATLAS_VC ? [{ from: process.env.ATLAS_VC, to: '.', filter: ['*.dll'] }] : [],
  },
  nsis: {
    oneClick: true, perMachine: false, runAfterFinish: true, deleteAppDataOnUninstall: false, differentialPackage: false,
    artifactName: 'Atlas-Setup-${version}.${ext}', shortcutName: 'Atlas AI Command', include: 'tools/installer/nsis.nsh',
  },
  linux: {
    target: [{ target: 'deb', arch: ['x64'] }, { target: 'AppImage', arch: ['x64'] }],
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
  appImage: { artifactName: 'Atlas-${version}-${arch}.${ext}' },
  toolsets: { appimage: '1.0.3' },
};
