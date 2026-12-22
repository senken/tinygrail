import { getAuctionList, getUserCharas } from "@src/api/chara.js";
import { Pagination } from "@src/components/Pagination.jsx";
import { SegmentedControl } from "@src/components/SegmentedControl.jsx";
import { openAuctionHistoryModal } from "@src/modules/auction-history/AuctionHistory.jsx";
import { openAuctionModal } from "@src/modules/auction/Auction.jsx";
import { openCharacterBoxModal } from "@src/modules/character-box/utils/modalOpeners.jsx";
import { CharacterPoolItem } from "@src/modules/rakuen-home/character-pool-item/CharacterPoolItem.jsx";
import { createMountedComponent } from "@src/utils/createMountedComponent.js";

/**
 * 英灵殿Tab组件
 */
export function ValhallaTab() {
  const container = (
    <div
      id="tg-rakuen-home-valhalla-tab"
      className="tg-bg-content tg-border-card my-2 rounded-xl p-3 shadow-sm"
    />
  );

  // 英灵殿类型选项
  const valhallaOptions = [
    { value: "valhalla", label: "英灵殿" },
    { value: "gensokyo", label: "幻想乡" },
  ];

  const { setState } = createMountedComponent(container, (state) => {
    const {
      activeValhallaType = "valhalla",
      valhallaData = null,
      valhallaLoading = true,
      valhallaPage = 1,
      valhallaAuctions = {},
      gensokyoData = null,
      gensokyoLoading = true,
      gensokyoPage = 1,
    } = state || {};

    // 标题栏
    const headerDiv = (
      <div
        id="tg-rakuen-home-valhalla-header"
        className="mb-3 flex flex-wrap items-center justify-between gap-2"
      >
        <div className="flex items-center gap-2">
          <div className="text-sm font-semibold">
            {activeValhallaType === "valhalla" ? "英灵殿竞拍" : "幻想乡持股"}
          </div>
        </div>
        <SegmentedControl
          options={valhallaOptions}
          value={activeValhallaType}
          onChange={(value) => {
            setState({
              activeValhallaType: value,
              valhallaPage: 1,
              gensokyoPage: 1,
            });
            // 切换时加载对应数据
            if (value === "valhalla") {
              loadValhallaData();
            } else if (value === "gensokyo") {
              loadGensokyoData();
            }
          }}
          size="small"
        />
      </div>
    );

    // 拍卖按钮点击处理
    const handleAuctionClick = (item) => {
      openAuctionModal({
        characterId: item.Id,
        characterName: item.Name,
        basePrice: item.Price || 0,
        maxAmount: item.State || 0,
        onSuccess: () => {
          // 重新加载英灵殿拍卖信息
          if (activeValhallaType === "valhalla") {
            loadValhallaData(valhallaPage, false);
          }
        },
      });
    };

    // 往期按钮点击处理
    const handleHistoryClick = (item) => {
      openAuctionHistoryModal({
        characterId: item.Id,
        characterName: item.Name,
      });
    };

    /**
     * 渲染英灵殿内容
     * @param {string} type - 英灵殿类型
     * @returns {HTMLElement} 内容元素
     */
    const renderValhallaContent = (type) => {
      let data, loading, currentPage, onPageChange, totalPages;

      if (type === "valhalla") {
        data = valhallaData;
        loading = valhallaLoading;
        currentPage = valhallaPage;
        totalPages = valhallaData?.totalPages || 1;
        onPageChange = (page) => {
          setState({ valhallaPage: page });
          loadValhallaData(page);
        };
      } else {
        data = gensokyoData;
        loading = gensokyoLoading;
        currentPage = gensokyoPage;
        totalPages = gensokyoData?.totalPages || 1;
        onPageChange = (page) => {
          setState({ gensokyoPage: page });
          loadGensokyoData(page);
        };
      }

      if (loading) {
        return (
          <div className="text-center text-sm opacity-60">
            <p>加载中...</p>
          </div>
        );
      }

      if (!data || !data.items || data.items.length === 0) {
        return (
          <div className="text-center text-sm opacity-60">
            <p>暂无数据</p>
          </div>
        );
      }

      // 网格布局
      const gridContainer = (
        <div id="tg-rakuen-home-valhalla-content" className="flex w-full flex-col gap-4" />
      );
      const gridDiv = <div id="tg-rakuen-home-valhalla-list" className="tg-market-grid w-full" />;
      const paginationDiv = (
        <div id="tg-rakuen-home-valhalla-pagination" className="flex w-full justify-center" />
      );

      data.items.forEach((item, index) =>
        gridDiv.appendChild(
          <CharacterPoolItem
            type={type}
            item={item}
            rank={(currentPage - 1) * 24 + index + 1}
            auction={valhallaAuctions[item.Id]}
            onClick={openCharacterBoxModal}
            onAuctionClick={handleAuctionClick}
            onHistoryClick={handleHistoryClick}
          />
        )
      );
      gridContainer.appendChild(gridDiv);

      // 添加分页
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
    const contentDiv = <div className="mt-3">{renderValhallaContent(activeValhallaType)}</div>;

    const wrapper = <div />;
    wrapper.appendChild(headerDiv);
    wrapper.appendChild(contentDiv);

    return wrapper;
  });

  // 加载英灵殿数据
  const loadValhallaData = async (page = 1, showLoading = true) => {
    if (showLoading) {
      setState({ valhallaLoading: true });
    }
    const result = await getUserCharas("tinygrail", page, 24);
    if (result.success) {
      setState({ valhallaData: result.data, valhallaLoading: false, valhallaAuctions: {} });
      // 加载拍卖信息
      loadAuctionData(result.data.items);
    } else {
      setState({ valhallaData: null, valhallaLoading: false });
    }
  };

  // 加载幻想乡数据
  const loadGensokyoData = async (page = 1) => {
    setState({ gensokyoLoading: true });
    const result = await getUserCharas("blueleaf", page, 24);
    if (result.success) {
      setState({ gensokyoData: result.data, gensokyoLoading: false });
    } else {
      setState({ gensokyoData: null, gensokyoLoading: false });
    }
  };

  /**
   * 加载拍卖信息
   * @param {Array} items - 角色列表
   */
  const loadAuctionData = async (items) => {
    if (!items || items.length === 0) return;

    const characterIds = items.map((item) => item.Id);
    const result = await getAuctionList(characterIds);

    if (result.success && Array.isArray(result.data)) {
      const auctionMap = Object.fromEntries(characterIds.map((id) => [id, { State: 0, Type: 0 }]));
      result.data.forEach((auction) => {
        auctionMap[auction.CharacterId] = auction;
      });

      setState({ valhallaAuctions: auctionMap });
    }
  };

  // 初始化加载英灵殿数据
  loadValhallaData();

  return container;
}
