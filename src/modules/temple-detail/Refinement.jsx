import { fetchRefinement, refineCharacter } from "@src/api/magic.js";
import { getStorageItem, setStorageItem } from "@src/utils/storage.js";
import { XIcon } from "@src/icons";
import { formatNumber } from "@src/utils/format.js";
import { openModal } from "@src/utils/modalManager.js";
import { PLATINUM_REFINE_LEVEL } from "@src/utils/templeTheme.js";
import { startReveal } from "./RefinementReveal.jsx";
import "./refinement.css";

const results = ["奇迹", "成功", "停滞", "受损", "崩坏"];
const changes = ["+2", "+1", "不变", "−1", "归零"];
const modes = ["普通", "稳固", "极限"];
const states = ["神眷", "顺势", "领悟", "逆境", "余烬"];
const colors = ["#9471d5", "#269d91", "#91a4b9", "#df983e", "#de6276"];
const number = (n) => Number(n).toLocaleString("zh-CN", { maximumFractionDigits: 0 });
const fee = (cost) => (cost ? number(cost) + " cc" : "超出上限");

function Odds({ option, previous }) {
  const { Odds, BaseOdds } = option;
  const changed = Odds.some((v, i) => v !== BaseOdds[i]);
  return (
    <div>
      <div className="rf-line rf-status">
        <strong>{states[previous] || "初始"} · 本次概率</strong>
        <span>{changed ? "箭头表示状态增减的百分点" : "当前等级与方式的基础概率"}</span>
      </div>
      <div className="rf-bar" aria-hidden="true">
        {Odds.map((v, i) => v > 0 && <i style={{ width: v + "%", background: colors[i] }} />)}
      </div>
      {Odds.map((v, i) => {
        const delta = v - BaseOdds[i];
        return (
          <div className="rf-odd">
            <i style={{ background: colors[i] }} />
            <strong>{results[i]}</strong>
            <span>{changes[i]}</span>
            <small>{delta !== 0 && (delta > 0 ? "↑ " : "↓ ") + Math.abs(delta)}</small>
            <b>{v}%</b>
          </div>
        );
      })}
    </div>
  );
}

function History({ panel, rows, more, busy }) {
  return (
    <div className="rf-history">
      <div className="rf-line">
        <strong>新版累计 {number(panel.Attempts)} 次</strong>
        <b>{BigInt(panel.TotalCost).toLocaleString("zh-CN")} cc</b>
      </div>
      {rows.length > 0 && <p>累计金额按原始扣费统计，调价返还的差额请查看资金记录。</p>}
      {!rows.length && <p>还没有精炼记录。旧等级已保留，消耗从新版首次精炼开始统计。</p>}
      {rows.map((row) => (
        <details>
          <summary>
            <span>{row.LogTime.slice(5, 16).replace("T", " ")}</span>
            <strong>
              {results[row.Outcome]} +{row.PreviousLevel} → +{row.FinalLevel}
            </strong>
            <span>{number(row.Cost)} cc</span>
          </summary>
          <p>
            {row.LogTime.slice(0, 10)} · {modes[row.Mode]}精炼 · 1 股固定资产
          </p>
          <p>
            {row.Odds.split(",")
              .map((v, i) => results[i] + v + "%")
              .join(" / ")}
          </p>
        </details>
      ))}
      {rows.length < panel.Attempts && (
        <button disabled={busy || null} onClick={more}>
          更早记录 ↓
        </button>
      )}
    </div>
  );
}

