// Earlier conversations: how Try it and the Workspace have theirs kept by the core (src/core/talks.ts), and the box with the list, which
// Home uses too. Nothing is kept here: what the owner does not want kept is never written, and the core decides that.
import { h, swap, api, act, toast, modal, when, plural } from './util.js';
import { icon } from './icons.js';

document.head.append(h('link', { rel: 'stylesheet', href: 'talks.css' }));

const q = (v) => encodeURIComponent(v);
const PIECE = 600_000; // letters in one request: a longer conversation goes in pieces
const newId = () => [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, '0')).join('');
let told = false;

const wider = (a, b) => (a === 'given' || b === 'given' ? 'given' : a || b || '');
/** How words of strangers came into these turns: 'given' (a file or picture), 'read' (by a tool) or ''. A turn says it in its own `outside`. */
export const outsideOf = (turns) => turns.reduce((now, t) => wider(now, t.outside), '');

/**
 * Has one conversation at a time kept. o: { place, turns(): what is on the screen, rows(turn): [{ role, text, ... }] as the core takes them,
 * begun(turn): was it really asked, gone(): it was deleted, so it goes from the screen }. A conversation is known by its first turn, so one that is brought back is the same one again.
 */
export function keeper(o) {
  const ids = new WeakMap(); // the first turn -> the number of its conversation
  const sent = new Map(); // number -> what the core has, a line for each turn
  const never = new WeakSet(); // said while nothing was to be kept
  let open = '';
  let timer = 0;
  let busy = false;
  let again = false;

  /** had: how many turns the core should have. It says no when another window wrote too. */
  async function write(id, rows, from, had, outside) {
    let at = from;
    let there = had;
    do {
      let to = at;
      for (let size = 0; to < rows.length && (to === at || size + rows[to].length < PIECE); to++) size += rows[to].length;
      const out = await api(`/api/talks/${id}`, {
        method: 'PUT',
        body: { place: o.place, from: at, had: there, outside, turns: rows.slice(at, to).map((r) => JSON.parse(r)) },
        noPin: true,
      });
      if (!out.kept) return false;
      at = there = to;
      sent.set(id, rows.slice(0, to));
    } while (at < rows.length);
    return true;
  }
  async function run() {
    const turns = o.turns();
    if (!turns.length) {
      if (open) await api('/api/talks/now', { method: 'POST', body: { place: o.place, id: '' }, noPin: true });
      open = '';
      return;
    }
    const mine = turns.filter((t) => !never.has(t));
    if (!mine.some((t) => o.begun(t))) return;
    const rows = mine.flatMap((t) => o.rows(t).map((r) => JSON.stringify(r)));
    let id = ids.get(turns[0]);
    if (!id) ids.set(turns[0], (id = newId()));
    const had = sent.get(id) || [];
    const outside = outsideOf(mine);
    let from = 0;
    while (from < rows.length && rows[from] === had[from]) from++;
    if (from === rows.length && from === had.length && open === id) return;
    let kept;
    try {
      kept = await write(id, rows, from, had.length, outside);
    } catch (e) {
      if (e.status === 410) {
        // It was deleted, and this window did not hear of it. What is being answered this moment stays, as a new one.
        ids.delete(turns[0]);
        open = '';
        o.gone?.();
        return;
      }
      if (e.status !== 409) throw e;
      // Another window wrote to it too: what stands here becomes a conversation of its own, and nothing of the other is lost.
      ids.set(turns[0], (id = newId()));
      kept = await write(id, rows, 0, 0, outside);
    }
    if (kept) {
      open = id;
    } else {
      let n = 0;
      for (const t of mine) if ((n += o.rows(t).length) > had.length) never.add(t);
    }
  }
  async function go() {
    timer = 0;
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    try {
      await run();
    } catch (e) {
      if (e.status && !told) {
        told = true;
        toast('Atlas could not keep this conversation on your disk.', true);
      }
    }
    busy = false;
    if (again) {
      again = false;
      me.save();
    }
  }
  const me = {
    /** Something changed on the screen. */
    save() {
      if (!timer) timer = setTimeout(go, 100);
    },
    /** This conversation came from the core: turns are what it became on the screen. */
    opened(id, turns) {
      if (!turns.length) return;
      ids.set(turns[0], id);
      sent.set(
        id,
        turns.flatMap((t) => o.rows(t).map((r) => JSON.stringify(r))),
      );
      open = id;
    },
    /** The same conversation begins with another turn now: its first question was asked anew. */
    renew(was, now) {
      const id = ids.get(was);
      if (id) ids.set(now, id);
    },
    id: () => ids.get(o.turns()[0]) || '',
  };
  return me;
}

