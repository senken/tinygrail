import { openRecap } from "../recap.js";
import { openDuel } from "@src/modules/duel/index.js";
import { Avatar } from "@src/components/Avatar.jsx";
import {
  ArrowRightLeftIcon,
  CalendarCheckIcon,
  CircleCentIcon,
  ClipboardClockIcon,
  DicesIcon,
  GiftIcon,
  PentagramIcon,
  SquareArrowOutUpRightIcon,
  StarIcon,
} from "@src/icons";
import { formatCurrency } from "@src/utils/format.js";

export function UserInfoBox(userData) {
  const {
    name,
    nickname,
    avatar,
    balance,
    lastIndex,
    showDaily,
    showWeekly,
    showHoliday,
    holidayName,
    abbreviateBalance,
    onBonus,
    onShareBonus,
    onHolidayBonus,
    onLogout,
    onShareBonusTest,
    duel,
    onScratch,
    onAvatarClick,
    onToggleAbbreviate,
    onBalanceLog,
    onFavorite,
    onTarot,
  } = userData || {};

  // 按钮组
  const actionButtons = [
    {
      id: "temple-duel",
      label: "开始对战",
      icon: DicesIcon,
      show: !!duel?.enabled,
      onClick: () => openDuel(),
    },
    {
      id: "scratch-button",
      label: "刮刮乐",
      icon: DicesIcon,
      show: !!duel && !duel.paid,
      onClick: onScratch,
    },
    {
      id: "share-bonus-button",
      label: "每周分红",
      icon: CircleCentIcon,
      show: showWeekly,
      onClick: () => {
        if (onShareBonus) onShareBonus();
      },
    },
    {
      id: "bonus-button",
      label: "签到奖励",
      icon: CalendarCheckIcon,
      show: showDaily,
      onClick: () => {
        if (onBonus) onBonus();
      },
    },
    {
      id: "favorite-button",
      label: "收藏夹",
      icon: StarIcon,
      iconProps: { filled: false },
      show: true,
      onClick: () => {
        if (onFavorite) onFavorite();
      },
    },
    {
      id: "holiday-bonus-button",
      label: `${holidayName}福利`,
      icon: GiftIcon,
      show: showHoliday,
      onClick: () => {
        if (onHolidayBonus) onHolidayBonus();
      },
    },
    {
      id: "tarot-button",
      label: "塔罗占卜",
      icon: PentagramIcon,
      show: true,
      onClick: () => {
        if (onTarot) onTarot();
      },
    },
  ].filter((btn) => btn.show);

  return (
    <div
      id="tg-rakuen-home-user-info-box"
      className="tg-bg-content tg-border-card my-2 flex flex-wrap items-center gap-2 rounded-xl p-3 shadow-sm transition-shadow hover:shadow-md"
      data-name={name}
    >
      <div id="tg-rakuen-home-user-info" className="mr-auto flex min-w-0 items-center gap-3">
        <Avatar
          src={avatar}
          alt={nickname}
          onClick={onAvatarClick}
          rank={lastIndex > 0 ? lastIndex : null}
        />
        <div className="tg-account-info min-w-0">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <a
              target="_blank"
              href={`/user/${name}`}
              className="tg-link inline-flex items-center gap-1 text-sm font-semibold transition-colors"
            >
              <span>{nickname}</span>
              <SquareArrowOutUpRightIcon className="h-3.5 w-3.5 flex-shrink-0" />
            </a>
            <button
              id="tg-rakuen-home-logout-button"
              className="tg-link cursor-pointer border-none bg-none p-0 text-xs text-gray-500 transition-colors"
              onClick={onLogout}
            >
              [退出登录]
            </button>
            <button
              id="tg-rakuen-home-test-button"
              className="tg-link cursor-pointer border-none bg-none p-0 text-xs text-gray-500 transition-colors"
              onClick={onShareBonusTest}
            >
              [股息预测]
            </button>
          </div>
          <div className="tg-balance-row flex flex-wrap items-center gap-x-2 gap-y-1">
            <button
              type="button"
              id="tg-rakuen-home-balance-log-button"
              className="btn btn-xs"
              title="查看资金日志"
              aria-haspopup="dialog"
              onClick={onBalanceLog}
            >
              <ClipboardClockIcon className="h-3.5 w-3.5" />
              资金余额
            </button>
            <button
              type="button"
              id="tg-rakuen-home-balance"
              className="flex min-w-0 items-center gap-1 border-none bg-transparent p-0"
              onClick={onToggleAbbreviate}
              title={abbreviateBalance ? "显示完整金额" : "显示缩略金额"}
            >
              <strong>{formatCurrency(balance, "₵", 2, abbreviateBalance)}</strong>
              <ArrowRightLeftIcon className="h-3 w-3 shrink-0" />
            </button>
          </div>
        </div>
      </div>
      <div id="tg-rakuen-home-user-actions" className="flex flex-wrap gap-2 pt-1">
        {actionButtons.map(({ id, label, onClick, icon: Icon, iconProps }) => (
          <button
            id={`tg-rakuen-home-${id}`}
            className="btn btn-xs"
            onClick={onClick}
          >
            {Icon && <Icon className="h-3.5 w-3.5" {...iconProps} />}
            {label}
          </button>
        ))}
      </div>
      <button type="button" id="tg-rakuen-home-recap" aria-haspopup="dialog" onClick={openRecap}>
        年度回顾 <span aria-hidden="true">›</span>
      </button>
    </div>
  );
}
