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
import { part as link } from './link.ts';
import { part as github } from './github.ts';
import { part as handed } from './handed.ts';
import { part as screens } from './screens.ts';
import { part as helpers } from './helpers.ts';
import { part as browser } from './browser.ts';
import { part as plan } from './plan.ts';
import { part as heat } from './heat.ts';
import { part as proof } from './proof.ts';
import { part as preview } from './preview.ts';
import { part as knowHow } from './know-how.ts';
import { part as checkProject } from './check-project.ts';
import { part as firstLook } from './first-look.ts';
import { part as plans } from './plans.ts';
import { part as split } from './split.ts';
import { part as updates } from './updates.ts';

export const PARTS: Part[] = [fileTools, terminal, browser, reminders, ownTools, handyTools, channels, startup, codeMap, mesh, link, handed, github, screens, heat, helpers, plan, preview, knowHow, checkProject, firstLook, proof, plans, split, updates];
