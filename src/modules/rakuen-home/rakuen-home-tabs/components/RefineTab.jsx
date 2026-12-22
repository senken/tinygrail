import { getRefineRank } from "@src/api/chara.js";
import { openCharacterBoxModal } from "@src/modules/character-box";
import { openTempleModal } from "@src/modules/temple-detail/TempleDetail.jsx";
import { openUserTinygrailModal } from "@src/modules/user-tinygrail/UserTinygrail.jsx";
import { RefineRank } from "./RefineRank.jsx";

export function RefineTab() {
  const content = <div />;
  async function load(page = 1) {
    content.textContent = "加载中…";
    const result = await getRefineRank(page, 24);
    content.replaceChildren(
      result.success ? (
        <RefineRank
          data={result.data}
          onPageChange={load}
          onCharacterClick={openCharacterBoxModal}
          onTempleClick={(item) => openTempleModal({ temple: item, characterName: item.Name })}
          onUserClick={openUserTinygrailModal}
        />
      ) : (
        <button onClick={() => load(page)}>加载失败，点击重试</button>
      )
    );
  }
  load();
  return (
    <div className="tg-bg-content tg-border-card my-2 rounded-xl p-3 shadow-sm">
      <div className="mb-3 text-sm font-semibold">/ 精炼天梯</div>
      {content}
    </div>
  );
}
