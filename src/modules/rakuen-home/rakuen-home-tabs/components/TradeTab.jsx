import { getMarketValueRank, getMaxFallRank, getMaxRiseRank, getRateRank } from "@src/api/chara.js";
import { Pagination } from "@src/components/Pagination.jsx";
import { SegmentedControl } from "@src/components/SegmentedControl.jsx";
import { openCharacterBoxModal } from "@src/modules/character-box";
import { CharacterRankItem } from "@src/modules/rakuen-home/character-rank-item/CharacterRankItem.jsx";
import { createMountedComponent } from "@src/utils/createMountedComponent.js";

/**
 * 交易榜单Tab组件
 */
export function TradeTab() {
  const container = (
    <div
      id="tg-rakuen-home-trade-tab"
      className="tg-bg-content tg-border-card my-2 rounded-xl p-3 shadow-sm"
    />
  );

  const tradeOptions = [
    { value: "marketValue", label: "最高市值", fetch: getMarketValueRank },
    { value: "maxRise", label: "最大涨幅", fetch: getMaxRiseRank },
    { value: "maxFall", label: "最大跌幅", fetch: getMaxFallRank },
    { value: "rate", label: "最高股息", fetch: getRateRank },
  ];

  let requestId = 0;
  async function load(value, currentPage = 1) {
    const id = ++requestId;
    const option = tradeOptions.find((item) => item.value === value);
    setState({ option, currentPage, loading: true });
    const result = await option.fetch(currentPage, 20);
    if (id === requestId) setState({ loading: false, data: result.success ? result.data : null });
  }

  const { setState } = createMountedComponent(
    container,
    ({ option, currentPage, loading, data }) => {
      const headerDiv = (
        <div
          id="tg-rakuen-home-trade-header"
          className="mb-3 flex flex-wrap items-center justify-between gap-2"
        >
          <div className="text-sm font-semibold">交易榜单 · TOP 100</div>
          <SegmentedControl
            options={tradeOptions}
            value={option.value}
            onChange={load}
            size="small"
          />
        </div>
      );
      const onPageChange = (page) => load(option.value, page);
      const renderTradeContent = () => {
        if (loading) {
          return (
            <div className="text-center text-sm opacity-60">
              <p>加载中...</p>
            </div>
          );
        }

        if (!data || data.length === 0) {
          return (
            <div className="text-center text-sm opacity-60">
              <p>暂无数据</p>
            </div>
          );
        }

        const gridContainer = (
          <div id="tg-rakuen-home-trade-content" className="flex w-full flex-col gap-4" />
        );
        const gridDiv = <div id="tg-rakuen-home-trade-list" className="tg-market-grid w-full" />;
        const paginationDiv = (
          <div id="tg-rakuen-home-trade-pagination" className="flex w-full justify-center" />
        );

        data.forEach((item, index) =>
          gridDiv.appendChild(
            <CharacterRankItem
              item={item}
              rank={(currentPage - 1) * 20 + index + 1}
              sort={option.value}
              onClick={openCharacterBoxModal}
            />
          )
        );
        gridContainer.appendChild(gridDiv);

        // 添加分页
        const totalPages = 5;
        if (totalPages > 1) {
          const pagination = (
            <Pagination current={currentPage} total={totalPages} onChange={onPageChange} />
          );
          paginationDiv.appendChild(pagination);
          gridContainer.appendChild(paginationDiv);
        }

        return gridContainer;
      };

      // 内容区域
      const contentDiv = <div className="mt-3">{renderTradeContent()}</div>;

      const wrapper = <div />;
      wrapper.appendChild(headerDiv);
      wrapper.appendChild(contentDiv);

      return wrapper;
    }
  );

  load("marketValue");
  return container;
}
