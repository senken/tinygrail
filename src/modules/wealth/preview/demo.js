const $ = (s) => document.querySelector(s);
const fmt = (n) =>
  n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const colors = ["cash", "lock", "stock", "temple"];
const labels = ["可用余额", "冻结资金", "股票持仓", "圣殿资产"];
const names =
  "星野弥生 月下的旅人 橘子汽水 千羽凛 远山有雾 白昼梦 七海与猫 夏日信箱 观星者 橙花酱 雨后放晴 南风知意 零度曲线 未读来信 星河入海 月见草 浅眠 飞行日记 青空 栗子派".split(
    " "
  );
const prefix = ["", "小岛·", "深夜·", "海盐·", "云端·"];
const changes = [0, 2, 2, -1, 3, null, -5, -2, 0, -3];
// Generate all amounts in cents from the underlying lots so details always reconcile.
function player(i) {
  const scale = 1 / (1 + i * 0.116),
    n = i + 1;
  const lots = [
    ["月白", Math.round((349000 + (i % 3) * 46700) * scale), 13275],
    ["朝雾", Math.round((152300 + (i % 5) * 34500) * scale), 8450],
    ["花见", Math.round((132500 + (i % 4) * 113700) * scale), 15650],
  ];
  const funds = [2486952860, 167450000, 68000000, 120000000].map((v, j) =>
    Math.round(v * scale * (0.55 + ((i * 7 + j * 3) % 11) / 10))
  );
  const parts = [
    funds[0],
    funds[1] + funds[2] + funds[3],
    lots[0][1] * lots[0][2] + lots[1][1] * lots[1][2],
    (lots[2][1] * lots[2][2]) / 2,
  ];
  return {
    name: prefix[Math.floor(i / 20)] + names[i % 20],
    i,
    lots,
    funds,
    parts,
    total: parts.reduce((a, b) => a + b),
    share: Math.round(43671258 * scale * (0.36 + (n % 5) / 5)),
  };
}
const people = Array.from({ length: 100 }, (_, i) => player(i)).sort(
  (a, b) => b.total - a.total || a.i - b.i
);
people.forEach((p, i) => {
  p.rank = i + 1;
  p.change = changes[i % 10];
});
const me = people[4];
const money = (c) => fmt(c / 100);
const percent = (p, i) => ((100 * p.parts[i]) / p.total).toFixed(1) + "%";
const key = (i) => `<span class="key" style="--c:var(--${colors[i]})">${labels[i]}</span>`;
function bar(p) {
  const desc = labels.map((name, i) => name + " " + percent(p, i)).join(" · ");
  return `<div class="bar" role="img" title="${desc}" aria-label="${desc}">${p.parts.map((v, i) => `<b style="flex:${v};background:var(--${colors[i]})"></b>`).join("")}</div>`;
}
function delta(p) {
  const d = p.change;
  return d === null
    ? '<span class="delta new">新上榜</span>'
    : d === 0
      ? '<span class="delta">— 持平</span>'
      : `<span class="delta ${d > 0 ? "up" : "down"}">${d > 0 ? "↑" : "↓"} ${Math.abs(d)} 名</span>`;
}
function avatar(i) {
  const bg = ["#b5e1f5", "#f8cedb", "#ffe3af", "#c7bffc", "#b8e7d9", "#ffd4b9", "#a9c1ed"][i % 7];
  const fur = ["#f7fafc", "#525773", "#ffb45a", "#fff4e3", "#b4826c"][i % 5];
  const eyes = i % 5 === 1 ? "#fff" : "#363145";
  return `<svg aria-hidden="true" viewBox="0 0 48 48" style="border-radius:50%"><circle cx="24" cy="24" r="24" fill="${bg}"/><g transform="rotate(${i % 2 ? 8 : -8} 24 24)"><path fill="${fur}" d="${i % 3 === 0 ? "M12 20Q4 -3 15 3Q19 6 21 17L27 17Q30 -4 37 3Q41 8 35 19" : "M8 21L8 6Q10 4 20 14H28Q40 4 40 7L40 22"}C52 45 36 50 24 50S-4 42 8 21"/><ellipse cx="24" cy="42" rx="14" ry="9" fill="white" opacity=".36"/><g fill="${eyes}"><ellipse cx="16" cy="26" rx="2" ry="2.8"/><ellipse cx="32" cy="26" rx="2" ry="2.8"/></g><path d="M20 30q2 4 4 0q2 4 4 0" fill="none" stroke="${eyes}" stroke-width="1.5"/><path stroke="#fa929a" stroke-width="3" stroke-linecap="round" d="M10 31h3M35 31h3"/></g><path fill="white" d="M40 1l1 5 5 1-5 1-1 5-1-5-5-1 5-1Z"/></svg>`;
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
$("#mine").innerHTML =
  `<div class="trophy" aria-hidden="true">${grailArtwork().cup}</div><div><div class="tag">我的总资产 · ${me.name}</div><div class="total">₵ ${money(me.total)}</div><div class="rank">全服 <strong>第 ${me.rank} 名</strong> ${delta(me)}</div></div>
<div><div class="line"><b>资产构成</b><button id="detail">计算明细　›</button></div>${bar(me)}<div class="legend">${me.parts.map((v, i) => `<div>${key(i)}<strong>${(v / 1e6).toFixed(2)} 万</strong></div>`).join("")}</div></div>`;
let page = 1;
const search = $("input");
function render() {
  const data = people.filter((p) => p.name.includes(search.value.trim()));
  const items = data.slice((page - 1) * 20, page * 20);
  $("#list").innerHTML =
    items
      .map(
        (
          p
        ) => `<button class="grid row ${p === me ? "self" : ""}" data-rank="${p.rank}" aria-label="第 ${p.rank} 名 ${p.name}，总资产 ${money(p.total)}，查看计算明细">
 <span class="place">${place(p.rank)}</span><span class="person">${avatar(p.rank - 1)}<div><span class="name">${p.name}${p === me ? '<span class="me">我</span>' : ""}</span>${delta(p)}</div></span>
 <span class="amount">${money(p.total)}</span>${bar(p)}<span class="yield">${money(p.share)}</span><span class="arrow">›</span></button>`
      )
      .join("") || '<div class="empty">没有找到该玩家，试试其他昵称</div>';
  $("#status").textContent = "共 " + data.length + " 位玩家";
  $("nav").innerHTML = Array.from(
    { length: Math.ceil(data.length / 20) },
    (_, i) => `<button ${i + 1 === page ? 'aria-current="page"' : ""}>${i + 1}</button>`
  ).join("");
}
const dialog = $("dialog");
function show(title, markup) {
  $("#title").textContent = title;
  $("#body").innerHTML = markup;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  $("#close").focus({ preventScroll: true });
}
function details(p) {
  const breakdown = [
    "当前可直接使用的余额。",
    ["买入委托", "进行中的 ICO", "本周竞拍"]
      .map((s, i) => `<div class="line">${s}<span>₵ ${money(p.funds[i + 1])}</span></div>`)
      .join(""),
    ...[p.lots.slice(0, 2), p.lots.slice(2)].map((lots, i) =>
      lots
        .map(
          ([name, units, price]) =>
            `<p>${name} · ${units.toLocaleString("en-US")} ${i ? "份" : "股"} × ₵ ${money(price)}${i ? " × 50%" : ""} = ₵ ${money((units * price) / (i + 1))}</p>`
        )
        .join("")
    ),
  ];
  show(
    "资产明细",
    `<div class="box"><div class="line"><b>${p.name} · 第 ${p.rank} 名</b>${delta(p)}</div><strong>₵ ${money(p.total)}</strong>${bar(p)}</div>
 <p>总资产由以下四项相加得出，金额单位为 ₵。</p>
 ${p.parts.map((v, i) => `<div class="item"><div class="line"><div class="tag">${key(i)}<em>${percent(p, i)}</em></div><b>${money(v)}</b></div>${i && p === me ? `<details ${i === 2 ? "open" : ""}><summary>${["", "查看冻结来源", "持股数量 × 参考价", "现存资产 × 参考价 × 50%"][i]}</summary>${breakdown[i]}</details>` : ""}</div>`).join("")}
 <h3>每周股息　₵ ${money(p.share)}</h3><p>预计收入单独展示，不计入本次总资产。</p><div class="actions"><span>模拟数据 · 仅供预览</span><button id="how">参考价怎么算？</button></div>`
  );
  $("#how").onclick = () => rules(p);
}
function rules(from) {
  show(
    "排名规则",
    `<div class="box"><b>总资产 = 可用余额 + 冻结资金<br>　　　 + 股票持仓 + 圣殿资产</b></div>
 <p>每小时第 30 分钟按总资产从高到低更新前 100 名。总额保留两位小数，同额时账号 ID 较小的在前。结算账号及封禁账号不参与排名。</p>
 <h3>冻结的钱怎么算？</h3><p>未成交买单、进行中的 ICO 和本周待结算竞拍占用的资金仍归你所有，按有效订单计入一次。挂卖中的股票也仍计入持仓。</p>
 <h3>股票和圣殿怎么算？</h3><p>股票按持股总数乘以参考价。有效圣殿按现存资产乘以参考价后打五折，已消耗的献祭量不计入。封禁角色估值为零。</p>
 <h3>参考价为什么与最新成交价不同？</h3><p>取最近 21 根有有效成交的五分钟 K 线。每根以成交额除以成交量，再按时间折价。成交量越大，权重越高，每根最多按 100 股计算。将折后价格从低到高排列，累计权重首次达到一半时的价格就是参考价。</p>
 <h3>超过七天没成交会归零吗？</h3><p>不会。以均价 100₵ 的一根 K 线为例，7 天后约值 96.39₵，90 天后值 75₵，长期趋近 50₵。没有有效 K 线时按非负现价的一半估算。</p>
 <details><summary>查看时间折价公式</summary>折价系数 = 0.5 + 45 ÷（90 + 已过整小时数 ÷ 24）。每根 K 线分别计算。</details>
 <h3>股息能提高排名吗？</h3><p>预计周股息不计入总资产。股息到账后会体现在余额中。榜单是估值，实际卖出金额取决于市场成交。</p>
 <div class="actions"><button id="back">${from ? "返回资产明细" : "查看我的计算明细"} ›</button></div>`
  );
  $("#back").onclick = () => details(from || me);
}
$("#detail").onclick = () => details(me);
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
$("#list").onclick = (e) => {
  const row = e.target.closest("button");
  if (row) details(people[row.dataset.rank - 1]);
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
  search.value = "";
  page = Math.ceil(me.rank / 20);
  render();
  $(".self").focus({ preventScroll: true });
  $(".self").scrollIntoView({ block: "center" });
};
render();
