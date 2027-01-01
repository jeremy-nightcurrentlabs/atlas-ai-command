// The features of the Workspace that are easy to miss: what the tips and the list of features say about each (tips.js).
// o: what is going on in the Workspace and what can be opened there. workspace.js gives it, so nothing here knows how it is drawn.
import { addTip } from './tips.js';

const LOOK_ONLY = 'Atlas may only read here. To let it build here, press Permissions at the top.';
const LONG_ASK = 160, LONG_ANSWER = 2500;

/** What the conversation says about the moment. turns: as workspace.js keeps them. */
export function moment(turns) {
  const done = turns.filter(t => t.done && !t.error), last = done.at(-1);
  return {
    asked: done.length,
    changed: !!last?.files?.length && !last.undone,
    longAsk: !!last && !last.kind && (last.question ?? '').length >= LONG_ASK,
    longAnswer: (last?.text ?? '').length >= LONG_ANSWER,
  };
}

export function workspaceFeatures(o, tell = addTip) {
  const at = () => moment(o.turns()), noFolder = () => (o.open() ? '' : 'Open a folder first.');
  const mayChange = () => noFolder() || (o.write() ? '' : LOOK_ONLY);
  const add = f => tell('workspace', { cannot: noFolder, ...f });

  add({ id: 'ws-backup', icon: 'models', title: 'A second model that repairs mistakes', text: 'A fast model does the work, and a stronger one on this PC looks at it and repairs what is wrong.', button: 'Choose the two',
    on: () => o.looks().backup, cannot: mayChange, fits: () => at().changed && o.looks().own > 1, run: o.pair });
  add({ id: 'ws-second', icon: 'eye', title: 'Second opinion', text: 'A stronger model, for example one on the internet, looks at finished work once more. You see first what would be sent.', button: 'Set it up',
    on: () => o.looks().second, cannot: mayChange, fits: () => at().changed && o.looks().online && !o.looks().backup, run: o.second });
  add({ id: 'ws-check', icon: 'check', title: 'A second look at changed code', text: 'Atlas checks the code it changed before it says it is finished. It takes a little longer.', button: 'Turn it on',
    on: o.checks, cannot: mayChange, run: o.check });      // on from the start: whoever turned it off gets no tip about it
  add({ id: 'ws-plan', icon: 'wand', title: 'See a plan before Atlas begins', text: 'For bigger work, Atlas first shows its plan. You change it or say yes, and then it builds.', button: 'Try it',
    cannot: () => mayChange() || (o.plans() ? '' : 'Wait until Atlas has finished.'), fits: () => at().longAsk, run: o.plan });
  add({ id: 'ws-live', icon: 'mic', title: 'Talk instead of typing', text: 'Say what you want, and Atlas answers aloud while it works.', button: 'Start talking',
    cannot: () => noFolder() || (o.hears() ? '' : 'This needs a microphone, in the Atlas window.'), fits: () => at().asked >= 3, run: o.talk });
  add({ id: 'ws-point', icon: 'window', title: 'Point at what should change', text: 'Click a part of your page in the preview, and say what should be different there.', button: 'Show me',
    cannot: () => mayChange() || (o.page() ? '' : 'Open a page of your project first, such as index.html.'), fits: () => o.pageOpen(), run: o.point });
  add({ id: 'ws-notes', icon: 'pencil', title: 'Tell Atlas the rules once', text: 'Write down what always counts in this project. Atlas reads it before every task.', button: 'Write notes',
    on: o.notes, cannot: mayChange, fits: () => at().asked >= 4, run: o.openNotes });
  add({ id: 'ws-wide', icon: 'display', title: 'More room for long answers', text: 'Ask Atlas takes the place of the open file, and one press brings the file back.', button: 'Make wider',
    on: o.wide, fits: () => at().longAnswer && o.roomy(), run: o.widen });

  add({ id: 'ws-team', more: true, icon: 'people', title: 'Which model does what', text: 'Give planning, building and checking each to a model of its own.', button: 'Choose', cannot: mayChange, run: o.team });
  add({ id: 'ws-free', more: true, icon: 'unlock', title: 'Let Atlas work without asking each time', text: 'It then changes files and runs commands in this folder by itself. You read first what that means.', button: 'Read and choose', on: o.free, run: o.mode });
  add({ id: 'ws-tests', more: true, icon: 'proof', title: 'Run the tests of your project', text: 'See what fails, and have Atlas repair it.', button: 'Run tests', run: o.tests });
  add({ id: 'ws-commands', more: true, icon: 'terminal', title: 'Type commands yourself', text: 'A place for commands under the open file.', button: 'Open it', run: o.terminal });
  add({ id: 'ws-find', more: true, icon: 'search', title: 'Everything from the keyboard', text: 'Press Ctrl+P to open a file, or type > there to find any action.', button: 'Show me', run: o.find });
}
