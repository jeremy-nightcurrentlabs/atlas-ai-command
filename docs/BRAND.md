# Atlas AI Command: the brand

Written 2026-12-20 with the redesign of every screen, and updated the same day for the ease-of-use
round, the Safety, Models, Workspace and Connectors screens and the first-time setup. The briefs are
in the project's working papers. The README shows the screens in `website/assets/shots/` and
the drawings in `docs/readme/`, which `docs/readme/draw.py` makes.

## 1. The idea

Atlas, in the myth, carries the heavens. An atlas is also a book of maps. Atlas AI Command is
the calm instrument panel of a small private observatory: it holds up a household's AI and shows
exactly what is overhead right now.

The feeling is precise, quiet and confident. It should read like a modern astrolabe, or a flight
deck designed by a watchmaker. It is futuristic through precision and light, not through clutter.

Three things carry the idea on every screen:

- **The arc and the star.** The logo is a peak carrying an arc of sky with one star on it. The
  same arc is the graphics memory dial. The arc and star together are the ring round the owner
  switch sign and the tray icon.
- **Night and Day.** Night is a deep ink sky. Day is warm chart paper with ink text. Both have a
  faint chart graticule and three declination circles in the corner.
- **Brass.** One warm brass accent, like astrolabe metal, used sparingly.

## 2. The logo

All logo files are hand-written SVG in `src/ui/brand/`. No gradients: the mark works in one colour.

**Construction of the mark (64 unit grid):**

- The peak is the letter A without its bar, and also the figure of Atlas: one shape with a sharp
  mitred apex at (32, 16.4) and flat feet on the line y = 58.
- The sky is an arc of radius 26 centred on (32, 34), 5.6 units thick, with the same 220 degree
  sweep as the memory dial. The gap between the apex and the arc is about one arc thickness, and
  the arc and the legs have the same visual weight.
- The star is a disc of radius 4.75 on the arc at (51.89, 17.25). The gap round it is cut by a
  circle that shares the star's centre (star radius plus 2.5), so the gap is even all round. A
  short piece of arc, about 20 units long, carries on beyond the star.
- **Cuts by size.** The main cut is used from 48 pixels up. Under 34 pixels the heavy cut is
  used: arc radius 24 and 7 thick, star 5.4, gap radius 9.4, wider legs.
- **On light backgrounds at 24 pixels and under** the mark is one colour, ink. Brass on paper is
  too faint at that size.

**The wordmark** is "ATLAS" in wide monoline capitals on a 20 unit height, spaced by eye rather
than by equal steps. Each A is the open peak of the mark with the same sharp tip, and no bar.
"AI COMMAND" sits under it in the body face, heavier, at normal spacing, left aligned with the A.
It is left out when the lockup is small (`logo-small.svg`, and the top bar on a phone).

| File | Use |
|---|---|
| `logo-mark.svg`, `logo-mark-day.svg` | The mark in colour, for dark and for light backgrounds |
| `logo-mark-small.svg`, `logo-mark-small-day.svg` | Heavy cut for 32 pixels and under. The day one is one-colour ink |
| `logo-mark-one-colour-light.svg`, `logo-mark-one-colour-dark.svg` | One colour, for dark and for light backgrounds |
| `logo-full.svg`, `logo-full-day.svg` | Mark and wordmark with "AI COMMAND", colour |
| `logo-small.svg`, `logo-small-day.svg` | Mark and wordmark without "AI COMMAND", for small sizes |
| `logo-full-one-colour-light.svg`, `logo-full-one-colour-dark.svg` | Mark and wordmark, one colour |
| `app-icon.svg`, `app-icon-48.png` to `app-icon-512.png` | The app icon from 48 pixels up: the main cut on an ink tile, the mark filling about 84% of the tile, no keyline |
| `app-icon-small.svg`, `app-icon-16.png` to `app-icon-32.png` | The app icon at 16 to 32 pixels: the heavy cut. Also `src/ui/icon.svg` for the browser tab |
| `tray/<position>.svg`, `tray/<position>-16.png` to `-48.png` | Tray icons for open, paused, draining (finishing), held, off (not running) |

