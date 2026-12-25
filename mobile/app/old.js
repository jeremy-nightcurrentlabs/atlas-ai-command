// Written for old web views, where app.js can not even be read. Android updates its web view like an app; without that, say so.
(function () {
  if (typeof String.prototype.replaceAll === 'function') return;   // since Chrome 85
  document.addEventListener('DOMContentLoaded', function () {
    var box = document.getElementById('problem');
    box.textContent = 'This phone has an old version of "Android System WebView", which shows the pages of this app. Update it in the Play Store, then open Atlas again.';
    box.hidden = false;
  });
})();
