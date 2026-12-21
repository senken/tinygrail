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

const repeat = (n, draw) => Array.from({ length: n }, (_, i) => draw(i)).join("");
const ring = (r, extra = "") => `<circle r="${r}" ${extra}/>`;
const star = (x, y, s) =>
  `<path transform="translate(${x} ${y}) scale(${s})" fill="#fff5d2" stroke="none" d="M0-20 Q1-2 13 0 Q1 2 0 20 Q-1 2-13 0 Q-1-2 0-20"/>`;
document.querySelector("#art").innerHTML = `
<svg viewBox="-350 -350 700 700" fill="none" xmlns="http://www.w3.org/2000/svg">
<defs>
 <linearGradient id="gold"><stop stop-color="#895328"/><stop offset=".14" stop-color="#ffc67e"/><stop offset=".29" stop-color="#fff7cf"/><stop offset=".46" stop-color="#be7434"/><stop offset=".64" stop-color="#ffe6a4"/><stop offset=".85" stop-color="#9f591e"/><stop offset="1" stop-color="#ffdb88"/></linearGradient>
 <linearGradient id="glass" x2=".35" y2="1"><stop stop-color="#a9fcff"/><stop offset=".33" stop-color="#138dde"/><stop offset=".8" stop-color="#10184b"/><stop offset="1" stop-color="#368ede"/></linearGradient>
 <radialGradient id="glow"><stop stop-color="#ecffff"/><stop offset=".25" stop-color="#51ecff" stop-opacity=".85"/><stop offset="1" stop-color="#1972ff" stop-opacity="0"/></radialGradient>
 <g id="handle" stroke="url(#gold)">
 <path stroke-width="8" d="M113-78 C198-170 223-54 160-30 Q83-5 75 24 Q65 48 93 45 Q108 40 102 29"/>
 <path stroke-width="3" d="M123-81 Q189-136 181-82 Q179-57 154-52 Q128-52 149-74 M76 27 Q97-1 167-20 Q223-35 213-97 Q214-51 160-30"/>
 <path fill="url(#gold)" d="M182-100 Q212-98 228-148 Q219-76 188-59Z M162-28 Q152-1 130 7 L146-20Z"/>
 </g>
</defs>
<g stroke="#f4cb83" stroke-width=".85">
 <g class="dial">
 ${ring(274, 'opacity=".6"')}${ring(249, 'opacity=".6"')}${ring(243, 'opacity=".3"')}${ring(218, 'stroke-dasharray="1 7"')}
 ${repeat(180, (i) => `<path opacity=".65" transform="rotate(${2 * i})" d="M0-250v-${i % 5 ? 4 : 13}"/>`)}
 ${repeat(12, (i) => `<g transform="rotate(${30 * i})"><path d="M0-295 7-274 0-256-7-274Z" fill="#132348"/>${star(0, -274, 0.55)}</g>`)}
 </g>
 <ellipse rx="350" ry="107" transform="rotate(-23)" opacity=".7"/>
 <ellipse rx="333" ry="99" transform="rotate(-23)" opacity=".4"/>
 <circle cx="-301" cy="78" r="6" fill="#ffdb94"/>
 <circle cx="270" cy="-168" r="9" fill="url(#gold)"/>
</g>
<g class="cup">
<ellipse cy="-96" rx="247" ry="158" fill="url(#glow)" opacity=".72"/>
<use href="#handle"/><use href="#handle" transform="scale(-1 1)"/>
<g stroke="url(#gold)" fill="url(#gold)">
 <path d="M-87 174 Q-12 154-12 105 L-12 46 H12 V105 Q12 154 87 174Z"/>
 <ellipse cy="176" rx="89" ry="13"/>
 <ellipse cy="170" rx="79" ry="11" fill="#12254c" stroke-width="5"/>
 <path d="M-60 169 Q0 140 0 107 Q0 140 60 169 Q0 178-60 169"/>
 <path d="M-24 81 0 54 24 81 0 117Z" fill="url(#glass)" stroke-width="5"/>
 <path d="M-145-97 Q-116 28-35 48 L-22 61 H22 L35 48 Q116 28 145-97Z" fill="url(#glass)" stroke-width="8"/>
 ${repeat(7, (i) => `<path opacity=".86" stroke-width="2" fill="#06123c" fill-opacity=".38" d="M${(i - 3) * 44}-83 Q${(i - 3) * 31} 7 0 45 Q${(i - 3) * 49} 2 ${(i - 3) * 44}-83"/>`)}
 <path d="M-138-75 Q0 46 138-75 Q0 72-138-75"/>
 <path d="M-145-95 Q0-45 145-95 L138-70 Q0-20-138-70Z"/>
 <ellipse cy="-96" rx="149" ry="26" stroke-width="7" fill="#9efbff"/>
 <path d="M0-74 34-21 0 36-34-21Z" stroke-width="4" fill="#122652"/>
 <path d="M0-56 20-21 0 18-20-21Z" fill="url(#glass)"/>
</g>
<ellipse cy="-99" rx="180" ry="54" fill="url(#glow)"/>
<g class="spark">
${star(0, -165, 2.35)}${star(-74, -150, 0.72)}${star(66, -190, 0.52)}${star(90, -130, 0.83)}${star(-33, -207, 0.41)}
</g>
${star(0, -21, 0.85)}${star(-118, -88, 1)}${star(70, 170, 0.7)}
</g>
${star(221, 110, 1.25)}${star(-215, -174, 1)}${star(-171, 152, 0.6)}
</svg>`;
document.querySelector("#art svg").insertAdjacentHTML(
  "beforeend",
  `
<g class="medal" text-anchor="middle" fill="#ffe1a3">
  <circle r="205" fill="#091e41" stroke="url(#gold)" stroke-width="6"/>
  <circle r="192" fill="url(#glow)" fill-opacity=".22" stroke="#b08c50"/>
  ${repeat(
    2,
    (i) => `<g transform="scale(${i ? -1 : 1} 1)" fill="url(#gold)">
    ${repeat(11, (j) => `<path transform="rotate(${j * 13 - 65})" d="M-159 20Q-158-8-182-25Q-183 7-159 20M-159 20Q-159-4-137-17Q-138 7-159 20"/>`)}
  </g>`
  )}
  ${star(0, -142, 1.55)}
  <text y="-67" font-size="29" letter-spacing="6">2026</text>
  <text y="45" font-family="Georgia" font-size="118" fill="url(#gold)">355</text>
  <text y="100" font-size="25" letter-spacing="4">连续成交日</text>
  ${star(0, 149, 1)}
</g>`
);
