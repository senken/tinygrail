import { Tabs } from "@src/components/Tabs.jsx";
import { createDuelTab } from "@src/modules/duel/index.js";
import { createMyAssetsTab, openUserTinygrailModal } from "@src/modules/user-tinygrail/UserTinygrail.jsx";
import { getStoreState, subscribeStore } from "@src/utils/store.js";
import { ReleaseNotesButton } from "../release-notes/ReleaseNotes.jsx";
import { USER_CARD_STORE_KEY } from "../user-card/constants.js";
import { HomeTab } from "./components/HomeTab.jsx";
import { RefineTab } from "./components/RefineTab.jsx";
import { createWealth } from "../../wealth/index.js";
import { TradeTab } from "./components/TradeTab.jsx";
import { ValhallaTab } from "./components/ValhallaTab.jsx";
import { ICOTab } from "./components/ICOTab.jsx";
import { STTab } from "./components/STTab.jsx";

/**
 * 超展开首页Tabs容器组件
 */
export function RakuenHomeTabs({ searchIcon, onSearchClick }) {
  const container = <div id="tg-rakuen-home-tabs" />;
  const releaseNotes = <ReleaseNotesButton />;

  let activeKey = "home";
  let username;
  let assetsTab = null;
  let wealth = null;
  let duelTab = null;
  let duelEnabled = false;
  let size = "large";

  // 缓存tab内容，避免重复创建
  const tabContents = {};

  const tabItems = [
    {
      key: "home",
      label: "首页",
      component: () => {
        if (!tabContents.home) {
          tabContents.home = <HomeTab />;
        }
        return tabContents.home;
      },
    },
    {
      key: "duel",
      label: "圣殿对战",
      component: () => {
        duelTab ??= createDuelTab();
        return duelTab.element;
      },
    },
    {
      key: "assets",
      label: "我的资产",
      component: () => {
        if (!assetsTab) {
          assetsTab = createMyAssetsTab(getStoreState(USER_CARD_STORE_KEY));
        }
        return assetsTab.element;
      },
    },
    {
      key: "wealth",
      label: "番市首富",
      component: () => null,
    },
    {
      key: "refine",
      label: "精炼天梯",
      component: () => (tabContents.refine ??= <RefineTab />),
    },
    {
      key: "trade",
      label: "交易榜单",
      component: () => {
        if (!tabContents.trade) {
          tabContents.trade = <TradeTab />;
        }
        return tabContents.trade;
      },
    },
    {
      key: "valhalla",
      label: "英灵殿",
      component: () => {
        if (!tabContents.valhalla) {
          tabContents.valhalla = <ValhallaTab />;
        }
        return tabContents.valhalla;
      },
    },
    {
      key: "ico",
      label: "ICO",
      component: () => {
        if (!tabContents.ico) {
          tabContents.ico = <ICOTab />;
        }
        return tabContents.ico;
      },
    },
    {
      key: "st",
      label: "ST",
      component: () => {
        if (!tabContents.st) {
          tabContents.st = <STTab />;
        }
        return tabContents.st;
      },
    },
  ];

  // 渲染Tabs组件
  const render = () => {
    // 登录状态异步返回，按 key 保留当前页，避免插入标签后切错页面。
    const items = tabItems.filter(item => item.key === "duel" ? duelEnabled : item.key !== "assets" || username);
    const showWealth = activeKey === "wealth" || activeKey === "assets";
    if (!showWealth) wealth = null;
    if (activeKey !== "duel" && duelTab) {
      duelTab.destroy();
      duelTab = null;
    }
    if (activeKey !== "assets" && assetsTab) {
      assetsTab.destroy();
      assetsTab = null;
    }
    container.innerHTML = "";
    const tabs = (
      <Tabs
        items={items}
        activeTab={items.findIndex((item) => item.key === activeKey)}
        onTabChange={(index) => {
          activeKey = items[index].key;
          render();
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
        sticky={true}
        size={size}
        actions={releaseNotes}
        icon={searchIcon}
        onIconClick={onSearchClick}
      />
    );
    if (showWealth) {
      wealth ??= createWealth(openUserTinygrailModal);
      tabs.querySelector("#tg-tabs-content").prepend(wealth.showPage(activeKey));
    }
    container.appendChild(tabs);
    // Rebuilding the tab strip resets horizontal scrolling on phones.
    const active = tabs.querySelector("#tg-tabs-nav button.bgm-border-color");
    if (active) {
      const strip = active.parentElement;
      const bounds = active.getBoundingClientRect();
      const viewport = strip.getBoundingClientRect();
      if (bounds.right > viewport.right) strip.scrollLeft = bounds.right - viewport.right;
    }
  };

  // 检查容器宽度并设置尺寸
  const updateSize = (width) => {
    const newSize = width < 640 ? "small" : "large";
    if (newSize !== size) {
      size = newSize;
      render();
    }
  };

  subscribeStore(
    USER_CARD_STORE_KEY,
    ({ authorized, name, duel }) => {
      const nextUsername = authorized && name ? name : null;
      const nextEnabled = !!(nextUsername && duel?.enabled);
      if (username === nextUsername && duelEnabled === nextEnabled) return;
      if ((username !== nextUsername && activeKey === "assets") || activeKey === "duel") activeKey = "home";
      if (username !== nextUsername) wealth = null;
      username = nextUsername;
      duelEnabled = nextEnabled;
      render();
    },
    { immediate: true }
  );

  const initialWidth = container.offsetWidth || window.innerWidth;
  updateSize(initialWidth);

  // 使用ResizeObserver监听容器宽度变化
  const observer = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const width = entry.contentRect.width;
      updateSize(width);
    }
  });

  observer.observe(container);

  return container;
}
