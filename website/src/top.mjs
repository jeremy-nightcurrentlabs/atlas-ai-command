// The top of every page: the row with Search, Light or dark, Language, Share and Menu, and the two panels that open from it.
// Pure functions that return HTML. Every address starts with "/" (the builder makes it relative), and every English
// text stands in the HTML, where the builder finds it to translate. The styles are in assets/site.css.
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const icon = (inside, name = '') => `<svg${name && ` class="${name}"`} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inside}</svg>`;

// The small A marks "Auto". The style shows it only then.
const A = '<path class="a-back" d="m15.5 22.5 3.5-9 3.5 9M17 19.5h4"/><path class="a" d="m15.5 22.5 3.5-9 3.5 9M17 19.5h4"/>';
const ICON = {
  search: icon('<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>'),
  sun: icon(`<circle cx="12" cy="12" r="4" fill="currentColor"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4"/>${A}`, 'sun'),
  moon: icon(`<path fill="currentColor" d="M10 3.5a8.7 8.7 0 1 0 10.5 10.5A8 8 0 0 1 10 3.5Z"/>${A}`, 'moon'),
  globe: icon('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18"/>'),
  share: icon('<path d="M12 15V3M7.5 7 12 2.5 16.5 7M7 11H5v10h14V11h-2"/>'),
  menu: icon('<path d="M4 6h16M4 12h16M4 18h16"/>'),
  close: icon('<path d="m6 6 12 12M18 6 6 18"/>'),
};

/** The whole <header>. nav: [[url, label]…] (p may be given and is not needed), logo: HTML, here(url): ' aria-current="page"' or '', langs: the list for langPanel, or nothing. */
export function header({ nav, logo, here = () => '', langs = [] }) {
  const find = here('/search.html'), get = here('/download.html');
  return `<header class="top"><div class="wrap">${logo}
<nav id="nav" aria-label="Main"><ul>${nav.map(([u, n]) => `<li><a href="${esc(u)}"${here(u)}>${esc(n)}</a></li>`).join('')}<li class="get-in"><a class="btn primary" href="/download.html"${get}>Download</a></li></ul></nav>
<div class="tools"><a class="tool find" href="/search.html"${find} title="Search this site">${ICON.search}<span>Search</span></a>
<button class="tool theme" type="button" title="Light or dark colors">${ICON.sun}${ICON.moon}<span class="is-auto">Auto</span><span class="is-light">Light</span><span class="is-dark">Dark</span></button>
${langs.length > 1 ? `<button class="tool" type="button" popovertarget="site-languages" title="Read this page in another language">${ICON.globe}<span>Language</span></button>
` : ''}<button class="tool" type="button" popovertarget="share-page" title="Share this page">${ICON.share}<span>Share</span></button></div>
<a class="btn primary get" href="/download.html"${get}>Download</a>
<button class="tool menu" type="button" aria-expanded="false" aria-controls="nav" title="Menu">${ICON.menu}<span>Menu</span></button></div></header>`;
}

const panel = (id, title, inside) => `<div class="pop" id="${id}" popover role="dialog" aria-labelledby="${id}-title"><div class="pop-top"><p id="${id}-title">${title}</p><button class="tool" type="button" popovertarget="${id}" popovertargetaction="hide" aria-label="Close" title="Close">${ICON.close}</button></div>
${inside}</div>`;

/** The places that a page can be shared to, as [name, address]. Mastodon has a small form, because each server has an address of its own. */
export function shareLinks({ title, url, description = '' }) {
  const q = o => Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&'), both = `${title}\n${url}`;
  return [
    ['Email', `mailto:?${q({ subject: title, body: [description, url].filter(Boolean).join('\n\n') })}`],
    ['WhatsApp', `https://wa.me/?${q({ text: both })}`],
    ['Telegram', `https://t.me/share/url?${q({ url, text: title })}`],
    ['Bluesky', `https://bsky.app/intent/compose?${q({ text: both })}`],
    ['X', `https://x.com/intent/post?${q({ text: title, url })}`],
    ['Reddit', `https://www.reddit.com/submit?${q({ url, title })}`],
    ['Hacker News', `https://news.ycombinator.com/submitlink?${q({ u: url, t: title })}`],
    ['LinkedIn', `https://www.linkedin.com/sharing/share-offsite/?${q({ url })}`],
    ['Facebook', `https://www.facebook.com/sharer/sharer.php?${q({ u: url })}`],
  ];
}

