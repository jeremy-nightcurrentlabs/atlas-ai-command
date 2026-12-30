import { h, when, modal, confirmBox, toast } from './util.js';
import { goalName } from './academy-night.js';
import { diagnosticReport, evidence, webEvidence } from './evaluation.js';

const pct = n => Math.round(n * 100) + '%';
const line = (...items) => h('div', { class: 'academy-actions' }, items);
const note = text => h('p', { class: 'academy-note', text });
const button = (key, text, onclick, primary = false, disabled = false) =>
  h('button', { type: 'button', class: 'btn small' + (primary ? ' primary' : ''), 'data-key': 'lib-' + key, text, onclick, disabled });

export function help(title, text) {
  return h('button', { type: 'button', class: 'academy-help', text: '?', 'aria-label': 'Help with ' + title,
    onclick: () => modal(done => [
      h('h2', { id: 'dialog-title', text: title }), h('p', { text }),
      button('close-help', 'Got it', () => done(true), true),
    ], { calm: true }),
  });
}

// The training log rotates after eight checkpoints. Retain managed copies even
// when their training row has expired. Only the exact digest joins the two.
export function libraryRows(state) {
  const { managed, tests, night } = state;
  const best = night.run?.best?.sha256 ?? night.run?.seed;
  const files = new Map();
  for (const a of state.adapters) if (!files.has(a.sha256)) files.set(a.sha256, a);
  const rows = [];
  for (const a of managed?.adapters ?? []) {
    for (const v of a.versions) {
      const file = files.get(v.sha256);
      files.delete(v.sha256);
      rows.push({ file, hash: v.sha256, version: v, id: a.id, ref: a.id + '@' + v.version, name: a.name });
    }
  }
  for (const file of files.values()) rows.push({ file, hash: file.sha256 });
  const runs = [night.run, ...(night.previous ?? [])];
  const entries = rows.map(r => {
    const { file, version: v, hash, ref } = r;
    const selected = hash === best && !!night.run?.best;
    const seed = hash === night.run?.seed && !selected;
    const grade = hash === best ? night.run?.grade : undefined;
    const web = runs.find(run => run?.best?.sha256 === hash && run.web)?.web;
    const label = selected ? (night.run.goal ? goalName(night,night.run.goal) : 'Overnight') + ' · Best saved' : seed ? 'Overnight · Starting version'
      : file?.night ? 'Earlier checkpoint' : file ? 'Quick training · ' + file.mode.toUpperCase() : r.name + ' · v' + v.version;
    return {
      ...r, key:ref || hash, best:selected, seed, label, grade, web, at:file?.at ?? v.addedAt,
      active:(managed?.brains ?? []).filter(b => b.active && b.active.id === r.id && b.active.version === v?.version),
      logic:ref && tests?.diagnostics?.find(d => d.ref === ref),
      check:ref && tests?.history.find(t => t.ref === ref),
      qualified:v && Object.values(v.passed).some(values => values.length),
      intermediate:file?.night && !selected && !seed && !v && !grade && !web,
    };
  });
  return entries.sort((a,b) => Number(b.best) - Number(a.best) || b.at - a.at);
}

const total = (d, key) => d.rows.reduce((n, r) => n + r[key], 0);
const score = (label, text, hint) => h('div', { class: 'lib-score' },
  h('span', { text: label }), h('strong', { text }), hint && h('small', { text: hint }));
const setting = (key, title, choices, change) => h('label', { class: 'lib-field' }, title,
  h('select', { 'data-key': 'lib-' + key, onchange: e => change(e.target.value) },
    choices.map(([value,text,selected]) => h('option', { value, text, selected }))));

