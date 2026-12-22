import { normalizeAvatar } from "@src/utils/oos.js";
import {
  getCharacterList,
  getUserCharas,
  getUserItems,
  getUserTemples,
  searchCharacter,
} from "@src/api/chara.js";
import { chaosCube, guidepost, stardust } from "@src/api/magic.js";
import { openModal } from "@src/utils/modalManager.js";
import { openScratchCardModal } from "@src/modules/scratch-card/index.js";
import { showError, showSuccess } from "@src/utils/toastManager.jsx";
import "./style.css";

export const spells = [
  {
    id: 5,
    icon: "M12 2 22 7.5V17L12 22 2 17V7.5Z M2 7.5 12 13 22 7.5 M12 13V22 M7 5 17 10.3V19.5 M2 12.3 12 17.5 22 12.3",
    name: "混沌魔方",
    daily: 3,
    cost: 10,
    help: "消耗 10 点圣殿资产，随机获取角色股份。",
  },
  {
    id: 6,
    icon: "M12 2a10 10 0 1 1 0 20a10 10 0 1 1 0-20 M17 6l-3 8-7 4 3-8zM10 10l4 4",
    name: "虚空道标",
    daily: 5,
    cost: 100,
    help: "消耗 100 点圣殿资产，获取目标角色的随机数量股份。目标等级最多高 2 级。",
  },
  {
    id: 1,
    icon: "M9 4Q10 13 17 14Q10 15 9 23Q8 15 1 14Q8 13 9 4ZM18 1Q18 6 23 7Q18 7 18 12Q17 7 13 7Q17 6 18 1Z",
    name: "星光碎片",
    help: "消耗其他角色的可用持股，为圣殿补充固定资产。等级差会影响充能比例。",
  },
];

export function magicIcon(spell) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", spell.icon);
  svg.append(path);
  return svg;
}

function setAvatar(container, icon) {
  if (!icon) return;
  const img = el("img", "");
  img.alt = "";
  img.loading = "lazy";
  img.onerror = () => img.remove();
  img.src = normalizeAvatar(icon);
  container.append(img);
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}
function button(label, click, cls = "") {
  const b = el("button", cls, label);
  b.type = "button";
  b.onclick = click;
  return b;
}

async function inventory() {
  const items = [];
  for (let page = 1; ; page++) {
    const result = await getUserItems(page, 100);
    if (!result.success) throw new Error(result.message);
    items.push(...result.data.items);
    if (page >= (result.data.totalPages || 1) || !result.data.items.length) break;
  }
  return items;
}

function remaining(spell, item) {
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const used = item?.Last?.slice(0, 10) === today ? item.Limit : 0;
  return Math.max(0, spell.daily - (used || 0));
}

// Match MagicController.Stardust. A partial unit rounds up only when spending the full holding.
function quote(temple, source, down = false) {
  const rate = 2 ** Math.min(5, Math.max(0, temple.CharacterLevel - source.Level - 1));
  const gap = temple.Sacrifices - temple.Assets;
  let max = Math.min(source.UserAmount, (down ? temple.Sacrifices : gap) * rate);
  // Stardust2 floors partial units when the reduction exceeds the uncharged gap.
  if (down && max > gap * rate) max -= max % rate;
  return { rate, max };
}

