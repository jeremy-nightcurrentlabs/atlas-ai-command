// Training controls are local, owner-only and PIN protected. The optional workspace
// tool ranks JSON examples only. A model cannot start training or enable the tool.
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import type { Part, PartDeps } from '../parts.ts';
import { Coach } from '../academy/coach.ts';
import { isGoal } from '../academy/goals.ts';
import { Night } from '../academy/night.ts';
import { installRanking } from '../academy/codeforge.ts';

const key = 'academy.probeHistory.v1';
const active = new Set<() => boolean>();

function install({ core, routes, readJson, pin, fail }: PartDeps) {
  let coach: Coach | undefined;
  let live = core.store.getSetting<boolean>('academy.live', false) === true;
  const open = () => !core.jobs.closing && core.ownerSwitch.state === 'open';
  function get() {
    try {
      coach ??= new Coach(core.store.getSetting(key, []), (records) => core.store.setSetting(key, records), open, {
        dir: path.join(core.paths.root, 'academy'),
        adapters: core.store.getSetting('academy.adapters', []),
        save: (records) => core.store.setSetting('academy.adapters', records),
      });
      return coach;
    } catch {
      throw fail(503, 'The Academy lessons could not be read. Other Atlas screens still work.');
    }
  }
  const uses = installRanking(core, () => (live && open() ? get().latest() : undefined));
  const folder = path.join(core.paths.root, 'academy');
  const night = new Night(core,folder,get);
  const training = () => !!coach && ['training', 'paused'].includes(coach.view().stage);
  core.parts.academy = { busy: () => training() || night.busy(), brain: night.brain, close:()=>night.close() };
  const view = () => {
    const state = get().view();
    const summary = night.view();
    const run = summary.run;
    const details = run?.grade && run.ended
      ? core.parts.benchmarks?.nightDetails?.(run.best?.sha256 ?? run.seed, run.brainId, run.started, run.ended)
      : undefined;
    return {
      ...state, live: live && !!get().latest(), uses: uses(),
      adaptersOn: core.parts.codeforge?.on('adapters') === true,
      benchmark: core.parts.benchmarks?.progress?.(),
      night: { ...summary, details },
      adapters: state.adapters.map(row => ({
        ...row, path: path.join(folder, row.file),
        imported: core.parts.adapters.academyEntry(row.sha256),
      })),
    };
  };
  // Only accept the digest of a completed run. Never use a client-supplied filesystem path.
  routes['POST /api/academy/adapter'] = async req => {
    pin(req);
    const input = await readJson(req);
    pin(req);
    if (!input || Object.keys(input).length !== 2 || !['show','import'].includes(input.action) ||
        typeof input.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(input.sha256)) {
      throw fail(400, 'Select a saved Academy adapter.');
    }
    const row = get().view().adapters.find(r => r.sha256 === input.sha256);
    if (!row) throw fail(404, 'That run is no longer in the Academy history.');
    const file = path.join(folder, row.file);
    let bytes: Buffer;
    try {
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.size > 8 * 1024 ** 2) throw new Error('not a saved adapter');
      bytes = fs.readFileSync(file);
      if (createHash('sha256').update(bytes).digest('hex') !== row.sha256) throw new Error('changed');
    } catch { throw fail(409, 'This adapter is missing or has changed. Train the Qwen4 adapter again.'); }
    if (input.action === 'import') {
      if (!core.parts.adapters.academyEntry(row.sha256)) {
        core.parts.adapters.addAcademy(bytes, `Academy Qwen4 · ${row.mode.toUpperCase()} · ${row.sha256.slice(0,8)}`);
      }
      core.parts.benchmarks?.attachNight?.(row.sha256);
    } else if (!process.env.ATLAS_NO_OPEN) {
      const [cmd, ...args] = process.platform === 'win32' ? ['explorer.exe', '/select,', file]
        : process.platform === 'darwin' ? ['open', '-R', file] : ['xdg-open', folder];
      await new Promise<void>((resolve, reject) => {
        const browser = spawn(cmd, args, { detached:true, stdio:'ignore' });
        browser.once('error', () => reject(fail(500, 'Could not open the folder. Copy the file path instead.')));
        browser.once('spawn', () => { browser.unref(); resolve(); });
      });
    }
    return view();
  };
  const switchChanged = () => {
    if(!open() && night.busy()) night.stop(core.ownerSwitch.state==='held'?'stop':'pause');
    if (core.ownerSwitch.state === 'held') coach?.stop();
    else if (!open()) coach?.pause();
  };
  core.ownerSwitch.on('change', switchChanged);
  active.add(() => {
    if (!core.jobs.closing) return false;
    core.ownerSwitch.off('change', switchChanged);
    coach?.close();
    return true;
  });
  routes['GET /api/academy'] = view;
  routes['POST /api/academy/night']=async req=>{
    pin(req);
    const body=await readJson(req);
    pin(req);
    const action=body?.action;
    if(!['start','stop','resume','pause','finish'].includes(action) ||
       (action==='start'
         ? Object.keys(body).some(key=>!['action','hours','goal'].includes(key)) ||
           ![2,4,8,12].includes(body.hours) || ('goal' in body && !isGoal(body.goal))
         : Object.keys(body).length!==1))
      throw fail(400,'Choose a valid overnight action.');
    if(action==='start'||action==='resume'){
      if(!open()||training()||core.parts.benchmarks?.busy?.()||core.parts.realTasks?.busy())throw fail(409,'Open the owner switch and finish other Academy work first.');
      try{night.start(body.hours,action==='resume',body.goal);}catch(e){throw fail(409,(e as Error).message);}
    }else{
      const run=night.view().run;
      if(action==='finish'&&(!run?.rounds||!['training','validation','fitting','probing','tuning'].includes(run.phase)))throw fail(409,'Wait for a complete round first.');
      night.stop(action);
    }
    return view();
  };
  routes['POST /api/academy'] = async (req) => {
    pin(req);
    const data = await readJson(req);
    pin(req);
    const invalid = () => fail(400, 'Choose a Training Academy action and a supported device.');
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw invalid();
    const { action, mode = 'cpu', task = 'selector' } = data;
    const fields = action === 'start' ? ['action', 'mode', 'task'] : ['action'];
    if (
      Object.keys(data).some((k) => !fields.includes(k)) ||
      !['cpu', 'rtx', 'hybrid'].includes(mode) ||
      !['selector', 'adapter', 'all', 'compare'].includes(task)
    )
      throw invalid();
    const current = get();
    let ok = false;
    switch (action) {
      case 'enable':
      case 'disable':
        if (action === 'enable' && (!open() || !current.latest())) break;
        core.store.setSetting('academy.live', action === 'enable');
        live = action === 'enable';
        ok = true;
        break;
      case 'start':
        if(night.busy())throw fail(409,'Finish or pause overnight training first.');
        if (core.parts.benchmarks?.busy?.()) throw fail(409, 'Wait for the CodeForge comparison to finish or stop it first.');
        if (core.parts.realTasks?.busy()) throw fail(409, 'Wait for the real coding tasks to finish or stop them first.');
        ok = current.start(mode, task);
        break;
      case 'pause':
        ok = current.pause();
        break;
      case 'resume':
        ok = current.resume();
        break;
      case 'stop':
        ok = current.stop();
        break;
      default:
        throw invalid();
    }
    if (!ok) throw fail(409, 'Check the owner switch, running job and available training devices.');
    return view();
  };
}

export const part: Part = {
  name: 'academy',
  install,
  stop() {
    for (const close of active) if (close()) active.delete(close);
  },
};
