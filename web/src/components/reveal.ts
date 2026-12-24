/**
 * Entrance motion as an extra, never a condition. Content is visible as rendered; only an element
 * that starts below the fold is held back ("pre") until it scrolls into view ("in").
 * Use as a ref on an element whose className never changes.
 */
export function reveal(el: Element | null) {
  if (!el || !("IntersectionObserver" in window) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  if (el.getBoundingClientRect().top < window.innerHeight * 0.9) {
    el.classList.add("in");
    return;
  }
  el.classList.add("pre");
  const io = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    el.classList.remove("pre");
    el.classList.add("in");
    io.disconnect();
  }, { rootMargin: "0px 0px -18% 0px" });
  io.observe(el);
  return () => io.disconnect();
}
