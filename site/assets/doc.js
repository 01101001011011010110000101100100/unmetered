// Theme toggle for the policy pages. No tracking, no network.
(function () {
  "use strict";
  var root = document.documentElement;
  var button = document.getElementById("theme");
  if (button)
    button.addEventListener("click", function () {
      var next = root.dataset.theme === "dark" ? "light" : "dark";
      root.dataset.theme = next;
      try {
        localStorage.setItem("unmetered-site-theme", next);
      } catch {
        /* storage unavailable */
      }
    });
})();