**The tray icon** is drawn on its own 16 unit grid, not scaled down from the mark. The white peak
is the main shape (about 13 pixels tall at 16), with the brass arc and star over it, clear of the
tile's edge. The owner switch position is a small badge at the bottom right, in the position
colour with a one pixel ink keyline and an ink sign: a play triangle (Open), two bars set well
apart (Paused), play to a bar (Finishing), a square (Held). Not running is a solid dim arc with
no star and no badge. The position is told by shape; colour only repeats it. The icons are checked
on the dark and light Windows taskbar greys (`#202020` and `#f3f3f3`) on the logo sheet.

## 3. Colour

Every colour is a CSS variable in `src/ui/tokens.css`. No component names a colour directly.

| Token | Night | Day | Used for |
|---|---|---|---|
| `--bg` | `#080d1a` | `#f3eee2` | The page: ink sky, chart paper |
| `--bg-bar` | `#060a15` | `#ebe4d4` | Top bar |
| `--surface` | `#0d1426` | `#fbf8f0` | Panels |
| `--surface-2` | `#121b31` | `#f4efe3` | Raised parts, table heads |
| `--surface-3` | `#19243f` | `#ebe4d3` | Chosen tabs, toasts |
| `--inset` | `#050914` | `#ece5d5` | Recessed parts: the switch track, the dial track |
| `--field`, `--field-line` | `#050914`, `#62739c` | `#fffdf8`, `#877f6c` | Boxes you type in: paper white with an ink hairline in Day |
| `--line`, `--line-2` | `#1c2742`, `#2c3a5c` | `#ddd4c0`, `#bfb49b` | Hairlines |
| `--text`, `--text-2`, `--text-3` | `#e8edf7`, `#a9b6cf`, `#8391ad` | `#0e1a33`, `#414c66`, `#596276` | Text, quieter text, quietest text |
| `--brass` | `#d8b46a` | `#7d580c` | Brass as text: active menu item, key labels |
| `--brass-fill` | `#d8b46a` | `#b08422` | Brass as a shape: the mark, the dial, ticks |
| `--star` | `#bcd0f0` | `#1f3f7a` | Starlight: progress bars, other programs on the dial, the newest decision |
| `--primary-bg`, `--primary-ink` | `#d8b46a`, `#171104` | `#0e1a33`, `#fbf8f0` | Main buttons |
| `--go` | `#3dd598` | `#0a6e46` | Open |
| `--pause` | `#ff8f40` | `#a04506` | Paused |
| `--finish` | `#9da5ff` | `#4a40a8` | Finishing: dusk violet, not a stock blue |
| `--stop` | `#f4587c` | `#a81846` | Held, Stop, errors: a cool crimson, kept well away from orange and coral |
| `--on-state` | `#06101f` | `#fffdf7` | Text on a filled position key |
| `--data-1` to `--data-8` | see below | see below | The data palette: chart series on the Usage screen |

Red appears only as the Stop and error colour, never as a brand colour.

### Colour discipline

- **The four position colours** (`--go`, `--pause`, `--finish`, `--stop`) mean the owner switch
  position or the result of a job. Green and amber are also the "all is well" and "needs your
  attention" signs of the Safety seal and of a fit or state badge, always with a sign and words.
  They are never a chart series and never decoration.
- **Brass** is for the brand, the active choice and the main button. It is never a chart series.
  There is one signature exception: the "Atlas models" piece of the memory dial stays brass,
  because that piece is Atlas itself on the instrument.
- **Data** has its own palette, below. A stopped job is drawn in a quiet grey with the Stop sign,
  not in the Pause colour.

### The data palette

| Token | Night | Day | Name |
|---|---|---|---|
| `--data-1` | `#c3d4f2` | `#1f3f7a` | Starlight / ink |
| `--data-2` | `#58b5ae` | `#17736f` | Muted teal |
| `--data-3` | `#7187b3` | `#5c6f99` | Slate |
| `--data-4` | `#c59ab5` | `#8f4a73` | Violet grey |
| `--data-5` | `#a5ae8c` | `#5f6a3a` | Lichen |
| `--data-6` | `#8fcbe0` | `#2f7f9c` | Pale sea |
| `--data-7` | `#566c9e` | `#7f8fb3` | Deep slate |
| `--data-8` | `#b7bcc8` | `#6e7380` | Pewter |

