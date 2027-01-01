// The home assistant wizard as a live conversation: Atlas asks the question that is showing, listens, says what it understood and goes on,
// and the screen follows. Who has the word, the microphone and the voice are those of Home (home-live.js). What was said is read by the core
// on this PC (parts/home-setup-say.ts), and nothing of the sound is kept.
import { api } from './util.js';
import { liveTalk } from './home-live.js';

/**
 * view(): what GET /api/home-setup gave last. set(view, words): the conversation has moved on; words: what Atlas said about it.
 * Gives back the button that begins, the panel, and says(question) for when somebody pressed an answer on the screen: Atlas then asks that one. Call it once.
 */
export function talk({ view, set }, live) {
  // asked: where the conversation is. When the screen is somewhere else, somebody pressed something there.
  let asked = '', sending = 0, clock = 0;
  const at = () => view()?.at ?? '', here = () => location.hash.startsWith('#/home/setup');
  const it = liveTalk({
    key: 'setup', leads: true, here, asks: () => false, goes: () => null, keep: () => {}, cover: on => { clearInterval(clock); if (on) { asked = ''; clock = setInterval(follow, 400); } },
    async say(text) {
      sending++;
      try {
        const r = await api('/api/home-setup/say', { method: 'POST', body: { text, live: true, ...(text && asked ? { at: asked } : {}) } });
        asked = r.view.at; set(r.view, text && r.understood ? r.reply : ''); return r;
      } finally { sending--; }
    },
  }, live);
  /** A press on the screen counts like an answer that was said. */
  function follow() {
    if (!it.on() || sending || !asked || at() === asked) return;
    if (at()) { asked = at(); it.again(); } else it.moved();
  }
  return { button: it.button, panel: it.panel, says: follow };
}
