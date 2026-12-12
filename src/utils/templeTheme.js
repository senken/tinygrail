const gray = { border: "border-gray-400", label: "bg-gray-400 text-white", color: "#9ca3af" };
const gold = { border: "border-yellow-500", label: "bg-yellow-500 text-white", color: "#eab308" };
const purple = { border: "border-purple-500", label: "bg-purple-500 text-white", color: "#a855f7" };

export const PLATINUM_REFINE_LEVEL = 25;

export function getTempleTheme({ Level, Refine }) {
  const theme = Level === 3 ? purple : Level === 2 ? gold : gray;
  if (Refine >= PLATINUM_REFINE_LEVEL) {
    return { ...theme, border: "tg-platinum-frame", label: "tg-platinum-label" };
  }
  return theme;
}

export function getTempleGrade({ Level, Refine }) {
  if (Refine > 0) return "无限圣殿";
  return ["", "光辉圣殿", "闪耀圣殿", "奇迹圣殿"][Level] || "圣殿";
}

export function canRefineTemple(temple, user, imageOnly = false) {
  return !imageOnly && user?.id != null && temple.UserId === user.id;
}