Every second series also carries a diagonal hatch, in the chart, in the key and in the table, so
two neighbours differ by more than colour. Each colour is at least 3 to 1 against the panel in
both themes (figures in the table below).

### Contrast figures

Worked out from the token values with the WCAG 2 formula. Text needs 4.5 to 1. Shapes need 3 to 1.
A name such as `go-wash+surface` means the wash colour laid over the surface.

| Theme | Foreground | Background | Ratio | Needs |
|---|---|---|---|---|
| night | text | bg | 16.52 | pass (4.5) |
| night | text | bg-bar | 16.84 | pass (4.5) |
| night | text | surface | 15.62 | pass (4.5) |
| night | text | surface-2 | 14.58 | pass (4.5) |
| night | text | surface-3 | 13.10 | pass (4.5) |
| night | text | inset | 16.95 | pass (4.5) |
| night | text-2 | bg | 9.49 | pass (4.5) |
| night | text-2 | bg-bar | 9.68 | pass (4.5) |
| night | text-2 | surface | 8.98 | pass (4.5) |
| night | text-2 | surface-2 | 8.38 | pass (4.5) |
| night | text-2 | surface-3 | 7.53 | pass (4.5) |
| night | text-2 | inset | 9.74 | pass (4.5) |
| night | text-3 | bg | 6.11 | pass (4.5) |
| night | text-3 | bg-bar | 6.23 | pass (4.5) |
| night | text-3 | surface | 5.78 | pass (4.5) |
| night | text-3 | surface-2 | 5.39 | pass (4.5) |
| night | text-3 | surface-3 | 4.85 | pass (4.5) |
| night | text-3 | inset | 6.27 | pass (4.5) |
| night | brass | bg | 9.84 | pass (4.5) |
| night | brass | bg-bar | 10.03 | pass (4.5) |
| night | brass | surface | 9.31 | pass (4.5) |
| night | brass | surface-2 | 8.69 | pass (4.5) |
| night | brass | surface-3 | 7.80 | pass (4.5) |
| night | star | bg | 12.39 | pass (4.5) |
| night | star | bg-bar | 12.64 | pass (4.5) |
| night | star | surface | 11.72 | pass (4.5) |
| night | star | surface-2 | 10.94 | pass (4.5) |
| night | star | surface-3 | 9.83 | pass (4.5) |
| night | go | bg-bar | 10.52 | pass (4.5) |
| night | go | surface | 9.75 | pass (4.5) |
| night | go | surface-2 | 9.10 | pass (4.5) |
| night | go | inset | 10.58 | pass (4.5) |
| night | go | go-wash+surface | 8.19 | pass (4.5) |
| night | on-state | go | 10.14 | pass (4.5) |
| night | text | go-wash+surface | 13.11 | pass (4.5) |
| night | pause | bg-bar | 8.71 | pass (4.5) |
| night | pause | surface | 8.08 | pass (4.5) |
| night | pause | surface-2 | 7.54 | pass (4.5) |
| night | pause | inset | 8.77 | pass (4.5) |
| night | pause | pause-wash+surface | 6.89 | pass (4.5) |
| night | on-state | pause | 8.40 | pass (4.5) |
| night | text | pause-wash+surface | 13.31 | pass (4.5) |
| night | finish | bg-bar | 8.72 | pass (4.5) |
| night | finish | surface | 8.09 | pass (4.5) |
| night | finish | surface-2 | 7.55 | pass (4.5) |
| night | finish | inset | 8.77 | pass (4.5) |
| night | finish | finish-wash+surface | 6.61 | pass (4.5) |
| night | on-state | finish | 8.41 | pass (4.5) |
| night | text | finish-wash+surface | 12.78 | pass (4.5) |
| night | stop | bg-bar | 6.15 | pass (4.5) |
| night | stop | surface | 5.71 | pass (4.5) |
| night | stop | surface-2 | 5.33 | pass (4.5) |
| night | stop | inset | 6.19 | pass (4.5) |
| night | stop | stop-wash+surface | 5.08 | pass (4.5) |
| night | on-state | stop | 5.93 | pass (4.5) |
| night | text | stop-wash+surface | 13.90 | pass (4.5) |
| night | text-2 | pause-wash+surface | 7.65 | pass (4.5) |
| night | text-3 | star-wash+surface | 4.94 | pass (4.5) |
| night | text-2 | star-wash+surface | 7.66 | pass (4.5) |
| night | primary-ink | primary-bg | 9.53 | pass (4.5) |
| night | primary-ink | primary-bg-hi | 12.40 | pass (4.5) |
| night | danger-ink | danger-bg | 6.11 | pass (4.5) |
| night | brass | brass-wash+surface-2 | 7.09 | pass (4.5) |
| night | data-1 | surface | 12.24 | pass (3) |
| night | data-2 | surface | 7.54 | pass (3) |
| night | data-3 | surface | 5.08 | pass (3) |
| night | data-4 | surface | 7.57 | pass (3) |
| night | data-5 | surface | 7.89 | pass (3) |
| night | data-6 | surface | 10.29 | pass (3) |
| night | data-7 | surface | 3.52 | pass (3) |
| night | data-8 | surface | 9.64 | pass (3) |
| night | text | field | 16.95 | pass (4.5) |
| night | text-2 | field | 9.74 | pass (4.5) |
| night | text-3 | field | 6.27 | pass (4.5) |
| night | field-line | surface | 3.89 | pass (3) |
| night | field-line | field | 4.22 | pass (3) |
| night | brass-fill | surface | 9.31 | pass (3) |
| night | star | track | 9.79 | pass (3) |
| night | line-2 | surface | 1.63 | decorative |
| night | text-3 | track | 4.83 | pass (3) |
| day | text | bg | 14.94 | pass (4.5) |
| day | text | bg-bar | 13.66 | pass (4.5) |
| day | text | surface | 16.30 | pass (4.5) |
| day | text | surface-2 | 15.07 | pass (4.5) |
| day | text | surface-3 | 13.65 | pass (4.5) |
| day | text | inset | 13.78 | pass (4.5) |
| day | text-2 | bg | 7.40 | pass (4.5) |
| day | text-2 | bg-bar | 6.77 | pass (4.5) |
| day | text-2 | surface | 8.08 | pass (4.5) |
| day | text-2 | surface-2 | 7.47 | pass (4.5) |
| day | text-2 | surface-3 | 6.76 | pass (4.5) |
| day | text-2 | inset | 6.83 | pass (4.5) |
| day | text-3 | bg | 5.28 | pass (4.5) |
| day | text-3 | bg-bar | 4.83 | pass (4.5) |
| day | text-3 | surface | 5.76 | pass (4.5) |
| day | text-3 | surface-2 | 5.33 | pass (4.5) |
| day | text-3 | surface-3 | 4.83 | pass (4.5) |
| day | text-3 | inset | 4.87 | pass (4.5) |
| day | brass | bg | 5.54 | pass (4.5) |
| day | brass | bg-bar | 5.07 | pass (4.5) |
| day | brass | surface | 6.05 | pass (4.5) |
| day | brass | surface-2 | 5.59 | pass (4.5) |
| day | brass | surface-3 | 5.06 | pass (4.5) |
| day | star | bg | 8.85 | pass (4.5) |
| day | star | bg-bar | 8.09 | pass (4.5) |
| day | star | surface | 9.65 | pass (4.5) |
| day | star | surface-2 | 8.93 | pass (4.5) |
| day | star | surface-3 | 8.08 | pass (4.5) |
| day | go | bg-bar | 4.98 | pass (4.5) |
| day | go | surface | 5.94 | pass (4.5) |
| day | go | surface-2 | 5.49 | pass (4.5) |
| day | go | inset | 5.02 | pass (4.5) |
| day | go | go-wash+surface | 5.22 | pass (4.5) |
| day | on-state | go | 6.20 | pass (4.5) |
| day | text | go-wash+surface | 14.31 | pass (4.5) |
| day | pause | bg-bar | 4.95 | pass (4.5) |
| day | pause | surface | 5.91 | pass (4.5) |
| day | pause | surface-2 | 5.47 | pass (4.5) |
| day | pause | inset | 5.00 | pass (4.5) |
| day | pause | pause-wash+surface | 5.18 | pass (4.5) |
| day | on-state | pause | 6.17 | pass (4.5) |
| day | text | pause-wash+surface | 14.29 | pass (4.5) |
| day | finish | bg-bar | 6.40 | pass (4.5) |
| day | finish | surface | 7.64 | pass (4.5) |
| day | finish | surface-2 | 7.07 | pass (4.5) |
| day | finish | inset | 6.46 | pass (4.5) |
| day | finish | finish-wash+surface | 6.75 | pass (4.5) |
| day | on-state | finish | 7.97 | pass (4.5) |
| day | text | finish-wash+surface | 14.39 | pass (4.5) |
| day | stop | bg-bar | 5.75 | pass (4.5) |
| day | stop | surface | 6.86 | pass (4.5) |
| day | stop | surface-2 | 6.35 | pass (4.5) |
| day | stop | inset | 5.80 | pass (4.5) |
| day | stop | stop-wash+surface | 5.99 | pass (4.5) |
| day | on-state | stop | 7.16 | pass (4.5) |
| day | text | stop-wash+surface | 14.24 | pass (4.5) |
| day | text-2 | pause-wash+surface | 7.08 | pass (4.5) |
| day | text-3 | star-wash+surface | 5.13 | pass (4.5) |
| day | text-2 | star-wash+surface | 7.18 | pass (4.5) |
| day | primary-ink | primary-bg | 16.30 | pass (4.5) |
| day | primary-ink | primary-bg-hi | 12.97 | pass (4.5) |
| day | danger-ink | danger-bg | 7.16 | pass (4.5) |
| day | brass | brass-wash+surface-2 | 4.94 | pass (4.5) |
| day | data-1 | surface | 9.65 | pass (3) |
| day | data-2 | surface | 5.32 | pass (3) |
| day | data-3 | surface | 4.72 | pass (3) |
| day | data-4 | surface | 5.83 | pass (3) |
| day | data-5 | surface | 5.48 | pass (3) |
| day | data-6 | surface | 4.27 | pass (3) |
| day | data-7 | surface | 3.05 | pass (3) |
| day | data-8 | surface | 4.47 | pass (3) |
| day | text | field | 17.01 | pass (4.5) |
| day | text-2 | field | 8.43 | pass (4.5) |
| day | text-3 | field | 6.02 | pass (4.5) |
| day | field-line | surface | 3.75 | pass (3) |
| day | field-line | field | 3.91 | pass (3) |
| day | brass-fill | surface | 3.21 | pass (3) |
| day | star | track | 7.37 | pass (3) |
| day | line-2 | surface | 1.94 | decorative |
| day | text-3 | track | 4.40 | pass (3) |

