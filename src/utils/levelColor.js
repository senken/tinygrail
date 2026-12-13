export function getLevelColor(lv) {
  if (lv === 0) return "#d2d2d2";
  if (lv === 1) return "#45d216";
  if (lv === 2) return "#70bbff";
  if (lv === 3) return "#ffdc51";
  if (lv === 4) return "#FF9800";
  if (lv === 5) return "#d965ff";
  if (lv === 6) return "#ff5555";
  if (lv === 7) return "#e9ea54";
  if (lv === 8) return "#4293e4";
  if (lv === 9) return "#ffb851";
  if (lv >= 9) return "#ffc107";
  return "#d2d2d2";
}
