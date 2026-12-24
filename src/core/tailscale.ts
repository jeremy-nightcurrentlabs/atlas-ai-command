// Which other PCs Tailscale knows. Its own program is asked, on this PC; nothing is sent anywhere.
import { execFile } from 'node:child_process';

export type TailPeer = { address: string; name: string; online: boolean };
const PLACES = process.platform === 'win32' ? [`${process.env.ProgramFiles ?? 'C:\\Program Files'}\\Tailscale\\tailscale.exe`]
  : process.platform === 'darwin' ? ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale'] : ['/usr/bin/tailscale', '/usr/local/bin/tailscale', '/snap/bin/tailscale'];

export function readPeers(text: string): TailPeer[] {
  const peers = Object.values((JSON.parse(text) as any)?.Peer ?? {}) as any[];
  return peers.flatMap(p => {
    const address = (Array.isArray(p?.TailscaleIPs) ? p.TailscaleIPs : []).find((a: unknown) => typeof a === 'string' && /^100\.\d+\.\d+\.\d+$/.test(a));
    return address ? [{ address, name: String(p.HostName ?? '').slice(0, 40), online: p.Online === true }] : [];
  });
}
/** null: Tailscale could not be asked. */
export async function tailscalePeers(): Promise<TailPeer[] | null> {
  for (const exe of PLACES) {
    const out = await new Promise<string | null>(ok => execFile(exe, ['status', '--json'], { timeout: 4000, windowsHide: true, maxBuffer: 8_000_000 }, (e, so) => ok(e ? null : String(so))));
    if (out) try { return readPeers(out); } catch { return null; }
  }
  return null;
}