All 158 text and shape pairs pass. The one row marked decorative is a hairline.
Greyed out controls keep `--text-3`, which is at least 4.5 to 1 on every surface, and a dashed edge.

## 4. Type

All three faces are local files in `src/ui/fonts/`, each with its licence text beside it. Nothing
loads from the internet. System fonts stand in if a file is missing.

| Role | Typeface | Licence | Source | Stand-ins |
|---|---|---|---|---|
| The brand, the big position word, screen titles | Michroma Regular (`Michroma-Regular.ttf`) | SIL Open Font License 1.1 (`Michroma-OFL.txt`) | github.com/google/fonts, folder `ofl/michroma` | Bahnschrift, Eurostile, Segoe UI |
| Everything you read: body text, labels, buttons | Inter, variable (`InterVariable.woff2`) | SIL Open Font License 1.1 (`Inter-LICENSE.txt`) | rsms.me/inter | Segoe UI Variable, Segoe UI, system |
| Figures: MB, tokens, times, and code | JetBrains Mono Regular, Medium, SemiBold (`.woff2`) | SIL Open Font License 1.1 (`JetBrainsMono-OFL.txt`) | github.com/JetBrains/JetBrainsMono, folder `fonts/webfonts` | Cascadia Mono, Consolas |

Rules, made for people who do not see small print well:

