import { ProgressBar } from "@src/components/ProgressBar.jsx";
import { SparklesIcon, StarIcon } from "@src/icons";
import { formatNumber } from "@src/utils/format.js";
import { getTempleGrade, getTempleTheme } from "@src/utils/templeTheme.js";
import { TempleImage } from "./TempleImage.jsx";
import "./templeCard.css";

export function TempleCard({
  temple,
  characterName,
  imageUrl,
  line,
  imageOnly,
  onRefine,
  actions,
}) {
  const theme = getTempleTheme(temple);
  const name = characterName || temple.CharacterName || "圣殿";
  const art = <TempleImage imageUrl={imageUrl} characterName={name} />;
  if (imageOnly) {
    return (
      <div className="tc-viewer">
        {art}
        {line && (
          <div className="tc-line">
            {name} · {line}
          </div>
        )}
      </div>
    );
  }

  const more = actions && (
    <div className="tc-more" hidden={onRefine ? "hidden" : null}>
      {actions}
    </div>
  );
  const toggle = (event) => {
    more.hidden = !more.hidden;
    event.currentTarget.setAttribute("aria-expanded", String(!more.hidden));
    if (!more.hidden) more.scrollIntoView({ block: "nearest" });
  };
  return (
    <article className={`tc-card ${theme.border}`} aria-label={name + "的圣殿"} tabIndex="-1">
      <header className="tc-head">
        <span className={`tc-grade ${theme.label}`}>{getTempleGrade(temple)}</span>
        {temple.Level > 0 && <span>Lv.{temple.Level}</span>}
        {temple.StarForces != null && (
          <span className="tc-stars" title="已贡献星之力">
            <StarIcon className="h-4 w-4" filled={temple.StarForces >= 10000} />
            星之力 {formatNumber(temple.StarForces, 0)}
          </span>
        )}
      </header>
      {art}
      <div className="tc-info">
        <div className="tc-identity">
          <div>
            <strong className="tc-name">{name}</strong>
            {temple.Nickname && <div className="tc-owner">@{temple.Nickname}</div>}
          </div>
          <div className="tc-refine-level">
            精炼 <b>+{temple.Refine ?? 0}</b>
          </div>
        </div>
        {line && <div className="tc-line">{line}</div>}
        <div className="tc-assets">
          <span>固定资产 / 献祭量</span>
          <span>
            <b>{formatNumber(temple.Assets, 0)}</b> / {formatNumber(temple.Sacrifices, 0)} 股
          </span>
        </div>
        <ProgressBar value={temple.Assets ?? 0} max={temple.Sacrifices || 1} color={theme.color} />
        {onRefine && (
          <div className="tc-actions">
            <button type="button" className="tc-refine" onClick={onRefine}>
              <SparklesIcon className="h-5 w-5" /> 圣殿精炼
              <span aria-hidden="true">→</span>
            </button>
            {actions && (
              <button type="button" aria-expanded="false" onClick={toggle}>
                更多操作
              </button>
            )}
          </div>
        )}
        {more}
      </div>
    </article>
  );
}
