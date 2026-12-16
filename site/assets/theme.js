// Applies the saved or system theme before first paint. Load it in <head>,
// without "defer".
(function () {
  "use strict";
  var light = window.matchMedia("(prefers-color-scheme: light)").matches;
  var theme = light ? "light" : "dark";
  try {
    theme = localStorage.getItem("unmetered-site-theme") || theme;
  } catch {
    /* storage unavailable */
  }
  document.documentElement.dataset.theme = theme;
})();
