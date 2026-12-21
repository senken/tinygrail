// Work in a 100 × 64 ellipse. A stable seed keeps each collage in place on resize.
function scatterPortraits(count, seed) {
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const circles = [];
  for (let i = 0; i < count; i++) {
    // Give the highest contributions the largest portraits, with room for smaller satellites.
    const base = [13, 10, 9, 8, 7.5, 7][i] ?? (i < 20 ? 5 + random() * 2 : 3 + random() * 1.9);
    const r = base * Math.min(1.08, Math.sqrt(46 / count));
    let best,
      score = -Infinity;
    for (let j = 0; j < 220; j++) {
      const a = random() * 2 * Math.PI;
      const distance = Math.sqrt(random());
      const x = 50 + Math.cos(a) * distance * (50 - 0.86 * r);
      const y = 32 + Math.sin(a) * distance * (32 - 0.86 * r);
      let clearance = 1;
      for (const p of circles) {
        // Leave each face reachable even when the portraits overlap.
        const gap = Math.hypot(x - p.x, y - p.y) - Math.max(r, p.r);
        clearance = Math.min(clearance, gap / Math.min(r, p.r));
      }
      const quality =
        Math.min(clearance, 0.55 + random() * 0.32) - distance * (i < 6 ? 0.58 : 0.06);
      if (quality > score) {
        best = { x, y, r };
        score = quality;
      }
    }
    circles.push(best);
  }
  return circles;
}

function showProjects(projects) {
  const panel = $("#detail");
  panel.className = "projects";
  panel.innerHTML = `
    <div class="project-tools">
      <label>参与项目 <select aria-label="项目状态"></select></label>
      <div><button aria-label="上一组项目">‹</button>
      <output></output><button aria-label="下一组项目">›</button></div>
    </div>
    <div class="avatars"></div>
    <div class="project-info" aria-live="polite">
      <strong></strong><small></small>
    </div>`;
  const filter = panel.querySelector("select");
  const [prev, next] = panel.querySelectorAll("button");
  const grid = panel.querySelector(".avatars");
  const status = new Map([
    [1, "已上市"],
    [0, "进行中"],
    [3, "未达标"],
  ]);
  filter.add(new Option("全部 · " + fmt(projects.length), ""));
  for (const [key, label] of status) {
    const count = projects.filter((p) => p.state === key).length;
    if (count) filter.add(new Option(label + " · " + fmt(count), key));
  }
  const size = 60;
  let page = 0,
    visible = projects;
  function render(index) {
    page = index;
    const pages = Math.ceil(visible.length / size);
    prev.disabled = page === 0;
    next.disabled = page + 1 === pages;
    panel.querySelector("output").textContent = `${page + 1} / ${pages}`;
    grid.replaceChildren();
    const items = visible.slice(page * size, (page + 1) * size);
    const circles = scatterPortraits(items.length, 2026 + index);
    for (const [i, item] of items.entries()) {
      const button = document.createElement("button");
      const { x, y, r } = circles[i];
      button.style.left = x + "%";
      button.style.top = (y / 64) * 100 + "%";
      button.style.width = 2 * r + "%";
      button.style.zIndex = items.length - i;
      button.title = item.name;
      button.setAttribute("aria-label", item.name);
      button.setAttribute("aria-pressed", "false");
      if (item.icon) {
        const img = new Image();
        img.alt = "";
        img.onerror = () => {
          button.textContent = item.name[0] || "✦";
        };
        img.src = item.icon;
        button.append(img);
      } else {
        button.textContent = item.name[0];
        button.style.background = `hsl(${grid.childElementCount * 47} 38% 34%)`;
      }
      function select() {
        grid.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
        button.setAttribute("aria-pressed", "true");
        panel.querySelector("strong").textContent = item.name;
        panel.querySelector("strong").title = item.name;
        panel.querySelector("small").textContent =
          `${status.get(item.state) ?? "已结束"} · ${fmt(item.amount)} cc`;
      }
      button.onclick = button.onfocus = select;
      grid.append(button);
    }
    grid.firstChild.click();
  }
  filter.onchange = () => {
    visible = projects.filter((item) => filter.value === "" || item.state === Number(filter.value));
    render(0);
  };
  prev.onclick = () => render(page - 1);
  next.onclick = () => render(page + 1);
  render(0);
}
