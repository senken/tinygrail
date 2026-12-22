import { createMountedComponent } from "@src/utils/createMountedComponent.js";
import { openCharacterBoxModal } from "@src/modules/character-box";
import { Pagination } from "@src/components/Pagination.jsx";
import { CharacterPoolItem } from "@src/modules/rakuen-home/character-pool-item/CharacterPoolItem.jsx";
import { getDelistCharas } from "@src/api/chara.js";

/**
 * ST角色Tab组件
 */
export function STTab() {
  const container = (
    <div
      id="tg-rakuen-home-st-tab"
      className="tg-bg-content tg-border-card my-2 rounded-xl p-3 shadow-sm"
    />
  );

  const { setState } = createMountedComponent(container, (state) => {
    const { stData = null, stLoading = true, stPage = 1 } = state || {};

    // 标题栏
    const headerDiv = (
      <div
        id="tg-rakuen-home-st-header"
        className="mb-3 flex flex-wrap items-center justify-between gap-2"
      >
        <div className="flex items-center gap-2">
          <div className="text-sm font-semibold">ST 退市观察</div>
          <span className="text-xs opacity-70">
            连续 4 次结算为零级将退市，结算时恢复正等级可清零
          </span>
        </div>
      </div>
    );

    /**
     * 渲染ST内容
     * @returns {HTMLElement} 内容元素
     */
    const renderSTContent = () => {
      if (stLoading) {
        return (
          <div className="text-center text-sm opacity-60">
            <p>加载中...</p>
          </div>
        );
      }

      if (!stData || !stData.items || stData.items.length === 0) {
        return (
          <div className="text-center text-sm opacity-60">
            <p>暂无数据</p>
          </div>
        );
      }

      // 网格布局
      const gridContainer = (
        <div id="tg-rakuen-home-st-content" className="flex w-full flex-col gap-4" />
      );
      const gridDiv = <div id="tg-rakuen-home-st-list" className="tg-market-grid w-full" />;
      const paginationDiv = (
        <div id="tg-rakuen-home-st-pagination" className="flex w-full justify-center" />
      );

      stData.items.forEach((item, index) =>
        gridDiv.appendChild(
          <CharacterPoolItem
            type="st"
            item={item}
            rank={(stPage - 1) * 24 + index + 1}
            onClick={openCharacterBoxModal}
          />
        )
      );
      gridContainer.appendChild(gridDiv);

      // 添加分页
      const totalPages = stData.totalPages || 1;
      if (totalPages > 1) {
        const pagination = (
          <Pagination
            current={stPage}
            total={totalPages}
            onChange={(page) => {
              setState({ stPage: page });
              loadSTData(page);
            }}
          />
        );
        paginationDiv.appendChild(pagination);
        gridContainer.appendChild(paginationDiv);
      }

      return gridContainer;
    };

    // 内容区域
    const contentDiv = <div className="mt-3">{renderSTContent()}</div>;

    const wrapper = <div />;
    wrapper.appendChild(headerDiv);
    wrapper.appendChild(contentDiv);

    return wrapper;
  });

  // 加载ST数据
  const loadSTData = async (page = 1) => {
    setState({ stLoading: true });
    const result = await getDelistCharas(page, 24);
    if (result.success) {
      setState({ stData: result.data, stLoading: false });
    } else {
      setState({ stData: null, stLoading: false });
    }
  };

  // 初始化加载ST数据
  loadSTData();

  return container;
}
