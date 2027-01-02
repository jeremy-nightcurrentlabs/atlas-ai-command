// The firewall of this PC. Two PCs often cannot link because one of them keeps the other out, and nothing says so.
//
//   - Looking changes nothing and needs no special rights.
//   - On Windows the owner can let Atlas through with one press. Windows then asks for permission itself. The rule is
//     for Atlas's own program, for the door's port alone, and only for addresses of private networks.
//   - Windows also keeps a rule that shuts Atlas out when its first question about Atlas was answered with Cancel.
//     Such a rule wins over any that lets Atlas in, so it is switched off (not removed) at the same time.
//   - On Linux Atlas shows the command to type. It never asks for the password itself.
import { execFile } from './programs.ts';
import { names as fs } from './rooms/fs.ts';
import { inServiceMode } from './startup.ts';

/** state: open = Atlas gets through; shut = it does not; unknown = a firewall is on, and only an administrator can see its rules. */
export type Wall = { state: 'open' | 'shut' | 'unknown'; can: boolean; command: string };
class WallError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

const RULE = 'Atlas AI Command (other PCs)';
const NEAR = ['LocalSubnet', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10'];
const q = (s: string) => `'${s.replace(/['\u2018\u2019\u201a\u201b]/g, m => m + m)}'`;

/** Reads the rules for one program: is there one that lets it in on every kind of network this PC is on, and none that shuts it out? */
export const lookScript = (exe: string, port: number) => `$ErrorActionPreference='Stop'
$f = New-Object -ComObject HNetCfg.FwPolicy2; $now = $f.CurrentProfileTypes; $on = 0
foreach ($k in 1,2,4) { if (($now -band $k) -and $f.FirewallEnabled($k)) { $on = $on -bor $k } }
$in = 0; $out = 0
foreach ($r in $f.Rules) {
  if (-not $r.Enabled -or $r.Direction -ne 1) { continue }
  if ($r.Protocol -ne 6 -and $r.Protocol -ne 256) { continue }
  $ports = [string]$r.LocalPorts
  if ($ports -and $ports -ne '*' -and (($ports -split ',') -notcontains '${port}')) { continue }
  $app = [Environment]::ExpandEnvironmentVariables([string]$r.ApplicationName)
  if ($app) { if ($app -ine ${q(exe)}) { continue } } elseif ($r.ServiceName -or -not $ports -or $ports -eq '*') { continue }
  if ($r.Action -eq 1) { $in = $in -bor ($r.Profiles -band $on) } else { $out = $out -bor ($r.Profiles -band $on) }
}
ConvertTo-Json -Compress @{ on = $on; in = $in; out = $out }`;

/** What Windows runs after the owner said yes to its own question. */
export const openScript = (exe: string, port: number) => `$ErrorActionPreference='Stop'
$f = New-Object -ComObject HNetCfg.FwPolicy2
foreach ($r in $f.Rules) { if ($r.Direction -eq 1 -and $r.Action -eq 0 -and $r.Enabled -and ([Environment]::ExpandEnvironmentVariables([string]$r.ApplicationName) -ieq ${q(exe)})) { $r.Enabled = $false } }
Get-NetFirewallRule -DisplayName ${q(RULE)} -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName ${q(RULE)} -Direction Inbound -Action Allow -Program ${q(exe)} -Protocol TCP -LocalPort ${port} -RemoteAddress ${NEAR.join(',')} -Profile Any | Out-Null`;

const coded = (s: string) => Buffer.from(s, 'utf16le').toString('base64');
const POWERSHELL = `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
const shell = (script: string, ms: number) => new Promise<string>((ok, no) => execFile(POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', coded(script)], { timeout: ms, windowsHide: true }, (e, out) => (e ? no(e) : ok(String(out)))));

export function judge(v: { on: number; in: number; out: number }): 'open' | 'shut' { return !v.on || (!v.out && (v.in & v.on) === v.on) ? 'open' : 'shut'; }

export async function look(address: string, port: number): Promise<Wall | null> {
  if (process.platform === 'win32') {
    const can = !inServiceMode();
    try { return { state: judge(JSON.parse(await shell(lookScript(process.execPath, port), 20_000))), can, command: '' }; } catch { return { state: 'unknown', can, command: '' }; }
  }
  if (process.platform !== 'linux') return null;
  const near = address.startsWith('100.') ? '100.64.0.0/10' : `${address.split('.').slice(0, 3).join('.')}.0/24`;
  try { if (/^\s*ENABLED\s*=\s*yes/im.test(fs.readFileSync('/etc/ufw/ufw.conf', 'utf8'))) return { state: 'unknown', can: false, command: `sudo ufw allow proto tcp from ${near} to any port ${port}` }; } catch { /* not there */ }
  if (fs.existsSync('/run/firewalld')) return { state: 'unknown', can: false, command: `sudo firewall-cmd --permanent --add-port=${port}/tcp && sudo firewall-cmd --reload` };
  return { state: 'open', can: false, command: '' };
}

export async function open(port: number): Promise<void> {
  if (process.platform !== 'win32') throw new WallError(400, 'Atlas can do this only on Windows. On this PC, use the command shown.');
  if (inServiceMode()) throw new WallError(409, 'Atlas runs as a background service here, so it cannot ask Windows for permission. An administrator can allow it in the settings of Windows Firewall.');
  try { await shell(`$ErrorActionPreference='Stop'\n$p = Start-Process -FilePath ${q(POWERSHELL)} -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${coded(openScript(process.execPath, port))}'\nif ($p.ExitCode -ne 0) { exit 1 }`, 180_000); }
  catch { throw new WallError(409, 'Windows did not change its firewall. Press the button again and answer Yes when Windows asks.'); }
}
