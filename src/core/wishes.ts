// What a request asks for, wish by wish, cut out of the request itself. No model is asked: a model that makes the list forgets the
// small things, and what is not on the list is never looked at again (see parts/plan.ts).
//
// Two rules decide every doubt. A wish is never lost: what may be a wish stays, and what is cut badly is better left whole. And
// what is no wording of the person (code, a log, a quoted example) is never cut up: it belongs to the wish before it.

/** from: the words of the request it comes from, with the code or log that goes with it. under: the heading or list item it stands under. */
export type Wish = { n: number; what: string; from: string; under?: string };

export const MOST_WISHES = 40;
const LONG_ITEM = 160, MOST_UNDER = 80, WRAPPED = 60;
const tidy = (s: string) => s.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim();
const count = (s: string) => s.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
const oneOf = (words: string) => `(?:${words.trim().split(/\s+/).join('|')})(?![\\p{L}\\p{N}])`;

// ---------- what is certainly no wish

const PLEASANT = new RegExp(`^(?:${[
  '(?:hi|hello|hey|dear|hallo|servus|moin|bonjour|bonsoir|salut|hola|ciao)(?: (?:there|again|atlas|all|everyone|zusammen|à tous|a todos))?|good (?:morning|afternoon|evening)|guten (?:tag|morgen|abend)|buenos días|buenas(?: tardes)?',
  '(?:(?:many|ok|okay|great) )?(?:thanks|thank you|thx|cheers)(?: (?:so|very) much| a lot| in advance| for (?:your|the) (?:help|time)| atlas)*',
  '(?:vielen |besten |lieben )?(?:dank|danke)(?: (?:im voraus|schön|sehr|für (?:deine|ihre) hilfe))*',
  'merci(?: (?:beaucoup|d[\'’]avance|bien|pour (?:ton|votre) aide))*', '(?:muchas |mil )?gracias(?: (?:de antemano|por adelantado|por (?:tu|su) ayuda))*',
  'ありがとう(?:ございます)?|よろしく(?:お願いします|お願いいたします)?|谢谢(?:你|您)?|謝謝(?:你|您)?|你好|您好|こんにちは|감사합니다|안녕하세요',
  '(?:this was|these were) not confirmed yet', '(?:i need your help|(?:please |can you |could you )?help me|ich brauche (?:deine|ihre) hilfe)', 'you are an? (?:(?:expert|senior|experienced|skilled|professional|great|full.?stack|web|software) ?)+(?:developer|engineer|programmer|coder|assistant)?', '(?:good luck|have fun|take your time|viel (?:erfolg|spaß)|mit freundlichen grüßen|viele grüße|liebe grüße|best regards|kind regards|greetings|cordialement|saludos)(?:,? \\p{L}+)?',
].join('|')})$`, 'iu');
/** It only says that wishes follow: "Please add three things." What they are stands in the other sentences. */
const FOLLOWS = /^(?:(?:in|for|on|to) (?:this|the|my|our) (?:project|page|program|app|site|script|game),? )?(?:(?:please|now|can you|could you|i want you to|i need you to|i would like you to|i['’]d like you to) )*(?:add|make|do|fix|repair|change|build|implement|improve|i (?:want|need|have)) (?:(?:the following|these|those|two|three|four|five|six|seven|eight|nine|ten|\d{1,2}|a few|a couple of|some|several) ){1,2}(?:(?:small|little|new|more|other) )?(?:things?|changes?|improvements?|features?|repairs?|fixes|wishes|requests?|tasks?|points?)(?: (?:in|for|to) (?:this|the|my|our) (?:project|page|program|app|site|script|game))?(?: please)?$/i;
const BACKGROUND = new RegExp(`^(?:${[
  '(?:I|we) (?:run|own|have) an? (?:(?:very |small|little|tiny|local|family|online|own) ?)*(?:\\p{L}+ )?(?:shop|store|bakery|business|company|café|cafe|restaurant|club|studio|farm|hotel|salon)(?: (?:in|near) \\p{Lu}[\\p{L} ]{1,30})?',
  '(?:ich|wir) (?:habe|haben|betreibe|betreiben|führe|führen) (?:einen|eine|ein) (?:(?:kleinen?|kleines|eigenen?|eigenes) )*(?:laden|geschäft|shop|bäckerei|café|firma|restaurant|betrieb|verein|hotel)(?: in \\p{Lu}[\\p{L} ]{1,30})?',
  '(?:j[\'’]ai|je tiens|nous avons|nous tenons) une? (?:petite? )?(?:boutique|magasin|boulangerie|entreprise|café|restaurant|hôtel)(?: à \\p{Lu}[\\p{L} ]{1,30})?',
  '(?:tengo|tenemos) una? (?:pequeñ[oa] )?(?:tienda|panadería|negocio|empresa|cafetería|restaurante|hotel)(?: en \\p{Lu}[\\p{L} ]{1,30})?',
].join('|')})$`, 'iu');
const bare = (s: string) => tidy(s).replace(/[\s.!,;:。！，…]+$/u, '');
const noWish = (s: string) => { const t = bare(s).replace(/^(?:and|und|et|y)\s/i, ''); return !count(t) || PLEASANT.test(t) || FOLLOWS.test(t) || BACKGROUND.test(t); };

// ---------- one text into sentences

// What may end with a full stop in the middle of a sentence.
const SHORT = new RegExp(`(?:^|[\\s(])(?:\\p{L}|${`e\\.g|i\\.e|a\\.m|p\\.m|etc|vs|approx|incl|excl|min|max|no|nos|fig|dr|mr|mrs|ms|prof|st|inc|ltd|co|jr|sr|dept|est|resp|cf|al
  z\\.\\s?B|d\\.\\s?h|u\\.\\s?a|o\\.\\s?ä|s\\.\\s?o|bzw|usw|ca|nr|ggf|evtl|inkl|exkl|zzgl|bspw|sog|vgl|str|std|abb|bsp|mind
  p\\.\\s?ex|env|c\\.-à-d|mme|mlle|p\\.\\s?ej|núm|sra|ud|uds|aprox|pág|art`.trim().split(/\s*\n\s*/).join('|')})\\.$`, 'iu');
/** In these languages "3. " after a number begins a new sentence. In many others it is "the third". */
const CARDINAL = /(?:^|\s)(?:the|and|with|to|les?|une?|avec|et|el|los|con|una|gli|het|een)\s/i;
/** "der 1. Platz": such a number belongs to the word before it. */
const NTH = /(?<!\p{L})(?:der|die|das|dem|den|des|am|im|vom|zum|zur|ab|bis|seit)\s*$/iu;
/** "version 2. 3" too, but there a sentence may end. */
const NO_MARK = /(?<![\p{L}])(?:der|die|das|dem|den|des|am|im|vom|zum|zur|ab|bis|seit|version|figure|section|chapter|page|line|no|nr|top|level|phase|kapitel|seite|zeile)\.?\s*$/iu;
const CLOSE = '["\'”’»」』)\\]*_]*';

/** Quotes, code between backticks, addresses and brackets: nothing in them is a place to cut. Same length, so that the places fit. */
function masked(text: string): string {
  const hide = (m: string) => '\u0001'.repeat(m.length);
  return text.replace(/`[^`\n]+`/g, hide).replace(/\bhttps?:\/\/[^\s<>"]*[^\s<>".,;:!?)]/gi, hide)
    .replace(/"(?:\\.|[^"\\]){1,2000}"|“[^”]{1,600}”|„[^“”]{1,600}[“”]|«[^»]{1,600}»|「[^」]{1,600}」|『[^』]{1,600}』|(?<![\p{L}\p{N}])'[^'\n]{1,200}'(?![\p{L}\p{N}])/gsu, hide)
    .replace(/\([^()]{1,400}\)|（[^（）]{1,400}）/gs, hide);
}
/** The end of a quote is hidden with it. "Say "Saved." Then close." ends a sentence all the same. */
function sentences(text: string): string[] {
  const flat = masked(text), cuts: number[] = [];
  for (const m of flat.matchAll(new RegExp(`[.!?…؟।]+${CLOSE}(?=\\s)|[。！？；｡]+${CLOSE}|[;؛](?=\\s)`, 'gu'))) {
    const end = m.index + m[0].length, before = flat.slice(Math.max(0, m.index - 30), m.index + 1), rest = flat.slice(end).trimStart(), low = /^\p{Ll}/u.test(rest);
    if (!rest) continue;
    if (m[0].startsWith('.')) {
      if (m[0].startsWith('..') || /\s$/.test(before.slice(0, -1))) { if (low) continue; }
      else if (m[0] === '.' && SHORT.test(before) && (low || !/(?:etc|usw)\.$/i.test(before))) continue;
      else if (/(?:^|\s)\d{1,2}\.$/.test(before) && (!CARDINAL.test(flat) || NTH.test(before.replace(/\d+\.$/, '')))) continue;
    }
    // "Really?" and "wow!" in the middle of a sentence.
    if (/^[!?]/.test(m[0]) && low && count(flat.slice(cuts.at(-1) ?? 0, end)) < 3) continue;
    cuts.push(end);
  }
  for (const m of text.matchAll(/[.!?](?:["”“»])(?=\s+\p{Lu})/gu)) cuts.push(m.index + m[0].length);
  const at = [...new Set(cuts)].sort((a, b) => a - b), out = [0, ...at].map((c, i) => text.slice(c, at[i] ?? text.length).trim()).filter(Boolean);
  // A piece without a word of its own stays with the one before.
  return out.reduce<string[]>((all, s) => { if (all.length && !count(s)) all[all.length - 1] += ` ${s}`; else all.push(s); return all; }, []);
}

/** A number of a list that stands in the middle of a line: "1. a form; 2. a table", "(1) ...", "a) ...". */
const MARK = /(?<=^|\s)(?:(?:step|schritt|étape|paso)\s+)?(?:\(?(\d{1,2})[.)]|\(?([a-j])\))(?=\s+\S)/giu;
/** Cuts a text with a list in its middle: what stands before the list, its items, and the sentences after it. null: there is no such list. */
function inlineList(text: string): { lead: string; items: string[]; rest: string } | null {
  const hide = (m: string) => '\u0001'.repeat(m.length), flat = text.replace(/`[^`\n]+`|"[^"\n]{1,600}"|“[^”]{1,600}”|„[^“”]{1,600}[“”]|«[^»]{1,600}»/g, hide), at: { from: number; to: number; ends: boolean }[] = [];
  let letters = false;
  for (const m of flat.matchAll(MARK)) {
    const before = flat.slice(0, m.index), n = m[1] ? Number(m[1]) : m[2].toLowerCase().charCodeAt(0) - 96;
    if (n !== at.length + 1 || (at.length && letters !== !m[1]) || NO_MARK.test(before)) continue;
    letters = !m[1]; at.push({ from: m.index, to: m.index + m[0].length, ends: !before.trim() || /(?:[:;,.!?)\u0001–-]|[;,]\s*(?:and|und|et|y|e))\s*$/iu.test(before) });
  }
  // Two numbers alone may be anything, so there every one must stand after a mark that ends something.
  if (at.length < 2 || (at.length === 2 && !at.every(m => m.ends))) return null;
  const items = at.map((m, i) => text.slice(m.to, at[i + 1]?.from).trim()); if (items.some(t => !count(t)) || items.filter(t => count(t) > 1).length * 2 < items.length) return null;
  // What comes after the last item in sentences of its own is no part of it, unless the other items have several sentences too.
  let rest = ''; const last = sentences(items.at(-1)!);
  if (last.length > 1 && items.slice(0, -1).every(t => sentences(t).length === 1)) { items[items.length - 1] = last[0]; rest = last.slice(1).join(' '); }
  return { lead: text.slice(0, at[0].from).trim(), items: items.map((t, i) => (i < items.length - 1 ? t.replace(/(?:[,;]\s*|\s+)(?:and|und|et|y|e)?$/iu, '').replace(/[,;]$/, '') : t)), rest };
}

/** Words that ask for a piece of work, and mean something only for the work itself. "open", "click" or "load" may be a step the program does. */
const DO = oneOf(`add remove delete fix repair rename create build write change replace update translate make implement convert refactor rewrite generate design develop code program port migrate extend improve simplify clean split correct put set give let keep use ensure support
  füge fügen ergänze ergänzen ändere ändern entferne entfernen lösche löschen erstelle erstellen baue bau bauen mach mache machen schreib schreibe schreiben repariere reparieren korrigiere korrigieren ersetze ersetzen übersetze übersetzen benenne programmiere programmieren verbessere
  ajoute ajoutez ajouter supprime supprimez supprimer corrige corrigez corriger change changez changer crée créez créer remplace remplacez remplacer écris écrivez écrire traduis traduisez fais faites développe développez
  añade añadir añada agrega agregar crea crear cree corrige corregir cambia cambiar elimina eliminar borra borrar quita quitar escribe escribir traduce haz arregla arreglar construye programa reemplaza
  aggiungi crea correggi cambia elimina scrivi sostituisci adicione crie corrija mude remova escreva voeg maak verwijder verander schrijf lägg skapa ändra tilføj lav dodaj stwórz napraw zmień usuń napisz přidej vytvoř oprav změň ekle oluştur düzelt değiştir`);
const LEAD = '(?:(?:please|also|then|and|now|next|finally|first|bitte|auch|dann|und|zuerst|s[\'’]il (?:te|vous) plaît|puis|et|por favor|luego|también|y)[\\s,]+)*';
const ORDER = new RegExp(`^${LEAD}${DO}`, 'iu');
/** Orders that stand well alone, so that "add a search box and make the header blue" is two wishes. */
const ALONE = oneOf('add remove delete fix repair rename create build write change replace update translate make implement convert refactor füge ergänze ändere entferne lösche erstelle schreibe repariere korrigiere ersetze übersetze ajoute ajoutez supprime supprimez corrige corrigez change changez crée créez remplace remplacez añade agrega crea corrige cambia elimina borra quita escribe');
const JOINT = new RegExp(`,?\\s+(?:and|und|et|y|and then|und dann|et puis)\\s+(?:also\\s+|then\\s+|auch\\s+)?(?=${ALONE})|,\\s+(?=${ALONE})`, 'giu');
const BACK = /(?<![\p{L}])(?:it|its|them|they|their|one|ones|this|that|these|those|both|es|ihn|sie|ihm|ihr|davon|dazu|daraus|das|le|la|les|lui|leur|lo|los|las)(?![\p{L}])/iu;
/** "Add a search box and make the header blue": only between two orders, and only when the second does not point back at the first. */
function orders(s: string): string[] {
  if (!new RegExp(`^${LEAD}${ALONE}`, 'iu').test(s)) return [s];
  const flat = masked(s), cuts: [number, number][] = [...flat.matchAll(JOINT)].map(m => [m.index, m.index + m[0].length]), out: string[] = [];
  let from = 0;
  for (const [i, [a, b]] of cuts.entries()) {
    const next = s.slice(b, cuts[i + 1]?.[0] ?? s.length), first = s.slice(from, a);
    // French and Spanish articles look like words that point back: there only short words right after the order count.
    const points = /^\S+\s+\S+/.test(next) && !/^(?:\p{L}+)\s+(?:les?|la|los|las|das)\s+\p{L}/iu.test(next) ? BACK.test(next) : BACK.test(next.replace(/^\S+\s+(?:les?|la|los|las|das)\s+/iu, ''));
    if (points || count(next) < 3 || count(first) < 3) continue;
    out.push(first); from = b;
  }
  return [...out, s.slice(from)];
}
const pieces = (text: string) => sentences(text).flatMap(orders);

// ---------- the lines of the request

const ITEM = /^(\s*)(?:[-*+•‣◦▪·–](?:\s+\[[ xX]?\])?\s+|-(?=\p{L})|(?:\(?\d{1,3}[.)]|\(?[a-zA-Z]\))\s+|（?\d{1,2}[、）．]\s*|[①-⑳]\s*)(?=\S)/u;
const HEADING = /^\s{0,3}#{1,6}\s+(.+?)\s*#*$/;
const LOUD = /^\s*((?=(?:[^\p{L}]*\p{Lu}){4})[\p{Lu}\d &/-]{4,40}):?\s*$/u;
const BOLD = /^\s*(\*\*|__)([^*_]{2,80})\1:?\s*$/;
/** Lines no person writes as a sentence: code, data and what a program printed. */
const CODE = new RegExp(`^\\s*(?:${[
  String.raw`<[/!?]?[a-zA-Z][^>]*>`, String.raw`[{}\])]+[;,]?\s*$`, String.raw`(?:const|let|var)\s+[\w{[$]+.*=`, String.raw`(?:async\s+)?(?:def|function|class|fn|func)\s+\w+.*[:{(]\s*$`, String.raw`import\s+.*\bfrom\s+['"]`, String.raw`from\s+[\w.]+\s+import\s`, String.raw`#include\b`,
  String.raw`at\s+.*:\d+(?::\d+)?\)?$`, String.raw`File ".*", line \d+`, String.raw`Traceback \(`, String.raw`(?:[\w.]*(?:Error|Exception)|Uncaught [\w ]+|error(?:\[\w+\])?|warning|fatal|panic)\s*:\s`, String.raw`npm (?:ERR!|error|WARN)`, String.raw`[$>]\s+\S`, String.raw`PS [A-Z]:\\`,
  String.raw`\[?\d{4}-\d\d-\d\d[T ]\d\d:`, String.raw`\[?\d\d:\d\d:\d\d`, String.raw`\[?(?:INFO|WARN|WARNING|ERROR|DEBUG|FATAL|TRACE)\b[\]: ]`, String.raw`"[^"]+"\s*:\s*\S`, String.raw`(?:diff --git|@@ |\+\+\+ |--- \S)`, String.raw`(?:GET|POST|PUT|DELETE) \/\S* .*\d{3}\b`, String.raw`\|.*\|\s*$`, String.raw`(?:FAIL|PASS|ok|not ok)\s+\S+.*[/\\.:]\S+`,
].join('|')})`);
const codeLike = (l: string) => CODE.test(l) || /(?:[;{]|=>|\)\s*:)\s*$/.test(l) && /[(){}=]/.test(l) || /^\s*(?:"[^"]*"|[\w.-]+)(?:,(?:"[^"]*"|[^\s,]*)){2,}\s*$/.test(l);
/** A line set in from the edge is code, unless it reads like words. */
const inset = (l: string) => /^(?: {4}|\t)/.test(l) && !(/^[\p{L}\p{N}"“(]/u.test(l.trim()) && count(l) >= 3 && !/[{}<>=$|\\]|\w\(/.test(l));

type Block = { text: string; list?: boolean; /** it is only a name for what comes after it */ head?: boolean; depth: number; raw?: string; /** an empty line stands before it */ gap?: boolean; /** its mark was the first number */ one?: true };
const ENDED = /[.!?:;。！？…؟]["”»*_)]*$/u;

function blocksOf(request: string): Block[] {
  const lines = request.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n'), out: Block[] = [];
  const edge = Math.min(...lines.filter(l => l.trim()).map(l => /^ */.exec(l)![0].length)), text = Number.isFinite(edge) ? lines.map(l => l.slice(edge)) : [];
  let gap = true, early = '';      // gap: an empty line stands before this one. early: code before any word
  const raw = (s: string) => { const b = out.at(-1); if (b) b.raw = `${b.raw ?? ''}\n${s}`; else early += `${s}\n`; };
  const put = (b: Block) => { if (early) { b.raw = `\n${early.trimEnd()}`; early = ''; } out.push(b); gap = false; };
  for (let i = 0; i < text.length; i++) {
    const l = text[i], fence = /^\s*(`{3,}|~{3,})/.exec(l)?.[1];
    if (fence) {
      let end = text.findIndex((x, k) => k > i && x.trim().startsWith(fence) && /^[`~]+$/.test(x.trim()));
      if (end < 0) end = text.length - 1;      // never closed: all of it is code
      raw(text.slice(i, end + 1).join('\n')); i = end; gap = true; continue;
    }
    if (!l.trim()) { gap = true; continue; }
    const last = out.at(-1), item = ITEM.exec(l);
    const heading = HEADING.exec(l)?.[1] ?? BOLD.exec(l)?.[2] ?? LOUD.exec(l)?.[1];
    if (heading && !/^\s*[-*_=]+$/.test(l)) { put({ text: heading.replace(/[*_`]{2}/g, ''), head: true, depth: -1 }); continue; }
    if (/^\s*(?:[-*_=]\s*){3,}$/.test(l)) { gap = true; continue; }
    if (/^\s*>/.test(l) && out.length) { raw(l); continue; }
    if (codeLike(l.replace(ITEM, '')) && (!item || /^\s*[-+]/.test(l) && /^\s*[-+]\s*(?:[}\])<]|(?:const|let|var|import|def|return)\b)/.test(l)) || !item && inset(l) && !last?.list) { raw(l); continue; }
    if (item) { const at = item[1].length; put({ text: l.slice(item[0].length), list: true, depth: at, ...(/^\s*\(?1[.)]/.test(l) ? { one: true } : {}) }); continue; }
    if (!item && inset(l) && !/\p{L}{3}/u.test(l)) { raw(l); continue; }
    const t = l.trim();
    // A line that only goes on: an item set in below its mark, or prose that was broken at the edge of the page.
    const goes = last && !last.head && !gap && !last.raw && (last.list && /^ {2}/.test(l) || (!ENDED.test(last.text) && (last.text.split('\n').at(-1)!.length >= WRAPPED || /[,(–-]$/.test(last.text) || /^(?:and|or|but|so|und|oder|aber|et|ou|mais|y|o|pero)\s/.test(t))));
    if (goes) last.text += `\n${t}`;
    else put({ text: t, gap, depth: last?.list && gap && /^ {2}/.test(l) ? last.depth + 1 : -1 });
    if (goes) gap = false;
  }
  if (early && !out.length) out.push({ text: tidy(early).slice(0, 200), raw: `\n${early.trimEnd()}`, depth: -1 });
  return out.flatMap(b => {
    // A line that begins with "1." has lost that number already.
    const l = b.head ? null : inlineList(b.one ? `1. ${b.text}` : b.text); if (!l) return [b];
    const { raw: code, ...bare } = b, last = pieces(l.lead).at(-1) ?? '', items = l.items.map((t): Block => ({ text: t, list: true, depth: !b.list ? 0 : l.lead ? b.depth + 1 : b.depth }));
    const all: Block[] = [...(l.lead ? [{ ...bare, text: EMPTY_NAME.test(nameOf(last)) && !/[:：]$/.test(l.lead) ? `${l.lead}:` : l.lead }] : []), ...items, ...(l.rest ? [{ text: l.rest, depth: -1, gap: true }] : [])];
    if (code) all[all.length - 1].raw = code;
    return all;
  });
}

