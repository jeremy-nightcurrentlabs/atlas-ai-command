// The question before a command runs: what Atlas says about it can be translated, and the command itself stays letter for letter.
// src/ui/member/owner.js holds the same, because the page for phones loads nothing from outside its folder.

const LEAD = /^(Run with reduced rights|Run with FULL rights|Will NOT run|Will NOT run \(reduced rights are not possible here\)) in "(.*?)": ([^]*)$/;
const lead = (how, name) =>
  how === 'Run with reduced rights' ? `Run with reduced rights in "${name}":` : how === 'Run with FULL rights' ? `Run with FULL rights in "${name}":` : how === 'Will NOT run' ? `Will NOT run in "${name}":` : `Will NOT run (reduced rights are not possible here) in "${name}":`;
const PLAIN = ['Run a command (the workspace could not be found, so this will be refused)', 'Look how this project is tested (nothing will be run)', 'Read a check that cannot be carried out (nothing will be run)'];

/** The parts in their order. {exact}: as it is. {text}: a sentence of Atlas. {}: a space. Together they are always the whole summary. */
export function commandSaid(tool, summary) {
  if (PLAIN.includes(summary)) return [{ text: summary }];
  const m = LEAD.exec(summary);
  if (!m) {
    // A tool the owner made: a program with its words.
    const own = /^Run ("(?:[^"\\]|\\.)*") with ([^]*) in the workspace (\S+)$/.exec(summary);
    return own ? [{ text: `Run a program in the workspace ${own[3]}:` }, {}, { exact: own[2] === 'nothing after it' ? own[1] : `${own[1]} ${own[2]}` }] : [{ exact: summary }];
  }
  const out = [{ text: lead(m[1], m[2]) }, {}], long = /^a command of (\d+) letters\. All of it is shown below\.$/.exec(m[3]);
  if (long) return [...out, { text: `A command of ${long[1]} letters. All of it is shown below.` }];
  const site = tool === 'try_site' ? /^([^]*) +Then open (\S+) in a closed browser, and stop the command again\.$/.exec(m[3]) : null;
  if (site) return [...out, { exact: site[1].trimEnd() }, {}, { text: `Then open ${site[2]} in a closed browser, and stop the command again.` }];
  const cut = /^([^]*) \.\.\. \(this command is too long to show in full, so it will be refused\)$/.exec(m[3]);
  return cut ? [...out, { exact: `${cut[1]} ...` }, {}, { text: 'This command is too long to show in full, so it will be refused.' }] : [...out, { exact: m[3] }];
}
