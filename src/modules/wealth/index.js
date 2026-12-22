import wealthArtwork from "./wealth.svg?inline";
import base from "../../../labs/wealth/style.css?inline";
import styles from "./wealth.css?inline";
import view from "./view.html?inline";
import rulesText from "./rules.html?inline";
import { get } from "@src/utils/http.js";
import { normalizeAvatar } from "@src/utils/oos.js";
import { escapeHtml } from "@src/utils/escape.js";

const colors = ["cash", "lock", "stock", "temple"];
const labels = ["可用余额", "冻结资金", "股票持仓", "圣殿资产"];
const dividendLabels = ["持股股息", "圣殿股息", "新股返税"];
const money = (value) =>
  value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const compact = (value) =>
  Math.abs(value) >= 1e8
    ? money(value / 1e8) + " 亿"
    : Math.abs(value) >= 10000
      ? money(value / 10000) + " 万"
      : money(value);
const percent = (p, i) => (p.total > 0 ? ((100 * p.parts[i]) / p.total).toFixed(1) + "%" : "—");
function player(row, dividend) {
  return {
    id: row.Name,
    avatar: row.Avatar,
    name: row.Nickname || row.Name || "未命名玩家",
    total: row.Assets,
    title: "总资产",
    labels,
    colors,
    share: row.Share,
    tax: row.Tax,
    income: {
      title: "每周股息",
      total: row.Share,
      parts: [row.StockDividend, row.TempleDividend, row.TaxReturn],
      labels: dividendLabels,
      colors: ["stock", "temple", "lock"],
    },
    parts: [row.Balance, row.Frozen, row.Stocks, row.Temples],
    rank: dividend ? row.DividendRank : row.AssetRank,
    assetRank: row.AssetRank,
    dividendRank: row.DividendRank,
    change: row.LastIndex ? row.LastIndex - row.AssetRank : null,
  };
}
const key = (i, source) =>
  `<span class="key" style="--c:var(--${source.colors[i]})">${source.labels[i]}</span>`;
function bar(p, max = null) {
  if (!p.parts.every(Number.isFinite)) return "<span>暂无构成数据</span>";
  const ratio = max === null ? 1 : max > 0 ? Math.max(0, p.total) / max : 0;
  const scale = max > 0 ? `${p.title}为本榜最高值的 ${(ratio * 100).toFixed(1)}% · ` : "";
  const desc = scale + p.labels.map((name, i) => name + " " + percent(p, i)).join(" · ");
  const segments = p.parts
    .map((v, i) => (v > 0 ? `<b style="flex:${v};background:var(--${p.colors[i]})"></b>` : ""))
    .join("");
  return `<div class="bar" role="img" title="${desc}" aria-label="${desc}"><span class="composition" style="width:${ratio * 100}%">${segments}</span></div>`;
}
function incomeCell(income, max) {
  const percentages = income.parts.every(Number.isFinite)
    ? income.parts
        .map(
          (_, i) =>
            `<span class="key" style="--c:var(--${income.colors[i]})">${percent(income, i)}</span>`
        )
        .join("")
    : "";
  return `<div class="income-cell">${bar(income, max)}<div class="ratios" aria-hidden="true">${percentages}</div></div>`;
}
function delta(p) {
  const d = p.change;
  if (d === null)
    return '<span class="movement new"><span aria-hidden="true">✦</span>新上榜</span>';
  if (d === 0) return '<span class="movement steady">持平</span>';
  const direction = d > 0 ? "上升" : "下降";
  return `<span class="movement ${d > 0 ? "up" : "down"}" title="较昨日${direction} ${Math.abs(d)} 名">
    <span role="img" aria-label="${direction}">${d > 0 ? "▲" : "▼"}</span>${Math.abs(d)} 名</span>`;
}
function place(n) {
  if (n > 3) return n;
  const [fill, line] = [
    ["#ffda77", "#b8700c"],
    ["#dee5f0", "#6e7e9b"],
    ["#ffc5a2", "#ac5a34"],
  ][n - 1];
  return `<svg viewBox="0 0 36 40" aria-label="第 ${n} 名"><path d="M9 20L6 39l11-6 12 6-3-19" fill="${line}" opacity=".7"/><circle cx="18" cy="17" r="15" fill="${fill}"/><circle cx="18" cy="17" r="12" fill="none" stroke="white"/><text x="18" y="23" text-anchor="middle" font-size="17" fill="${line}">${n}</text></svg>`;
}

