import { get } from "@src/utils/http.js";
import { openModal } from "@src/utils/modalManager.js";
import { mountDuel } from "./board.js";
import "./duel.css";

export function openDuel() {
  const content = document.createElement("div");
  content.className = "tg-duel";
  let closed = false;
  let dispose;
  openModal("temple-duel", {
    size: "xl",
    closeOnBackdropClick: false,
    modalBoxProps: { id: "tg-duel-modal" },
    content,
    onClose() {
      closed = true;
      dispose?.();
    },
  });

  async function load() {
    content.textContent = "正在抽取刮刮乐角色…";
    try {
      const data = await get("event/scratch/practice");
      if (closed) return;
      if (data?.State !== 0 || !data.Value?.Cards?.length) throw new Error(data?.Message);
      dispose = mountDuel(content, data.Value);
    } catch (error) {
      if (closed) return;
      const retry = document.createElement("button");
      retry.textContent = "重新加载";
      retry.onclick = load;
      content.replaceChildren(error.message || "卡池暂时无法加载", retry);
    }
  }
  load();
}
