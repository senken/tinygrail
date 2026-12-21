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
    for (const item of items) {
      const button = document.createElement("button");
      button.title = item.name;
      button.setAttribute("aria-label", item.name);
      button.setAttribute("aria-pressed", "false");
      if (item.icon) {
        const img = new Image();
        img.alt = "";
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
          `${status.get(item.state)} · ${fmt(item.amount)} cc`;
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
