const $ = (s) => document.querySelector(s);
// Dynamic text interpolated into chapter markup must not become HTML.
function escapeText(value) {
  const text = document.createElement("span");
  text.textContent = value ?? "";
  return text.innerHTML.replaceAll('"', "&quot;");
}
const d = { ...recap };
for (const key of [
  "first",
  "holder",
  "oldest",
  "invested",
  "bigName",
  "giftName",
  "biggest",
  "star",
  "lucky",
  "hero",
]) {
  d[key] = escapeText(recap[key]);
}
d.favorites = recap.favorites.map(([who, ...stats]) => [escapeText(who), ...stats]);
const full = d.active === d.elapsed;
const magicNames = ["虚空道标", "混沌魔方", "星光碎片"];
const favoriteMagic = magicNames[d.magic.indexOf(Math.max(...d.magic))];
const fmt = (n) => (n ?? 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const sum = (ns) => ns.reduce((x, y) => x + y, 0);
const total = sum(d.monthly),
  peak = d.monthly.indexOf(Math.max(...d.monthly));
const games = d.wins + d.losses + d.draws;
const [name, times, shares, days] = d.favorites[0] ?? [];
const badges = [
  ["全勤观星者", "从元旦到统计日，每一天都有成交。", full],
  ["圣殿建筑师", `这一年，新建了 ${d.newTemples} 座圣殿。`, d.newTemples >= 10],
  ["新星发掘者", `参与的项目中，${fmt(d.listed)} 个成功上市。`, d.listed >= 100],
  ["长情收藏家", `有 ${days} 天，你都买了${recap.favorites[0]?.[0]}。`, days >= 30],
  ["圣杯操盘手", `今年在市场成交了 ${fmt(total)} 笔。`, total >= 1000],
  ["魔法研究员", `今年主动使用了 ${fmt(sum(d.magic))} 次魔法。`, sum(d.magic) >= 1000],
].filter(([, , earned]) => earned);
if (!badges.length)
  badges.push(
    d.active
      ? ["星海旅人", `今年有 ${d.active} 天，你在市场留下了足迹。`]
      : ["初遇星光", "每一段旅程，都从一颗星开始。"]
  );
let badge = 0;
function chooseBadge() {
  const picker = document.createElement("select");
  picker.setAttribute("aria-label", "年度称号");
  badges.forEach(([text]) => picker.add(new Option(text)));
  picker.selectedIndex = badge;
  $("#story").append(picker, document.createElement("br"));
  picker.onchange = () => {
    badge = picker.selectedIndex;
    if (current === last) $("#character").onchange();
    else {
      $("#story em").textContent = badges[badge][0];
      $("#story p").textContent = badges[badge][1];
    }
  };
}
const gold = (n) => `<b>${fmt(n)}</b>`;
function portrait(key, who, line, rows = []) {
  const pic = d.images[key];
  return `<figure>${pic ? `<img data-key="${key}" class="${[3, 5, 9].includes(key) ? "wide" : ""}" src="${pic}" alt="${who}">` : '<div class="placeholder">✦</div>'}
    <figcaption><small>✦　${line}</small><h2>${who}</h2></figcaption></figure>
    ${rows.map(([k, v]) => `<div class="metric"><span>${k}</span><b>${v}</b></div>`).join("")}`;
}
function chart(values) {
  return `<h2 id="month"></h2><div class="bars">${values.map((n, i) => `<button style="--ratio:${Math.max(0, n) / Math.max(1, ...values)}" aria-label="${i + 1} 月 ${fmt(n)}">${i + 1}</button>`).join("")}</div>`;
}
const auction = d.auction.records.length ? auctionSummary(d.auction.records) : null;
const chapters = [
  [
    "序章",
    full
      ? "这一年，<br>你从未缺席。"
      : d.active
        ? "这一年，<br>又见星光。"
        : "你好，<br>圣杯旅人。",
    d.active
      ? `截至 ${d.through}，你有 ${gold(d.active)} 天在市场成交。<br>共成交 ${gold(total)} 笔，重温你的 2026。`
      : `这是你与小圣杯相遇的第 ${gold(d.age)} 天。<br>今年还没有市场成交，来看看你的专属纪念章。`,
  ],
  [
    "初次相遇",
    `相识的<br>第 <em>${d.age}</em> 天。`,
    `${d.registered}，你加入了小圣杯。<br>${d.firstTime}，你以每股 ${gold(d.price)} cc<br>${d.firstBuy ? "买入" : "卖出"} ${gold(d.quantity)} 股${d.first}，开启新一年。`,
    portrait(3, d.first, "年度首单"),
  ],
  [
    "每月成交",
    `最忙的 <em>${peak + 1} 月</em>，<br>成交了 <em>${d.monthly[peak]}</em> 笔。`,
    `全年至今共 ${gold(total)} 笔，买入 ${gold(d.buys)} 笔，卖出 ${gold(total - d.buys)} 笔。<br>买入 ${gold(d.bought)} 股，卖出 ${gold(d.sold)} 股。`,
    chart(d.monthly),
  ],
  [
    "心动角色",
    `${gold(times)} 笔买入，<br>同一个名字。`,
    `今年你买入了 ${gold(d.characters)} 位角色的股份。<br>其中有 ${gold(days)} 天，你都买了${name}。<br>一共 ${gold(times)} 笔，${gold(shares)} 股。`,
    portrait(
      0,
      name,
      "市场买入榜　/　01",
      d.favorites.slice(1).map(([who, n, v], i) => [`0${i + 2}　${who}`, `${n} 笔 · ${fmt(v)} 股`])
    ),
  ],
  [
    "我的本命",
    `持股第一，<br><em>${fmt(d.holding)}</em> 股。`,
    `按持股数排，${d.holder}以 ${gold(d.holding)} 股居首。${d.invested ? `<br>今年市场买入金额最高的是${d.invested}，<br>累计投入 ${gold(d.investment)} cc。` : ""}`,
    portrait(
      4,
      d.holder,
      "持股第一",
      d.oldest
        ? [
            ["现有持仓中最早获得", d.since],
            ["初遇角色", d.oldest],
          ]
        : []
    ),
  ],
  [
    "圣殿",
    `你献祭了<br><em>${fmt(d.sacrificed)}</em> 股。`,
    `为 ${gold(d.temples)} 位角色献祭 ${gold(d.offerings)} 次。<br>新建 ${gold(d.newTemples)} 座圣殿，${gold(d.upgraded)} 座圣殿有升级记录。<br>累计收到最多的是${d.biggest}，共 ${gold(d.gifts)} 股。`,
    portrait(6, d.giftName, `${d.giftDay}　/　最大单次献祭 · ${fmt(d.maxGift)} 股`),
  ],
  [
    "财富轨迹",
    !d.weeks ? "你的<br>财富轨迹。" : `<em>${d.weeks}</em> 次分红，<br>积少成多。`,
    `税后股息合计 ${gold(d.dividends)} cc。<br>当前持有 ${gold(d.holdings)} 位角色的流通股，<br>按市价估算约值 ${gold(d.value)} cc。`,
    chart(d.cash.slice(1)) +
      `<p>年初现金 ${fmt(d.cash[0])} cc<br>截至回顾日 ${fmt(d.cash.at(-1))} cc</p>`,
  ],
  [
    "最大成交",
    `一次${d.bigBuy ? "买入" : "卖出"}<br><em>${fmt(d.bigQuantity)}</em> 股。`,
    `${d.bigDay}，${d.bigName}的这笔成交金额为 ${gold(d.bigTrade)} cc。<br>这是你今年金额最大的一笔市场成交。`,
    portrait(5, d.bigName, `年度最大单　/　每股 ${fmt(d.bigTrade / d.bigQuantity)} cc`),
  ],
  [
    "年度拍卖",
    !auction
      ? "拍卖场的<br>足迹。"
      : `落槌 <em>${fmt(d.auction.records.length)}</em> 次，<br>竞得 <em>${fmt(auction.shares)}</em> 股。`,
    `你发起了 ${gold(d.auction.bids)} 次竞拍，修改 ${gold(d.auction.edits)} 次，撤回 ${gold(d.auction.cancels)} 次。${auction ? `<br>这一年，你拍下了 ${gold(auction.characters)} 位角色的股份，<br>成交总额 ${gold(auction.cents / 100)} cc。` : "<br>今年暂未竞得股份。"}`,
    auction ? '<div id="auction"></div>' : null,
  ],
  [
    "造星计划",
    !d.listed
      ? `你参与了<br><em>${fmt(d.ico)}</em> 个 ICO。`
      : `<em>${fmt(d.listed)}</em> 个项目<br>成功上市。`,
    `你参与了 ${gold(d.ico)} 个 ICO，仍有 ${gold(d.pending)} 个进行中。<br>成功上市的项目共投入 ${gold(d.funding)} cc。${d.star ? `<br>为${d.star}投入 ${gold(d.stake)} cc，获配 ${gold(d.issued)} 股。` : ""}`,
    "<div id=project-wall></div>",
  ],
  [
    "魔法",
    `主动使用魔法<br><em>${fmt(sum(d.magic))}</em> 次。`,
    `你最常用的是${favoriteMagic}，<br>这一年留下了 ${gold(Math.max(...d.magic))} 条使用记录。`,
    `<h2>魔法手记</h2>${["虚空道标", "混沌魔方", "星光碎片"].map((v, i) => `<div class="metric"><span>${v}</span><b>${fmt(d.magic[i])} 次</b></div><div class="meter" style="width:${(100 * d.magic[i]) / Math.max(1, ...d.magic)}%"></div>`).join("")}`,
  ],
  [
    "刮刮乐",
    `单条最高奖<br><em>${fmt(d.prize)}</em> 股。`,
    `你买了 ${gold(d.tickets)} 次刮刮乐彩票，<br>共收获 ${gold(d.prizes)} 条中奖记录、${gold(d.won)} 股。<br>有 ${gold(d.ties)} 条记录达到了最高奖。`,
    portrait(8, d.lucky || "幸运时刻", `单条最高奖励　/　${d.prize} 股`),
  ],
  [
    "圣殿对战",
    `出战 <em>${games}</em> 场，<br>赢下 <em>${d.wins}</em> 场。`,
    `其中 ${gold(d.ranked)} 场计入排位。全部对局中，<br>${d.wins} 胜、${d.losses} 负、${d.draws} 平，胜率 ${gold(((100 * d.wins) / Math.max(1, games)).toFixed(1))}%。`,
    portrait(9, d.hero || "圣殿对战", "最常出战的角色", [
      ["共同战绩", `${d.plays} 场 · ${d.heroWins} 胜`],
    ]),
  ],
  [
    "纪念章",
    `你的年度称号<br><em>${badges[badge][0]}</em>`,
    `${escapeText(badges[badge][1])}<br>今年解锁了 ${gold(badges.length)} 个称号，选一个带上海报。`,
  ],
  [
    "分享海报",
    "把这一年，<br><em>收藏起来。</em>",
    "选好角色和称号，保存带有昵称的年度海报。",
    '<canvas id="poster" width="1080" height="1920" aria-label="年度分享海报预览"></canvas>',
  ],
].filter(
  ([label]) =>
    ({
      初次相遇: total,
      每月成交: total,
      心动角色: d.favorites.length,
      我的本命: d.holding > 0,
      圣殿: d.offerings,
      财富轨迹: d.weeks || d.holdings || total || d.cash.some((n) => n !== d.cash[0]),
      最大成交: total,
      年度拍卖: auction || d.auction.bids,
      造星计划: d.projects.length,
      魔法: sum(d.magic),
      刮刮乐: d.prizes,
      圣殿对战: games,
    })[label] ?? true
);
let current = 0;
const last = chapters.length - 1;
const nav = $("nav");
nav.innerHTML = chapters
  .map(([label]) => `<button title="${label}" aria-label="${label}">${label}</button>`)
  .join("");
const tabs = [...nav.children];
tabs.forEach((t, i) => (t.onclick = () => show(i)));
function show(i) {
  if (i < 0 || i > last) return;
  current = i;
  const [label, heading, body, detail] = chapters[i];
  $("#art").classList.toggle("final", i === last - 1);
  $("#art").hidden = !!detail;
  $("#detail").hidden = !detail;
  $("#detail").innerHTML = detail || "";
  $("#detail").className = i === last ? "print" : $("#detail figure") ? "gallery" : "";
  $("#story").innerHTML = `<article><div class="eyebrow">✦　2026　/　<span></span></div>
    <h1>${heading}</h1><p>${body}</p></article>`;
  $(".eyebrow span").textContent = i ? label : d.nickname;
  const image = $("#detail figure img");
  if (image)
    image.onerror = () =>
      image.replaceWith(
        Object.assign(document.createElement("div"), { className: "placeholder", textContent: "✦" })
      );
  if ($("#auction")) showAuction(d.auction, auction);
  if ($("#project-wall")) showProjects(d.projects);
  if (i === last - 1) chooseBadge();
  if (i === last) setupPoster();
  const action = document.createElement("button");
  action.className = i === last ? "replay" : "action";
  action.textContent =
    (i === 0 ? "开启回顾" : i === last ? "再看一次" : chapters[i + 1][0]) + "　⟶";
  action.onclick = () => show((i + 1) % chapters.length);
  $("#story").append(action);
  $("#count").textContent = String(i + 1).padStart(2, "0") + " / " + chapters.length;
  $("#prev").disabled = !i;
  $("#next").disabled = i === last;
  tabs.forEach((t, j) => t.setAttribute("aria-current", i === j));
  const bars = [...document.querySelectorAll(".bars button")];
  bars.forEach((bar, j) => {
    bar.onclick =
      bar.onmouseenter =
      bar.onfocus =
        () => {
          $("#month").textContent =
            j +
            1 +
            " 月 · " +
            (label === "每月成交"
              ? d.monthly[j] + " 笔成交" + (j === peak ? "　✦ 最高" : "")
              : "现金 " + fmt(d.cash[j + 1]) + " cc");
          bars.forEach((b) => b.setAttribute("aria-pressed", b === bar));
        };
  });
  bars[label === "每月成交" ? peak : bars.length - 1]?.click();
}
$("#source").textContent = d.source + " · 2026.01.01 — " + d.asOf + "（北京时间）";
$("#info").onclick = () => $("dialog").showModal();
$("#share").onclick = () => show(last);
$("#prev").onclick = () => show(current - 1);
$("#next").onclick = () => show(current + 1);
document.addEventListener("keydown", (e) => {
  if ($("dialog[open]") || e.target.tagName === "SELECT") return;
  if (e.key === "ArrowLeft") show(current - 1);
  if (e.key === "ArrowRight") show(current + 1);
});
let start;
document.addEventListener("touchstart", (e) => (start = e.touches[0]), { passive: true });
document.addEventListener("touchend", (e) => {
  if (!start || $("dialog[open]")) return;
  const end = e.changedTouches[0],
    dx = start.clientX - end.clientX;
  if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(start.clientY - end.clientY) * 1.5)
    show(current + Math.sign(dx));
});
const entry = { "#ico": "造星计划", "#auction": "年度拍卖" }[location.hash];
show(
  Math.max(
    0,
    chapters.findIndex(([label]) => label === entry)
  )
);