export function openRefinement({ characterId, name, imageUrl, onUpdate }) {
  const root = <div className="rf-panel" />;
  const wallet = <span />;
  let animate =
    getStorageItem(
      "refine-motion",
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "off" : "on"
    ) === "on";
  let panel,
    rows,
    error,
    busy = false,
    active = 0,
    confirming = false,
    mode = 0,
    settled = false;
  const modal = openModal("refine-" + characterId, {
    content: root,
    borderless: true,
    showCloseButton: false,
    closeOnBackdropClick: false,
  });

  async function load(action) {
    if (busy) return;
    busy = true;
    error = "";
    render();
    let reveal;
    try {
      if (action === "submit") {
        reveal = startReveal(root, modes[mode] + "精炼", panel.Refine, animate);
      }
      if (action === "more") {
        rows = rows.concat(await fetchRefinement(characterId, rows.at(-1).Id));
      } else {
        panel =
          action === "submit"
            ? await refineCharacter(characterId, mode, panel.Quote, panel.Legacy && confirming)
            : await fetchRefinement(characterId);
        rows = panel.History;
        settled = action === "submit";
        if (settled && rows[0].Outcome === 4) mode = 0;
        // 结算后马上更新余额，完整重绘要等结果弹窗关闭。
        const balance = formatNumber(panel.Balance) + " cc";
        wallet.textContent = "余额 " + balance;
        onUpdate(panel);
        if (reveal) {
          await reveal.ready;
          const row = rows[0];
          await reveal.show(row, results[row.Outcome], states[row.Outcome], fee(row.Cost), balance);
        }
      }
    } catch (e) {
      error = e?.message || "网络异常，请刷新核对记录后再操作。";
    } finally {
      reveal?.dispose();
      confirming = false;
      busy = false;
      render();
      if (reveal)
        root
          .querySelector(".rf-modes [aria-pressed=true], .rf-error button")
          ?.focus({ preventScroll: true });
    }
  }

  function render() {
    const option = panel?.Options[mode];
    const last = rows?.[0];
    const blocked =
      panel &&
      (panel.Assets < 2500 || panel.Sacrifices < 2500
        ? "固定资产和献祭量均需达到 2,500 股"
        : !option.Cost
          ? "费用超出上限"
          : panel.Balance < option.Cost
            ? "余额不足"
            : "");
    const needsReview = panel && (panel.Legacy || panel.Refine >= 10 || mode === 2);
    function act(event) {
      if (event.detail > 1) return;
      if (busy || blocked || error) return;
      if (needsReview && !confirming) {
        confirming = true;
        render();
      } else load("submit");
    }
    root.replaceChildren(
      <div className="rf-layout">
        <div className="rf-cover">
          {imageUrl && (
            <img
              src={imageUrl}
              alt=""
              onError={(e) => {
                e.target.hidden = true;
              }}
            />
          )}
          <div className="rf-orbit" aria-hidden="true">
            <i>✦</i>
          </div>
          <div className="rf-kicker">圣殿精炼</div>
          <div className="rf-portrait">
            <div className="rf-name">{name || "圣殿"}</div>
            <div className="rf-grade">{panel ? "+" + panel.Refine : "—"}</div>
            {panel && (
              <span>
                新版最高 +{panel.Peak} · 固定资产 {number(panel.Assets)} 股
              </span>
            )}
          </div>
        </div>
        <div className="rf-body">
          <div className="rf-line rf-head">
            <div>
              {["精炼", "规则", "记录"].map((tab, i) => (
                <button
                  aria-pressed={String(active === i)}
                  disabled={busy || !panel || null}
                  onClick={() => {
                    active = i;
                    confirming = false;
                    render();
                  }}
                >
                  {tab}
                </button>
              ))}
            </div>
            <button
              className="rf-motion"
              aria-pressed={String(animate)}
              disabled={busy || null}
              onClick={() => {
                animate = !animate;
                setStorageItem("refine-motion", animate ? "on" : "off");
                render();
              }}
            >
              动画 {animate ? "开" : "关"}
            </button>
            <button aria-label="关闭精炼" onClick={modal.close}>
              <XIcon className="h-5 w-5" />
            </button>
          </div>
          {error ? (
            <div role="alert" className="rf-error">
              {error}
              <button onClick={() => load("refresh")}>刷新精炼状态</button>
            </div>
          ) : !panel ? (
            <div role="status">正在读取圣殿…</div>
          ) : active === 1 ? (
            <div className="rf-rules">
              <strong>继承当前等级</strong>
              <p>
                原等级继续参与排行、分红和资产恢复。最高等级从继承时算起，仅供纪念，不是保底。崩坏会清零，包括继承的等级。
              </p>
              <p>当前精炼等级达到 +{PLATINUM_REFINE_LEVEL} 或以上，圣殿会显示彩色白金边框。</p>
              <strong>每次消耗 1 股固定资产</strong>
              <p>
                全年同价，普通费用为 10,000 × 1.20ⁿ，n 为当前精炼等级。
                稳固按 1.5 倍收费，减少奇迹和崩坏。极限按 1.2 倍收费，增加奇迹和崩坏。
              </p>
              <p>当前等级达到 +10 后，稳固精炼将 8 个百分点的停滞概率转给成功，可与上一锤的效果叠加。</p>
              <strong>上次结果只影响下一次</strong>
              <p>概率按百分点转移，最多转出原有概率。每座圣殿独立保存，关闭面板不会重置。</p>
              <p>奇迹 · 神眷 成功转入奇迹 10 点</p>
              <p>成功 · 顺势 崩坏转入成功 5 点，崩坏为零时从停滞转入</p>
              <p>停滞 · 领悟 停滞转入成功 8 点</p>
              <p>受损 · 逆境 崩坏的一半转入奇迹，向下取整</p>
              <p>崩坏 · 余烬 停滞转入奇迹 5 点</p>
            </div>
          ) : active === 2 ? (
            <History panel={panel} rows={rows} busy={busy} more={() => load("more")} />
          ) : (
            <div>
              <div className="rf-modes">
                {panel.Options.map(({ Mode, Cost }) => (
                  <button
                    aria-pressed={String(mode === Mode)}
                    disabled={busy || null}
                    onClick={() => {
                      mode = Mode;
                      confirming = false;
                      render();
                    }}
                  >
                    <strong>{modes[Mode]}</strong>
                    <span>{fee(Cost)}</span>
                  </button>
                ))}
              </div>
              <Odds option={option} previous={panel.Previous} />
              <div className="rf-note" role="status">
                {confirming ? (
                  <div>
                    <strong>
                      {panel.Legacy
                        ? "已继承 +" + panel.Refine + "，原有收益规则不变。"
                        : "确认" + modes[mode] + "精炼 +" + panel.Refine + "？"}
                    </strong>
                    <div>
                      受损 {option.Odds[3]}%（降一级），崩坏 {option.Odds[4]}%（归零）。消耗 1 股和{" "}
                      {fee(option.Cost)}。
                    </div>
                  </div>
                ) : panel.Legacy ? (
                  "原等级与收益已保留。首次精炼前需确认风险，崩坏会清零。"
                ) : last ? (
                  <div>
                    <strong>
                      {settled ? "本次" : "上次"}
                      {results[last.Outcome]} +{last.PreviousLevel} → +{last.FinalLevel}
                    </strong>
                    <div>
                      消耗 {fee(last.Cost)} 和 1 股 · {states[panel.Previous] || "初始"}仅影响下一次
                    </div>
                  </div>
                ) : (
                  "奇迹提升两级，崩坏归零。每次结果会影响下一次概率，关闭后保留。"
                )}
              </div>
              <div className="rf-line rf-wallet">
                {wallet}
                <span>每次消耗 1 股</span>
              </div>
              <div className="rf-submit">
                {confirming && (
                  <button
                    disabled={busy || null}
                    onClick={() => {
                      confirming = false;
                      render();
                    }}
                  >
                    取消
                  </button>
                )}
                <button disabled={busy || !!blocked || null} onClick={act}>
                  {busy
                    ? "结算中…"
                    : blocked ||
                      (confirming ? "确认精炼" : needsReview ? "查看风险" : modes[mode] + "精炼") +
                        " " +
                        fee(option.Cost)}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }
  load("preview");
}
