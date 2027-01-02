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

```sh
git clone https://github.com/jeremy-nightcurrentlabs/atlas-ai-command.git
cd atlas-ai-command
npm install
npm test
```

`npm test` needs no graphics card and no model: it uses stand-in engines and a pretend card.
It must pass before and after your change.

It runs the linters first. On their own they are `npm run lint`, or one of its three parts:

- `npm run lint:code`: xo, for the code, the JSON files, the pages and the styles. What it looks for is in `xo.config.js`.
- `npm run lint:format`: Prettier. Files from before it was used here are listed in `.prettierignore`.
- `npm run lint:md`: remark, for every Markdown file, with the links between them.

Commit messages are checked when you commit: see [Commit messages](#commit-messages).

GitHub runs all of it again for every change (`.github/workflows/ci.yml`), and also searches for passwords and keys.

To see the screens without loading a real model: `node tools/dev/demo.ts` starts Atlas with
pretend engines and prints the address to open. `node tools/dev/demo-mesh.ts` does the same with four linked PCs.

## Rules for changes

- **Plain words.** The people who use Atlas are not programmers. Text on screen says what
  happened and what to do next, with no jargon.
- **Languages.** Write English in the code, and nothing else. The other 24 languages stand in
  `src/ui/words/`: [docs/TRANSLATING.md](docs/TRANSLATING.md).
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

## Commit messages

One line that says what changed, in the style of [Conventional Commits](https://www.conventionalcommits.org):

```text
feat(home): add shared shopping lists
fix(workspace): keep undo after a file is renamed
docs: explain how to link two PCs
```

- **The kind first:** `feat` for something new, `fix` for a repair, `perf` for faster, `docs`, `test`, `ci`, `build`, `refactor`, `style`, `chore` or `revert`.
- **Then the part of Atlas, if there is one:** for example `workspace`, `agent`, `home`, `models`, `mesh`, `voice`, `mobile`, `website`, `installer`, `i18n` or `security`.
- **Then what it does:** as an order ("add", not "added"), in small letters, with no full stop, and at most 72 characters in all.
- **One change in each commit.** Needing "and" often means it is two.
- The reason, and anything else worth knowing, goes below an empty line.

`npm install` switches the check on. `npm run lint:commits` tries everything that is not on main yet.

## Licence

By contributing you agree that your contribution is released under the MIT licence in `LICENSE`.