// The two home tabs share the demo's stylesheet, with breakpoints relative to the plugin panel.
const css = base
  .replace(":root", ":host")
  .replace("body {", ":host {")
  .replaceAll("@media (", "@container wealth (");
async function request(url, params) {
  const result = await get("chara/wealth" + url, params, { cache: false });
  if (result?.State !== 0 || !result.Value) throw Error(result?.Message || "资产数据暂不可用");
  return result.Value;
}

export function createWealth(openProfile) {
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${css}${styles}</style>${view}`;
  const $ = (selector) => root.querySelector(selector);
  const search = $("input"),
    dialog = $("dialog");
  host.id = "tg-home-wealth";
  let mineOnly,
    dividend = false,
    me,
    funds,
    people = [],
    maxDividend,
    updated,
    page = 1,
    generation = 0;
  const self = (p) => me && me.assetRank === p.assetRank;
  const stamp = () => new Date(updated).toLocaleString("zh-CN", { hour12: false });
  function overview() {
    $("#mine").hidden = !me;
    $("#locate").hidden = !me;
    if (!me) {
      $("#mine").replaceChildren();
      return;
    }
    const metric = dividend ? me.income : me;
    const legend = metric.parts.every(Number.isFinite)
      ? metric.parts
          .map(
            (v, i) =>
              `<div>${key(i, metric)}${dividend ? percent(metric, i) : ""}<strong>${compact(v)}</strong></div>`
          )
          .join("")
      : "";
    $("#mine").innerHTML = `<div class="trophy" aria-hidden="true">${wealthArtwork}</div>
   <div><div class="tag">${dividend ? "我的税前周股息" : "我的总资产"} · ${escapeHtml(me.name)}</div>
   <div class="total">₵ ${money(dividend ? me.share : me.total)}</div>
   <div class="rank">${dividend ? "股息排名" : "资产排名"} <strong>第 ${dividend ? me.dividendRank : me.assetRank} 名</strong> ${dividend || me.assetRank > 100 ? "" : delta(me)}</div></div>
   <div><div class="line"><b>${dividend ? "股息构成" : "资产构成"}</b>
   <div class="overview-actions">${mineOnly ? `<button id="metric">查看${dividend ? "资产" : "股息"}</button>` : ""}<button id="detail">计算明细　›</button></div></div>${bar(metric)}
   <div class="legend ${dividend ? "income" : ""}">${legend}</div></div>`;
    if (mineOnly)
      $("#metric").onclick = () => {
        dividend = !dividend;
        overview();
        $("#metric").focus({ preventScroll: true });
      };
    $("#detail").onclick = () => details(me);
  }

  function render() {
    const maxAssets = Math.max(0, ...people.map((p) => p.total));
    const data = people.filter((p) =>
      p.name.toLowerCase().includes(search.value.trim().toLowerCase())
    );
    const items = data.slice((page - 1) * 20, page * 20);
    $(".toolbar h2").innerHTML = (dividend ? "股息榜" : "财富榜") + " <span>TOP 100</span>";
    $(".head span:nth-child(3)").textContent = dividend ? "税前周股息 (₵) ↓" : "总资产 (₵) ↓";
    $(".head span:nth-child(4)").textContent = dividend ? "股息构成" : "资产构成";
    $(".head span:nth-child(5)").textContent = dividend ? "总资产 (₵)" : "税前周股息 (₵)";
    $("#list").innerHTML =
      items
        .map(
          (p) => `<button class="grid row ${self(p) ? "self" : ""}" data-rank="${p.rank}">
   <span class="place">${place(p.rank)}</span>
   <span class="person"><img alt="" loading="lazy"><span style="min-width:0"><span class="name">${escapeHtml(p.name)}${self(p) ? '<span class="me">我</span>' : ""}</span>
   ${dividend ? `<span class="delta">资产 #${p.assetRank}</span>` : delta(p)}</span></span>
   <span class="amount">${money(dividend ? p.share : p.total)}</span>${dividend ? incomeCell(p.income, maxDividend) : bar(p, maxAssets)}
   <span class="yield">${money(dividend ? p.total : p.share)}</span><span class="arrow">›</span></button>`
        )
        .join("") || '<div class="empty">前百名中没有匹配的玩家</div>';
    root.querySelectorAll(".row img").forEach((img, i) => {
      img.onerror = () => {
        const fallback = document.createElement("span");
        fallback.className = "fallback";
        fallback.textContent = Array.from(items[i].name)[0] || "✦";
        img.replaceWith(fallback);
      };
      img.src = normalizeAvatar(items[i].avatar);
    });
    $("#status").textContent = "共 " + data.length + " 位玩家";
    $("nav").innerHTML = Array.from(
      { length: Math.ceil(data.length / 20) },
      (_, i) => `<button ${i + 1 === page ? 'aria-current="page"' : ""}>${i + 1}</button>`
    ).join("");
  }

  async function load() {
    const id = ++generation;
    $(".board").hidden = true;
    $("#mine").hidden = true;
    $("#message").textContent = "正在读取资产…";
    $(".note").textContent = "";
    try {
      const result = await request("", { sort: dividend ? "dividend" : "assets", mineOnly });
      if (id !== generation) return;
      updated = result.Updated;
      maxDividend = result.MaxDividend;
      me = result.Mine ? player(result.Mine, dividend) : null;
      funds = result.Funds;
      people = result.Items.map((row) => player(row, dividend));
      overview();
      $("#message").textContent = me
        ? ""
        : mineOnly
          ? "暂无个人排名，请稍后再试"
          : "登录后可查看我的资产和排名";
      if (!mineOnly) {
        render();
        $(".board").hidden = false;
        $(".note").textContent =
          "更新于 " +
          stamp() +
          " · 每小时第 30 分钟刷新" +
          (dividend
            ? " · 紫色为持股股息，粉色为圣殿股息，金色为新股返税"
            : " · ▲ 表示较昨日上升，▼ 表示较昨日下降");
      }
    } catch (error) {
      if (id !== generation) return;
      $("#message").textContent = error.message || "资产加载失败";
      const retry = document.createElement("button");
      retry.textContent = "重新加载";
      retry.onclick = load;
      $("#message").append(retry);
    }
  }

  function show(title, markup) {
    $("#title").textContent = title;
    $("#body").innerHTML = markup;
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    $("#close").focus({ preventScroll: true });
  }
  function rules(from) {
    show("排名规则", rulesText + '<div class="actions"><button id="back"></button></div>');
    $("#back").textContent = from ? "返回计算明细" : me ? "查看我的计算明细" : "知道了";
    $("#back").onclick = () => (from || me ? details(from || me) : dialog.close());
  }

  async function lots(node, kind, num = 1) {
    node.textContent = "正在读取…";
    try {
      const result = await request("/mine/" + kind + "/" + num);
      if (result.Updated !== updated || result.Owner !== me.id) {
        node.innerHTML = "<button>榜单已更新，重新读取资产</button>";
        node.firstChild.onclick = () => {
          dialog.close();
          load();
        };
        return;
      }
      const temple = kind === "temples";
      const pages = Math.ceil(result.Total / result.PageSize);
      node.innerHTML =
        result.Items.map(
          (x) =>
            `<p>#${x.Id} ${escapeHtml(x.Name)} · ${x.Quantity.toLocaleString("en-US")} ${temple ? "份" : "股"} × ₵ ${x.Price.toLocaleString("en-US", { maximumFractionDigits: 6 })}${temple ? " × 50%" : ""} = <b>₵ ${money(x.Value)}</b></p>`
        ).join("") || "暂无记录";
      if (pages > 1) {
        node.insertAdjacentHTML(
          "beforeend",
          `<div class="line"><button ${num === 1 ? "disabled" : ""}>上一页</button>${num} / ${pages}<button ${num === pages ? "disabled" : ""}>下一页</button></div>`
        );
        node.querySelectorAll("button").forEach(
          (button, i) =>
            (button.onclick = () => {
              node.parentElement.scrollIntoView({ block: "start" });
              lots(node, kind, num + (i ? 1 : -1));
            })
        );
      }
    } catch {
      node.innerHTML = "<button>明细加载失败，点击重试</button>";
      node.firstChild.onclick = () => lots(node, kind, num);
    }
  }

  function details(p) {
    const breakdown = self(p)
      ? [
          "",
          ["买入委托", "进行中的 ICO", "本周竞拍"]
            .map(
              (label, i) =>
                `<div class="line">${label}<span>₵ ${money([funds.Bids, funds.Ico, funds.Auctions][i])}</span></div>`
            )
            .join(""),
          '<div class="lots" data-kind="stocks"></div>',
          '<div class="lots" data-kind="temples"></div>',
        ]
      : null;
    const income = `<h3>税前周股息　₵ ${money(p.share)}</h3><p>股息第 ${p.dividendRank} 名 · 预计收入不计入总资产。</p>
    ${p.income.parts.every(Number.isFinite) ? p.income.parts.map((v, i) => `<div class="item"><div class="line"><div class="tag">${key(i, p.income)}<em>${percent(p.income, i)}</em></div><b>₵ ${money(v)}</b></div></div>`).join("") : "暂无股息构成数据"}
    ${Number.isFinite(p.tax) ? `<div class="box"><div class="line">预计所得税<span>₵ ${money(p.tax)}</span></div><div class="line"><b>预计税后收入</b><b>₵ ${money(p.share - p.tax)}</b></div></div>` : ""}`;
    const assets = `<div class="box"><div class="line"><b>${escapeHtml(p.name)}</b>资产第 ${p.assetRank} 名</div><strong>₵ ${money(p.total)}</strong>${bar(p)}</div>
   <p>总资产由以下四项相加得出。按未舍入的参考价汇总，分项显示可能有尾差。</p>
   ${p.parts
     .map(
       (
         v,
         i
       ) => `<div class="item"><div class="line"><div class="tag">${key(i, p)}<em>${percent(p, i)}</em></div><b>₵ ${money(v)}</b></div>
   ${i && breakdown ? `<details ${i === 2 ? "open" : ""}><summary>${["", "查看冻结来源", "持股数量 × 参考价", "现存资产 × 参考价 × 50%"][i]}</summary>${breakdown[i]}</details>` : ""}</div>`
     )
     .join("")}
   `;
    show(
      dividend ? "股息明细" : "资产明细",
      `${dividend ? income + assets : assets + income}<div class="actions"><span>${stamp()}</span><button id="how">排名规则与参考价</button></div>`
    );
    if (openProfile) {
      const profile = document.createElement("button");
      profile.textContent = "查看玩家主页";
      profile.onclick = () => {
        dialog.close();
        openProfile(p.id);
      };
      $("#body .actions").append(profile);
    }
    $("#how").onclick = () => rules(p);
    root.querySelectorAll(".lots").forEach((node) => {
      const read = () => {
        if (node.parentElement.open && !node.hasChildNodes()) lots(node, node.dataset.kind);
      };
      node.parentElement.ontoggle = read;
      read();
    });
  }

  $("#rules").onclick = () => rules();
  $("#close").onclick = () => dialog.close();
  dialog.onclick = (e) => {
    const r = dialog.getBoundingClientRect();
    if (
      e.target === dialog &&
      (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
    )
      dialog.close();
  };
  root.querySelectorAll("[data-sort]").forEach(
    (button) =>
      (button.onclick = () => {
        if (button.getAttribute("aria-pressed") === "true") return;
        root
          .querySelectorAll("[data-sort]")
          .forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
        dividend = button.dataset.sort === "dividend";
        page = 1;
        search.value = "";
        load();
      })
  );
  $("#list").onclick = (e) => {
    const row = e.target.closest(".row");
    if (row) details(people.find((p) => p.rank === Number(row.dataset.rank)));
  };
  search.oninput = () => {
    page = 1;
    render();
  };
  $("nav").onclick = (e) => {
    if (e.target.matches("button")) {
      page = Number(e.target.textContent);
      render();
      $(".board").scrollIntoView();
    }
  };
  $("#locate").onclick = () => {
    if (me.rank > 100) {
      details(me);
      return;
    }
    search.value = "";
    page = Math.ceil(me.rank / 20);
    render();
    $(".self")?.focus({ preventScroll: true });
    $(".self")?.scrollIntoView({ block: "center" });
  };
  return {
    showPage(pageKey) {
      const nextMineOnly = pageKey === "assets";
      if (mineOnly !== nextMineOnly) {
        mineOnly = nextMineOnly;
        dividend = false;
        page = 1;
        search.value = "";
        root
          .querySelectorAll("[data-sort]")
          .forEach((button) =>
            button.setAttribute("aria-pressed", String(button.dataset.sort === "assets"))
          );
        load();
      }
      return host;
    },
  };
}
