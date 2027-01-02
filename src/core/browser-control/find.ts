// Which browsers of the Chromium family are on this PC: Brave, Chrome, Edge, Vivaldi and Chromium. Only looked for, never changed.
import fs from '../rooms/fs.ts';
import path from 'node:path';

export type Found = { id: string; name: string; exe: string };
type Place = { id: string; name: string; win: string[]; mac: string; linux: string[] };
const PLACES: Place[] = [
  { id: 'brave', name: 'Brave', win: ['BraveSoftware/Brave-Browser/Application/brave.exe'], mac: 'Brave Browser', linux: ['brave-browser', 'brave', 'brave-browser-stable'] },
  { id: 'chrome', name: 'Google Chrome', win: ['Google/Chrome/Application/chrome.exe'], mac: 'Google Chrome', linux: ['google-chrome', 'google-chrome-stable'] },
  { id: 'edge', name: 'Microsoft Edge', win: ['Microsoft/Edge/Application/msedge.exe'], mac: 'Microsoft Edge', linux: ['microsoft-edge', 'microsoft-edge-stable'] },
  { id: 'vivaldi', name: 'Vivaldi', win: ['Vivaldi/Application/vivaldi.exe'], mac: 'Vivaldi', linux: ['vivaldi', 'vivaldi-stable'] },
  { id: 'chromium', name: 'Chromium', win: ['Chromium/Application/chrome.exe'], mac: 'Chromium', linux: ['chromium', 'chromium-browser'] },
];
const isFile = (p: string) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

export function findBrowsers(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform, there = isFile): Found[] {
  const out: Found[] = [];
  for (const b of PLACES) {
    const tries = platform === 'win32' ? [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(d => !!d).flatMap(d => b.win.map(w => path.win32.join(d!, w)))
      : platform === 'darwin' ? ['/Applications', path.posix.join(env.HOME ?? '/', 'Applications')].map(d => `${d}/${b.mac}.app/Contents/MacOS/${b.mac}`)
      : (env.PATH ?? '').split(':').filter(d => d.startsWith('/')).flatMap(d => b.linux.map(n => path.posix.join(d, n)));
    const exe = tries.find(there);
    if (exe) out.push({ id: b.id, name: b.name, exe });
  }
  return out;
}
