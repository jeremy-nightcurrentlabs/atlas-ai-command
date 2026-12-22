// Every part of the core, in the order they are installed.
import type { Part } from '../parts.ts';
import { part as fileTools } from './file-tools.ts';
import { part as terminal } from './terminal.ts';
import { part as reminders } from './reminders.ts';
import { part as ownTools } from './own-tools.ts';
import { part as handyTools } from './handy-tools.ts';
import { part as channels } from './channels.ts';
import { part as startup } from './startup.ts';
import { part as codeMap } from './code-map.ts';
import { part as mesh } from './mesh.ts';

export const PARTS: Part[] = [fileTools, terminal, reminders, ownTools, handyTools, channels, startup, codeMap, mesh];
