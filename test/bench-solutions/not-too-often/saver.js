export function saver(save, { quiet, longest = Infinity, clock = { setTimeout: (f, t) => setTimeout(f, t), clearTimeout: t => clearTimeout(t), now: Date.now } }) {
  let wants = null, timer, running = null;      // wants: { value, first, due }
  const arm = () => { clock.clearTimeout(timer); if (wants && !running) timer = clock.setTimeout(() => { if (wants && !running) go().catch(() => {}); }, Math.max(0, wants.due - clock.now())); };
  const go = () => {
    clock.clearTimeout(timer); const mine = wants; wants = null;
    let p; try { p = Promise.resolve(save(mine.value)); } catch (e) { p = Promise.reject(e); }
    running = p.then(() => { running = null; arm(); }, e => { running = null; wants ??= { value: mine.value, first: clock.now(), due: clock.now() + quiet }; arm(); throw e; });
    running.catch(() => {}); return running;
  };
  return {
    change(value) { const now = clock.now(), first = wants?.first ?? now; wants = { value, first, due: Math.min(now + quiet, first + longest) }; arm(); },
    async flush() { if (running) { try { await running; } catch { /* tried again below */ } } while (wants) { if (running) await running; else await go(); } if (running) await running; },
    cancel() { wants = null; clock.clearTimeout(timer); },
    get pending() { return !!wants || !!running; },
  };
}
