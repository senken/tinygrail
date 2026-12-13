import { get, post } from "@src/utils/http.js";
import { getUserAssetsWithSync } from "@src/services/userAssetsSync.js";
import { openModal } from "@src/utils/modalManager.js";
import { mountDuel } from "./board.js";
import "./duel.css";

async function api(path, body) {
  const data = body ? await post("duel/" + path, body) : await get("duel/" + path);
  if (data?.State !== 0 || data.Value == null) throw new Error(data?.Message || "读取对局失败");
  return data.Value;
}

export const duelStatus = () => get("duel/status", {}, {timeout:5000})
  .then(data => data?.State === 0 && data.Value ? data.Value : {enabled:false, paid:false})
  .catch(() => ({enabled:false, paid:false}));

function createView(options) {
  const element = document.createElement("div");
  element.className = "tg-duel";
  let closed = false;
  let dispose;

  async function load() {
    element.textContent = "正在加载圣殿与行情…";
    try {
      const data = await api("lobby");
      if (closed) return;
      if (!data.online || !data.state) throw new Error("对战服务暂不可用");
      dispose = mountDuel(element, data, {...options, api, sync: () => getUserAssetsWithSync()});
    } catch (error) {
      if (closed) return;
      const retry = document.createElement("button");
      retry.type = "button";
      retry.textContent = "重新加载";
      retry.onclick = load;
      element.replaceChildren(error.message || "卡池暂时无法加载", retry);
    }
  }

  load();
  return {element, destroy() {
    closed = true;
    dispose?.();
  }};
}

export function createDuelTab() {
  return createView({rankingsOnly: true, onChallenge: openDuel});
}

export function openDuel(target) {
  const view = createView({target, close: () => modal.close()});
  const modal = openModal("temple-duel", {
    size: "xl",
    closeOnBackdropClick: false,
    modalBoxProps: { id: "tg-duel-modal" },
    content: view.element,
    onClose() {
      view.destroy();
      // Native Esc closes the dialog without going through closeModal's DOM cleanup.
      view.element.closest("dialog:not([open])")?.remove();
      window.dispatchEvent(new Event("tg-duel-closed"));
    },
  });
}
