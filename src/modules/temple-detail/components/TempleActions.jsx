
/**
 * 圣殿操作区域组件
 * @param {Object} props
 * @param {Object} props.temple - 圣殿对象
 * @param {Function} props.onChangeCover - 修改封面回调
 * @param {Function} props.onResetCover - 重置封面回调
 * @param {Function} props.onChangeLine - 修改台词回调
 * @param {Function} props.onLink - LINK回调
 * @param {boolean} props.isOwnTemple - 当前用户拥有此圣殿
 * @param {boolean} props.isGameMaster - 管理员
 * @param {Function} props.onPost - 虚空道标回调
 * @param {Function} props.onFisheye - 鲤鱼之眼回调
 * @param {Function} props.onStardust - 星光碎片回调
 * @param {Function} props.onAttack - 闪光结晶回调
 * @param {Function} props.onStarForces - 星之力回调
 * @param {Function} props.onChaosCube - 混沌魔方回调
 * @param {Function} props.onDestroy - 拆除回调
 */
export function TempleActions({
  temple,
  onChangeCover,
  onResetCover,
  onChangeLine,
  onLink,
  isOwnTemple,
  isGameMaster,
  onPost,
  onFisheye,
  onStardust,
  onAttack,
  onStarForces,
  onChaosCube,
  onDestroy,
}) {
  // 定义按钮配置
  const buttons = [
    {
      label: "更换封面",
      show: isOwnTemple,
      onClick: onChangeCover,
    },
    {
      label: "重置封面",
      show: isOwnTemple || isGameMaster,
      onClick: onResetCover,
    },
    {
      label: "LINK",
      show: isOwnTemple,
      onClick: onLink,
    },
    {
      label: "台词",
      show: isOwnTemple,
      onClick: onChangeLine,
    },
    {
      label: "混沌魔方",
      show: isOwnTemple,
      onClick: onChaosCube,
    },
    {
      label: "虚空道标",
      show: isOwnTemple,
      onClick: onPost,
    },
    {
      label: "鲤鱼之眼",
      show: isOwnTemple,
      onClick: onFisheye,
    },
    {
      label: "星光碎片",
      show: isOwnTemple,
      onClick: onStardust,
    },
    {
      label: "闪光结晶",
      show: isOwnTemple,
      onClick: onAttack,
    },
    {
      label: "星之力",
      show: isOwnTemple,
      onClick: onStarForces,
    },
    {
      label: "拆除",
      show: isOwnTemple && temple.Assets == temple.Sacrifices,
      onClick: onDestroy,
    },
  ];

  // 过滤出需要显示的按钮
  const visibleButtons = buttons.filter((btn) => btn.show);

  // 如果没有可显示的按钮，不渲染
  if (visibleButtons.length === 0) {
    return null;
  }

  return (
    <div id="tg-temple-actions" className="flex flex-wrap gap-2">
      {visibleButtons.map((btn, index) => (
        <button
          className={`btn btn-xs ${btn.label === "拆除" ? "btn-error text-white" : "btn-bgm btn-outline"}`}
          onClick={btn.onClick}
        >
          {btn.label}
        </button>
      ))}
    </div>
  );
}