/** The panel of the Share button. url is the full public address of the page, title and description are in the language of the page. */
export function sharePanel({ title, url, description }) {
  return panel('share-page', 'Share this page', `<div class="row js-only"><input type="text" class="address" readonly value="${esc(url)}" aria-label="Address of this page"><button class="btn copy-link" type="button">Copy link</button></div>
<button class="btn share-app" type="button" data-title="${esc(title)}" hidden>Share with an app on this device</button>
<ul class="places">${shareLinks({ title, url, description }).map(([n, u]) => `<li><a href="${esc(u)}"${u.startsWith('mailto:') ? '' : ' target="_blank" rel="noopener noreferrer"'}>${n}</a></li>`).join('')}</ul>
<form class="mastodon js-only" method="dialog" data-text="${esc(`${title}\n${url}`)}"><label for="share-mastodon">Mastodon: the address of your server</label><div class="row"><input id="share-mastodon" type="text" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="mastodon.social" required><button class="btn" type="submit">Open</button></div></form>
<p class="fine">These are plain links. Nothing is loaded from those sites, and they learn nothing, until you press one.</p>`);
}

/** The line at the end of every page. */
export const shareEnd = () => `<aside class="share-end"><div class="wrap"><p>Do you know somebody who could use this page?</p><button class="btn" type="button" popovertarget="share-page">${ICON.share}<span>Share this page</span></button></div></aside>`;

/** The panel of the Language button. langs: [{ code, name, href, dir }…], current: a code, translated: HTML for the line below the list. */
export function langPanel({ langs, current, translated }) {
  return panel('site-languages', 'Language', `<ul class="langs">${langs.map(l => `<li><a href="${esc(l.href)}" lang="${esc(l.code)}" hreflang="${esc(l.code)}" dir="${esc(l.dir ?? 'ltr')}"${l.code === current ? ' aria-current="true"' : ''}>${esc(l.name)}</a></li>`).join('')}</ul>${translated ? `
<p class="fine">${translated}</p>` : ''}`);
}

/** Every text that assets/site.js writes. The builder puts the translations into <script type="application/json" id="t">. Words in {…} are filled in and stay as they are. */
export const JS_STRINGS = [
  'Colors: Auto, as on this device. Press to change.',
  'Colors: Light. Press to change.',
  'Colors: Dark. Press to change.',
  'Colors: Auto, as on this device',
  'Colors: Light',
  'Colors: Dark',
  'Copy',
  'Copied',
  'Selected',
  'Copy: {text}',
  'Copy the fingerprint',
  'Copy the fingerprint of the {file} file',
  'Table: {name}',
  'A table that goes on to the side',
  'This page is also in {language}.',
  'Close',
  'Type the address of your server, such as mastodon.social',
  'Search',
  'Search the site',
  'For example: remove Atlas',
  'Results',
  'Results: {count}',
  'Results: {count}. The best {shown} are shown.',
  'No place has all of these words. These come closest.',
  'Nothing found. Try one other word.',
  'The search list could not be loaded. The Guides page lists every guide.',
  'The next steps are now shown on this page.',
  'Enlarge the picture',
  'Full size',
  'Previous picture',
  'Next picture',
  'Picture {n} of {all}',
  'Type or paste the message you see',
  'The words stay in this browser.',
  'Report the problem',
  'Send this page to my PC',
  'Writing an answer.',
  'The answer is finished.',
  'Held. The answer was finished, and the card is free.',
  'Held. Nothing new starts.',
  'Finishing this answer. Nothing new starts.',
  'Loading the model again, then on from the same word.',
  'Loading the model for a new answer.',
  'Paused. The card is free and the place is kept.',
  'Stopped. This answer is over, and the card is free.',
  'Runs well',
  'Fits, only just',
  'Shares card and memory',
  'Slower, uses memory too',
  'Slow, no graphics card',
  'Too big for this computer',
  '{fit} of {count} models are not too big.',
];
