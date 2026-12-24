# The website of Atlas AI Command

`content/` holds the pages, `assets/` the look, the pictures and the fonts, `src/` the builder. No packages are needed, only Node.js 20 or newer.

- `node src/build.mjs` builds the site into `dist/` and lists broken links, missing pictures and other problems. With `--strict` it fails on a problem.
- `node src/refresh.mjs` first fetches the newest release and Atlas's changelog, then builds. GitHub does both after each change here and after each new version of Atlas, and puts the result on atlasaicommand.com (`.github/workflows/website.yml`).
- The rules for words and pages are in `BRIEF.md`.

`dist/` is the whole website. Any host for plain files can serve it.
