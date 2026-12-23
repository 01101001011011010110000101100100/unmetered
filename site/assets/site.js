// Theme toggle, scroll effects and illustrations. Every part skips pages that
// do not contain its element. No tracking, no network.
(function () {
  "use strict";
  var root = document.documentElement;
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---- Theme toggle ---- */
  document.getElementById("theme").addEventListener("click", function () {
    var next = root.dataset.theme === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    try {
      localStorage.setItem("unmetered-site-theme", next);
    } catch {
      /* storage unavailable */
    }
  });

  /* ---- Nav state + scroll progress ---- */
  var nav = document.getElementById("nav");
  var bar = document.querySelector(".progress");
  function onScroll() {
    var y = window.scrollY;
    nav.classList.toggle("scrolled", y > 20);
    var h = document.documentElement.scrollHeight - innerHeight;
    bar.style.transform = "scaleX(" + (h > 0 ? y / h : 0) + ")";
    if (mt) missionWords();
  }

  /* ---- Mission: words light up as you scroll ---- */
  var mt = document.getElementById("mission-text");
  var raw = mt ? mt.textContent.trim().replace(/\s+/g, " ") : "";
  if (mt) mt.textContent = "";
  (raw ? raw.split(" ") : []).forEach(function (token) {
    var mm = token.match(/^==(.+?)==(.*)$/);
    var s = document.createElement("span");
    s.className = "w" + (mm ? " hl" : "");
    s.textContent = mm ? mm[1] : token;
    mt.appendChild(s);
    if (mm && mm[2]) {
      var tail = document.createElement("span");
      tail.className = "w";
      tail.textContent = mm[2];
      mt.appendChild(tail);
    }
    mt.appendChild(document.createTextNode(" "));
  });
  var words = mt ? mt.querySelectorAll(".w") : [];
  function missionWords() {
    if (reduce) {
      words.forEach(function (w) {
        w.classList.add("on");
      });
      return;
    }
    var r = mt.getBoundingClientRect();
    var start = innerHeight * 0.85;
    var end = innerHeight * 0.35;
    var p = (start - r.top) / (start - end + r.height * 0.6);
    p = Math.max(0, Math.min(1, p));
    var n = Math.round(p * words.length);
    words.forEach(function (w, i) {
      w.classList.toggle("on", i < n);
    });
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll);
  onScroll();

  /* ---- Reveal on scroll + count-up ---- */
  function countUp(el) {
    var to = Number(el.dataset.count);
    var from = Number(el.dataset.from);
    if (reduce) {
      el.textContent = to;
      return;
    }
    var t0 = performance.now();
    var dur = 1600;
    (function tick(t) {
      var k = Math.min(1, (t - t0) / dur);
      var e = 1 - Math.pow(1 - k, 4);
      el.textContent = Math.round(from + (to - from) * e).toLocaleString();
      if (k < 1) requestAnimationFrame(tick);
    })(t0);
  }
  var io = new IntersectionObserver(
    function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        en.target.classList.add("in");
        var c = en.target.querySelector("[data-count]");
        if (c) countUp(c);
        io.unobserve(en.target);
      });
    },
    { threshold: 0.15, rootMargin: "0px 0px -40px 0px" },
  );
  document.querySelectorAll(".reveal").forEach(function (el) {
    io.observe(el);
  });

  /* ---- Spotlight cards and hero glow ---- */
  document.querySelectorAll(".spot").forEach(function (el) {
    el.addEventListener("pointermove", function (e) {
      var r = el.getBoundingClientRect();
      el.style.setProperty("--mx", e.clientX - r.left + "px");
      el.style.setProperty("--my", e.clientY - r.top + "px");
    });
  });
  var hero = document.querySelector(".hero");
  var glow = document.querySelector(".cursor-glow");
  if (hero)
    hero.addEventListener("pointermove", function (e) {
      var r = hero.getBoundingClientRect();
      glow.style.left = e.clientX - r.left + "px";
      glow.style.top = e.clientY - r.top + "px";
    });

  /* ---- Window tilt follows the pointer ---- */
  document.querySelectorAll(".stage").forEach(function (stage) {
    var win = stage.querySelector(".window");
    stage.addEventListener("pointermove", function (e) {
      if (reduce || innerWidth < 960) return;
      var r = stage.getBoundingClientRect();
      var x = (e.clientX - r.left) / r.width - 0.5;
      var y = (e.clientY - r.top) / r.height - 0.5;
      win.style.setProperty("--ry", x * 8 + "deg");
      win.style.setProperty("--rx", -y * 6 + "deg");
    });
    stage.addEventListener("pointerleave", function () {
      win.style.removeProperty("--ry");
      win.style.removeProperty("--rx");
    });
  });

  /* ---- Copy buttons ---- */
  document.querySelectorAll(".copy").forEach(function (b) {
    b.addEventListener("click", function () {
      var text = b.previousElementSibling.textContent;
      if (!navigator.clipboard) return;
      navigator.clipboard.writeText(text).then(function () {
        b.textContent = "Copied";
        b.classList.add("done");
        setTimeout(function () {
          b.textContent = "Copy";
          b.classList.remove("done");
        }, 1600);
      });
    });
  });

  /* ---- Timeline helper: runs only while visible ---- */
  function timeline(el, steps, total) {
    var visible = false;
    var timers = [];
    var running = false;
    function clear() {
      timers.forEach(clearTimeout);
      timers = [];
    }
    function run() {
      if (!visible) {
        running = false;
        return;
      }
      running = true;
      steps.forEach(function (s) {
        timers.push(setTimeout(s[1], s[0]));
      });
      timers.push(setTimeout(run, total));
    }
    new IntersectionObserver(
      function (en) {
        visible = en[0].isIntersecting;
        if (visible && !running) run();
        if (!visible) {
          clear();
          running = false;
        }
      },
      { threshold: 0.25 },
    ).observe(el);
  }
  function setStage(el, n) {
    for (var i = 1; i <= 6; i++) el.classList.toggle("s" + i, i <= n);
  }

  /* ---- Hero meter ---- */
  (function () {
    var meter = document.getElementById("meter");
    if (!meter) return;
    var dial = document.getElementById("dial");
    var num = document.getElementById("meter-num");
    var label = document.getElementById("meter-label");
    var sub = document.getElementById("meter-sub");
    var wall = meter.querySelector(".paywall");
    function setNum(v) {
      num.textContent = v;
      num.classList.remove("bump");
      void num.offsetWidth;
      num.classList.add("bump");
    }
    function meterState(left) {
      meter.className = "meter";
      wall.classList.remove("cut");
      label.textContent = "Free tasks left today";
      sub.textContent = "of 3";
      dial.style.strokeDashoffset = String(75 - (left / 3) * 75);
      setNum(left);
    }
    function freeState() {
      meter.classList.add("cutting");
      wall.classList.add("cut");
      setTimeout(function () {
        meter.classList.remove("locked");
        meter.classList.add("free");
        dial.style.strokeDasharray = "100 0";
        dial.style.strokeDashoffset = "0";
        label.textContent = "Unmetered";
        sub.textContent = "Every feature. Every day.";
        setNum("∞");
      }, 300);
    }
    if (reduce) {
      meter.classList.add("free");
      dial.style.strokeDasharray = "100 0";
      dial.style.strokeDashoffset = "0";
      label.textContent = "Unmetered";
      num.textContent = "∞";
      sub.textContent = "Every feature. Every day.";
    } else {
      timeline(
        meter,
        [
          [
            0,
            function () {
              dial.style.strokeDasharray = "75 100";
              meterState(3);
            },
          ],
          [
            1100,
            function () {
              meterState(2);
            },
          ],
          [
            2000,
            function () {
              meterState(1);
            },
          ],
          [
            2900,
            function () {
              meterState(0);
              sub.textContent = "Come back tomorrow";
              meter.classList.add("locked");
            },
          ],
          [4300, freeState],
        ],
        9500,
      );
    }
  })();

  /* ---- Tables demo ---- */
  (function () {
    var tdemo = document.querySelector('[data-demo="tables"]');
    if (!tdemo) return;
    var fmts = tdemo.querySelectorAll("[data-f]");
    function fmt(i) {
      fmts.forEach(function (f, j) {
        f.classList.toggle("on", i === j);
      });
    }
    if (reduce) {
      setStage(tdemo, 3);
    } else {
      timeline(
        tdemo,
        [
          [
            0,
            function () {
              setStage(tdemo, 0);
              fmt(0);
            },
          ],
          [
            700,
            function () {
              setStage(tdemo, 1);
            },
          ],
          [
            1700,
            function () {
              setStage(tdemo, 2);
            },
          ],
          [
            2600,
            function () {
              fmt(1);
            },
          ],
          [
            3200,
            function () {
              setStage(tdemo, 3);
            },
          ],
          [
            3900,
            function () {
              setStage(tdemo, 4);
            },
          ],
          [
            4100,
            function () {
              setStage(tdemo, 5);
            },
          ],
        ],
        7800,
      );
    }
  })();

  /* ---- Inspect demo ---- */
  (function () {
    var idemo = document.querySelector('[data-demo="inspect"]');
    if (!idemo) return;
    if (reduce) {
      setStage(idemo, 4);
    } else {
      timeline(
        idemo,
        [
          [
            0,
            function () {
              setStage(idemo, 0);
            },
          ],
          [
            500,
            function () {
              setStage(idemo, 1);
            },
          ],
          [
            1700,
            function () {
              setStage(idemo, 2);
            },
          ],
          [
            2200,
            function () {
              setStage(idemo, 3);
            },
          ],
          [
            3000,
            function () {
              setStage(idemo, 4);
            },
          ],
        ],
        7600,
      );
    }
  })();

  /* ---- PDF demo ---- */
  (function () {
    var pdemo = document.querySelector('[data-demo="pdf"]');
    if (!pdemo) return;
    var grid = document.getElementById("pdf-grid");
    var pages = [
      ["a", "A1"],
      ["a", "A2"],
      ["a", "A3"],
      ["b", "B1"],
      ["b", "B2"],
      ["b", "B3"],
    ];
    var tiles = pages.map(function (p) {
      var t = document.createElement("div");
      t.className = "tile " + p[0];
      t.innerHTML =
        '<div class="l h"></div><div class="l"></div><div class="l s"></div><div class="img"></div><div class="l"></div><div class="l s"></div><span class="tag">' +
        p[1] +
        "</span>";
      grid.appendChild(t);
      return t;
    });
    function place(order, rot) {
      order.forEach(function (ti, slot) {
        var t = tiles[ti];
        var col = slot % 3;
        var row = Math.floor(slot / 3);
        t.style.left = 3 + col * 33 + "%";
        t.style.top = row * 52 + "%";
        var deg = (rot && rot[ti]) || 0;
        t.style.transform =
          "rotate(" + deg + "deg)" + (deg ? " scale(0.74)" : "");
        t.style.opacity = "1";
      });
    }
    function stack() {
      tiles.forEach(function (t, i) {
        t.style.left = 36 + i * 0.8 + "%";
        t.style.top = 22 + i * 0.8 + "%";
        t.style.transform = "rotate(" + (i - 3) * 2 + "deg) scale(0.9)";
      });
    }
    var base = [0, 1, 2, 3, 4, 5];
    place(base);
    if (reduce) {
      setStage(pdemo, 0);
    } else {
      timeline(
        pdemo,
        [
          [
            0,
            function () {
              setStage(pdemo, 0);
              tiles.forEach(function (t) {
                t.classList.remove("lift");
              });
              place(base);
            },
          ],
          [
            900,
            function () {
              tiles[4].classList.add("lift");
            },
          ],
          [
            1300,
            function () {
              place([0, 4, 1, 2, 3, 5]);
            },
          ],
          [
            2200,
            function () {
              tiles[4].classList.remove("lift");
              tiles[3].classList.add("lift");
            },
          ],
          [
            2600,
            function () {
              place([0, 4, 1, 2, 3, 5], { 3: 90 });
            },
          ],
          [
            3400,
            function () {
              tiles[3].classList.remove("lift");
              tiles[5].classList.add("lift");
            },
          ],
          [
            3800,
            function () {
              tiles[5].style.opacity = "0";
              tiles[5].style.transform = "scale(0.6)";
            },
          ],
          [
            4300,
            function () {
              tiles[5].classList.remove("lift");
              tiles[5].style.opacity = "1";
              place([0, 4, 1, 2, 3, 5], { 3: 90 });
              setStage(pdemo, 3);
            },
          ],
          [
            5000,
            function () {
              stack();
            },
          ],
          [
            5600,
            function () {
              setStage(pdemo, 4);
            },
          ],
        ],
        9400,
      );
    }
  })();

  /* ---- Focus demo ---- */
  (function () {
    var fdemo = document.querySelector('[data-demo="focus"]');
    if (!fdemo) return;
    var furl = document.getElementById("focus-url");
    var ftime = document.getElementById("focus-time");
    var farc = document.getElementById("focus-arc");
    function focusTick(sec) {
      var left = 25 * 60 - sec;
      ftime.textContent =
        Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0");
      // Exaggerated so the arc visibly moves within the loop.
      farc.style.strokeDashoffset = String(sec * 6);
    }
    function focusReset() {
      setStage(fdemo, 0);
      furl.textContent = "news.example";
      focusTick(1);
    }
    if (reduce) {
      furl.textContent = "social.example";
      focusTick(1);
      setStage(fdemo, 2);
    } else {
      var fsteps = [
        [0, focusReset],
        [
          900,
          function () {
            setStage(fdemo, 1);
          },
        ],
        [
          2200,
          function () {
            furl.textContent = "social.example";
          },
        ],
        [
          2600,
          function () {
            setStage(fdemo, 2);
          },
        ],
      ];
      for (var fs = 2; fs <= 6; fs++)
        fsteps.push([
          2600 + (fs - 1) * 1000,
          (function (sec) {
            return function () {
              focusTick(sec);
            };
          })(fs),
        ]);
      timeline(fdemo, fsteps, 9000);
    }
  })();

  /* ---- Transcribe demo ---- */
  (function () {
    var demo = document.querySelector('[data-demo="transcribe"]');
    if (!demo) return;
    if (reduce) {
      setStage(demo, 5);
      return;
    }
    var steps = [0, 600, 1700, 2900, 4100, 5200].map(function (at, stage) {
      return [
        at,
        function () {
          setStage(demo, stage);
        },
      ];
    });
    timeline(demo, steps, 9000);
  })();

  /* ---- Voice demo ---- */
  (function () {
    var demo = document.querySelector('[data-demo="voice"]');
    if (!demo) return;
    var text = demo.querySelector(".vo-text");
    var full = text.textContent;
    var wave = demo.querySelector(".vo-wave");
    for (var i = 0; i < 46; i++) {
      var bar = document.createElement("i");
      // Words with short gaps: lively for Heart, soft and slow for Ryan.
      var lively = Math.abs(Math.sin(i * 0.52) * Math.cos(i * 1.7 + 0.4));
      var soft = Math.abs(Math.sin(i * 0.31 + 0.5) * Math.cos(i * 0.9));
      bar.style.setProperty("--i", i);
      bar.style.setProperty("--one", Math.round(16 + lively * 84) + "%");
      bar.style.setProperty("--two", Math.round(10 + soft * 48) + "%");
      wave.appendChild(bar);
    }
    function set(voice, classes) {
      demo.dataset.voice = voice;
      ["press", "talk", "made", "done"].forEach(function (c) {
        demo.classList.toggle(c, classes.indexOf(c) >= 0);
      });
    }
    if (reduce) {
      set("ryan", ["made", "done"]);
      return;
    }
    function at(time, voice, classes) {
      return [
        time,
        function () {
          set(voice, classes);
        },
      ];
    }
    var steps = [at(0, "heart", [])];
    full.split("").forEach(function (_, n) {
      steps.push([
        300 + n * 38,
        function () {
          text.textContent = full.slice(0, n + 1);
        },
      ]);
    });
    steps.unshift([
      0,
      function () {
        text.textContent = "";
      },
    ]);
    steps.push(
      at(2100, "heart", ["press"]),
      at(2350, "heart", ["talk", "made"]),
      at(5000, "heart", ["made"]),
      at(5600, "ryan", []),
      at(6900, "ryan", ["press"]),
      at(7150, "ryan", ["talk", "made"]),
      at(9800, "ryan", ["made", "done"]),
    );
    timeline(demo, steps, 12800);
  })();

  /* ---- Upscaler demo ---- */
  (function () {
    var demo = document.querySelector('[data-demo="upscaler"]');
    if (!demo) return;
    if (reduce) {
      setStage(demo, 3);
      return;
    }
    var tiles = demo.querySelector(".up-tiles");
    for (var i = 0; i < 40; i++) {
      var tile = document.createElement("i");
      tile.style.setProperty("--i", i);
      tile.style.setProperty("--x", ((i % 8) / 7) * 100 + "%");
      tile.style.setProperty("--y", (Math.floor(i / 8) / 4) * 100 + "%");
      tiles.appendChild(tile);
    }
    // Open, press, enlarge in pieces, compare, a folder, its results.
    var steps = [0, 1100, 1400, 3900, 9000, 9700].map(function (at, stage) {
      return [
        at,
        function () {
          setStage(demo, stage);
        },
      ];
    });
    timeline(demo, steps, 13600);
  })();

  /* ---- Typed code line ---- */
  (function () {
    var typed = document.getElementById("typed");
    if (!typed) return;
    var lines = [
      'grep -r "eval(" dist/  →  0 matches',
      "PDF: permissions      →  []",
      "hidden requests       →  0",
      "remote code           →  none",
    ];
    if (reduce) {
      typed.textContent = lines[0];
    } else {
      var li = 0,
        ci = 0,
        del = false;
      (function type() {
        var line = lines[li];
        if (!del) {
          ci++;
          typed.textContent = line.slice(0, ci);
          if (ci === line.length) {
            del = true;
            return setTimeout(type, 1800);
          }
          setTimeout(type, 38);
        } else {
          ci -= 2;
          typed.textContent = line.slice(0, Math.max(0, ci));
          if (ci <= 0) {
            del = false;
            ci = 0;
            li = (li + 1) % lines.length;
          }
          setTimeout(type, 14);
        }
      })();
    }
  })();
})();
