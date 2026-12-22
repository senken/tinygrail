import { createMountedComponent } from "@src/utils/createMountedComponent.js";
import { SegmentedControl } from "@src/components/SegmentedControl.jsx";
import { Pagination } from "@src/components/Pagination.jsx";
import { ICOCard, startCountdown } from "./ICOCard.jsx";
import { getMaxValueICO, getRecentActiveICO, getMostRecentICO } from "@src/api/chara.js";

/**
 * ICO Tab组件
 */
export function ICOTab() {
  const container = (
    <div
      id="tg-rakuen-home-ico-tab"
      className="tg-bg-content tg-border-card my-2 rounded-xl p-3 shadow-sm"
    />
  );

  // ICO类型选项
  const icoOptions = [
    { value: "maxValue", label: "最多资金" },
    { value: "recentActive", label: "最近活跃" },
    { value: "mostRecent", label: "即将结束" },
  ];

  let timer;
  const { setState } = createMountedComponent(container, (state) => {
    clearInterval(timer);
    const {
      activeICOType = "maxValue",
      maxValueData = null,
      maxValueLoading = true,
      maxValuePage = 1,
      recentActiveData = null,
      recentActiveLoading = true,
      recentActivePage = 1,
      mostRecentData = null,
      mostRecentLoading = true,
      mostRecentPage = 1,
    } = state || {};

    // 标题栏
    const headerDiv = (
      <div
        id="tg-rakuen-home-ico-tab-header"
        className="mb-3 flex flex-wrap items-center justify-between gap-2"
      >
        <div className="flex items-center gap-2">
          <div id="tg-rakuen-home-ico-tab-title" className="text-sm font-semibold">
            ICO 募集
          </div>
        </div>
        <SegmentedControl
          options={icoOptions}
          value={activeICOType}
          onChange={(value) => {
            setState({
              activeICOType: value,
              maxValuePage: 1,
              recentActivePage: 1,
              mostRecentPage: 1,
            });
            // 切换时加载对应数据
            if (value === "maxValue" && !maxValueData) {
              loadMaxValueData();
            } else if (value === "recentActive" && !recentActiveData) {
              loadRecentActiveData();
            } else if (value === "mostRecent" && !mostRecentData) {
              loadMostRecentData();
            }
          }}
          size="small"
        />
      </div>
    );

    const renderICOContent = (type) => {
      let data, loading, currentPage, onPageChange;
      const pageSize = 24;

      if (type === "maxValue") {
        data = maxValueData;
        loading = maxValueLoading;
        currentPage = maxValuePage;
        onPageChange = (page) => setState({ maxValuePage: page });
      } else if (type === "recentActive") {
        data = recentActiveData;
        loading = recentActiveLoading;
        currentPage = recentActivePage;
        onPageChange = (page) => setState({ recentActivePage: page });
      } else {
        data = mostRecentData;
        loading = mostRecentLoading;
        currentPage = mostRecentPage;
        onPageChange = (page) => setState({ mostRecentPage: page });
      }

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

      const gridContainer = <div className="flex w-full flex-col gap-4" />;
      const gridDiv = <div className="tg-market-grid w-full" />;
      const paginationDiv = <div className="flex w-full justify-center" />;

      const start = (currentPage - 1) * pageSize;
      data
        .slice(start, start + pageSize)
        .forEach((item, index) =>
          gridDiv.appendChild(<ICOCard item={item} rank={start + index + 1} />)
        );
      timer = startCountdown(gridDiv);
      gridContainer.appendChild(gridDiv);

      // 添加分页
      const totalPages = Math.ceil(data.length / pageSize);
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
    const contentDiv = (
      <div id="tg-rakuen-home-ico-tab-content" className="mt-3">
        {renderICOContent(activeICOType)}
      </div>
    );

    const wrapper = <div />;
    wrapper.appendChild(headerDiv);
    wrapper.appendChild(contentDiv);

    return wrapper;
  });

  // 加载最多资金数据
  const loadMaxValueData = async () => {
    setState({ maxValueLoading: true });
    const result = await getMaxValueICO(1, 999999);
    if (result.success) {
      setState({
        maxValueData: result.data,
        maxValueLoading: false,
      });
    } else {
      setState({ maxValueData: null, maxValueLoading: false });
    }
  };

  // 加载最近活跃数据
  const loadRecentActiveData = async () => {
    setState({ recentActiveLoading: true });
    const result = await getRecentActiveICO(1, 999999);
    if (result.success) {
      setState({
        recentActiveData: result.data,
        recentActiveLoading: false,
      });
    } else {
      setState({ recentActiveData: null, recentActiveLoading: false });
    }
  };

  // 加载即将结束数据
  const loadMostRecentData = async () => {
    setState({ mostRecentLoading: true });
    const result = await getMostRecentICO(1, 999999);
    if (result.success) {
      setState({
        mostRecentData: result.data,
        mostRecentLoading: false,
      });
    } else {
      setState({ mostRecentData: null, mostRecentLoading: false });
    }
  };

  // 初始化加载最多资金数据
  loadMaxValueData();

  return container;
}
