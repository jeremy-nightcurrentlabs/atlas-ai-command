// Pictures in a request to "Ask Atlas": a pasted screenshot, a dropped or chosen file, or the picture that is open in the workspace.
//
// Each one is drawn anew, smaller, before it is kept: a model reads about 1,500 points on the longest side at most, and drawing
// leaves behind whatever else the file said (where and when a photo was taken, the camera, the program). They are held by this
// window only, never saved, and go to the core with the request. The core checks them again (src/core/shown.ts).
import { h, toast, confirmBox } from './util.js';
import { icon } from './icons.js';

const label = (ico, text, size = 15) => [icon(ico, size), h('span', { text })];

const MOST = 4, LONGEST = 1500, MOST_LETTERS = 1_800_000;      // letters of a data: address: under what the core takes
const KINDS = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

/** Can this brain look at a picture? The same rule as the core's: a model on this PC with its picture-reading file. */
export const sees = b => !!b && !b.pool && ((b.kind === 'builtin-text' && !!b.config?.mmprojPath && b.caps?.sees !== false) || (b.kind === 'online' && b.config?.knows?.sees === true));
/** Atlas itself never chooses a model on the internet. */
const atHome = b => b.caps?.text && !b.online && sees(b);

/** The picture, drawn anew as a JPEG with its longest side at most LONGEST. Gives a data: address, or throws a plain sentence. */
export async function drawn(blob) {
  let pic;
  try { pic = await createImageBitmap(blob); } catch { throw new Error('That file could not be read as a picture. PNG, JPEG, WebP and GIF pictures work.'); }
  try {
    for (const [longest, quality] of [[LONGEST, 0.86], [LONGEST, 0.7], [1100, 0.7]]) {
      const by = Math.min(1, longest / Math.max(pic.width, pic.height)), w = Math.max(1, Math.round(pic.width * by)), ht = Math.max(1, Math.round(pic.height * by));
      const c = Object.assign(document.createElement('canvas'), { width: w, height: ht }), g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, ht);       // see-through parts become white, as on paper
      g.drawImage(pic, 0, 0, w, ht);
      const url = c.toDataURL('image/jpeg', quality);
      if (url.length <= MOST_LETTERS) return { url, w, h: ht };
    }
    throw new Error('That picture is too big even when made smaller. Try a simpler one.');
  } finally { pic.close?.(); }
}

/** Small previews of pictures that were sent, for under a question. */
export function thumbs(shots) {
  return shots?.length ? h('div', { class: 'ask-pics sent' }, shots.map((url, i) => h('img', { class: 'ask-pic', src: url, alt: `Picture ${i + 1} you sent` }))) : null;
}

/** Pictures on an object without their letters ending up in every comparison of that object as text. */
export const withShots = (o, shots) => (shots.length ? Object.defineProperty(o, 'shots', { value: shots, enumerable: false }) : o);

