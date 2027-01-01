// The short report under a finished answer in the Workspace: how the work stands, in one line, and the rest when it is opened.
// The core makes it from what it saw itself (src/core/report.ts). Here it is only shown.
import { h, plural } from './util.js';
import { icon } from './icons.js';

const SIGN = { failed: ['cross', 'bad'], open: ['warn', 'warn'], checked: ['check', 'good'], partly: ['info', 'warn'], unchecked: ['info', 'warn'], none: ['info', ''] };
const CHANGE = { made: 'New', changed: 'Changed', deleted: 'Deleted', moved: 'Moved' };

/**
 * o: { ui: { open }, list: what was asked for line by line, finish: a button to go on with it, extra: files that changed beside those of the
 * answer, review(path): opens the changes at that file, or null when there is nothing to look at any more }
 */
export function reportCard(r, o) {
  const [sign, tone] = SIGN[r.result] || SIGN.none;
  const files = r.changed.filter(f => !f.dir).length + (r.more || 0);
  // The list of what was asked for tells its lines itself, and a single name that stands under the head is not named again.
  const shown = list => list.filter(l => !(l.list && o.list)).map(l => (l.names?.length === 1 && r.blocker?.includes(`"${l.names[0]}"`) ? { ...l, names: [] } : l));
  const lines = (title, all, list = shown(all)) =>
    list.length
      ? h(
          'div',
          { class: 'ws-rep-part' },
          h('h4', { text: title }),
          h(
            'ul',
            {},
            list.map(l =>
              h(
                'li',
                {},
                h('span', { text: l.text }),
                l.names?.length ? h('ul', { class: 'ws-rep-names', translate: 'no' }, l.names.map(n => h('li', { text: n }))) : null,
                l.command ? h('code', { class: 'ws-rep-cmd', translate: 'no', text: l.command }) : null,
              ),
            ),
          ),
        )
      : null;
  const file = f =>
    h(
      'li',
      { class: 'ws-rep-file' },
      o.review && !f.dir
        ? h('button', { type: 'button', class: 'linkish', 'data-key': `report-file:${f.path}`, translate: 'no', title: 'Look at this change', onclick: () => o.review(f.path), text: f.path })
        : h('span', { translate: 'no', text: f.path }),
      h('span', { class: 'ws-rep-how', text: CHANGE[f.change] }),
    );
  const changed =
    r.changed.length || o.extra?.length || r.commands
      ? h(
          'div',
          { class: 'ws-rep-part' },
          h('h4', { text: 'What changed' }),
          r.changed.length ? h('ul', { 'aria-label': 'Files this answer made or changed' }, r.changed.map(file)) : null,
          r.more ? h('p', { text: `And ${plural(r.more, 'more file')}.` }) : null,
          o.extra?.length ? [h('p', { text: 'These changed too while Atlas worked:' }), h('ul', { class: 'ws-rep-names', translate: 'no' }, o.extra.slice(0, 12).map(p => h('li', { text: p })))] : null,
          r.commands ? h('p', { text: 'Commands ran as well. Files they changed may not be listed here.' }) : null,
        )
      : null;
  return h(
    'section',
    { class: `ws-report ${tone}`, 'aria-label': 'How the work stands, as Atlas saw it' },
    h(
      'details',
      { open: !!o.ui.open, ontoggle: e => (o.ui.open = e.currentTarget.open) },
      h(
        'summary',
        { 'data-key': 'report-more' },
        h('span', { class: 'ws-rep-sign' }, icon(sign, 17)),
        h('span', { class: 'ws-rep-head' }, h('strong', { text: r.head }), files ? h('span', { class: 'ws-rep-count', text: `${plural(files, 'file')} changed` }) : null),
        h('span', { class: 'ws-rep-turn' }, icon('down', 15)),
      ),
      h('div', { class: 'ws-rep-all' }, o.list || null, lines('Failed', r.failed), lines('Not checked', r.unchecked), lines('Passed', r.passed), changed),
    ),
    r.blocker ? h('p', { class: 'ws-rep-why', text: r.blocker }) : null,
    r.missing ? h('div', { class: 'ws-rep-missing' }, h('p', { text: r.missing.text }), h('ul', { class: 'ws-rep-names', translate: 'no' }, r.missing.names.map(n => h('li', { text: n })))) : null,
    o.finish ? h('div', { class: 'ws-rep-go' }, o.finish) : null,
  );
}
