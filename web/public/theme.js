// Loaded blocking in <head> so the stored theme applies before first paint.
(function () {
  try {
    var t = localStorage.getItem("omnifex-theme");
    if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t);
    var dark = t ? t === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute("content", dark ? "#153A35" : "#112F2C");
  } catch (e) { /* storage blocked: follow the system setting */ }
})();
