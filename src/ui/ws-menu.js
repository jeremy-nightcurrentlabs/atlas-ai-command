// A small menu at the mouse or at the element that has the keyboard, such as the one of a tab of the Workspace.
import {h} from './util.js';

let shut = null;

/** items: { text, keys?, run, off? }, or '-' for a line between them. What is not there (false) is left out. at: a contextmenu event. Shift+F10 and the menu key send one as well, without a place of the mouse. */
export function openMenu(at, items, name) {
  at.preventDefault(); // Then the app does not bring its own
  shut?.();
  const back = document.activeElement;
  const box = h('div', {class: 'ws-menu', role: 'menu', 'aria-label': name, tabindex: -1, popover: 'manual'});
  const close = focus => {
    if (!box.isConnected) {
      return;
    }

    shut = null;
    box.remove();
    document.removeEventListener('pointerdown', away, true);
    window.removeEventListener('blur', close);
    window.removeEventListener('resize', close);
    window.removeEventListener('hashchange', close);
    if (focus === true && back?.isConnected) {
      back.focus({preventScroll: true});
    }
  };

  const away = e => {
    if (!box.contains(e.target)) {
      close();
    }
  };

  for (const i of items.filter(Boolean)) {
    if (i === '-') {
      if (box.lastChild && box.lastChild.nodeName !== 'HR') {
        box.append(h('hr'));
      }

      continue;
    }

    box.append(h('button', {
      type: 'button', role: 'menuitem', tabindex: -1, disabled: i.off, onclick() {
        close(true);
        i.run();
      },
    }, h('span', {text: i.text}), i.keys ? h('kbd', {text: i.keys}) : null));
  }

  const all = [...box.querySelectorAll('button:not(:disabled)')];
  box.addEventListener('contextmenu', e => e.preventDefault());
  box.addEventListener('keydown', e => {
    const on = all.indexOf(document.activeElement);
    const to = {ArrowDown: on + 1, ArrowUp: on < 0 ? -1 : on - 1, Home: 0, End: -1}[e.key];
    if (to !== undefined) {
      e.preventDefault();
      all.at(to % all.length)?.focus();
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      close(true);
    }

    e.stopPropagation();
  });
  document.body.append(box);
  box.showPopover?.();
  // By keyboard: under what has it.
  const mouse = at.clientX > 0 || at.clientY > 0;
  const byKeys = at.button !== 2 || !mouse;
  const r = at.currentTarget?.getBoundingClientRect?.() ?? {left: 8, bottom: 8};
  const x = byKeys ? r.left : at.clientX;
  const y = byKeys ? r.bottom : at.clientY;
  const own = box.getBoundingClientRect();
  const k = own.width / box.offsetWidth || 1; // The size that the person chose for the whole screen
  box.style.left = `${Math.max(4, Math.min(x, window.innerWidth - own.width - 4)) / k}px`;
  box.style.top = `${Math.max(4, Math.min(y, window.innerHeight - own.height - 4)) / k}px`;
  (byKeys ? all[0] : box)?.focus({preventScroll: true});
  shut = close;
  document.addEventListener('pointerdown', away, true);
  window.addEventListener('blur', close);
  window.addEventListener('resize', close);
  window.addEventListener('hashchange', close);
}