- Body text is 16 pixels. Nothing a person needs is under 13. Small capital labels are 12 or more.
  These are the sizes at Normal: a person who wants more on the screen can choose Small or Smaller.
- Michroma is only for the brand, the big position word and large screen titles. Section labels
  ("GRAPHICS CARD", "RECENT DECISIONS") are in the body face, semi-bold capitals at 14 pixels.
- No wide letter-spacing under 14 pixels.
- Figures are always in the monospaced face so columns line up.
- Anything you press is at least 44 pixels high. The one exception is the Workspace when its columns
  stand side by side: there the rows and controls are 32 to 36, so more of the work fits.

## 5. Parts

- **Top bar.** Two rows on a computer: the brand, the Safety sign, the padlock and the lamp above;
  the menu below, with a word on every item. Eleven items is the limit: Dashboard, Home, Try it, Proof, Brains,
  Mesh, Workspace, People, Tools, Activity, Safety. On a phone the menu is a grid at the bottom,
  and the open item is marked by a tint. The eleven names are the same at every width.
- **Tabs.** A menu item with several parts shows them as a row of tabs under the menu (Home: Assistant, Reminders, Searches, Games, Paper trading; Brains: Your brains, Models; Tools:
  Tools, Your own tools, Connectors; Activity: Activity, Usage; People: People, Chat, Pool;
  Safety: Overview, Your choices, Safeguards, Other people, Clean up),
  two to a row on a phone so none is hidden.
