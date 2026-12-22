import { MarketCard, money, count } from "../../MarketCard.jsx";
import { calculateICO } from "@src/utils/ico.js";
import { openCharacterBoxModal } from "@src/modules/character-box";

export function ICOCard({ item, rank }) {
  const goal = calculateICO(item);
  const funds = Math.max(0, goal.Next - item.Total);
  const heads = Math.max(0, goal.Users);
  const target = item.Users + goal.Users;
  return (
    <MarketCard
      item={item}
      id={item.CharacterId}
      rank={rank}
      level={goal.Level}
      onClick={openCharacterBoxModal}
      subtitle={
        <span data-end={item.End} title={item.End}>
          —
        </span>
      }
      label="已募集"
      value={money(item.Total)}
      metrics={[
        ["参与人数", count(item.Users) + " 人"],
        ["预计发行价", goal.Level ? money(goal.Price) : "未达标"],
        ["预计股数", goal.Level ? count(goal.Amount) : "—"],
      ]}
    >
      <div className="mt-2 flex justify-between font-semibold">
        <span>{goal.Level ? "升至 Lv" + (goal.Level + 1) : "上市条件"}</span>
        {item.Type === 1 && item.Bonus > 0 && (
          <span className="tg-rise">额外分红 ×{item.Bonus}</span>
        )}
      </div>
      {[
        [
          money(goal.Next),
          item.Total / goal.Next,
          funds ? "差 " + money(funds) : "资金已达标",
          "bg-pink-400",
        ],
        [
          target + " 人",
          item.Users / target,
          heads ? "差 " + heads + " 人" : "人数已达标",
          "bg-sky-400",
        ],
      ].map(([label, ratio, gap, color]) => (
        <div className="mt-1 flex items-center gap-2">
          <span className="w-14">{label}</span>
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-gray-400/20">
            <div
              className={"h-full rounded-full " + color}
              style={{ width: Math.min(100, ratio * 100) + "%" }}
            />
          </div>
          <span className="min-w-[76px] text-right">{gap}</span>
        </div>
      ))}
    </MarketCard>
  );
}

// 没有时区后缀的服务端时间按北京时间计算。
export function startCountdown(grid) {
  const clocks = Array.from(grid.querySelectorAll("[data-end]"), (node) => {
    const time = node.dataset.end;
    return { node, end: Date.parse(/Z$|[+-]\d\d:\d\d$/.test(time) ? time : time + "+08:00") };
  });
  const tick = () => {
    let active = false;
    for (const { node, end } of clocks) {
      if (!Number.isFinite(end)) continue;
      const seconds = Math.ceil((end - Date.now()) / 1000);
      if (seconds <= 0) {
        node.textContent = "已结束";
        continue;
      }
      active = true;
      const days = Math.floor(seconds / 86400);
      const clock = [
        Math.floor(seconds / 3600) % 24,
        Math.floor(seconds / 60) % 60,
        seconds % 60,
      ].map((n) => String(n).padStart(2, "0"));
      node.textContent = (days ? days + "天 " : "") + clock.join(":");
      node.classList.toggle("tg-rise", seconds <= 3600);
    }
    return active;
  };
  if (!tick()) return;
  const timer = setInterval(() => {
    if (!tick()) clearInterval(timer);
  }, 1000);
  return timer;
}
