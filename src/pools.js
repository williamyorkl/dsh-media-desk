// 素材分区：灵感（写作用）和片源（剪辑用）是两条流水线，不能混在一个桶里。
// 纯函数，Host 和浏览器都直接用（和 draft.js / threads.js 一样）。
//
// 为什么要分：
// - 灵感要转录 + 拆解，喂初稿；片源只要视频本身和镜头边界，转录纯属浪费。
// - 一条电影切片和一篇文章放在同一个列表里，写稿时上下文会被对白污染。
//
// 一条素材可以同时在两个池里（知识类视频既要拆解，又可能被剪进视频），
// 所以 pools 是数组，不是单选。

/** 允许的池。 */
export const POOLS = ['idea', 'footage']

/**
 * 把外部传进来的 pools 洗干净：只留认识的、去重；一个都不剩时返回 null（表示"没明说"）。
 * @param {unknown} value - 可能是任意值（模型/前端都可能乱传）。
 * @returns {string[]|null} 干净的池列表，或者 null。
 */
export function normalizePools(value) {
  if (!Array.isArray(value)) return null
  const clean = [...new Set(value.filter(row => POOLS.includes(row)))]
  return clean.length ? clean : null
}

/**
 * 一条素材属于哪些池。没有显式 pools 的老数据一律算作灵感——这是升级前唯一的行为，不改变它。
 * @param {object} item - 灵感/素材条目。
 * @returns {string[]} 至少一个池。
 */
export function poolsOf(item) {
  return normalizePools(item?.pools) ?? ['idea']
}

/**
 * 这条素材在不在某个池里。
 * @param {object} item - 条目。
 * @param {'idea'|'footage'} pool - 池名。
 * @returns {boolean} 是否属于。
 */
export function inPool(item, pool) {
  return poolsOf(item).includes(pool)
}

/**
 * 只当片源：剪辑要用，写稿不该看到它。
 * @param {object} item - 条目。
 * @returns {boolean} 是否是纯片源。
 */
export function isFootageOnly(item) {
  const pools = poolsOf(item)
  return pools.includes('footage') && !pools.includes('idea')
}

/**
 * 从一堆条目里挑出某个池的。
 * @param {object[]} items - 全部条目。
 * @param {'idea'|'footage'} pool - 池名。
 * @returns {object[]} 过滤结果。
 */
export function itemsOfPool(items, pool) {
  return (items ?? []).filter(item => inPool(item, pool))
}

/**
 * 帖子关联的素材，按池分开。
 * 写稿只吃 idea，剪辑只吃 footage；两用的两边都在。
 * @param {object} post - 帖子。
 * @param {object[]} items - 全部条目。
 * @returns {{all: object[], idea: object[], footage: object[]}} 分组结果。
 */
export function refsByPool(post, items) {
  const byId = new Map((items ?? []).map(item => [item.id, item]))
  const all = (post?.inspirationIds ?? []).map(id => byId.get(id)).filter(Boolean)
  return {
    all,
    idea: all.filter(item => inPool(item, 'idea')),
    footage: all.filter(item => inPool(item, 'footage')),
  }
}
