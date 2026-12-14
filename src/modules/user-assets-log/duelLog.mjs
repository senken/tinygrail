// Only rewrite the display text. The original ticket stays in the accounting log.
export function duelLogText({Description, RelatedId}) {
  if (!Description?.startsWith("圣殿对战")) return Description;
  const text = Description.replace(/^(圣殿对战(?:购票|缺额退款|超时退款)?) [0-9a-f]{32}(?= #\d+$|$)/i, "$1");
  // Charge logs reference the consumed card in RelatedId and the target in the description.
  if (text.startsWith("圣殿对战充能 #") && Number.isInteger(RelatedId) && RelatedId > 0) {
    return text.replace("圣殿对战充能 ", "圣殿对战充能 #" + RelatedId + " → ");
  }
  return text;
}

export async function fillDuelNames(links, getCharacterList) {
  if (!links.length) return;
  const ids = [...new Set(links.map(({id}) => id))];
  let result;
  try {
    result = await getCharacterList(ids);
  } catch {
    return; // Keep the clickable character IDs if the lookup is unavailable.
  }
  if (!result?.success || !Array.isArray(result.data)) return;
  const names = new Map(result.data.map(card => [Number(card.CharacterId ?? card.Id), card.Name]));
  for (const {id, link} of links) {
    const name = names.get(id);
    if (name) link.textContent = "「" + name + "」";
  }
}
