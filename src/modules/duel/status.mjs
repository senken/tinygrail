export async function readDuelStatus(get) {
  const disabled = {enabled: false, paid: false};
  try {
    // Bangumi 的 jQuery 1.8 返回只有 then、没有 catch 的 jqXHR。
    const data = await get("duel/status", {}, {timeout: 5000});
    return data?.State === 0 && data.Value ? data.Value : disabled;
  } catch {
    return disabled;
  }
}