/** What stands at the Ask Atlas box. redraw: called when the pictures change. */
export function askPictures(redraw) {
  let list = [], busy = 0;
  const add = async (blobs, from = '') => {
    for (const b of blobs) {
      if (list.length + busy >= MOST) { toast(`At most ${MOST} pictures go with one request.`, true); break; }
      if (b.type && !KINDS.includes(b.type)) { toast('Only PNG, JPEG, WebP and GIF pictures can be sent.', true); continue; }
      busy++;
      try { list.push({ ...(await drawn(b)), name: from || b.name || 'Pasted picture' }); } catch (e) { toast(e.message, true); } finally { busy--; }
    }
    redraw();
  };
  const pictureFiles = files => [...(files || [])].filter(f => f.kind !== 'string').map(f => (f.getAsFile ? f.getAsFile() : f)).filter(f => f && /^image\//.test(f.type));
  const me = {
    add,
    get count() { return list.length; },
    /** The pictures, taken off the box: they go with the request now. */
    take() { const out = list.map(p => p.url); list = []; return out; },
    /** Put back after a request that was not taken. */
    put(urls) { list = [...urls.map(url => ({ url, name: 'Picture' })), ...list].slice(0, MOST); redraw(); },
    /** The previews, each with a button to take it off. */
    strip() {
      return list.length ? h('div', { class: 'ask-pics', role: 'group', 'aria-label': 'Pictures that go with your request' }, list.map((p, i) => h('div', { class: 'ask-pic-box' },
        h('img', { class: 'ask-pic', src: p.url, alt: `${p.name}, picture ${i + 1} of ${list.length}` }),
        h('button', { type: 'button', class: 'ask-pic-off', 'data-key': `ask-pic-off-${i}`, title: 'Take this picture off', 'aria-label': `Take picture ${i + 1} off`, onclick: () => { list = list.filter(x => x !== p); redraw(); } }, icon('cross', 13))))) : null;
    },
    /** The buttons: choose a file, and use the picture that is open in the workspace. open: { name, raw } or null. */
    buttons(open) {
      const file = h('input', { type: 'file', accept: KINDS.join(','), multiple: true, hidden: true, 'aria-hidden': 'true', tabindex: -1, onchange: e => { add([...e.target.files]); e.target.value = ''; } });
      return h('div', { class: 'ask-pic-add' }, file,
        h('button', { type: 'button', class: 'btn small', 'data-key': 'ask-pic-choose', title: 'Show Atlas a picture: a screenshot, a photo or a sketch. You can also paste one with Ctrl+V or drop it here.', onclick: () => file.click() }, label('picture', 'Add a picture', 15)),
        open ? h('button', { type: 'button', class: 'btn small', 'data-key': 'ask-pic-open', title: `Show Atlas the picture ${open.name}, which is open on the left`, onclick: async e => {
          e.currentTarget.disabled = true;
          try { const r = await fetch(open.raw, { credentials: 'same-origin' }); if (!r.ok) throw new Error('The open picture could not be read.'); await add([await r.blob()], open.name); } catch (err) { toast(err.message, true); redraw(); }
        } }, label('plus', 'Add the open picture', 15)) : null);
    },
    /** Pasting into the box and dropping on the form. Pasted or dropped text goes where it always went. */
    bind(form, box) {
      box.addEventListener('paste', e => { const got = pictureFiles(e.clipboardData?.items); if (got.length) { e.preventDefault(); add(got); } });
      if (form.dataset.pics) return;
      form.dataset.pics = '1';
      const has = e => [...(e.dataTransfer?.types || [])].includes('Files');
      form.addEventListener('dragover', e => { if (has(e)) { e.preventDefault(); form.classList.add('pic-over'); } });
      form.addEventListener('dragleave', () => form.classList.remove('pic-over'));
      form.addEventListener('drop', e => {
        form.classList.remove('pic-over');
        if (!has(e)) return;
        e.preventDefault();
        const got = pictureFiles(e.dataTransfer.files);
        if (got.length) add(got); else toast('Only pictures can be dropped here: PNG, JPEG, WebP or GIF.', true);
      });
    },
    /**
     * Said at the box as soon as there is a picture: who will look at it, or that the chosen model cannot, with what helps.
     * brains: every brain; chosen: the id in "Answered by"; auto: the id that means Atlas chooses; pick: choose another brain.
     */
    word(brains, chosen, auto, pick) {
      if (!list.length) return null;
      const eyes = brains.filter(b => b.caps?.text && sees(b)).sort((a, b) => Number(!!a.online) - Number(!!b.online)), now = brains.find(b => b.id === chosen);
      const line = (kind, text, ...more) => h('p', { class: `ask-pic-word${kind ? ' ' + kind : ''}`, role: 'status' }, icon(kind ? 'warn' : 'eye', 15), h('span', { class: 'grow', text }), more);
      const off = h('button', { type: 'button', class: 'btn small', 'data-key': 'ask-pic-none', onclick: () => { list = []; redraw(); } }, 'Take the pictures off');
      if (!eyes.length) return line('warn', 'None of your models can see pictures, so only your words would be sent. A model can see when it has a picture-reading file, which you can add on the Brains screen.', off);
      if (chosen === auto && !eyes[0].online) return line('', `Atlas will use ${eyes[0].name}, because it can see pictures. They stay on this PC.`);
      if (sees(now) && now.online) return line('', `${now.name} can see pictures. They are sent to ${now.company || 'the internet'} with your words.`);
      if (sees(now)) return line('', `${now.name} can see pictures. They stay on this PC.`);
      return line('warn', chosen === auto ? 'No model on this PC can see pictures.' : `${now?.name || 'This model'} cannot see pictures.`,
        h('button', { type: 'button', class: 'btn small primary', 'data-key': 'ask-pic-switch', onclick: () => pick(eyes[0].id) }, `Use ${eyes[0].name}`), off);
    },
    /** Asked right before sending. True: go on (the pictures may have been taken off). False: the person wants to change something first. */
    async ready(brains, chosen, auto) {
      if (busy) { toast('One moment: a picture is still being made ready.'); return false; }
      if (!list.length || (chosen === auto ? brains.some(atHome) : sees(brains.find(b => b.id === chosen)))) return true;
      const name = chosen === auto ? 'None of your models' : brains.find(b => b.id === chosen)?.name || 'This model';
      if (!(await confirmBox('Send only your words?', [`${name} cannot see pictures, so ${list.length > 1 ? 'the pictures would' : 'the picture would'} not be looked at.`, 'You can send your words alone, or go back and choose a model that can see.'], 'Send only the words', false))) return false;
      list = []; redraw();
      return true;
    },
  };
  return me;
}
