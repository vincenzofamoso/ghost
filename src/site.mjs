document.documentElement.classList.add("enhanced");

// Hero: the GHOST mark rendered as a halftone field that slowly
// materializes out of noise. Static under reduced motion.
function ghostField(stage) {
  const canvas = document.createElement("canvas");
  canvas.className = "ghost-field";
  canvas.setAttribute("aria-hidden", "true");
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  stage.prepend(canvas);
  stage.classList.add("has-field");
  const body = new Path2D("M9 40V23a15 15 0 0 1 30 0v17l-7-5-8 5-8-5z");
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let dots = [];
  let w = 0;
  let h = 0;
  let visible = true;
  let frame = 0;
  function layout() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    w = stage.clientWidth;
    h = stage.clientHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const size = Math.min(w * 0.72, h * 1.02);
    const scale = size / 48;
    const ox = (w - size) / 2;
    const oy = (h - size) / 2 + size * 0.03;
    const step = Math.max(6, Math.round(size / 42));
    const probe = document.createElement("canvas").getContext("2d");
    dots = [];
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let y = step / 2; y < h; y += step) {
      for (let x = step / 2; x < w; x += step) {
        const gx = (x - ox) / scale;
        const gy = (y - oy) / scale;
        const inside = probe.isPointInPath(body, gx, gy);
        const eye =
          inside &&
          ((Math.abs(gx - 18) < 2.2 || Math.abs(gx - 30) < 2.2) &&
            gy > 20.5 &&
            gy < 28.5);
        if (eye) continue;
        if (inside) {
          // brighter toward the head, softer toward the hem
          const shade = 1 - Math.max(0, gy - 22) / 34;
          dots.push({ x, y, r: step * 0.36 * shade + step * 0.1, kind: 1, p: rand() * 6.28, a: 0.75 + 0.25 * shade });
        } else if (rand() < 0.22) {
          dots.push({ x, y, r: step * 0.09 + rand() * step * 0.08, kind: 0, p: rand() * 6.28, a: 0.15 + rand() * 0.25 });
        }
      }
    }
  }
  function draw(t) {
    ctx.clearRect(0, 0, w, h);
    const scan = still ? -1 : ((t / 5200) % 1) * (h + 120) - 60;
    const intro = still ? 1 : Math.min(1, t / 1600);
    for (const d of dots) {
      const near = scan < 0 ? 0 : Math.max(0, 1 - Math.abs(d.y - scan) / 46);
      if (d.kind) {
        const pulse = still ? 1 : 0.9 + 0.1 * Math.sin(t / 900 + d.p);
        const show = Math.min(1, Math.max(0, intro * 1.6 - (d.p / 6.28) * 0.6));
        ctx.globalAlpha = d.a * pulse * show;
        ctx.fillStyle = near > 0.3 ? "#ffd2bf" : "#ff6b3d";
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.r * (1 + near * 0.25), 0, 6.283);
        ctx.fill();
      } else {
        const flick = still ? 1 : 0.55 + 0.45 * Math.sin(t / 700 + d.p * 3);
        ctx.globalAlpha = d.a * flick + near * 0.5;
        ctx.fillStyle = near > 0.2 ? "#c8f17a" : "#8d9a92";
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.r, 0, 6.283);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }
  let start = 0;
  function loop(now) {
    if (!start) start = now;
    draw(now - start);
    frame = visible && !document.hidden ? requestAnimationFrame(loop) : 0;
  }
  function wake() {
    if (!still && !frame && visible && !document.hidden)
      frame = requestAnimationFrame(loop);
  }
  layout();
  draw(still ? 0 : 1);
  if (!still) {
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      wake();
    }).observe(stage);
    document.addEventListener("visibilitychange", wake);
    wake();
  }
  new ResizeObserver(() => {
    layout();
    if (still) draw(0);
  }).observe(stage);
}
const stage = document.querySelector(".schematic-stage");
if (stage && "IntersectionObserver" in window && "ResizeObserver" in window)
  ghostField(stage);
const menu = document.querySelector("#menu-toggle");
const nav = document.querySelector("#site-nav");
function closeMenu() {
  menu?.setAttribute("aria-expanded", "false");
}
menu?.addEventListener("click", () =>
  menu.setAttribute(
    "aria-expanded",
    String(menu.getAttribute("aria-expanded") !== "true"),
  ),
);
nav?.addEventListener("click", (e) => {
  if (e.target.closest("a")) closeMenu();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeMenu();
});

const tabs = [...document.querySelectorAll("[role=tab]")];
function selectTab(tab) {
  for (const t of tabs) {
    const selected = t === tab;
    t.setAttribute("aria-selected", String(selected));
    t.tabIndex = selected ? 0 : -1;
    document.getElementById(t.getAttribute("aria-controls")).hidden = !selected;
  }
}
for (const tab of tabs) {
  tab.addEventListener("click", () => selectTab(tab));
  tab.addEventListener("keydown", (e) => {
    let n = tabs.indexOf(tab);
    if (e.key === "ArrowRight") n = (n + 1) % tabs.length;
    else if (e.key === "ArrowLeft") n = (n + tabs.length - 1) % tabs.length;
    else if (e.key === "Home") n = 0;
    else if (e.key === "End") n = tabs.length - 1;
    else return;
    e.preventDefault();
    selectTab(tabs[n]);
    tabs[n].focus();
  });
}
if (tabs.length) selectTab(tabs[0]);

for (const button of document.querySelectorAll("[data-copy]")) {
  button.addEventListener("click", async () => {
    const status = document.querySelector("#copy-status");
    try {
      await navigator.clipboard.writeText(button.dataset.copy);
      status.textContent = "Copied to clipboard.";
    } catch {
      status.textContent =
        "Clipboard unavailable. Select the displayed value to copy it.";
    }
  });
}

const search = document.querySelector("#docs-search");
const sections = [...document.querySelectorAll(".doc-section")];
const normalize = (value) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
function filterDocs() {
  const query = normalize(search.value.trim());
  let found = 0;
  for (const section of sections) {
    const match = !query || normalize(section.textContent).includes(query);
    section.hidden = !match;
    const link = document.querySelector(`.docs-toc a[href="#${section.id}"]`);
    if (link) link.hidden = !match;
    if (match) found++;
  }
  document.querySelector("#search-status").textContent = query
    ? `${found} matching ${found === 1 ? "section" : "sections"}.`
    : "All sections shown.";
  document.querySelector("#no-results").hidden = found !== 0;
}
if (search) {
  search.addEventListener("input", filterDocs);
  document.querySelector("#clear-search").addEventListener("click", () => {
    search.value = "";
    filterDocs();
    search.focus();
  });
  document.addEventListener("keydown", (e) => {
    if (
      e.key === "/" &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !e.target.closest("input, textarea, select, [contenteditable]")
    ) {
      e.preventDefault();
      search.focus();
    }
    if (e.key === "Escape" && document.activeElement === search) {
      search.value = "";
      filterDocs();
    }
  });
  window.addEventListener("hashchange", () => {
    if (sections.some((s) => "#" + s.id === location.hash && s.hidden)) {
      search.value = "";
      filterDocs();
      document.querySelector(location.hash)?.scrollIntoView();
    }
  });
}
