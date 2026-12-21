// A fixed seed keeps the sky stable across resizes.
function paintSky() {
  const canvas = document.querySelector("#sky");
  const w = innerWidth,
    h = innerHeight;
  const scale = Math.min(devicePixelRatio, 2);
  canvas.width = w * scale;
  canvas.height = h * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  let seed = 256;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < (w * h) / 540; i++) {
    const x = rand() * w,
      y = rand() * h,
      r = rand() ** 5 + 0.35;
    ctx.fillStyle = i % 3 ? "#c1e4ff" : "#ffdda0";
    ctx.globalAlpha = rand() * 0.72;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 7);
    ctx.fill();
    if (i % 47 === 0) {
      ctx.fillRect(x - 4, y, 8, 0.6);
      ctx.fillRect(x, y - 4, 0.6, 8);
    }
  }
}
paintSky();
window.addEventListener("resize", paintSky);

const artwork = grailArtwork(recap.active);
document.querySelector("#art").innerHTML = artwork.cup;
document.querySelector("#art svg").insertAdjacentHTML("beforeend", artwork.medal);
