const $ = (selector) => document.querySelector(selector);
const fmt = (n) => n.toLocaleString("en-US");
const { monthly, buys, bought, sold, characters, favorites, ico, auctions, sacrificed } = recap;
const total = monthly.reduce((sum, n) => sum + n, 0);
const peak = monthly.indexOf(Math.max(...monthly));
const [name, , , days] = favorites[0];
const chapters = [
  [
    "序章",
    "这一年，<br>你从未缺席。",
    "从元旦到今天，连续 <b>355</b> 天，<br>小圣杯的交易记录里都有你的名字。",
  ],
  [
    "每月成交",
    `最忙的 <em>${peak + 1} 月</em>，<br>成交了 <em>${monthly[peak]}</em> 笔。`,
    `今年的 <b>${fmt(total)}</b> 笔成交中，有 <b>${fmt(buys)}</b> 笔买入，<br>还有 <b>${fmt(total - buys)}</b> 笔卖出。每天都有新故事。`,
    `<div id="month"></div><div class="bars">${monthly.map((n, i) => `<button aria-label="${i + 1} 月成交 ${n} 笔" style="--ratio:${n / monthly[peak]}">${i + 1}</button>`).join("")}</div>`,
  ],
  [
    "心动角色",
    `买入最多次的，<br>是<em>${name}</em>。`,
    `今年你买入了 <b>${characters}</b> 位角色的股份。<br>有 <b>${days}</b> 天，你的买入记录里都有${name}。`,
    rows(
      "市场买入榜",
      favorites.map(([who, n, num], i) => [`0${i + 1}　${who}`, n + " 次", fmt(num) + " 股"])
    ),
  ],
  [
    "新星与圣殿",
    `你参与了<br><em>${fmt(ico)}</em> 个 ICO。`,
    `除了为新角色注资，你还为 <b>${recap.temples}</b> 位角色<br>献祭了 <b>${fmt(sacrificed)}</b> 股。`,
    rows("年度足迹", [
      ["市场买入", fmt(bought), "股"],
      ["市场卖出", fmt(sold), "股"],
      ["竞拍所得", fmt(auctions), "笔"],
      ["累计献祭", fmt(sacrificed), "股"],
    ]),
  ],
  [
    "纪念章",
    "你的年度称号<br><em>全勤观星者</em>",
    `连续成交 <b>355</b> 天　·　参与 <b>${fmt(ico)}</b> 个 ICO<br>明年，又会在哪里遇见喜欢的角色呢？`,
  ],
];
function rows(title, list) {
  return `<h2>${title}</h2>${list.map(([label, value, unit]) => `<div class="row"><span>${label}</span><b>${value}</b><small>${unit}</small></div>`).join("")}`;
}
let current = 0;
const last = chapters.length - 1;
$("nav").innerHTML = chapters.map(([label]) => `<button>${label}</button>`).join("");
const tabs = [...document.querySelectorAll("nav button")];
tabs.forEach((tab, i) => (tab.onclick = () => show(i)));
function show(i) {
  if (i < 0 || i > last) return;
  current = i;
  $("#art").classList.toggle("final", i === last);
  const [label, title, body, detail] = chapters[i];
  $("#art").hidden = !!detail;
  $("#detail").hidden = !detail;
  $("#detail").innerHTML = detail || "";
  $("#story").innerHTML =
    `<article><div class="eyebrow">✦　2026　/　${i ? label : recap.source}</div>
    <h1>${title}</h1><p>${body}</p></article>`;
  const action = document.createElement("button");
  action.className = "action";
  action.textContent =
    (i === 0 ? "开启回顾" : i === last ? "再看一次" : chapters[i + 1][0]) + "　 ⟶";
  action.onclick = () => show((i + 1) % chapters.length);
  $("#story").append(action);
  $("#count").textContent = "0" + (i + 1) + " / 0" + chapters.length;
  $("#prev").disabled = !i;
  $("#next").disabled = i === last;
  tabs.forEach((tab, j) => tab.setAttribute("aria-current", i === j));
  const bars = [...document.querySelectorAll(".bars button")];
  bars.forEach((bar, j) => {
    bar.onclick =
      bar.onmouseenter =
      bar.onfocus =
        () => {
          $("#month").textContent =
            `${j + 1} 月　·　${monthly[j]} 笔成交${j === peak ? "　✦ 年度最高" : ""}`;
          bars.forEach((b) => b.setAttribute("aria-pressed", b === bar));
        };
  });
  bars[peak]?.click();
}
$("#source").textContent = recap.source;
$("#info").onclick = () => $("dialog").showModal();
$("#prev").onclick = () => show(current - 1);
$("#next").onclick = () => show(current + 1);
document.addEventListener("keydown", (e) => {
  if ($("dialog").open) return;
  if (e.key === "ArrowLeft") show(current - 1);
  if (e.key === "ArrowRight") show(current + 1);
});
let start;
document.addEventListener("touchstart", (e) => (start = e.touches[0]), { passive: true });
document.addEventListener("touchend", (e) => {
  if (!start || $("dialog").open) return;
  const end = e.changedTouches[0],
    dx = start.clientX - end.clientX;
  if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(start.clientY - end.clientY) * 1.5)
    show(current + Math.sign(dx));
});
show(0);
