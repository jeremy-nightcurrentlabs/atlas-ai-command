// Sets the look before the page is drawn, so the wrong one never flashes:
//   colours   Auto (follow this PC), Night or Day
//   text size Smaller, Small, Normal, Large or Larger (the whole interface grows through one variable, --scale)
//   view      Simple (the default) or Detailed
// Each choice is remembered on this PC only, by the core (keep.js). For checking a look without changing the saved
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
    var v = window.atlasKeep.get(key); return allowed.indexOf(v) >= 0 ? v : fallback;
  }
  function write(key, value, fallback) {
    if (value === fallback) window.atlasKeep.remove(key); else window.atlasKeep.set(key, value);
  }
  function theme() { return forced.theme || read('atlas-theme', ['night', 'day'], 'auto'); }
  function size() { return forced.size || read('atlas-size', ['smaller', 'small', 'large', 'larger'], 'normal'); }
  function view() { return forced.view || read('atlas-view', ['detailed'], 'simple'); }

  function side() { return read('atlas-side', ['small'], 'full'); }

  // The layout follows the room there really is: the window width divided by the text size, without the menu at the left.
  // The Mesh window has no menu. In a window that is not wide the menu folds to its pictures by itself.
  var STEPS = [1180, 1000], alone = /mesh\.html$/.test(location.pathname);
  function fit() {
    var w = window.innerWidth / (SCALE[size()] || 1), phone = w <= 720, rail = !phone && !alone && (side() === 'small' || w <= 1100);
    var room = phone || alone ? w : w - (rail ? 60 : 224);
    root.classList.toggle('le720', phone);
    root.classList.toggle('rail', rail);
    root.classList.toggle('rail-only', !phone && !alone && w <= 1100);
    for (var i = 0; i < STEPS.length; i++) root.classList.toggle('le' + STEPS[i], room <= STEPS[i]);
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
    side: side,
    setSide: function (s) { write('atlas-side', s === 'small' ? 'small' : 'full', 'full'); apply(); tell(); },
    view: view,
    setView: function (v) { delete forced.view; write('atlas-view', v === 'detailed' ? 'detailed' : 'simple', 'simple'); apply(); tell(); },
  };
  if (mq.addEventListener) mq.addEventListener('change', apply); else if (mq.addListener) mq.addListener(apply);
  window.addEventListener('resize', fit);
  apply();
})();
