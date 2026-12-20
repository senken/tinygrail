// Visible main sweep behind the ear, traced independently in both 512 px
// profile cells. [row, near ink line, far ink line] in drawing order.
// Do not extrapolate across the ambiguous part or into the cropped tips.
// prettier-ignore
const outlines={
  2:[[236,292,345],[260,295,350],[284,298,355],[310,305,362],[335,314,372],[360,326,382],[382,342,396],[405,362,415],[428,386,433],[450,399,446],[472,405,454],[486,405,455]],
  4:[[224,222,174],[248,220,167],[272,216,160],[298,207,151],[323,197,140],[348,182,126],[370,165,109],[393,143,89],[416,118,70],[438,104,55],[460,99,47],[474,99,47]]
};
export function profileBand(view, y) {
  const rows = outlines[view];
  if (!rows || y < rows[0][0] || y > rows.at(-1)[0]) return null;
  let j = 1;
  while (y > rows[j][0]) j++;
  const [h, a, b] = rows[j - 1],
    [end, c, d] = rows[j],
    f = (y - h) / (end - h);
  return [a + f * (c - a), b + f * (d - b)];
}
// Dedicated IDs for the near-side leaf at each profile. The GPU also
// folds them back into the curtain class for the other views.
export const sweepLabels = { 2: 12, 4: 13 };