- **Display settings.** One strip under the top bar on every screen: View (Simple or Detailed),
  Text size (Smaller, Small, Normal, Large, Larger) and Colours (Night, Day, Auto). All three are kept on this PC.
  `src/ui/theme.js` sets them before the page is drawn. Text size is one number (`--scale`: .8,
  .9, 1, 1.125, 1.25) that zooms the whole page, and the layout classes (`le1180`, `le1000`, `le720`)
  are worked out from the window width divided by it, so a larger size reflows like a narrower
  window. Adding `?theme=day`, `?view=detailed` or `?size=larger` to the address shows a look once
  without saving it.
- **Simple and Detailed.** Simple is what a new person sees: the owner switch, whether Atlas is
  busy, the dial with one plain sentence ("Plenty of room", "Some room left", "Nearly full"), and
  the Safety verdict. Detailed adds figures in MB, recent decisions, token counts, timing columns
  and technical details. A part marked `detail-only` or `simple-only` shows in one view only.
- **The lamp.** Shows the owner switch position on every screen, by sign, word and colour. It
  says "No answer" when Atlas is not answering.
- **The Safety sign and the padlock.** The sign is in the top bar only when something needs
  attention ("1 thing needs attention"). The padlock shows only when a PIN is set: closed with
  "Locked", open with "Lock now" while changes are unlocked on this screen.
- **The Safety seal.** The instrument's seal: the ring, arc and star of the mark round a tick
  (green, "Atlas is protected") or a warning sign (amber, "1 thing needs your attention").
- **Lines that open.** A long list (the safeguards, what is refused) shows a sign, a title and a state in
  one line, with the explanation behind "Show more" and at most one button beside it. What could go wrong
  is never only there: the box that asks says it in full before anything is turned off.
- **Choice cards.** A question as the heading ("Where may Atlas send your work?"), then large
  options with a radio mark, a name and one line of meaning. The chosen one has the brass edge.
  The safest or fastest carries a small green tag with the word. Widening a choice asks first;
  narrowing never does.
- **Dialogs.** One helper for every box that asks something. Calm boxes (a PIN, a wider choice)
  have a brass top edge; boxes that lose work have the crimson one. Escape and Cancel always work,
  and focus goes back to the button that opened the box.
- **Not answering.** The page turns grey but stays solid and readable. The switch reads
  "Last known" with the last position, and its keys are dashed, locked and say "Not available now".
- **The owner switch.** A readout (ring, sign, position, plain explanation, report) beside a
  recessed track of four keys. Keys carry verbs (Open, Pause, Finish, Stop) and say which position
  they lead to. The current key is filled with its colour, carries the position name and says
  "You are here". The switch keeps one height in every position. Stop always asks first.
