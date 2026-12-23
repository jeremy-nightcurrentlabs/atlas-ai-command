// Remembers how the owner likes the screens: text size, colours, view, column widths, the brain last chosen.
// The core keeps these with its other settings. The browser's own storage would lose them, because it belongs
// to one web address and Atlas gets a new one (another port) each time it starts.
// kept.js, loaded just before this file, comes from the core and carries what was kept so far.
(function () {
  var kept = window.atlasKept || {};
  var changed = {};
  var timer = 0, sending = false;

  function send(leaving) {
    clearTimeout(timer); timer = 0;
    var keys = Object.keys(changed);
    if (!keys.length || (sending && !leaving)) return;
    var now = changed; changed = {}; sending = true;
    // What could not be kept is tried again, unless it was changed once more in the meantime.
    var again = function () { sending = false; for (var k in now) if (!(k in changed)) changed[k] = now[k]; timer = setTimeout(send, 5000); };
    fetch('/api/screens', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', keepalive: !!leaving, body: JSON.stringify(now) })
      .then(function (r) { if (r.status >= 500 || r.status === 401) return again(); sending = false; if (!r.ok) console.warn('A choice could not be kept (' + r.status + ').'); if (Object.keys(changed).length) send(); }, again);
  }
  function put(key, value) {
    if ((key in kept ? kept[key] : null) === value) return;
    if (value === null) delete kept[key]; else kept[key] = value;
    changed[key] = value;
    if (!timer) timer = setTimeout(send, 150);       // dragging a column changes it many times a second
  }
  window.addEventListener('pagehide', function () { send(true); });

  window.atlasKeep = {
    get: function (key) { return key in kept ? kept[key] : null; },
    set: function (key, value) { put(key, String(value)); },
    remove: function (key) { put(key, null); },
  };
})();
