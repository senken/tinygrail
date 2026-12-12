import "./refinementReveal.css";

// The star closes, ascends, rests or fractures with the actual outcome.
const symbols = [
  "M32 4 Q35 29 58 32 Q35 35 32 60 Q29 35 6 32 Q29 29 32 4Z M49 6V18 M43 12H55 M14 46V54 M10 50H18",
  "M14 38L32 20L50 38 M20 48L32 36L44 48",
  "M16 26H48 M16 38H48",
  "M14 23L32 41L50 23",
  "M30 7L7 31L25 50L34 33L24 29Z M40 14L57 32L34 57L42 35L33 30Z",
  "M32 5Q35 29 59 32Q35 35 32 59Q29 35 5 32Q29 29 32 5Z",
];

function Emblem({ index }) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 64 64");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", symbols[index]);
  svg.appendChild(path);
  return (
    <div className="rf-emblem" aria-hidden="true">
      <div className="rf-halo" />
      <div className="rf-ring" />
      <div className="rf-ring rf-inner" />
      {Array.from({ length: index === 0 ? 36 : 18 }, (_, i) => (
        <i style={{ transform: "rotate(" + i * (index === 0 ? 10 : 20) + "deg)" }}>
          <b style={{ animationDelay: (i % 5) * 34 + "ms" }} />
        </i>
      ))}
      {svg}
    </div>
  );
}

export function startReveal(root, title, level, animate) {
  const dialog = (
    <dialog className="rf-reveal" data-motion={String(animate)} aria-label="圣殿精炼" />
  );
  let skip;
  const ready = new Promise((resolve) => {
    skip = resolve;
  });
  const wait = (
    <div className="rf-wait" role="status">
      精炼中…
    </div>
  );
  const skipButton = (
    <button type="button" onClick={() => skip()}>
      跳过动画
    </button>
  );
  dialog.append(
    <div className="rf-charge">
      <div className="rf-caption">
        {title} · +{level}
      </div>
      <Emblem index={5} />
      {wait}
      {animate && skipButton}
    </div>
  );
  root.append(dialog);
  const cancel = (event) => {
    event.preventDefault();
    skip();
  };
  dialog.addEventListener("cancel", cancel);
  dialog.showModal();
  const timer = setTimeout(skip, animate ? 1500 : 0);
  ready.then(() => {
    clearTimeout(timer);
    skipButton.remove();
    wait.textContent = "等待结算…";
  });

  return {
    ready,
    async show(row, result, state, fee, balance) {
      if (!dialog.isConnected) return;
      dialog.removeEventListener("cancel", cancel);
      const done = new Promise((resolve) =>
        dialog.addEventListener("close", resolve, { once: true })
      );
      const back = (
        <button type="button" onClick={() => dialog.close()}>
          返回精炼
        </button>
      );
      dialog.replaceChildren(
        <div className="rf-outcome" data-outcome={row.Outcome}>
          <div className="rf-caption">{title}</div>
          <Emblem index={row.Outcome} />
          <div role="status">
            <div className="rf-verdict">{result}</div>
            <div className="rf-transition">
              <span>+{row.PreviousLevel}</span>
              <span>→</span>
              <b>+{row.FinalLevel}</b>
            </div>
            <div className="rf-effect">下一次 · {state}</div>
            <div className="rf-paid">消耗 {fee} 和 1 股固定资产</div>
            <div className="rf-paid">剩余余额 {balance}</div>
          </div>
          {back}
        </div>
      );
      back.focus({ preventScroll: true });
      await done;
    },
    dispose() {
      skip();
      dialog.close();
      dialog.remove();
    },
  };
}