- **The memory dial.** A 220 degree arc, always in the same order: one brass piece for each
  loaded model, a hatched starlight piece for other programs, then an outlined empty piece for
  free memory. In Detailed the free figure is in the middle in MB with a key beside it; in Simple
  the middle is the plain sentence and "about N% free".
- **Models.** Each model carries a fit badge with a sign and words: "Runs well", "Fits, only
  just", "Shares card and memory" (models of experts), "Runs, but not fast" (graphics built into the processor), "Slower, uses memory too", "Slow, no graphics card", "Too big for this computer". Only
  "Runs well" is green; the others are neutral outlines, and "Too big" is dashed. Round chips
  filter the list; the chosen chip has the brass edge. Download progress uses the starlight bar.
- **Workspace.** Three panes: files, the open file, Ask Atlas. The badge beside the workspace
  name always says "Look only" or "Look and change". The open file in the tree and the chosen tab
  carry the brass rule.
- **Code colours.** Keywords are brass, tags and headings starlight, comments the quietest text
  in italics. Strings, numbers and property names are the data palette's teal, violet grey and
  pale sea, mixed towards the text colour. Position colours are never used for code.
- **Before and after.** Lines taken out are tinted violet grey with a minus sign; lines put in
  are tinted teal with a plus sign, and the key above says so in words.
- **Connectors.** Every add goes through a page headed "What leaves this computer". A connector
  not from the list carries an amber "Not from the trusted list" tag wherever it shows.
  Unavailable cards are dashed and dimmed, with the reason in words.
- **Setup.** One idea per page in large type, a line of nine dots (brass ring for here, green
  tick for done), Back, "Skip for now" and one brass Next. The owner switch and "Skip setup for
  now" are always in its bar, and "Run setup again" is in the footer of every screen.
