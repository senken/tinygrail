import { getUserAssets } from "@src/api/user.js";
import { USER_CARD_STORE_KEY } from "@src/modules/rakuen-home/user-card/constants.js";
import { getUserTinygrailStoreKeys } from "@src/modules/user-tinygrail/constants.js";
import { getCachedUserAssets } from "@src/utils/session.js";
import { getStore, getStoreKeys, setStoreState } from "@src/utils/store.js";

/**
 * 判断是否正在请求当前登录用户资产
 *
 * @param {string} username 用户名
 * @returns {boolean} 是否为当前登录用户
 */
function isCurrentUserAssetsRequest(username) {
  const cachedUserAssets = getCachedUserAssets();
  return !username || cachedUserAssets?.name === username;
}

/**
 * 缓存当前登录用户资产
 *
 * @param {Object} userAssets 用户资产数据
 */
function cacheCurrentUserAssets(userAssets) {
  try {
    localStorage.setItem("tinygrail:user-assets", JSON.stringify(userAssets));
  } catch (error) {
    console.warn("缓存用户资产失败:", error);
  }
}

/**
 * 同步当前登录用户关联组件状态
 *
 * @param {Object} userAssets 用户资产数据
 */
function syncCurrentUserAssets(userAssets) {
  setStoreState(USER_CARD_STORE_KEY, {
    authorized: true,
    ...userAssets,
  });

  getUserTinygrailStoreKeys(userAssets.name).forEach((storeKey) => {
    setStoreState(storeKey, userAssets);
  });
}

/**
 * 缓存并同步当前登录用户资产
 *
 * @param {Object} userAssets 用户资产数据
 */
function cacheAndSyncCurrentUserAssets(userAssets) {
  cacheCurrentUserAssets(userAssets);
  syncCurrentUserAssets(userAssets);
}

/** 用服务器返回的余额更新当前账号，保留其他资产字段和各页面的显示偏好。 */
export function syncCurrentUserBalance(userId, balance) {
  if (userId == null || !Number.isFinite(balance)) return;
  const cached = getCachedUserAssets();
  if (cached?.id !== userId) return;

  const card = getStore(USER_CARD_STORE_KEY)?.getState();
  if (card?.authorized === false || (card?.id != null && card.id !== userId)) return;

  if (cached.balance !== balance) cacheCurrentUserAssets({ ...cached, balance });
  for (const key of [USER_CARD_STORE_KEY, ...getUserTinygrailStoreKeys(cached.name)]) {
    const store = getStore(key);
    if (store && store.getState().balance !== balance) store.setState({ balance });
  }

  // 从角色交易页打开圣殿时，底层页面和弹窗各自持有一份用户资产。
  for (const key of getStoreKeys()) {
    if (!key.startsWith("character-box:") && !key.startsWith("character-box-modal-")) continue;
    const store = getStore(key);
    const assets = store?.getState().userAssets;
    if (assets?.id === userId && assets.balance !== balance) {
      store.setState({ userAssets: { ...assets, balance } });
    }
  }
}

/**
 * 获取用户资产并同步当前登录用户状态
 *
 * @param {string} username 用户名
 * @returns {Promise<Object>} 用户资产信息
 */
export async function getUserAssetsWithSync(username) {
  const isCurrentUserRequest = isCurrentUserAssetsRequest(username);
  const result = await getUserAssets(username);

  if (!result.success) {
    return result;
  }

  if (isCurrentUserRequest) {
    cacheAndSyncCurrentUserAssets(result.data);
  }

  return result;
}
