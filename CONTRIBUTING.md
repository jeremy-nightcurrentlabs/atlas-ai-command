# Contributing

Thank you for wanting to help. Atlas AI Command is in beta, so the most useful
things right now are: trying it on your own computer and reporting what happened, and testing
on systems the maintainers do not have (macOS, Linux desktops, AMD and Intel graphics cards). To only try Atlas, use a
file from the [releases page](https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/releases); you need the steps below to change it.

With an AMD or Intel card, the most helpful report says: the name and memory of the card as the Dashboard shows them, your system, and
whether a small text model answers.

## Before you start

- Read `README.md`, `docs/ARCHITECTURE.md` and `SECURITY.md`.
- For anything larger than a small fix, open an issue first and say what you plan to do.
- Security problems: see `SECURITY.md`. Do not open a public issue.

## Setting up

You need Node.js 24 or newer and git.

```
git clone https://github.com/jeremy-nightcurrentlabs/atlas-ai-command.git
cd atlas-ai-command
npm install
npm test
```

`npm test` needs no graphics card and no model: it uses stand-in engines and a pretend card.
It must pass before and after your change.

To see the screens without loading a real model: `node tools/dev/demo.ts` starts Atlas with
pretend engines and prints the address to open. `node tools/dev/demo-mesh.ts` does the same with four linked PCs.

## Rules for changes

- **Plain words.** The people who use Atlas are not programmers. Text on screen says what
  happened and what to do next, with no jargon.
- **No new packages in the core.** `src/core` uses only what is built into Node.js. This is a
  security decision, not a style preference.
- **No build step.** TypeScript is run directly by Node.js; the screens are plain HTML, CSS and
  JavaScript modules.
- **Tests come with the change.** A fix has a test that failed before it. A feature has tests
  for what it promises.
- **Say what you ran.** In the pull request, say which system you tested on and what you could
  not test. "Not tested on macOS" is a perfectly good sentence.
- **Keep the design rules in `SECURITY.md`.**
- **The look.** The brand and its rules are in `docs/BRAND.md`. Both themes, Night and Day, must
  be right, and the screens must stay easy for older, non-technical people.

## Licence

By contributing you agree that your contribution is released under the MIT licence in `LICENSE`.
