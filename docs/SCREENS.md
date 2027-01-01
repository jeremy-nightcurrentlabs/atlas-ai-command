# How a screen is drawn

The short rules for anyone who changes a screen. The brand itself is in [BRAND.md](BRAND.md).

**The aim:** pick a model, open a project, start building. A screen shows the one thing it is for, large and first. Everything else
is quieter, smaller, or one press away.

## The frame

- The menu is a column at the left. It folds to its pictures by a button, and by itself in a window that is not wide. The parts of a screen stand in the menu too, under its name; only when the menu is folded, or at the bottom of a narrow window, are they a bar above the title.
- A screen uses the whole width of the window, with the menu open or folded. Lists and settings stand in columns where there is room; running text keeps a length that is easy to read.
- Below 720 pixels the menu goes to the bottom and the brand to a bar at the top.
- `theme.js` sets the classes `le1180` and `le1000` from the room **beside** the menu, and `le720` from the window. Use these classes, not
  media queries: they follow the text size too.
- A screen begins with `.page-head`: an `h1`, and one short line (`.lead`). What acts on the whole screen stands at the right of the title.

## Settings stand where they matter

- A setting that belongs to one thing stands beside that thing.
- The settings of a whole screen are behind its "Settings" button, which opens a panel at the side. They are listed in
  `page-settings.js`. The button is put there by itself.
- The same setting may stand on several screens. It is one value in the core, and widening it asks the same question everywhere.

## Features people would miss

- A useful feature that does not stand in sight is told with `addTip()` (`tips.js`; those of the Workspace are in `ws-features.js`). It then
  stands in the list behind "Features", and it may come as a tip.
- A tip comes at most once a day on all screens together, at a calm moment that fits, and never again after a no. Do not build another
  kind of hint card.
- What lets a model do more stands in the list only. It is never pushed with a tip.

## Looks

- Colours, corners and sizes come from `tokens.css`. No screen names a colour. Night and Day must both be right.
- One gold button on a screen at most: the thing one came to do. A list where every row has a gold button has none.
- Titles are in normal letters, never capitals. Michroma is only the wordmark.
- Text is 15 pixels, quieter text 13.5, nothing under 12. Weights: 400 to read, 550 for labels, 600 for names and titles.
- Figures that change stand in `font-variant-numeric: tabular-nums`. The typewriter face is for code, paths and commands.
- A panel is one flat surface with a hairline. No panel inside a panel: part it with space or a hairline. A list is rows, not a stack
  of boxes.
- No stripe at the edge of a box, no hatching for "nothing here", no colour wash that means nothing.
- Something empty says in one line what will be there, and offers the button that makes it so.
- The four state colours mean a state, always with a word or a sign.
- Buttons are `--ctl-h` high (38 pixels, 44 in a narrow window). `.btn.small` is for rows.
- Motion is short (under 0.2 seconds) and only answers a press.

## Words

Plain, short, in the present. Say it once: when the title and the button already say it, the sentence goes. A new English text needs its
translations: see [TRANSLATING.md](TRANSLATING.md).