let pending = false;
export function openMagic(initial) {
  if (pending) return showError("正在施法，请稍候");
  const root = el("div", "tg-quick-magic");
  let closed = false,
    version = 0,
    spell = initial,
    items,
    temple,
    other,
    down = false,
    quantity,
    preview,
    cast,
    refreshRows,
    switchTempleMode;
  openModal("quick-magic", {
    title: "常用魔法",
    size: "xl",
    content: root,
    closeOnBackdropClick: false,
    modalBoxProps: { id: "tg-quick-magic-modal" },
    onClose() {
      closed = true;
      root.closest("dialog:not([open])")?.remove();
    },
  });
  async function load(message = "") {
    const current = ++version;
    root.textContent = message + " 正在读取道具…";
    try {
      items = await inventory();
      if (!closed && version === current) render(spell, message);
    } catch (error) {
      if (!closed)
        root.replaceChildren(
          message + " " + error.message,
          button("重新加载", () => load(message))
        );
    }
  }
  function reason(row, isTemple) {
    if (isTemple) {
      if (!spell.cost && row.Sacrifices < 500) return "献祭不足 500";
      if (!spell.cost && !down && row.Assets >= row.Sacrifices) return "已充满";
    } else if (spell.id === 1) {
      if (!row.UserAmount) return "无可用持股";
      if (temple?.CharacterId === row.Id) return "请选择其他角色的持股";
      if (temple && row.UserAmount < quote(temple, row).rate) return "可用持股不足";
    } else if (temple && row.Level > temple.CharacterLevel + 2) return "超出等级范围";
    return "";
  }
  function picker(isTemple, label) {
    const group = el("div", "qm-group"),
      input = el("input", ""),
      list = el("div", "qm-list"),
      pager = el("div", "qm-pager");
    input.type = "search";
    input.placeholder = "搜索名称或角色 ID";
    input.setAttribute("aria-label", "搜索" + label);
    group.append(el("b", "", label), input, list, pager);
    const current = version;
    let request = 0,
      timer;
    function refresh() {
      for (const b of list.querySelectorAll("button.qm-row")) {
        const row = b.record;
        const hint = reason(row, isTemple);
        b.disabled = !!hint;
        b.querySelector(".qm-hint").textContent = hint;
        b.setAttribute("aria-pressed", row === (isTemple ? temple : other));
      }
    }
    refreshRows.push(refresh);
    function clearSelection() {
      if (isTemple) temple = null;
      else other = null;
      for (const update of refreshRows) update();
      updatePreview();
    }
    const starTemples = isTemple && spell.id === 1;
    function matchesTemple(row) {
      if (starTemples) return row.Assets < row.Sacrifices;
      return (
        row.Level > 0 && row.Assets >= spell.cost && (spell.id !== 6 || row.CharacterLevel >= 1)
      );
    }
    // The API paginates all temples. Keep both views in the same order and
    // fetch ahead only until the filtered page and its next row are known.
    const pageSize = 24;
    let cache;
    async function templePage(page, keyword, seq) {
      if (cache?.keyword !== keyword) {
        cache = { keyword, all: [], filtered: [], next: 1 };
      }
      const rows = down ? cache.all : cache.filtered;
      const end = page * pageSize;
      while (cache.next && rows.length <= end) {
        const result = await getUserTemples(0, cache.next, 48, keyword);
        if (closed || current !== version || seq !== request || !result.success) return result;
        const { items, totalPages } = result.data;
        if (starTemples) cache.all.push(...items);
        cache.filtered.push(...items.filter(matchesTemple));
        cache.next = items.length && cache.next < totalPages ? cache.next + 1 : 0;
      }
      return {
        success: true,
        data: {
          items: rows.slice(end - pageSize, end),
          totalPages: Math.ceil(rows.length / pageSize),
          more: !!cache.next,
        },
      };
    }
    if (starTemples)
      switchTempleMode = () => {
        clearTimeout(timer);
        const title = down ? "降塔圣殿" : "充能圣殿";
        group.querySelector("b").textContent = title;
        input.setAttribute("aria-label", "搜索" + title);
        const rows = down ? cache?.all : cache?.filtered;
        const index = temple ? rows?.indexOf(temple) : -1;
        read(index >= 0 ? Math.floor(index / pageSize) + 1 : 1, true);
      };
    async function read(page, keepSelection = false) {
      if (closed || current !== version) return;
      if (!keepSelection && (isTemple ? temple : other)) clearSelection();
      const seq = ++request;
      const keyword = input.value.trim().replace(/^#/, "");
      list.textContent = "读取中…";
      pager.replaceChildren();
      const searching = !isTemple && keyword;
      const result = await (isTemple
        ? templePage(page, keyword, seq)
        : searching
          ? searchCharacter(keyword)
          : getUserCharas(0, page, 24));
      if (closed || current !== version || seq !== request) return;
      if (!result.success) {
        list.replaceChildren(
          result.message,
          button("重试", () => read(page))
        );
        return;
      }
      const rows = searching ? result.data : result.data.items;
      list.textContent = rows.length
        ? ""
        : starTemples && !down
          ? "没有匹配的未充满圣殿"
          : isTemple
            ? "没有符合条件的圣殿"
            : "没有匹配的角色";
      list.scrollTop = 0;
      const missing = new Map();
      for (const row of rows) {
        const b = button(
          "",
          () => {
            if (isTemple) {
              temple = row;
              if (other && reason(other, false)) other = null;
            } else other = row;
            for (const update of refreshRows) update();
            updatePreview();
          },
          "qm-row"
        );
        b.record = row;
        const id = isTemple ? row.CharacterId : row.Id;
        const level = isTemple ? row.CharacterLevel : row.Level;
        const info = isTemple
          ? `资产 ${row.Assets} / ${row.Sacrifices}`
          : `可用 ${row.UserAmount} 股`;
        const avatar = el("span", "qm-avatar", row.Name?.slice(0, 1));
        avatar.setAttribute("aria-hidden", "true");
        if (isTemple && !row.Icon) missing.set(id, avatar);
        else setAvatar(avatar, row.Icon);
        const text = el("span", "qm-details");
        text.append(
          el("strong", "", row.Name),
          el("small", "", `#${id} · Lv.${level}`),
          el("span", "", info),
          el("small", "qm-hint")
        );
        b.append(avatar, text);
        list.append(b);
      }
      refresh();
      if (missing.size)
        getCharacterList([...missing.keys()]).then((result) => {
          if (!result.success || closed || current !== version || seq !== request) return;
          for (const c of result.data) {
            const avatar = missing.get(c.Id);
            if (avatar) setAvatar(avatar, c.Icon);
          }
        });
      const pages = result.data.totalPages;
      if (pages > 1) {
        const prev = button("上一页", () => read(page - 1)),
          next = button("下一页", () => read(page + 1));
        prev.disabled = page <= 1;
        next.disabled = page >= pages;
        pager.append(prev, result.data.more ? `第 ${page} 页` : `${page} / ${pages}`, next);
      }
    }
    input.oninput = () => {
      clearSelection();
      ++request;
      clearTimeout(timer);
      list.textContent = "搜索中…";
      pager.replaceChildren();
      timer = setTimeout(() => read(1), 300);
    };
    read(1);
    return group;
  }
  function updatePreview() {
    const item = items.find((i) => i.Id === spell.id);
    let error = "",
      summary = "";
    if (!item?.Amount) error = "道具已用完";
    else if (spell.daily && !remaining(spell, item)) error = "今日次数已用完";
    else if (!temple) error = "请选择圣殿";
    else if (spell.id !== 5 && !other)
      error = temple.Name + " · " + (spell.cost ? "请选择目标角色" : "请选择消耗的持股");
    else if (spell.cost)
      summary = `${temple.Name} 资产 ${temple.Assets} → ${temple.Assets - spell.cost} · ${other?.Name || "随机角色"}`;
    else {
      const { rate, max } = quote(temple, other, down);
      const n = quantity.valueAsNumber;
      if (!Number.isInteger(n) || n < rate || n > max || (n % rate && n !== other.UserAmount))
        error =
          `每 ${rate} 股${down ? "降低上限" : "充能"} 1 点，请输入 ${rate} 的倍数，最多 ${max} 股` +
          (max % rate ? "（可全部使用）" : "");
      else if (down) {
        const cap = temple.Sacrifices - Math.ceil(n / rate);
        summary = `${other.Name} −${n} 股 · ${temple.Name}\n资产上限 ${temple.Sacrifices} → ${cap}`;
        if (cap < temple.Assets) summary += `\n当前资产 ${temple.Assets} → ${cap}`;
      } else
        summary = `${other.Name} −${n} 股 · ${temple.Name} 资产 ${temple.Assets} → ${temple.Assets + Math.ceil(n / rate)}`;
    }
    preview.textContent = error || summary;
    cast.disabled = !!error || pending;
  }
  async function submit() {
    if (pending || cast.disabled) return;
    pending = true;
    root.querySelector(".qm-result")?.remove();
    root.inert = true;
    cast.disabled = true;
    cast.textContent = "施法中…";
    let result;
    try {
      result = await (spell.id === 5
        ? chaosCube(temple.CharacterId)
        : spell.id === 6
          ? guidepost(temple.CharacterId, other.Id)
          : stardust(other.Id, temple.CharacterId, quantity.valueAsNumber, down));
    } finally {
      pending = false;
      root.inert = false;
    }
    let message;
    if (!result.success) {
      message = result.message + "，请核对库存和资产。";
      showError(message);
    } else {
      message =
        spell.id === 1
          ? result.data
          : `获得「${result.data.Name || other?.Name || "随机角色"}」${result.data.Amount} 股`;
      if (spell.id === 5) openScratchCardModal({ charas: [result.data], title: spell.name });
      else showSuccess(message);
    }
    if (!closed) load(message);
  }
  function render(active, message = "") {
    ++version;
    spell = active;
    down = false;
    temple = other = null;
    refreshRows = [];
    const tabs = el("div", "qm-tabs"),
      groups = el("div", "qm-groups"),
      footer = el("div", "qm-footer");
    for (const s of spells) {
      const item = items.find((i) => i.Id === s.id);
      const tab = button(s.name, () => render(s), "qm-tab qm-" + s.id);
      tab.prepend(magicIcon(s));
      tab.append(el("small", "", "剩余 " + (item?.Amount || 0)));
      tab.setAttribute("aria-pressed", s === spell);
      tabs.append(tab);
    }
    const daily = spell.daily
      ? `今日剩余 ${remaining(
          spell,
          items.find((i) => i.Id === spell.id)
        )} 次。`
      : "";
    root.replaceChildren(tabs, el("p", "qm-help", spell.help + daily), groups);
    if (message) root.insertBefore(el("p", "qm-result", message), groups);
    groups.append(picker(true, spell.cost ? "消耗圣殿" : "充能圣殿"));
    if (spell.id !== 5) groups.append(picker(false, spell.cost ? "目标角色" : "消耗持股"));
    if (!spell.cost) {
      const mode = el("label", "qm-mode");
      const toggle = el("input", "");
      toggle.type = "checkbox";
      toggle.checked = false;
      const help = root.querySelector(".qm-help");
      const description = el("span", "", spell.help);
      mode.append(toggle, "降塔");
      help.replaceChildren(mode, description);
      toggle.onchange = () => {
        down = toggle.checked;
        description.textContent = down
          ? "消耗其他角色的可用持股，降低圣殿资产上限。超出新上限的资产也会扣除。"
          : spell.help;
        cast.textContent = down ? "降塔 · 星光碎片 × 1" : "使用星光碎片 × 1";
        if (temple && reason(temple, true)) temple = null;
        switchTempleMode();
        for (const update of refreshRows) update();
        updatePreview();
      };
      quantity = el("input", "");
      quantity.type = "number";
      quantity.min = 1;
      quantity.value = 10;
      quantity.setAttribute("aria-label", "消耗股数");
      quantity.oninput = updatePreview;
      const amount = el("div", "qm-amount");
      amount.append(
        "消耗股数",
        quantity,
        button("最大", () => {
          if (temple && other) quantity.value = quote(temple, other, down).max;
          updatePreview();
        })
      );
      root.append(amount);
    }
    preview = el("span", "");
    preview.setAttribute("aria-live", "polite");
    cast = button("使用" + spell.name + " × 1", submit, "qm-cast");
    footer.append(preview, cast);
    root.append(footer);
    updatePreview();
  }
  load();
}
