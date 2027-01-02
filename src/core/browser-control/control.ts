// One browser that Atlas started, with a profile of its own, and the tab Atlas works in. No questions are decided here:
// that is parts/browser-control.ts. This file opens, looks, clicks and types, and says plainly when something does not work.
import fs from '../rooms/fs.ts';
import net from 'node:net';
import { EventEmitter } from 'node:events';
import { Line } from './line.ts';
import { inPage, type Seen, type Thing } from './in-page.ts';
import { reachOfAddress } from '../safety.ts';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const LOOK_AGAIN = 'The page changed, so that number is no longer there. Read the page again with browser_read and use the new number.';
/** A website on the internet, and no address of this PC or of the home network. */
export function website(v: unknown): URL {
  let text = String(v ?? '').trim(), u: URL; if (/^[\w-]+(\.[\w-]+)+(\/|$|\?)/.test(text)) text = 'https://' + text;
  try { u = new URL(text); } catch { throw new Error('The address must be complete, for example "https://example.com/".'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Only addresses that start with https:// or http:// can be opened.');
  if (u.username || u.password) throw new Error('An address with a name or a password in it is not opened.');
  if (!isOutside(u.hostname)) throw new Error('That address is on this PC or the home network. The browser is for websites on the internet only.');
  return u;
}
export function isOutside(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (net.isIP(h)) return !h.startsWith('::') && !h.startsWith('64:ff9b') && reachOfAddress(h) === 'internet';      // "::..." can hide an address of the home network
  return h.includes('.') && !/\.(localhost|local|lan|home|internal|intranet|home\.arpa)$/.test(h);
}
/** The site an address belongs to, as the owner says yes to it: the exact name, only "www." does not count. '' when it is no website. */
export function siteOf(url: string): string { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.host.toLowerCase().replace(/^www\./, '') : ''; } catch { return ''; } }

type Tab = { target: string; session: string; frame: string; world: number; url: string; seen: Seen | null };
export type Started = { exe: string; profile: string; extra?: string[] };
export const KEYS: Record<string, [string, number]> = { Escape: ['Escape', 27], Tab: ['Tab', 9], ArrowDown: ['ArrowDown', 40], ArrowUp: ['ArrowUp', 38], ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39] };

export class Control extends EventEmitter {
  private line: Line | null = null;
  private tabs: Tab[] = [];                    // the tabs Atlas opened, or that its own tabs opened; the last one is the one it works in
  private doing = false;
  private opened = '';                         // the tab that Atlas's last click opened: it is empty for a moment, until its page comes
  private said: string[] = [];                 // what boxes of the page said while Atlas was doing something
  private asking = new Set<string>();          // what the page asked its server for since the step began, and still waits for
  private box = false;                         // a box of the page is open and waits for the owner
  get running() { return !!this.line?.open; }
  private get tab(): Tab { const t = this.tabs.at(-1); if (!t) throw new Error('No page is open. Open one with browser_open.'); return t; }
  get url() { return this.tabs.at(-1)?.url ?? ''; }
  thing(n: unknown): Thing | undefined { return this.tabs.at(-1)?.seen?.things[String(n)]; }

