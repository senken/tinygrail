import grailArtwork from "../../../../labs/recap/grail.js";
import template from "../../../../labs/recap/index.html?inline";
import styles from "../../../../labs/recap/style.css?inline";
import { get } from "@src/utils/http.js";
import { getAccessToken } from "@src/utils/authToken.js";
import grail from "../../../../labs/recap/grail.js?inline";
import art from "../../../../labs/recap/art.js?inline";
import auction from "../../../../labs/recap/auction.js?inline";
import projects from "../../../../labs/recap/projects.js?inline";
import poster from "../../../../labs/recap/poster.js?inline";
import story from "../../../../labs/recap/story.js?inline";

const svgImage = (svg) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;

// The artwork is shared with the opening chapter. Tile only the stars, never the cup.
export function homeArtwork() {
  const stars = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 340 160">
    <path fill="#ffedc1" d="M42 35q0 5 4 5-4 0-4 5 0-5-4-5 4 0 4-5M270 108q0 4 3 4-3 0-3 4 0-4-3-4 3 0 3-4"/>
    ${Array.from({ length: 98 }, (_, i) => `<circle cx="${(i * 137) % 340}" cy="${(i * i * 29 + i * 17) % 161}" r="${i % 7 ? 0.6 : 1.1}" fill="${i % 3 ? "#c4e5ff" : "#ffe3ad"}" opacity="${0.2 + (i % 6) * 0.1}"/>`).join("")}
  </svg>`;
  return `#tg-rakuen-home-user-info-box {
    --tg-recap-grail: ${svgImage(grailArtwork().cup)};
    --tg-recap-stars: ${svgImage(stars)};
  }`;
}

export function openRecap() {
  const dialog = document.createElement("dialog");
  dialog.id = "tg-annual-recap";
  dialog.setAttribute("aria-label", "个人年度回顾");
  const bar = document.createElement("div");
  bar.textContent = "小圣杯 · 2026 个人年度回顾";
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "返回首页　×";
  close.onclick = () => dialog.close();
  bar.append(close);
  const status = document.createElement("div");
  dialog.append(bar, status);
  const frame = document.createElement("iframe");
  frame.title = "小圣杯年度回顾";
  frame.setAttribute("sandbox", "allow-scripts allow-downloads allow-forms");
  async function sendImage(event) {
    if (
      !frame.contentWindow ||
      event.source !== frame.contentWindow ||
      event.data?.type !== "tg-recap-poster"
    )
      return;
    const key = event.data.key,
      port = event.ports[0];
    if (!port || !Number.isInteger(key) || key < 0 || key > 12) return;
    try {
      const token = getAccessToken();
      const response = await fetch("https://tinygrail.com/api/recap/2026/poster/" + key, {
        credentials: "include",
        redirect: "error",
        headers: token ? { "x-access-token": token } : {},
      });
      port.postMessage(response.ok ? await response.blob() : null);
    } catch {
      port.postMessage(null);
    } finally {
      port.close();
    }
  }
  dialog.onclose = () => {
    window.removeEventListener("message", sendImage);
    dialog.remove();
  };
  document.body.append(dialog);
  dialog.showModal();
  async function load() {
    status.textContent = "正在整理你的年度足迹…";
    try {
      const response = await get("recap/2026", {}, { timeout: 30000, cache: false });
      if (!dialog.open) return;
      if (response?.State !== 0 || !response.Value) {
        status.textContent = response?.Message || "暂时无法生成回顾。";
      } else {
        // Keep JSON out of executable markup, even for names containing closing tags.
        const sample =
          "const recap=" + JSON.stringify(response.Value).replaceAll("<", "\\u003c") + ";";
        const scripts = { sample, grail, art, auction, projects, poster, story };
        frame.srcdoc = template
          .replace('src="icon.png"', 'src="https://tinygrail.com/icon.png"')
          .replace('<link rel="stylesheet" href="style.css">', () => `<style>${styles}</style>`)
          .replace(
            /<script src="(\w+)\.js"><\/script>/g,
            (_, key) => `<script>${scripts[key]}</script>`
          );
        window.addEventListener("message", sendImage);
        status.replaceWith(frame);
        return;
      }
    } catch {
      status.textContent = "加载失败，请检查登录状态或稍后重试。";
    }
    const retry = document.createElement("button");
    retry.textContent = "重试";
    retry.onclick = load;
    status.append(retry);
  }
  load();
}
