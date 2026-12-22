import { LevelBadge } from "@src/components/LevelBadge.jsx";
import { getUserFavorites } from "@src/modules/favorite/favoriteStorage.js";
import { getCachedUserAssets } from "@src/utils/session.js";
import { normalizeAvatar } from "@src/utils/oos.js";
import { formatCurrency, formatNumber } from "@src/utils/format.js";

export const money = (value) =>
  value == null ? "—" : formatCurrency(value).replace("w", "万").replace("e", "亿");
export const count = (value) => (value == null ? "—" : formatNumber(value, 0));

export function movement(value) {
  if (value == null) return "—";
  return (
    <span className={value > 0 ? "tg-rise" : value < 0 ? "tg-fall" : ""}>
      {value > 0 ? "+" : ""}
      {(value * 100).toFixed(2)}%
    </span>
  );
}

export function MarketCard({
  item,
  id = item.Id,
  level = item.Level,
  rank,
  onClick,
  subtitle,
  label,
  value,
  metrics,
  actions,
  children,
}) {
  const name = item.CharacterName || item.Name;
  const title = `#${id} -「${name}」`;
  const favorites = getUserFavorites(getCachedUserAssets()?.id).filter((f) =>
    f.characters?.includes(id)
  );
  return (
    <div className="tg-market-card" data-character-id={id}>
      <div
        className="cursor-pointer"
        role="button"
        tabindex="0"
        onClick={() => onClick(id)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onClick(id);
          }
        }}
      >
        <div className="flex items-center gap-3">
          <div className="relative shrink-0">
            <div
              className="flex h-12 w-12 items-center justify-center rounded-xl bg-gray-400/15 bg-cover bg-top text-xl font-bold"
              style={{
                backgroundImage: item.Icon ? "url(" + normalizeAvatar(item.Icon) + ")" : "none",
              }}
            >
              {!item.Icon && <span className="opacity-60">{Array.from(name || "?")[0]}</span>}
            </div>
            <span className="tg-market-rank" data-rank={rank}>
              #{rank}
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1">
              <span className="min-w-0 break-words text-sm font-bold" title={title}>
                {title}
              </span>
              <LevelBadge level={level} zeroCount={item.ZeroCount} size="sm" />
            </div>
            <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-1">
              <div>{subtitle}</div>
              <div className="ml-auto flex items-baseline gap-1">
                <span className="opacity-70">{label}</span>
                <span className="text-sm font-bold">{value}</span>
              </div>
            </div>
          </div>
        </div>
        {favorites.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {favorites.map((f) => (
              <span className={"rounded px-1 text-[10px] text-white " + f.color}>{f.name}</span>
            ))}
          </div>
        )}
        <div className="tg-market-stats">
          {metrics.map(([key, stat, title]) => (
            <div className="min-w-0" title={title}>
              <div className="opacity-70">{key}</div>
              <div className="mt-0.5 font-semibold">{stat}</div>
            </div>
          ))}
        </div>
        {children}
      </div>
      {actions}
    </div>
  );
}
