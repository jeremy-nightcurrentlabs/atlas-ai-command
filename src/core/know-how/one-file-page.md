A web page in one file that works without internet
Rules that are often broken:
- Everything is inside the one .html file: styles in `<style>`, code in `<script>`. No links to other sites: no fonts, no libraries, no pictures from the internet. They fail without a connection.
- A page opened by double click cannot fetch other files and cannot import modules from files. Keep the code in one plain `<script>` and data inside it.
- Put the `<script>` at the end of the body, so the elements it looks for exist already.
- Pictures: draw them with canvas, SVG, CSS or emoji. Sounds: make them with Web Audio (how_to "play-tune").
- Without the viewport line a phone shows the page tiny.

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>My page</title>
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; min-height: 100%; }
  body { font-family: system-ui, "Segoe UI", Arial, sans-serif; background: #10151f; color: #eef; display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 16px; }
  button { font: inherit; padding: 8px 16px; border: 0; border-radius: 8px; background: #2d6cdf; color: white; cursor: pointer; }
  button:focus-visible { outline: 3px solid #ffd040; }
  #stage { width: min(100%, 800px); aspect-ratio: 16 / 9; background: #1c2740; border-radius: 12px; }
</style>
</head>
<body>
<h1>My page</h1>
<div id="stage"></div>
<p><button id="go">Start</button> <span id="status" aria-live="polite">Ready.</span></p>
<script>
'use strict';
const status = document.getElementById('status');
document.getElementById('go').addEventListener('click', () => { status.textContent = 'Started.'; });
</script>
</body>
</html>
```

To check it: the file must not contain "http://" or "https://" in `src=`, `href=`, `url(` or `import`.
