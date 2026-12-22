// Sets the look before the page is drawn, so the wrong one never flashes:
//   colours   Auto (follow this PC), Night or Day
//   text size Smaller, Small, Normal, Large or Larger (the whole interface grows through one variable, --scale)
//   view      Simple (the default) or Detailed
// Each choice is remembered on this PC only. For checking a look without changing the saved
// choice, add ?theme=day, ?size=larger or ?view=detailed to the address.
(function () {
  var root = document.documentElement;
  var mq = window.matchMedia('(prefers-color-scheme: light)');
  var SCALE = { smaller: .8, small: .9, normal: 1, large: 1.125, larger: 1.25 };
  var forced = {};
  try {
    var m = /[?&]theme=(night|day)\b/.exec(location.search); if (m) forced.theme = m[1];
    m = /[?&]size=(smaller|small|normal|large|larger)\b/.exec(location.search); if (m) forced.size = m[1];
    m = /[?&]view=(simple|detailed)\b/.exec(location.search); if (m) forced.view = m[1];
  } catch (e) { /* no address */ }

  function read(key, allowed, fallback) {
    try { var v = localStorage.getItem(key); return allowed.indexOf(v) >= 0 ? v : fallback; } catch (e) { return fallback; }
  }
  function write(key, value, fallback) {
    try { if (value === fallback) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch (e) { /* private window */ }
  }
  function theme() { return forced.theme || read('atlas-theme', ['night', 'day'], 'auto'); }
  function size() { return forced.size || read('atlas-size', ['smaller', 'small', 'large', 'larger'], 'normal'); }
  function view() { return forced.view || read('atlas-view', ['detailed'], 'simple'); }

  // The layout follows the room there really is: the window width divided by the text size.
  var STEPS = [1180, 1000, 720];
  function fit() {
    var w = window.innerWidth / (SCALE[size()] || 1);
    for (var i = 0; i < STEPS.length; i++) root.classList.toggle('le' + STEPS[i], w <= STEPS[i]);
  }
  function apply() {
    var c = theme();
    root.setAttribute('data-theme', c === 'auto' ? (mq.matches ? 'day' : 'night') : c);
    root.setAttribute('data-theme-choice', c);
    root.setAttribute('data-size', size());
    root.style.setProperty('--scale', String(SCALE[size()] || 1));
    root.setAttribute('data-view', view());
    fit();
  }
  function tell() { try { window.dispatchEvent(new Event('atlas-look')); } catch (e) { /* old browser */ } }

  window.atlasTheme = {
    get: theme,
    set: function (mode) { delete forced.theme; write('atlas-theme', mode === 'night' || mode === 'day' ? mode : 'auto', 'auto'); apply(); tell(); },
  };
  window.atlasLook = {
    size: size,
    setSize: function (s) { delete forced.size; write('atlas-size', SCALE[s] ? s : 'normal', 'normal'); apply(); tell(); },
    view: view,
    setView: function (v) { delete forced.view; write('atlas-view', v === 'detailed' ? 'detailed' : 'simple', 'simple'); apply(); tell(); },
  };
  if (mq.addEventListener) mq.addEventListener('change', apply); else if (mq.addListener) mq.addListener(apply);
  window.addEventListener('resize', fit);
  apply();
})();
