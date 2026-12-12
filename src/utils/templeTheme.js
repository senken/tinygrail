const gray = { border: "border-gray-400", label: "bg-gray-400 text-white", color: "#9ca3af" };
const gold = { border: "border-yellow-500", label: "bg-yellow-500 text-white", color: "#eab308" };
const purple = { border: "border-purple-500", label: "bg-purple-500 text-white", color: "#a855f7" };

export function getTempleTheme({ Level, Refine }) {
  const theme = Level === 3 ? purple : Level === 2 ? gold : gray;
  if (Refine > 25) {
    return { ...theme, border: "tg-platinum-frame", label: "tg-platinum-label" };
  }
  return theme;
}
