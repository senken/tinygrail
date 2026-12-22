import { MarketCard, money, count, movement } from "../MarketCard.jsx";
import { formatCurrency, formatTimeAgo } from "@src/utils/format.js";

export function CharacterRankItem({ item, rank, onClick, sort }) {
  const metrics = [
    ["总市值", money(item.MarketValue), formatCurrency(item.MarketValue, "₵", 2, false)],
    ["涨跌幅", movement(item.Fluctuation)],
    ["每股股息", money(item.Rate)],
    ["总股数", count(item.Total)],
  ];
  const [primary] = metrics.splice(sort === "marketValue" ? 0 : sort === "rate" ? 2 : 1, 1);
  return (
    <MarketCard
      item={item}
      rank={rank}
      onClick={onClick}
      subtitle={"现价 " + money(item.Current)}
      label={primary[0]}
      value={<span title={primary[2]}>{primary[1]}</span>}
      metrics={metrics}
    >
      <div
        className="mt-2 flex flex-wrap justify-between gap-1 text-[11px]"
        title={item.LastOrder ? "最近挂单 " + formatTimeAgo(item.LastOrder) : ""}
      >
        <span className="tg-rise">买单 {count(item.Bids)}</span>
        <span className="tg-fall">卖单 {count(item.Asks)}</span>
        <span className="opacity-75">今日成交 {count(item.Change)}</span>
      </div>
    </MarketCard>
  );
}
