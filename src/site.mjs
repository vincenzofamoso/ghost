document.documentElement.classList.add("enhanced");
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
