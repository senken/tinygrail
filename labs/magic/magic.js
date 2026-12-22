const $ = (id) => document.getElementById(id);
const dialog = document.querySelector("dialog");
const spells = [
  {
    id: "cube",
    name: "混沌魔方",
    stock: 6,
    left: 3,
    cost: 10,
    help: "消耗 10 点圣殿资产，随机获得一名角色的股份。",
  },
  {
    id: "guide",
    name: "虚空道标",
    stock: 3,
    left: 5,
    cost: 100,
    help: "消耗 100 点圣殿资产，获得指定角色的随机数量股份。",
  },
  {
    id: "star",
    name: "星光碎片",
    stock: 8,
    help: "消耗其他角色的持股，为圣殿充能。试玩角色同级，每股补充 1 点资产。",
  },
];
const people = ["白夜", "星野凛", "夏目葵", "月见遥", "千羽", "风间雪", "空音", "青叶"].map(
  (name, i) => ({
    name,
    id: 1201 + i,
    hue: [223, 340, 170, 265, 24, 196, 300, 140][i],
    shares: [76, 230, 0, 150, 42, 530, 82, 319][i],
    assets: [810, 456, 1000, 80, 9, 1280][i],
    cap: [1000, 500, 1000, 500, 500, 1500][i],
  })
);
const temples = people.filter((p) => p.cap);
let spell, temple, other;
function home() {
  $("gallery").innerHTML = temples
    .map(
      (p) =>
        `<article class="tile"><div class="art" style="--h:${p.hue}"></div><div><div class="line"><b>${p.name}</b><small>资产 ${p.assets} / ${p.cap}</small></div><progress value="${p.assets}" max="${p.cap}"></progress></div></article>`
    )
    .join("");
}
function buttons(container) {
  $(container).replaceChildren(
    ...spells.map((s) => {
      const b = document.createElement("button");
      b.className = s.id;
      b.innerHTML = `<svg aria-hidden="true"><use href="#${s.id}"/></svg>${s.name}`;
      if (container === "tabs") {
        b.innerHTML += `<span>剩余 ${s.stock}</span>`;
        b.setAttribute("aria-pressed", s === spell);
      } else b.setAttribute("aria-haspopup", "dialog");
      b.onclick = () => openSpell(s);
      return b;
    })
  );
}
function reason(p, isTemple) {
  if (isTemple) {
    if (spell.cost) return p.assets < spell.cost ? "资产不足" : "";
    return p.assets >= p.cap ? "已充满" : "";
  }
  if (spell.id === "star") {
    if (p === temple) return "同一角色";
    if (!p.shares) return "无持股";
  }
  return "";
}
function picker(isTemple, label) {
  const group = document.createElement("div");
  group.innerHTML = `<b>${label}</b><input type="search" aria-label="搜索${label}" placeholder="搜索名称或角色 ID"><div class="list"></div>`;
  const input = group.querySelector("input"),
    list = group.lastElementChild;
  function filter() {
    const rows = [...list.children].filter((b) => b.tagName === "BUTTON");
    for (const b of rows) b.hidden = !b.dataset.key.includes(input.value.trim());
    list.querySelector("small.empty").hidden = rows.some((b) => !b.hidden);
  }
  for (const p of isTemple ? temples : people) {
    const button = document.createElement("button");
    button.dataset.key = p.name + "#" + p.id;
    button.innerHTML = `<span class="avatar" style="--h:${p.hue}">${p.name[0]}</span><span>${p.name}<small>${isTemple ? "资产 " + p.assets + " / " + p.cap : spell.id === "star" ? "持股 " + p.shares + " 股" : "#" + p.id + " · Lv.3"}</small><small></small></span>`;
    button.refresh = () => {
      const hint = reason(p, isTemple);
      button.disabled = !!hint;
      button.lastChild.lastChild.textContent = hint;
      button.setAttribute("aria-pressed", p === (isTemple ? temple : other));
    };
    button.onclick = () => {
      if (isTemple) {
        temple = p;
        if (other && reason(other, false)) other = null;
      } else other = p;
      for (const row of $("options").querySelectorAll("button[data-key]")) row.refresh();
      preview();
    };
    button.refresh();
    list.append(button);
  }
  list.insertAdjacentHTML("beforeend", '<small class="empty" hidden>未找到匹配角色</small>');
  input.oninput = filter;
  $("options").append(group);
}
function openSpell(s, message = "") {
  spell = s;
  temple = other = null;
  $("title").textContent = s.name;
  buttons("tabs");
  $("description").textContent =
    s.help + " 每次使用 1 个。" + (s.left != null ? "今日剩余 " + s.left + " 次。" : "");
  $("options").replaceChildren();
  picker(true, s.cost ? "消耗圣殿" : "充能圣殿");
  if (s.id === "guide") picker(false, "目标角色");
  if (s.id === "star") {
    picker(false, "消耗持股");
    $("options").lastChild.insertAdjacentHTML(
      "beforeend",
      '<label>消耗股数 <input type="number" id="quantity" min="1" value="10"></label> <button style="display:inline-flex" id="max">最大</button>'
    );
    $("quantity").oninput = preview;
    $("max").onclick = () => {
      if (temple && other) $("quantity").value = maximum();
      preview();
    };
  }
  preview();
  if (message) $("preview").textContent = message + " " + $("preview").textContent;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
function maximum() {
  return Math.min(other.shares, temple.cap - temple.assets);
}
function preview() {
  const n = $("quantity")?.valueAsNumber;
  let hint = "";
  if (!spell.stock) hint = "道具已用完";
  else if (spell.left === 0) hint = "今日次数已用完";
  else if (!temple) hint = "请选择圣殿";
  else if (spell.id !== "cube" && !other)
    hint = spell.cost ? "请选择目标角色" : "请选择要消耗的持股";
  else if (!spell.cost && (!Number.isInteger(n) || n < 1 || n > maximum()))
    hint = "请输入 1 至 " + maximum() + " 的整数股数";
  $("cast").disabled = !!hint;
  $("cast").textContent = "模拟使用 × 1";
  $("preview").textContent =
    hint ||
    (spell.cost
      ? `${temple.name} 资产 ${temple.assets} → ${temple.assets - spell.cost} · ${other?.name || "随机角色"}`
      : `${other.name} −${n} 股 · ${temple.name} 资产 ${temple.assets} → ${temple.assets + n}`);
}
$("cast").onclick = () => {
  let result;
  if (spell.cost) {
    const target = other || people[Math.floor(Math.random() * people.length)];
    const shares = (other ? 10 : 20) + Math.floor(Math.random() * (other ? 90 : 180));
    target.shares += shares;
    temple.assets -= spell.cost;
    spell.left--;
    result = `${temple.name} 资产 −${spell.cost}，获得 ${target.name} ${shares} 股。`;
  } else {
    const n = $("quantity").valueAsNumber;
    other.shares -= n;
    temple.assets += n;
    result = `${other.name} −${n} 股，${temple.name} 资产 +${n}。`;
  }
  spell.stock--;
  const log = $("history");
  if (!log.children.length) log.textContent = "";
  const entry = document.createElement("div");
  entry.textContent = spell.name + " · " + result;
  log.prepend(entry);
  home();
  openSpell(spell, result);
};
$("reset").onclick = () => location.reload();
$("close").onclick = () => dialog.close();
buttons("shortcuts");
home();