/** The button for the head of a screen. */
export const earlierButton = (key, onclick) =>
  h(
    'button',
    { type: 'button', class: 'btn small', 'data-key': key, 'aria-haspopup': 'dialog', onclick },
    icon('history', 16),
    h('span', { text: 'Earlier conversations' }),
  );

/**
 * The list of a place. open(id): goes on with one, and throws the reason when it cannot. current(): the one on the screen.
 * A name is changed in its place, and a deleted one leaves a line with Undo, because a message at the bottom of the window cannot be pressed from here.
 */
export function openTalks({ place, current, open }) {
  let asked = 0;
  return modal(
    (done) => {
      const box = h(
        'div',
        { class: 'talks-list', role: 'region', 'aria-label': 'Earlier conversations', 'aria-live': 'polite', tabindex: -1 },
        h('p', { class: 'working', text: 'One moment...' }),
      );
      const find = h('input', {
        type: 'search',
        id: 'talks-find',
        'data-key': 'talks-find',
        placeholder: 'Search names and words',
        'aria-label': 'Search names and words',
        maxlength: 200,
        autocomplete: 'off',
      });
      const bad = h('p', { class: 'note bad', role: 'alert', hidden: true });
      const say = (e) => {
        bad.hidden = !!e.cancelled;
        bad.textContent = e.message;
      };
      const row = (t) => {
        const li = h('li', {});
        const plain = (focus) => {
          const now = t.id === current();
          const go = h(
            'button',
            { type: 'button', class: 'talks-go', 'data-key': 'talk-' + t.id, 'aria-current': now ? 'true' : null },
            h('span', { class: 'talks-name', translate: 'no', text: t.name }),
            t.hit ? h('span', { class: 'talks-hit', translate: 'no', text: t.hit }) : null,
            h(
              'span',
              { class: 'talks-when' },
              h('span', { text: when(t.at) }),
              h('span', { text: plural(t.questions, 'question') }),
              now ? h('span', { class: 'talks-now', text: 'Open now' }) : null,
            ),
          );
          go.addEventListener('click', async () => {
            if (now) return void done(true);
            go.disabled = true;
            try {
              await open(t.id);
              done(true);
              // It also takes the place of a message with an Undo that belongs to the conversation from before.
              toast('This conversation is open again. Go on where you left off.');
            } catch (e) {
              go.disabled = false;
              say(e);
            }
          });
          const name = h(
            'button',
            {
              type: 'button',
              class: 'voice-read talks-act',
              title: 'Rename',
              'aria-label': `Rename ${t.name}`,
              'data-key': 'talk-name-' + t.id,
              onclick: rename,
            },
            icon('pencil', 16),
          );
          const gone = h(
            'button',
            {
              type: 'button',
              class: 'voice-read talks-act',
              title: 'Delete',
              'aria-label': `Delete ${t.name}`,
              'data-key': 'talk-off-' + t.id,
              onclick: remove,
            },
            icon('remove', 16),
          );
          swap(li, go, name, gone);
          if (focus) (focus === 'name' ? name : go).focus();
        };
        function rename() {
          const input = h('input', {
            type: 'text',
            maxlength: 80,
            'aria-label': 'Name of this conversation',
            'data-key': 'talk-new-name',
            value: t.name,
          });
          const form = h(
            'form',
            { class: 'talks-rename' },
            input,
            h('button', { type: 'submit', class: 'btn small primary', text: 'Save' }),
            h('button', { type: 'button', class: 'btn small', text: 'Cancel', onclick: () => plain('name') }),
          );
          input.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            e.stopPropagation();
            plain('name');
          });
          form.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!input.value.trim()) return void input.focus();
            try {
              t.name = (
                await api(`/api/talks/${t.id}`, { method: 'PATCH', body: { name: input.value }, pinFor: 'rename this conversation' })
              ).name;
              bad.hidden = true;
              plain('name');
            } catch (x) {
              say(x);
            }
          });
          swap(li, form);
          input.focus();
          input.select();
        }
        async function remove() {
          const was = t.id === current();
          try {
            await api(`/api/talks/${t.id}`, { method: 'DELETE', pinFor: 'delete this conversation' });
          } catch (e) {
            return say(e);
          }
          bad.hidden = true;
          const back = h('button', { type: 'button', class: 'btn small', text: 'Undo', 'data-key': 'talk-undo-' + t.id });
          back.addEventListener('click', async () => {
            back.disabled = true;
            try {
              await api(`/api/talks/${t.id}/undo`, { method: 'POST' });
              plain('go');
              if (was) {
                await open(t.id);
                plain('go');
              }
            } catch (e) {
              back.disabled = false;
              say(e);
            }
          });
          swap(li, h('div', { class: 'talks-gone' }, h('span', {}, 'Deleted: ', h('span', { translate: 'no', text: t.name })), back));
          back.focus();
        }
        plain();
        return li;
      };
      async function load() {
        const mine = ++asked;
        const words = find.value.trim();
        try {
          const v = await api(`/api/talks?place=${q(place)}&find=${q(words)}`, { noPin: true });
          if (mine !== asked) return;
          find.hidden = !words && v.list.length < 2;
          swap(
            box,
            v.keep
              ? null
              : h(
                  'p',
                  { class: 'note' },
                  icon('info', 18),
                  h(
                    'span',
                    {},
                    'New conversations are not kept. ',
                    h('a', { href: '#/settings/cleanup', 'data-key': 'talks-settings', text: 'Change this in Settings' }),
                  ),
                ),
            v.list.length
              ? h('ul', {}, v.list.map(row))
              : h('p', {
                  class: 'empty',
                  text: words
                    ? 'No conversation with these words.'
                    : !v.keep
                      ? 'Nothing is kept here.'
                      : 'Nothing here yet. What you ask is kept here, on this PC, so you can go on with it later.',
                }),
            v.unread
              ? h('p', { class: 'hint', text: `${plural(v.unread, 'conversation')} could not be read. Nothing was deleted.` })
              : null,
          );
        } catch (e) {
          if (mine === asked) swap(box, h('p', { class: 'note bad', text: e.message }));
        }
      }
      let wait = 0;
      find.addEventListener('input', () => {
        clearTimeout(wait);
        wait = setTimeout(load, 200);
      });
      void load();
      return h('div', { class: 'talks-box' }, h('h2', { id: 'dialog-title', text: 'Earlier conversations' }), find, bad, box);
    },
    { calm: true, keeps: true },
  );
}

