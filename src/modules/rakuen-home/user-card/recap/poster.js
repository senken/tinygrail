// Render the preview and export from the same canvas. Include only the display name for attribution.
function setupPoster() {
  const choices = [
    [5, d.invested, "年度最大成交"],
    [9, d.hero, "并肩作战"],
    [0, name, "买入最多次"],
    [4, d.holder, "持股最多"],
    [6, d.giftName, "最大单次献祭"],
    [7, d.star, "造星计划"],
    [3, d.first, "元旦首单"],
    [8, d.lucky, "幸运相遇"],
    [1, d.favorites[1][0], "买入榜第二"],
    [2, d.favorites[2][0], "买入榜第三"],
  ];
  $("#story").insertAdjacentHTML(
    "beforeend",
    `<select id="character" aria-label="海报角色">${choices.map(([, who, why]) => `<option>${who} · ${why}</option>`).join("")}</select>`
  );
  chooseBadge();
  $("#story").insertAdjacentHTML(
    "beforeend",
    '<button class="action" id="save" disabled>保存 PNG　↓</button>'
  );
  const canvas = $("#poster"),
    select = $("#character"),
    save = $("#save");
  let revision = 0;
  select.onchange = async () => {
    const id = ++revision;
    save.disabled = true;
    const [key, who, why] = choices[select.selectedIndex];
    let image = null;
    if (d.images[key]) {
      image = new Image();
      image.src = d.images[key];
      try {
        await image.decode();
      } catch {
        image = null;
      }
    }
    if (id !== revision) return;
    drawPoster(canvas, image, who, why);
    save.disabled = false;
  };
  save.onclick = () =>
    canvas.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      a.download = "TinyGrail-2026-" + choices[select.selectedIndex][1] + ".png";
      a.href = URL.createObjectURL(blob);
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    });
  select.onchange();
}
function drawPoster(canvas, img, who, why) {
  const c = canvas.getContext("2d"),
    gold = "#ffdc9d",
    white = "#fff9ed";
  const label = (str, y, size, color = white, x = 540, font = "Georgia, SimSun, serif") => {
    c.fillStyle = color;
    c.font = "bold " + size + "px " + font;
    c.textAlign = "center";
    c.fillText(str, x, y, 910);
  };
  const bg = c.createRadialGradient(500, 640, 50, 540, 800, 1080);
  bg.addColorStop(0, "#416796");
  bg.addColorStop(1, "#060d21");
  c.fillStyle = bg;
  c.fillRect(0, 0, 1080, 1920);
  for (let i = 1; i < 680; i++) {
    c.fillStyle = i % 3 ? "#ffffff70" : "#f8d9a5aa";
    c.fillRect(540 + Math.sin(i * 113.9) * 540, (i * 113) % 1920, 1 + (i % 4), 1 + (i % 4));
  }
  c.strokeStyle = gold;
  c.lineWidth = 2;
  c.strokeRect(33, 33, 1014, 1854);
  c.strokeRect(43, 43, 994, 1834);
  label("小 圣 杯     ✦     2 0 2 6", 109, 36, gold);
  label(d.nickname, 187, 68, white);
  const frame = () => {
    c.beginPath();
    c.arc(540, 640, 415, Math.PI, 2 * Math.PI);
    c.lineTo(955, 1220);
    c.lineTo(125, 1220);
    c.closePath();
  };
  c.save();
  frame();
  c.clip();
  if (img) {
    const w = img.naturalWidth,
      h = img.naturalHeight;
    c.fillStyle = "#faf9f7";
    c.fillRect(125, 225, 830, 995);
    const ratio = w / h;
    const s = ratio > 1.5 ? 995 / h : Math.min(830 / w, 1100 / h);
    c.drawImage(img, 540 - (w * s) / 2, 225 + Math.max(0, (995 - h * s) / 2), w * s, h * s);
  } else label("✦", 790, 320, gold);
  const veil = c.createLinearGradient(0, 825, 0, 1220);
  veil.addColorStop(0, "#08132b00");
  veil.addColorStop(0.75, "#08132bea");
  veil.addColorStop(1, "#08132b");
  c.fillStyle = veil;
  c.fillRect(125, 825, 830, 395);
  c.restore();
  frame();
  c.lineWidth = 4;
  c.stroke();
  label("✦", 245, 66, gold);
  label(who, 1100, 62);
  label(why, 1172, 36, gold);
  label(badges[badge][0], 1390, 100, gold);
  label(badges[badge][1], 1484, 39);
  [
    [355, "成交天数"],
    [fmt(total), "市场成交"],
    [fmt(d.ico), "参与 ICO"],
  ].forEach(([n, t], i) => {
    label(n, 1630, 67, gold, 240 + i * 300);
    label(t, 1695, 34, white, 240 + i * 300);
  });
  label("2026.01.01   —   12.21     /     个人年度回顾", 1815, 32, gold);
}
