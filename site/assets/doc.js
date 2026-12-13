// Theme toggle and GitHub links for the policy pages. No tracking, no network.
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

  // On <user>.github.io/<repo>/ the repository is known from the URL.
  var host = location.hostname.match(/^([a-z0-9-]+)\.github\.io$/i);
  if (!host) return;
  var seg = location.pathname.split("/").filter(Boolean)[0];
  var repo =
    "https://github.com/" +
    host[1] +
    "/" +
    (seg && !/\.html$/.test(seg) && seg !== "privacy"
      ? seg
      : host[1] + ".github.io");
  document.querySelectorAll("[data-repo]").forEach(function (a) {
    a.href = repo + (a.dataset.repo || "");
    a.rel = "noopener";
    a.hidden = false;
  });
  document.querySelectorAll("[data-no-repo]").forEach(function (el) {
    el.hidden = true;
  });
})();
