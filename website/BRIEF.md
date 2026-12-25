# Brief: atlasaicommand.com

The rules for the words and pages of the website.

## Goal

A visitor who is not technical understands what Atlas AI Command does, trusts what the site says, installs it, and can do every main thing with a guide beside them. Everyone who visits is a possible user, so **what the site claims must match what Atlas really does**.

## Where things are

- Atlas's code is in this repository. Use README.md, CHANGELOG.md, SECURITY.md and `docs/`, and check against the code. The words on Atlas's buttons are in `src/ui/*.js`. **When the documents and the code differ, the code wins.**
- The site is in `website/`. Pages are in `content/`. `node src/build.mjs` builds `dist/` and lists problems.
- To see the real screens with pretend models: `node tools/dev/demo.ts`, `demo-mesh.ts` for four linked PCs, `demo-proof.ts` for the Proof screen in every state.

## Rules for the words

1. Write for a smart person who has never run an AI model. Explain a term the first time ("a brain is a model that can answer or draw"). Say what to press, then what you will see.
2. Use the exact words of the buttons and screens, in `<b class="ui">…</b>`. Walk through each guide in the running demo, or read the screen's code, before you write a step. Never invent a button.
3. Be honest. Label what has not been tried for real: AMD and Intel cards, Shared Model Split across two cards, linking and sharing between real PCs, ChatGPT and Grok sign-in with real accounts, videos, real Matrix servers, a real GitHub account, searches with real keys. README's "What works today" and "What has been tested" are the starting point.
4. No superlatives, slogans, invented numbers, quotes from users, or comparisons with other products. A number needs a source in the repository.
5. American spelling. Short sentences. No long dashes (the build refuses them), no emoji, no exclamation marks. Never use the phrase "it's not X, it's Y".
6. No names of people, computers, keys, tokens or private addresses in text or pictures. Made-up examples only.
7. A section says something new. Do not repeat what another guide covers: link to it.

## Rules for the pages

Every page is an HTML fragment that starts with a JSON header in a comment:

```html
<!--{"title":"Inviting people","nav":"Invite people","head":"How to invite family and friends to your Atlas","description":"One or two plain sentences, 120 to 160 characters.","group":"share","order":1}-->
```

More keys: `head` is the title in the browser and in search results (at most 60 characters, with the words people search for), `lead` is the first sentence on the page when it differs from the description, `words` are extra words for the search, `og` picks a sharing picture from `assets/og/`, `noindex` keeps a page out of search engines. A description has 120 to 160 characters. The build checks all of this.

`group` (start, make, share, care) and `order` are for guides only. The builder adds the h1, the lead (the description, or `"lead"` if given), the list of guides, "On this page" and the links to the next guide. So **do not write an h1**. Start with one or two sentences or go straight to the first section.

- Every `<h2>` has a short `id`. Links are written from the top of the site: `/guides/models.html`, `/tested.html#cards`.
- Steps: `<ol class="steps"><li><p>…</p></li></ol>`. Commands: `<pre><code>…</code></pre>` (a Copy button is added).
- A note: `<div class="note"><strong>Title</strong><p>…</p></div>`; `note warn` when somebody could lose work, money or privacy. At most two or three on a page.
- A table: `<div class="table"><table class="stack"><thead>…</thead><tbody><tr><th scope="row">…`.
- Troubleshooting: `<details><summary>What went wrong</summary><p>…</p></details>`.
- How far something was tried: `{{state:real}}` (tried on real hardware), `{{state:works}}`, `{{state:partly}}`, `{{state:standin}}`, `{{state:planned}}`. Put it at the top of a guide or behind a feature.
- New in a version: `{{since:0.1.0-beta.3}}`. It shows "Comes with beta 3" and disappears by itself once that version is on the releases page. Beta 3 has: linking PCs with one button, updating inside Atlas, ChatGPT and Grok sign-in, Shared Model Split. The Home screen (assistant, searches, games) is on main only: `{{since:0.1.0-beta.4}}`. Beta 2 brought Proof, "Point at it", pictures in a request. **Do not write "coming soon" in words**, the label does that.
- Never write a fixed version number for the download. Link to `/download.html`.
- Pictures: `{{shot:name|Alt text that says what is on it|Optional caption}}`. Ready: dashboard, dashboard-busy, setup, try, proof, brains, models, people, tools, connectors, usage, safety, safeguards, home, home-searches, home-games, mesh, pool, workspace. Take a new one when a guide needs it (for example a filled-in form or the question that asks for approval). One or two a guide.
- No inline styles, scripts or new CSS. The security policy of the site blocks them. Every answer in a `<details>` gets an address of its own from its question; give it an `id` when others link to it.
- The first sentence of a section answers its heading by itself, so that it can be quoted.

## The features page

`features.html` is a wide page: `<div class="wrap">`, its own `<h1>` and `<p class="lead">`, a `<ul class="jump">` with links to the groups, then for each group `<section class="group"><h2 id="…">…</h2>` and one `<div class="feature"><h3>Name</h3><p>What it does, one or two sentences, with a link to its guide.</p><div class="tags">{{state:…}}{{since:…}}</div></div>` per feature. Give it top room by copying the wrapper of `content/guides/index.html`.

## Done when

The pages build with no problems, every step was seen in the demo or in the code, and each page was looked at once at 1280 and once at 390 pixels wide.