  /** The fields of the page that have something in them, as they were last read: for the owner to see before something is sent. */
  filled(): string { return (this.tabs.at(-1)?.seen?.lines ?? []).filter(l => /^\[\d+\] (field|choice) .* = "[^"]/.test(l)).map(l => l.replace(/^\[\d+\] \w+ /, '').replace(/, choices: .*$/, '')).slice(0, 40).join('\n'); }

  async start(o: Started) {
    if (this.running) return;
    fs.mkdirSync(o.profile, { recursive: true, mode: 0o700 });
    // Every safety feature of the browser stays on, and it does not hide that a program controls it.
    const line = new Line(o.exe, [`--user-data-dir=${o.profile}`, '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check', '--disable-background-mode',
      // The page goes on working while the owner uses another window, or has this one minimized.
      '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-features=CalculateNativeWinOcclusion',
      '--window-size=1280,900', ...(o.extra ?? []), 'about:blank']);
    this.line = line; this.tabs = []; this.box = false;
    line.on('closed', () => { if (this.line === line) { this.line = null; this.tabs = []; this.emit('change'); } });
    line.on('event', (m: string, p: any, s: string) => this.heard(m, p, s));
    try {
      await line.ask('Browser.getVersion', {}, undefined, 30_000);
      await line.ask('Browser.setDownloadBehavior', { behavior: 'deny' });
      await line.ask('Target.setDiscoverTargets', { discover: true, filter: [{ type: 'page' }] });
      let first: any; for (let i = 0; i < 50 && !first; i++) { first = (await line.ask('Target.getTargets')).targetInfos.find((t: any) => t.type === 'page'); if (!first) await sleep(100); }
      await this.join(first?.targetId ?? (await line.ask('Target.createTarget', { url: 'about:blank' })).targetId);
    } catch (e) {
      await line.end();
      throw new Error((e as Error).message === 'The browser was closed.' ? 'The browser did not stay open. If a window of this Atlas browser is still open, close it and try again.' : (e as Error).message);
    }
    this.emit('change');
  }
  async stop() { const l = this.line; if (l) await l.end(); }

  private heard(m: string, p: any, session: string) {
    if (m === 'Target.targetInfoChanged') { const t = this.tabs.find(x => x.target === p.targetInfo.targetId); if (t && t.url !== p.targetInfo.url) { t.url = p.targetInfo.url; t.seen = null; this.emit('change'); } }
    else if (m === 'Target.targetDestroyed') { const n = this.tabs.length; this.tabs = this.tabs.filter(x => x.target !== p.targetId); if (n !== this.tabs.length) this.emit('change'); }
    // A page that a page of Atlas opened in a new tab is where the work goes on, but only when Atlas's own click opened it.
    else if (m === 'Target.targetCreated' && this.doing && p.targetInfo.type === 'page' && this.tabs.some(x => x.target === p.targetInfo.openerId)) { this.opened = p.targetInfo.targetId; void this.join(p.targetInfo.targetId).catch(() => { /* it closed again */ }); } else if (m === 'Network.requestWillBeSent') { if (this.doing && ['Document', 'XHR', 'Fetch'].includes(p.type) && this.tabs.some(x => x.session === session)) this.asking.add(p.requestId); }
    else if (m === 'Network.loadingFinished' || m === 'Network.loadingFailed') this.asking.delete(p.requestId);
    else if (m === 'Page.javascriptDialogOpening') {
      const mine = this.tabs.find(x => x.session === session); if (!mine) return;
      // While Atlas works, a question of the page gets a No: only the owner answers those. At other times the box is the owner's.
      if (this.doing) { this.said.push(p.type === 'alert' ? `The page said in a box: "${String(p.message).slice(0, 300)}"` : `The page asked in a box: "${String(p.message).slice(0, 300)}". Atlas answered No, because only the owner may answer this in the browser window.`); void this.line?.ask('Page.handleJavaScriptDialog', { accept: p.type === 'alert' }, session).catch(() => { /* closed already */ }); }
      else this.box = true;
    } else if (m === 'Page.javascriptDialogClosed') this.box = false;
  }
  private async join(target: string) {
    const l = this.line!; if (this.tabs.some(t => t.target === target)) return;
    const { sessionId } = await l.ask('Target.attachToTarget', { targetId: target, flatten: true });
    const { targetInfo } = await l.ask('Target.getTargetInfo', { targetId: target });
    this.tabs.push({ target, session: sessionId, frame: '', world: 0, url: targetInfo.url, seen: null });
    await l.ask('Page.enable', {}, sessionId); await l.ask('Network.enable', { maxTotalBufferSize: 0, maxResourceBufferSize: 0 }, sessionId); await l.ask('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId); this.emit('change');
  }
  private send(method: string, params: Record<string, any> = {}, ms?: number) { if (!this.line) return Promise.reject(new Error('The browser is not open.')); return this.line.ask(method, params, this.tab.session, ms); }

  /** Runs one of the few things in in-page.ts, in a world of its own that the page cannot reach. */
  private async eyes(call: string, fresh = true): Promise<any> {
    const t = this.tab;
    if (this.box) throw new Error('The page shows a box that waits for an answer. Ask the owner to answer it in the browser window.');
    const run = async () => { const r = await this.send('Runtime.evaluate', { contextId: t.world, expression: `atlasEyes.${call}`, returnByValue: true }); if (r.exceptionDetails) throw new Error('not there'); return r.result.value; };
    if (t.world) { try { return await run(); } catch (e) { if (!/not there|context/i.test((e as Error).message)) throw e; } }
    if (!fresh) return null;
    t.frame = (await this.send('Page.getFrameTree')).frameTree.frame.id;
    t.world = (await this.send('Page.createIsolatedWorld', { frameId: t.frame, worldName: 'Atlas' })).executionContextId; t.seen = null;
    await this.send('Runtime.evaluate', { contextId: t.world, expression: `(${inPage.toString()})()` });
    return run();
  }
  private empty(): boolean { const t = this.tabs.find(x => x.target === this.opened); return !!t && (!t.url || t.url === 'about:blank'); }
  /** Waits until the page has come to rest: loaded, and nothing changed for a moment. Eight seconds at most. */
  private async rest(signal: AbortSignal) {
    const began = Date.now(), until = began + 8000; await sleep(250);
    while (Date.now() < until) {
      if (signal.aborted) throw new Error('Stopped.');
      if (this.box) return;
      try { const quiet = await this.eyes('quiet()'), r = await this.send('Runtime.evaluate', { expression: 'document.readyState', contextId: this.tab.world, returnByValue: true }); if (r.result.value === 'complete' && (quiet > 500 || Date.now() - began > 4000) && (!this.asking.size || Date.now() - began > 5000) && (!this.empty() || Date.now() - began > 4000)) return; } catch (e) { if (!this.running || !this.tabs.length) throw e; }
      await sleep(200);
    }
  }
  /** On a busy computer the browser can tell the new address late. When it still says that no website is open, the page itself is asked. */
  private async late() {
    const t = this.tabs.at(-1); if (!t || this.box || siteOf(t.url)) return;
    const at = await this.where().catch(() => ''); if (siteOf(at) && !siteOf(t.url)) { t.url = at; t.seen = null; this.emit('change'); }
  }
  /** Everything that does something goes through here, so that what the page answers in boxes is dealt with and told. */
  private async act(signal: AbortSignal, fn: () => Promise<void>): Promise<string[]> {
    if (this.doing) throw new Error('The browser is busy with something else. Try again in a moment.');
    this.doing = true; this.said = []; this.opened = ''; this.asking.clear();
    try { await fn(); await this.rest(signal); await this.late(); return this.said; } finally { this.doing = false; }
  }

  goTo(u: URL, signal: AbortSignal) {
    return this.act(signal, async () => {
      if (!this.tabs.length) await this.join((await this.line!.ask('Target.createTarget', { url: 'about:blank' })).targetId);
      const r = await this.send('Page.navigate', { url: u.href }, 30_000);
      if (r.errorText && r.errorText !== 'net::ERR_ABORTED') throw new Error(/CERT/.test(r.errorText) ? 'The browser says that this site is not safe (its certificate is wrong), so it was not opened.' : `The page could not be opened (${r.errorText.replace('net::', '')}).`);
      this.tab.url = (await this.line!.ask('Target.getTargetInfo', { targetId: this.tab.target })).targetInfo.url;
    });
  }
  back(signal: AbortSignal) {
    return this.act(signal, async () => { const h = await this.send('Page.getNavigationHistory'), e = h.entries[h.currentIndex - 1]; if (!e || !siteOf(e.url)) throw new Error('There is no page to go back to.'); await this.send('Page.navigateToHistoryEntry', { entryId: e.id }); });
  }
  closeTab(signal: AbortSignal) {
    return this.act(signal, async () => { if (this.tabs.length < 2) throw new Error('This is the only tab.'); const t = this.tabs.at(-1)!; await this.line!.ask('Target.closeTarget', { targetId: t.target }); this.tabs = this.tabs.filter(x => x !== t); });
  }
  async read(): Promise<Seen> { const t = this.tab, s: Seen = await this.eyes('read()'); t.seen = s; return s; }
  /** The address as the page itself has it, for telling whether what was just read or seen is still the same site. */
  where(): Promise<string> { return this.eyes('where()'); }
  /** A tab of its own for work the owner does not watch, so that what they left open stays as it is. Its name, for shut(). */
  async aside(): Promise<string> { const { targetId } = await this.line!.ask('Target.createTarget', { url: 'about:blank', background: true }); await this.join(targetId); return targetId; }
  /** The tab the work goes on in now. */
  get front() { return this.tabs.at(-1)?.target ?? ''; }
  async shut(target: string) { if (this.tabs.length > 1 && this.tabs.some(t => t.target === target)) { this.tabs = this.tabs.filter(t => t.target !== target); await this.line?.ask('Target.closeTarget', { targetId: target }).catch(() => { /* closed already */ }); this.emit('change'); } }
  async picture(): Promise<string> { return (await this.send('Page.captureScreenshot', { format: 'jpeg', quality: 70 }, 20_000)).data; }

  /** Where a thing is now. `same` is what the owner's yes was about: when the page made something else of it meanwhile, nothing is done. */
  private async place(n: number, same: Thing | undefined) {
    const p = Number.isInteger(n) && same ? await this.eyes(`find(${n})`, false) : null; if (!p) throw new Error(LOOK_AGAIN);
    if (JSON.stringify(p.thing) !== JSON.stringify(same)) { this.tab.seen = null; throw new Error(LOOK_AGAIN); }
    if (p.disabled) throw new Error('That cannot be used now: the page has switched it off.');
    if (p.w <= 1 || p.h <= 1) throw new Error('That is not visible now. Read the page again.');
    return p;
  }
  private async press(x: number, y: number) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    for (const type of ['mousePressed', 'mouseReleased']) await this.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
  }
  /** A frame around what is about to be used, so that the owner can follow it in the window. */
  private async point(p: any) {
    try { await this.send('Overlay.enable'); await this.send('Overlay.highlightRect', { x: Math.round(p.x - p.w / 2), y: Math.round(p.y - p.h / 2), width: Math.round(p.w), height: Math.round(p.h), color: { r: 90, g: 160, b: 255, a: 0.25 }, outlineColor: { r: 60, g: 130, b: 255, a: 1 } }); await sleep(350); await this.send('Overlay.hideHighlight'); } catch { /* only for the eye */ }
  }
  click(n: number, same: Thing | undefined, signal: AbortSignal) {
    return this.act(signal, async () => {
      let p = await this.place(n, same); if (p.thing.file) throw new Error('Only the owner chooses files to upload, in the browser window.');
      if (p.hidden) throw new Error(`Something lies over it: "${p.hidden}". Deal with that first.`);
      await this.point(p); p = await this.place(n, same); if (p.hidden) throw new Error(LOOK_AGAIN);
      if (signal.aborted) throw new Error('Stopped.');
      await this.press(p.x, p.y);
    });
  }
  type(n: number, text: string, enter: boolean, same: Thing | undefined, signal: AbortSignal) {
    return this.act(signal, async () => {
      const p = await this.place(n, same);
      if (p.thing.secret) throw new Error('Passwords, codes and card numbers are typed by the owner only. Ask the owner to fill this in, in the browser window, and to say when it is done.');
      if (p.thing.role === 'choice') { const r = await this.eyes(`set(${n}, ${JSON.stringify(text)})`, false); if (r !== 'ok') throw new Error(r === 'none' ? 'There is no such choice in that list.' : LOOK_AGAIN); return; }
      if (p.thing.role !== 'field') throw new Error('Nothing can be typed there. It is not a field.');
      if (!p.multi && /[\r\n]/.test(text)) throw new Error('That field takes one line only.');
      await this.point(p);
      if (['date', 'time', 'month', 'week', 'datetime-local'].includes(await this.eyes(`typed(${n})`, false))) await this.eyes(`set(${n}, ${JSON.stringify(text)})`, false);
      else {
        if (!await this.eyes(`pick(${n})`, false)) throw new Error('That field could not be used. Read the page again.');
        if (text) await this.send('Input.insertText', { text }); else for (const type of ['keyDown', 'keyUp']) await this.send('Input.dispatchKeyEvent', { type, key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
      }
      if (!enter) return;
      if (signal.aborted) throw new Error('Stopped.');
      await this.place(n, same);
      await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }); await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    });
  }
  key(name: string, signal: AbortSignal) {
    return this.act(signal, async () => { const k = KEYS[name]; if (!k) throw new Error(`Only these keys can be pressed: ${Object.keys(KEYS).join(', ')}. For Enter, use "type" with enter.`); for (const type of ['rawKeyDown', 'keyUp']) await this.send('Input.dispatchKeyEvent', { type, key: k[0], code: k[0], windowsVirtualKeyCode: k[1] }); });
  }
  async scroll(screens: number, signal: AbortSignal) { let moved = false; const said = await this.act(signal, async () => { moved = await this.eyes(`scroll(${screens})`); }); return moved ? said : [...said, 'The page did not move any further.']; }
}
