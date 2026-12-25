# The website of Atlas AI Command

`content/` holds the pages, `assets/` the look, the pictures and the fonts, `src/` the builder. No packages are needed, only Node.js 20 or newer.

- `node src/build.mjs` builds the site into `dist/` and lists broken links, missing pictures and other problems. With `--strict` it fails on a problem.
- `node src/refresh.mjs` first fetches the newest release, Atlas's changelog and the badges for `about.html`, then builds. A badge that is not a plain drawing, or cannot be had, is left out and words stand there (`src/badges.mjs`). GitHub does both after each change here and after each new version of Atlas, and puts the result on atlasaicommand.com (`.github/workflows/website.yml`).
- `node --test test/*.test.mjs` checks the finished pages against each other: addresses, structured data, fingerprints, the security policy, search and lists. It also checks the names of buttons and the numbers of models against Atlas's own code, and that no file gets much heavier.
- The builder also makes what search engines and assistants read: structured data (`src/schema.mjs`), a plain text copy of every page (`src/text.mjs`), `llms.txt`, the sitemap with real dates, a feed of versions, `search.json` and `security.txt`.
- The rules for words and pages are in `BRIEF.md`.

`dist/` is the whole website. Any host for plain files can serve it.

The layout, search, plain text copies and checks took ideas from the open source websites of [Terminal Email](https://github.com/forwardemail/terminalemail.com) and [Privacy Ratings](https://github.com/privacyratings/privacyratings.com). No code or text of theirs is used.
