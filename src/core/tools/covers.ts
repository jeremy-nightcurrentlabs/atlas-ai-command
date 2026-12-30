// What a yes for this session, or for always, covers: said to the owner in whole sentences, so that each can be translated.
import type { ToolRisk } from './types.ts';

/** t: the tool, in quotation marks. w: the workspace, in quotation marks, or nothing. */
export function everyUse(t: string, w: string, risk: ToolRisk): string {
  if (risk === 'outside') return w ? `Every use of ${t} in ${w}, without showing you what is sent.` : `Every use of ${t}, without showing you what is sent.`;
  if (risk === 'run') return w ? `Every use of ${t} in ${w}, without showing you what is run.` : `Every use of ${t}, without showing you what is run.`;
  return w ? `Every use of ${t} in ${w}.` : `Every use of ${t}.`;
}
export function everyFile(w: string): string {
  return w ? `Every new or changed file and new folder in ${w}. Deleting and renaming still ask.` : 'Every new or changed file and new folder. Deleting and renaming still ask.';
}
export function everyCommand(w: string, full: boolean): string {
  if (full) return w ? `Every command in ${w}, with full rights on this PC.` : 'Every command, with full rights on this PC.';
  return w ? `Every command in ${w}.` : 'Every command.';
}
export function exactCommand(w: string): string { return w ? `Exactly this command in ${w}, letter for letter.` : 'Exactly this command, letter for letter.'; }
/** guests: people who were invited may use this tool too. */
export function everywhere(t: string, risk: ToolRisk, guests: boolean): string {
  if (risk === 'outside') return guests ? `Every use of ${t}, on every screen and in chat rooms, also when people you invited ask, without showing you what is sent.` : `Every use of ${t}, on every screen and in chat rooms, without showing you what is sent.`;
  if (risk === 'run') return guests ? `Every use of ${t}, on every screen and in chat rooms, also when people you invited ask, without showing you what is run.` : `Every use of ${t}, on every screen and in chat rooms, without showing you what is run.`;
  return guests ? `Every use of ${t}, on every screen and in chat rooms, also when people you invited ask.` : `Every use of ${t}, on every screen and in chat rooms.`;
}
/** Why a command is asked about although the owner said yes for the session. */
export const AFTER_OUTSIDE = 'Atlas has read text from outside in this answer, such as a web page. So it asks about each command, although you said yes for this session.';