- **The approval prompt.** When Atlas wants to use a tool that changes, sends or runs something,
  it asks in one prompt that looks the same everywhere: what it wants to do in plain words, a risk
  tag with an icon and words ("only looks", "changes something on this PC", "goes out to the
  internet", "runs a program on this PC"), who asked and from where. Running a program is
  the only one drawn in the stop colour. The prompt never answers by accident: its buttons wake
  after a moment, Escape only sets it aside, and a line stays on every screen until the question
  is answered. No is always first (on the left, and on top on a phone) and is the same size and
  weight as Yes; neither is the ready-chosen button. For a program or the internet, Yes is an
  outline in the risk colour, never the filled brass button. "Do not ask again for this tool" is a
  tick box under the buttons, offered only for tools that look or change and never for a tool
  that always asks. For a single command there is instead the tick box "Do not ask again for exactly
  this command in this workspace". It is never ticked for the owner, and the two boxes never show
  together. What was allowed this way is listed on the Tools tab under "Allowed without asking",
  each with its exact words in the mono face and an "Ask me again" button.
- **The PIN box.** It sits over whatever asked for it. Cancelling never loses typed text or closes
  a waiting question: the screen says in one sentence that nothing was done. When the caller
  knows what will happen next, the box says so in one line ("Then Atlas will: save the file
  list.txt"). A wrong PIN is told in the stop colour with a "!" sign, never colour alone.
- **Notices that must not be missed.** A reminder is a card at the bottom right that stays until
  Dismiss is pressed. At most three show at once, and "Dismiss all" appears when there is more
  than one.
- **People.** The two questions (who may use Atlas, and how they reach this computer) are choice
  cards. The link and the one-time code are the only things in the mono face, each with a Copy
  button that has a word on it. A warning that a connection is not encrypted is the red note
  with its first sentence in bold, never colour alone.
- **Pool.** Sharing work with other PCs is a Yes or No choice card that starts on No (Safest), with
  the privacy fact in a note beside it: the owner of the PC that runs a request could see it.
  Another PC is drawn with the server icon, a dot and the words Atlas has for it. A person who is
  really another PC carries a small outlined "PC" tag. Work that left this PC says "Ran on" and
  the PC's name in a small outlined tag beside the brain, in every view. Brains lent by other PCs
  are listed apart from your own, under the name of the PC, and never have a Remove button.
- **The page invited people see** (`src/ui/member/`) carries the same mark, wordmark and Night
  and Day colours in a single column, with 18 pixel text and 52 pixel controls. It follows the
  device's light or dark setting, and loads only files from its own folder.
- **Commands.** The panel sits closed under the editor and opens with one plain sentence saying
  what it is and that a command can change files. Output is plain monospace text with colour
  codes removed, the newest line in view, and every run ends in words (finished, stopped,
  reported a problem).
- **Status words.** A dot and a word, with no border, so they are not mistaken for buttons.
- **Lists you choose from.** The chosen row is a tint with a brass rule on its left, not a solid bar.
- **Icons.** One hand-drawn set in `src/ui/icons.js`: 20 unit grid, 1.6 unit round strokes.
  An icon never stands alone on a button: there is always a word beside it.
- **Motion.** The dial eases to its value, the switch ring swings once when the position changes,
  a caret blinks only while an answer is being written. All of it stops when the PC asks for
  reduced motion.

### Rules added in round 11

- **A setup step that is already done says so.** It names what it found ("You already have a brain: ..."), says "Nothing more is needed here. Press Next.", and folds any further choices under one line ("Add another"). No step sends the person to another screen without saying so first and saying how to come back.
- **The main button does the work.** In the setup guide, whatever the person ticked, picked or typed on a page is applied by the main button before it moves on ("Add these 2 and continue", "Use this one and continue"). While that is under way the button shows it is working, and Back, Skip and Close cannot be pressed. If something fails the page stays, the reason is on that row, and the button reads "Continue". A row that is done is a plain row marked "Added", not a tick box.
- **Folder chooser.** "New folder" sits beside the path; it is off at the top list with a line saying why. Enter makes, Escape cancels, and the core's own words are shown when it cannot be made.
- **A finished picture** always has three buttons under it: "Keep this picture" (main), "Show in folder", "Save a copy as...", and one honest line about when Atlas deletes its own copy. After keeping, the button reads "Kept" and the line says where. A picture that is gone is said in words, never shown as a broken image.
- **Answers.** Every piece of code has a small bar: its language, "Copy", and a way to save it ("Save as a file..." in a workspace, "Save a copy as..." elsewhere). A finished answer ends with "Copy answer". Text in answers can always be selected. Files a brain made or changed are listed under the answer with "Open". Notes from the core stand under the answer as a calm line, with "Why?" where an explanation helps.
- **Follow the newest words** (`follow.js`). Wherever text arrives a little at a time, the view stays at the bottom only while the person is there. Scrolling up, or selecting text, stops it at once; returning to the bottom starts it again; a pill "New words below" offers the way down. Arriving words are added to the text that is there and never rebuild it, so a selection survives.
- **Handles between columns** (`splitter.js`). A 14 px handle with a short grip that turns brass on hover, focus and drag. Arrow keys move it 24 px, Home and End go to the limits, a double click puts it back. Sizes are remembered on this PC. A side column can be folded to a 48 px strip with one button that brings it back. Narrow windows stack as before, with no handles.
- **Stop is always in sight.** While an answer is being written in Ask Atlas, Stop stands where Send was, not inside the scrolling answers.
- **Approvals with detail.** When a tool sends more than one sentence, everything it would send is shown under the summary in a monospace box that scrolls (at most 40% of the window height) and wraps.

## 6. Do and do not

Do:

- Use brass sparingly: the mark, the active menu item, the chosen row, focus rings, main buttons at
  Night, and the Atlas models piece of the dial.
- Keep the four position colours for the owner switch and for results only.
- Draw charts from the data palette only.
- Show a state by a sign or a word as well as by colour.
- Add colours as tokens in both themes, and check their contrast.
- Keep clear space of at least the star's width round the mark.

Do not:

- Use any animal or mascot, or red or coral as a brand colour.
- Use purple to blue gradients, sparkle icons, glowing blobs or chat bubble logos.
- Stretch, tilt, outline or re-colour the mark outside the files given. Do not add a bar to the A.
- Load a font, script or picture from the internet.
- Put raw colour values in a component.
- Use a position colour or brass as a chart series.
- Set sentences or small labels in Michroma, or figures in a face that is not monospaced.
- Put an icon on a button without a word, or put needed information only in a hover tip.
