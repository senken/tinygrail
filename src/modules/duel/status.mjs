export function ticketLabel(snapshot, remaining) {
  if (snapshot.selling) return "今日可用 " + remaining + " 份";
  if (!snapshot.paid) return "免费练习";
  return snapshot.accepting ? "系统对账中，暂时无法开启新的奖励对战，请稍后再试" : "奖励对战暂未开放";
}

export function startHint(paid, retry) {
  if (paid) return "开局成功后将自动扣费。关闭页面不会取消对战，可稍后返回继续。";
  if (retry) return "原票再战，不重复扣费。关闭页面后可返回继续。";
  return "本局免费，关闭页面后可返回继续。";
}

export function auditAlert(status) {
  return status?.monitor && status.paid && status.selling === false
    ? "管理员提醒 · 圣殿对战已暂停购票，请检查对账结果和后台任务。"
    : "";
}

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