/** What happens when conversations were deleted, here or under Clean up: f(ids) with their numbers, or 'all'. */
export const whenGone = (live, f) => live.on('talks', (e) => f((id) => e.gone === 'all' || e.gone.includes(id)));

/** The choice whether conversations are kept, for Settings. show(choiceRow, choiceSwitch, view, again) */
export async function setKeep(on, btn, again) {
  await act(btn, async () => {
    const out = await api('/api/talks/keep', {
      method: 'POST',
      body: { on },
      pinFor: on ? 'keep your conversations' : 'stop keeping your conversations',
    });
    toast(on ? 'Saved: your conversations are kept on this PC.' : 'Saved: new conversations are not kept.');
    await again();
    if (!on && out.count) await deleteAll(out.count, again, true);
  });
}
/** Asks, and deletes every conversation. after: they have just been turned off. */
export async function deleteAll(count, again, after = false) {
  const yes = await modal(
    (done) => [
      h('h2', { id: 'dialog-title', text: after ? 'Delete the earlier ones too?' : 'Delete all conversations?' }),
      h('p', {
        text: `${plural(count, 'conversation')} from Try it, Home and the Workspace will be deleted from this PC. This cannot be undone.`,
      }),
      h(
        'div',
        { class: 'row end' },
        h('button', { type: 'button', class: 'btn', text: after ? 'Keep them' : 'Cancel', onclick: () => done(false) }),
        h('button', {
          type: 'button',
          class: 'btn danger',
          'data-key': 'talks-delete-all',
          text: 'Delete them',
          onclick: () => done(true),
        }),
      ),
    ],
    {},
  );
  if (!yes) return;
  const out = await api('/api/talks/delete-all', { method: 'POST', pinFor: 'delete all conversations' });
  toast(`Deleted ${plural(out.deleted, 'conversation')}.`);
  await again();
}
