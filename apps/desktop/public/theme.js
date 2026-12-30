(() => {
  var pref = "dark";
  var resolved = "dark";
  var meta = null;
  try {
    pref = localStorage.getItem("coco:theme") || "dark";
    resolved =
      pref === "system"
        ? window.matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light"
        : pref;
    document.documentElement.dataset.theme = resolved;
    document.documentElement.classList.toggle("dark", resolved === "dark");
    meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", resolved === "dark" ? "#161616" : "#ffffff");
  } catch (_e) {}
})();
