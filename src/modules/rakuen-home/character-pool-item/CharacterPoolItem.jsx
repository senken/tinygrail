import { GavelIcon, HistoryIcon } from "@src/icons";
import { MarketCard, money, count, movement } from "../MarketCard.jsx";

export function CharacterPoolItem({
  item,
  rank,
  auction,
  type,
  onClick,
  onAuctionClick,
  onHistoryClick,
}) {
  const trading = type === "valhalla";
  const subtitle = (
    <span>
      {money(item.Current)} {movement(item.Fluctuation)}
    </span>
  );
  if (type === "st") {
    const remaining = Math.max(0, 4 - item.ZeroCount);
    return (
      <MarketCard
        item={item}
        rank={rank}
        onClick={onClick}
        subtitle={subtitle}
        label="连续零级"
        value={<span className={remaining <= 1 ? "tg-rise" : ""}>{item.ZeroCount} / 4</span>}
        metrics={[
          ["总市值", money(item.MarketValue)],
          ["总股数", count(item.Total)],
          ["今日成交", count(item.Change)],
        ]}
      >
        <div className="mt-2 flex items-center justify-between gap-2">
          <div className="flex flex-1 gap-1">
            {[1, 2, 3, 4].map((n) => (
              <span
                className={
                  "h-1.5 flex-1 rounded " + (n <= item.ZeroCount ? "bg-rose-400" : "bg-gray-400/25")
                }
              />
            ))}
          </div>
          <span className={remaining <= 1 ? "tg-rise font-semibold" : ""}>
            {item.Level > 0
              ? "维持等级可清零"
              : remaining === 1
                ? "下次仍为零级将退市"
                : "再连续零级 " + remaining + " 次将退市"}
          </span>
        </div>
      </MarketCard>
    );
  }
  const actions = trading && (
    <div className="mt-2 flex gap-2">
      <button className="btn-bgm btn btn-xs flex-1" onClick={() => onAuctionClick(item)}>
        <GavelIcon className="h-3.5 w-3.5" />
        竞拍
      </button>
      <button
        className="btn-bgm btn btn-outline btn-xs flex-1"
        onClick={() => onHistoryClick(item)}
      >
        <HistoryIcon className="h-3.5 w-3.5" />
        往期
      </button>
    </div>
  );
  return (
    <MarketCard
      item={item}
      rank={rank}
      onClick={onClick}
      subtitle={subtitle}
      label={trading ? "竞拍底价" : "持有股数"}
      value={trading ? money(item.Price) : count(item.State)}
      metrics={
        trading
          ? [
              ["可拍股数", count(item.State)],
              ["有效竞拍", count(auction?.State)],
              ["竞拍股数", count(auction?.Type)],
            ]
          : [
              [
                "持股占比",
                item.Total > 0 ? ((100 * item.State) / item.Total).toFixed(2) + "%" : "—",
              ],
              ["每股股息", money(item.Rate)],
              ["总股数", count(item.Total)],
            ]
      }
      actions={actions}
    >
      {trading && (
        <div className="mt-2 flex flex-wrap justify-between gap-1">
          <span>股息 {money(item.Rate)}</span>
          {auction?.Price > 0 ? (
            <span className="tg-rise">
              我的出价 {money(auction.Price)} × {count(auction.Amount)}
            </span>
          ) : (
            <span>
              {item.Current > 0
                ? "底价 / 现价 " + ((item.Price / item.Current) * 100).toFixed(1) + "%"
                : "现价暂无"}
            </span>
          )}
        </div>
      )}
    </MarketCard>
  );
}
