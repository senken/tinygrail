import { get } from "@src/utils/http.js";
import { openModal } from "@src/utils/modalManager.js";
import { mountDuel } from "./board.js";
import "./duel.css";

function createView(options, snapshot) {
  const element = document.createElement("div");
  element.className = "tg-duel";
  let closed = false;
  let dispose;

  async function load() {
    element.textContent = "正在加载圣殿与行情…";
    try {
      const data = snapshot ? {State: 0, Value: snapshot} : await get("event/scratch/practice");
      if (closed) return;
      if (data?.State !== 0 || !data.Value?.Cards?.length) throw new Error(data?.Message);
      dispose = mountDuel(element, data.Value, options);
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

export function openDuel(target, snapshot) {
  const view = createView({target, close: () => modal.close()}, snapshot);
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
