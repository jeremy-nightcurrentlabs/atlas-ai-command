const nap = (ms, signal) => new Promise((yes, no) => {
  if (signal?.aborted) { no(signal.reason); return; }
  const stop = () => { clearTimeout(t); no(signal.reason); }, t = setTimeout(() => { signal?.removeEventListener('abort', stop); yes(); }, ms);
  signal?.addEventListener('abort', stop, { once: true });
});
export async function retry(work, { tries = 3, wait = 100, most = Infinity, again, signal, sleep = nap } = {}) {
  if (signal?.aborted) throw signal.reason;
  for (let attempt = 1; ; attempt++) {
    try { return await work({ attempt, signal }); } catch (e) {
      if (signal?.aborted) throw signal.reason;
      if (attempt >= tries || (again && !again(e, attempt))) throw e;
      try { await sleep(typeof e?.retryAfter === 'number' ? e.retryAfter : Math.min(most, wait * 2 ** (attempt - 1)), signal); } catch (x) { throw signal?.aborted ? signal.reason : x; }
      if (signal?.aborted) throw signal.reason;
    }
  }
}