/** Names that say nothing about what stands under them. */
const EMPTY_NAME = new RegExp(`^(?:the )?(?:my |some )?${oneOf('requirements wishes features tasks todo todos details notes list changes specification spec goals description overview task request anforderungen wünsche funktionen aufgaben änderungen exigences fonctionnalités tâches requisitos funciones tareas cambios')}(?: list)?$|${`(?<![\\p{L}])${oneOf('following follows folgende folgendes folgenden suivantes suivants suivant siguiente siguientes')}|^(?:please )?(?:do|make|build|fix|change|i want|i need|it should|it must|it has to|the page should)(?: these| this)?(?: things| changes)?$|^(?:it|they|the \\p{L}+) (?:should|must|has to|have to|needs to|can|will)(?: (?!not|never)\\p{L}+)?$|^put (?:it|them) on your list in the same words`}`, 'iu');
/** "Here is what I get:" before a log says only that a log follows. */
const SHOWS = /^(?:(?:here (?:is|are)|here['’]s|this is|hier (?:ist|sind)|das ist|voici|voilà|aquí (?:está|tienes)|esto es) (?!how|wie|comment|cómo)[^,;]{2,50}|(?:the |my )?(?:error|log|output|message|code|file)(?: (?:is|says|message|output))?)$/iu;
const nameOf = (s: string) => tidy(s.replace(/\*\*|__/g, '')).replace(/\s*[:：]$/, '').slice(0, MOST_UNDER);
/** The name an item gives itself: "**Cart**: ...", "Cart: ...", else its first words. */
const label = (s: string) => /^(?:\*\*|__)([^*_]{2,60})(?:\*\*|__)/.exec(s)?.[1] ?? /^([^:.!?\n]{2,40}):\s/.exec(s)?.[1];
const firstWords = (s: string) => nameOf(label(s) ?? tidy(s).split(' ').slice(0, 6).join(' ')).replace(/[.,;!?]+$/, '');

/** Every single thing a request asks for, in the words of the request. A text without any wish gives an empty list. */
export function wishesOf(request: string): Wish[] {
  const blocks = blocksOf(request), found: { what: string; from: string; under?: string }[] = [], seen = new Set<string>();
  let heading: string | undefined, lead: string | undefined, fresh = false; const above: { depth: number; name: string }[] = [];
  const add = (what: string, from: string, under?: string) => {
    const clean = tidy(what.replace(/\*\*|__(?=\S)|(?<=\S)__/g, '')).replace(/[.。;；,]+$/u, m => (/^\.{2,}/.test(m) ? m : '')).replace(/\s*[:：]$/u, '').replace(new RegExp(`^(?:and|also|und|auch|et|y)[\\s,]+(?=${DO})`, 'iu'), '');
    const key = `${under ?? ''}\n${clean}`.toLowerCase(); if (!clean || seen.has(key)) return;
    seen.add(key); found.push({ what: clean, from: from.trim(), ...(under ? { under } : {}) });
  };
  for (const [i, b] of blocks.entries()) {
    const next = blocks[i + 1], text = b.text, code = b.raw ?? '';
    if (b.head) {
      const name = nameOf(text); above.length = 0; lead = undefined; heading = EMPTY_NAME.test(name) ? undefined : name;
      // Nothing stands under it: then it is a wish itself.
      if (heading && (!next || next.head || code)) { add(text, text + code); if (code) heading = undefined; }
      continue;
    }
    // A lead holds for the list after it, or for the lines right below it.
    if (!b.list && b.depth < 0) { above.length = 0; if (!fresh && b.gap || blocks[i - 1]?.list) lead = undefined; }
    fresh = false;
    while (above.length && above.at(-1)!.depth >= b.depth) above.pop();
    const under = above.at(-1)?.name ?? lead ?? heading;
    // What only introduces the lines after it. Its words go along with each of them, so that "Do not use:" is not lost.
    const opens = next && !code && !next.head && (next.list ? next.depth > b.depth : /[:：]\s*$/.test(text) && !b.list), parts = pieces(text), tail = parts.at(-1) ?? '';
    if (opens && (/[:：][*_\s]*$/.test(tail) || (b.list && count(tail) <= 5))) {
      const name = nameOf(tail), empty = EMPTY_NAME.test(name);
      for (const p of parts.slice(0, -1)) if (!noWish(p)) add(p, p, under);
      if (code || (!empty && count(tail) > 5)) add(tail, tail + code, under);
      const full = empty ? undefined : [under && b.list ? under : '', name].filter(Boolean).join(': ').slice(0, MOST_UNDER);
      if (b.list) { if (full) above.push({ depth: b.depth, name: full }); } else { lead = full; fresh = true; }
      continue;
    }
    if (b.list && next?.list && next.depth > b.depth) above.push({ depth: b.depth, name: firstWords(text) });
    const whole = b.list && tidy(text).length <= LONG_ITEM, own = whole ? (noWish(text) ? [] : [text]) : parts.filter(p => !noWish(p)), name = b.list ? firstWords(text) : '';
    // Code that stands after a line without any wish still belongs somewhere.
    if (!own.length) { if (code && found.length) found.at(-1)!.from += code; else if (code && !next) add(text, text + code, under); continue; }
    own.forEach((p, k) => { 
      // The bare name of an item goes along with its sentences, and "Here is the error:" with the wish before it.
      if (!k && own.length > 1 && label(text) && nameOf(bare(p)) === name && !ORDER.test(name)) return;
      if (code && k === own.length - 1 && found.length && SHOWS.test(nameOf(p))) { found.at(-1)!.from += `\n${p}${code}`; return; }
      add(p, p + (k === own.length - 1 ? code : ''), b.list && k ? name : under);
    });
  }
  return few(found).map((w, i) => ({ n: i + 1, ...w }));
}
/** Too many for one list: neighbours under one name are put together, the shortest first. Nothing is dropped. */
function few(all: { what: string; from: string; under?: string }[]) {
  while (all.length > MOST_WISHES) {
    let best = -1, size = Infinity;
    for (let i = 0; i + 1 < all.length; i++) { const n = all[i].what.length + all[i + 1].what.length + (all[i].under === all[i + 1].under ? 0 : 1e6); if (n < size) { size = n; best = i; } }
    const [a, b] = [all[best], all[best + 1]], same = a.under === b.under;
    all.splice(best, 2, { what: `${a.what}; ${same ? '' : b.under ? `${b.under}: ` : ''}${b.what}`, from: `${a.from}\n${b.from}`, ...(a.under ? { under: a.under } : {}) });
  }
  return all;
}
/** A wish as one line of the list: what it stands under is part of what is meant. */
export const lineOf = (w: Wish): string => (w.under && !w.what.toLowerCase().startsWith(w.under.toLowerCase()) ? `${w.under}: ${w.what}` : w.what);

// ---------- is it work at all?

const start = (words: string) => new RegExp(`^${LEAD}(?:${words})(?![\\p{L}])`, 'iu');
const POLITE = start('(?:can|could|would|will) (?:you|we)|i (?:want|need|would like)|i[\'’]d like|we need|(?:kannst|könntest|würdest) du|(?:können|könnten|würden) sie|ich (?:möchte|brauche|will|hätte gern)|(?:peux|pourrais)-tu|(?:pouvez|pourriez)-vous|je (?:veux|voudrais)|j[\'’]aimerais|(?:puedes|podrías|puede|podría)|(?:quiero|necesito|quisiera|me gustaría)');
const TELL = start('explain|describe|tell me|show me how|compare|recommend|advise|suggest|summari[sz]e|review|erkläre?|beschreibe?|sag(?:e)? mir|vergleiche?|empfiehl|zeig mir,? wie|explique[zr]?|décris|décrivez|dis-moi|compare[zr]?|conseille|recommande|explica|explícame|describe|dime|recomienda');
const ADVICE = /(?<!\p{L})(?:advice|opinion|check (?:if|whether)|see (?:if|whether)|prüf\w*,? ob|explain|explanation|understand|know|tell me|recommend\w*|rat|meinung|erklär\w*|versteh\w*|wissen|conseils?|avis|expliquer|comprendre|savoir|consejo|opinión|explicar|entender|saber)(?!\p{L})/iu;
// "Change nothing else" comes with an order, so it is not meant here.
const HANDS_OFF = /(?<!\p{L})(?:(?:do not|don['’]t) (?:change|touch|edit) (?:anything|any|the (?:code|files?))|(?:change|ändere?|verändere?) (?:nothing|nichts)|ne (?:change|modifie)[zr]? rien|no cambies nada)(?!\p{L})(?!,? (?:else|other|more|besides|except|apart|but|beyond|sonst|weiter|außer|d['’]autre|de plus|sauf|más|excepto|salvo)(?!\p{L}))/iu;
const RULE = /(?<!\p{L})(?:must|should|shall|has to|have to|needs? to|soll|sollen|sollte|muss|müssen|doit|doivent|devrait|debe|deben|debería)(?!\p{L})/iu;

/** work: it surely asks to make or change something. talk: a question, or a wish for advice or an explanation. unsure: the first change of a file will tell. */
export function kindOf(request: string): 'work' | 'talk' | 'unsure' {
  const { talk, work, rules, asked } = counted(request);
  if (HANDS_OFF.test(request)) return 'talk';
  if (/^(?:this was|these were) not confirmed yet\. /i.test(request)) return 'work';      // "Finish these" (src/ui/ask-talk.js)
  return work ? (asked ? 'unsure' : 'work') : talk ? 'talk' : rules ? 'work' : 'unsure';
}
/** Does it begin with a question? Orders that come after it may be those of a text that was pasted, or of what the person thinks of doing. */
export const asksFirst = (request: string): boolean => counted(request).asked;
const MEND = start('fix|repair|rename|change|replace|correct|repariere?|korrigiere?|ändere?|ersetze?|corrige[zr]?|change[zr]?|remplace[zr]?|corregir|cambia|reemplaza');
/** "Fix the typo in the header. It says Helo. It should be Hello.": three sentences, and one small change. */
export const oneChange = (request: string): boolean => { const t = request.trim(), { work, rules } = counted(t); return t.length <= 200 && !t.includes('\n') && work === 1 && rules <= 1 && MEND.test(t); };
function counted(request: string): { talk: number; work: number; rules: number; asked: boolean } {
  let talk = 0, work = 0, rules = 0, asked = false;
  for (const { what: s } of wishesOf(request)) {
    const asks = /[?？؟]["”»)]*$/u.test(s);
    if (TELL.test(s) || (ADVICE.test(s) && (asks || POLITE.test(s)))) talk++;
    else if ((ORDER.test(s) && !asks) || POLITE.test(s) || /(?:してください|して下さい|作って|直して|追加して|请|請|帮我|幫我|해\s?주세요|만들어)/u.test(s)) work++;
    else if (asks) talk++;
    else if (RULE.test(s)) rules++;
    if (talk && !work) asked = true;
  }
  return { talk, work, rules, asked };
}

// ---------- a wish for tests

const TEST_RUN = /\bnode\s+(?:-\S+\s+)*--test\b|\b(?:npm|pnpm|yarn|bun|deno|cargo|go|dotnet|mvn|gradle|make|rake)\s+(?:run\s+)?tests?\b|\b(?:pytest|vitest|jest|unittest|phpunit|rspec|junit|mocha)\b/i;
const TEST_WORDS = new RegExp([
  String.raw`\b(?:unit|automated|automatic|integration|regression|end.to.end|e2e)[ -]?tests?\b`, String.raw`^(?:run |execute )?(?:[\p{L}\p{N}.]+ )?tests\b`, String.raw`\b(?:with|and|plus|mit|und|avec|et|con|y) (?:\p{L}+ )?(?:tests|pruebas)\b`,
  String.raw`^${LEAD}${DO} (?:[\p{L}\p{N}.-]+ ){0,3}(?:tests?|pruebas|testes)(?= (?:for|that|which|in|to|of|with|and|für|die|der|und|mit|pour|qui|et|para|que|y)\b|[,.;:]|$)`,
].join('|'), 'iu');
/** In a quiz or a laboratory a test is something else. */
const OTHER_TEST = /\b(?:students?|pupils?|questions?|teachers?|quiz(?:zes)?|exams?|patients?|blood|lab|speed|driving|grades?|vision|hearing|score|schüler|fragen|élèves?|alumnos?)\b/i;
/** Does this wish ask for tests of the program? Only a run of them confirms it: that a page opens says nothing about them. */
export function asksTests(what: string): boolean {
  const m = TEST_RUN.exec(what) ?? (OTHER_TEST.test(what) ? null : TEST_WORDS.exec(what));
  return !!m && !/(?<!\p{L})(?:do not|don['’]t|never|without|no|not|kein\p{L}*|ohne|nicht|sans|pas|sin)(?!\p{L})/iu.test(what.slice(0, m.index + m[0].length));
}
/** A check that runs the tests, with its good end asked for. null: it does not run them. */
export function testRun(program: readonly string[] | undefined): string[] | null {
  const at = (program ?? []).findIndex(l => /^\s*run\s/i.test(l) && (TEST_RUN.test(l) || /\.(?:test|spec)\.\w+|(?:^|[\s/\\])(?:tests?[/\\.]|test_)/i.test(l))); if (at < 0) return null;
  return program!.some(l => /\bexit/i.test(l)) ? [...program!] : [...program!.slice(0, at + 1), 'exit 0', ...program!.slice(at + 1)];
}
/** A run that ended well because there was not one test in it. */
export const noTestRan = (said: string): boolean => /(?:^|[^\p{L}\d])tests:?\s+0\b|\bno tests? (?:found|ran|were|files?)|\bcollected 0 items|\bran 0 tests|\b0 passing\b/imu.test(said);