export function library(state, ui, draw, send) {
  const { managed, tests, night } = state;
  const rows = libraryRows(state);
  const working = tests?.busy && tests.current;
  const locked = !!working || night.busy || ['training','paused'].includes(state.stage);
  const enabled = managed?.on && tests?.enabled;
  const active = rows.filter(r => r.active.length && managed.on);
  const reveal = r => {
    ui.row = ui.row === r.key ? undefined : r.key;
    ui.model = undefined;
    ui.strength = r.active[0]?.active.strength ?? r.logic?.strength ?? (r.best ? 1 : r.check?.strength ?? 1);
    draw();
  };
  const tools = !managed || !tests ? note('Could not load CodeForge. Refresh to see all versions.') :
    !enabled && line(button('setup', 'Set up adapter testing', async () => {
      const resume = managed.brains.filter(b => b.active && !managed.on).map(b => b.name);
      if (await confirmBox('Enable adapter testing?', [
        'Turns on adapter management and local comparisons on this PC.',
        resume.length ? 'Previously enabled adapters will resume on ' + resume.join(', ') + '.' : 'No adapter will be activated.',
      ], 'Enable testing', false)) send('setup');
    }, true));
  function panel(r) {
    const v = r.version;
    const matching = (tests?.options ?? []).filter(m => m.adapters.some(a => a.id === r.ref));
    const preferred = r.active[0]?.id ?? (r.best ? night.run.brainId : r.logic?.brainId ?? r.check?.brainId);
    const chosen = ui.model ?? preferred;
    const brain = chosen == null && matching.length === 1 ? matching[0] : matching.find(b => b.id === chosen);
    const strength = ui.strength ?? 1;
    const match = t => t.ref === r.ref && t.brainId === brain?.id && t.strength === strength;
    const report = tests?.history.find(match);
    const diagnostic = tests?.diagnostics?.find(match);
    const passed = brain && v?.passed[brain.id]?.includes(strength);
    const prior = managed?.brains.find(b => b.id === brain?.id)?.active;
    const same = prior && prior.id === r.id && prior.version === v.version && prior.strength === strength;
    const start = action => send('test', { action, brainId: brain.id, ref: r.ref, strength });
    const approve = async () => {
      if (!passed || same) return;
      if (await confirmBox('Use this adapter on ' + brain.name + '?', [
        r.label + ' · ' + r.hash.slice(0,8) + ' · ' + pct(strength),
        prior ? 'This replaces the current adapter for this model.' : 'This changes future answers for this model.',
        'You can turn it off here.',
      ], 'Use adapter', false)) send('activate', { id:r.id, version:v.version, brainId:brain.id, strength });
    };
    const testable = enabled && v && !locked && state.available && brain;
    return h('div', { class: 'lib-panel' },
      line(h('strong', { text:r.label + ' · ' + r.hash.slice(0,8) }), help('Testing a version',
        'The coding test decides whether you can use this version. The 512-case logic check uses fixed answer formatting to compare reasoning. It cannot unlock activation. Both run locally.')),
      !v && managed?.on && line(button('add', 'Add this version for testing', () => send('import', r.hash), true),
        note('Keeps the original. Your model stays unchanged.')),
      v && enabled && (matching.length ? line(
        setting('brain', 'Model', [['','Choose model',!brain], ...matching.map(b=>[b.id,b.name,brain?.id===b.id])],
          id => {ui.model=id; draw();}),
        setting('strength','Strength',tests.strengths.map(n=>[n,pct(n)+(brain && v.passed[brain.id]?.includes(n)?' · Passed':''),strength===n]),
          value=>{ui.strength=Number(value);draw();}),
        help('Strength','100% uses the trained effect. Lower values reduce it. Each strength requires its own passing result.'))
        : note('No compatible local model available. Check the model and adapter files.')),
      v && enabled && matching.length > 0 && line(
        button('logic','Run 512-case logic check',()=>start('diagnose'),!diagnostic,!testable),
        button('compare','Run '+tests.tasks+'-task coding test',()=>start('start'),!!diagnostic && !passed,!testable),
        passed && !same && button('on','Review & enable',approve,true,!testable)),
      v && enabled && (!state.available ? note('Open the owner switch to test.') : locked ? note('Finish the current job first.') :
        brain && !passed && note(report?.outdated ? 'Earlier format. Run the new coding test.' : report ? 'No clear win at this strength. Keep the original model.' : 'Pass the coding test at this strength to enable this version.')),
      r.active.map(b=>line(note((managed.on?'Enabled on ':'Paused on ')+b.name+' · '+pct(b.active.strength)),
        button('off-'+b.id,'Turn off', async()=>{
          if(await confirmBox('Turn off on '+b.name+'?', 'The model will return to its original settings.', 'Turn off', false))
            send('off', {brainId:b.id});
        },false,locked))),
      v && enabled && !locked && brain && note('Logic check · up to 90 min. Coding test · up to 30 min.'),
      r.web && webEvidence(r.web),
      diagnostic && diagnosticReport(diagnostic),
      report && h('details',{},h('summary',{text:'Coding test · '+when(report.at)}),
        evidence(report.details,report.tasks,report.setups.stock.unreadable,report.setups.adapter.unreadable)),
      r.file && h('details',{},h('summary',{text:'File and training details'}),
        note('Validation loss '+r.file.before.toFixed(4)+' → '+r.file.after.toFixed(4)+' · '+r.file.mode.toUpperCase()),
        h('textarea',{class:'academy-path',readOnly:true,rows:2,value:r.file.path,'aria-label':'Adapter path'}),
        line(button('show','Show in folder',()=>send('show',r.hash)),button('copy','Copy path',async()=>{
          try {await navigator.clipboard.writeText(r.file.path);toast('Path copied.');}
          catch {toast('Select the path above to copy it.',true);}
        }))));
  }
  function item(r) {
    const expanded = ui.row === r.key;
    const c = r.check, d = r.logic, grade = r.grade;
    const tested = c || grade;
    const outdated = c ? c.outdated : grade && (!grade.constrained || grade.tasks < 60);
    const won = r.version ? r.qualified : !outdated && grade?.verdict === 'better';
    const status = working && working.ref === r.ref ? 'Testing' : r.active.length ? (managed.on?'Enabled':'Paused')
      : won ? 'Passed · Off' : outdated ? 'Retest · Off' : tested ? 'Did not pass · Off' : r.version ? 'Ready to test · Off' : 'Saved · Off';
    return h('li', {class:'lib-item', 'data-id':r.key},
      h('div',{class:'lib-row'},
        h('div',{class:'lib-name'}, h('strong',{text:r.label}),
          h('small',{text:(r.file?'Qwen4 · ':'')+when(r.at)+' · '+r.hash.slice(0,8)}),h('span',{class:'lib-state',text:status})),
        score('Coding · '+(c?.tasks ?? grade?.tasks ?? tests?.tasks ?? 60), c ? c.setups.stock.solved+' → '+c.setups.adapter.solved :
          grade ? grade.stock+' → '+grade.adapter : 'Not tested', tested && pct(c?.strength ?? 1)),
        score('Logic · 512', d ? total(d,'stock')+' → '+total(d,'adapter') : 'Not tested', d && pct(d.strength)),
        h('button',{type:'button',class:'btn small'+(r.best&&!expanded?' primary':''),'data-key':'lib-'+r.key,
          'aria-expanded':String(expanded), 'aria-label':(expanded?'Close ':'Manage ')+r.label+' '+r.hash.slice(0,8),
          text:expanded?'Close':r.active.length?'Manage':r.version?'Test or enable':'Set up',onclick:()=>reveal(r)})),
      expanded && panel(r));
  }
  const earlier = rows.filter(r=>r.intermediate);
  const primary = rows.filter(r=>!r.intermediate);
  return h('article',{class:'panel academy-card lib-card'},
    h('div',{class:'academy-line'},line(h('h2',{text:'Saved adapters'}),help('Saved adapters',
      'An adapter is a small add-on for a model. Each row is a separate file. The starting version is what training began with. Best saved is the checkpoint with the lowest validation loss.')),
      h('strong',{class:'academy-stage',text:!managed?'Checking status':active.length?'Enabled on '+active.flatMap(r=>r.active.map(b=>b.name)).join(', '):'No managed adapter enabled'})),
    tools,
    working && h('div',{},line(h('strong',{text:(working.diagnostic?'Logic check':'Coding test')+' · '+working.name+' · '+pct(working.strength)}),
      note(working.done+' / '+working.total+' replies'),button('stop','Stop test',()=>send('test',{action:'stop'}),false,working.phase==='stopping')),
      h('progress',{max:working.total,value:working.done,'aria-label':'Test progress'})),
    !working && tests?.current?.message && note(tests.current.message),
    !rows.length && note('No saved adapters yet. Start training below.'),
    rows.length>0 && line(note('Latest scores · Original → With adapter'),help('Scores',
      'Higher is better. Each test shows the number correct before and after applying this file and the strength used. The two tests measure different skills.')),
    h('ul',{class:'lib-list'},primary.map(item)),
    earlier.length>0 && h('details',{'data-fold':'checkpoints'},h('summary',{text:'Earlier checkpoints ('+earlier.length+')'}),
      h('ul',{class:'lib-list'},earlier.map(item))));
}
