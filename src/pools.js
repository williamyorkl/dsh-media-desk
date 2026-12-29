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
 * 看板归属：一条内容只在一个看板里。
 * 历史数据里同时占着两个池的（旧「两用」），按素材归档——素材不该出现在灵感看板。
 * @param {object} item - 条目。
 * @returns {'idea'|'footage'} 所属看板。
 */
export function boardOf(item) {
  return poolsOf(item).includes('footage') ? 'footage' : 'idea'
}

/**
 * 这条内容在不在某个看板里。
 * @param {object} item - 条目。
 * @param {'idea'|'footage'} board - 看板名。
 * @returns {boolean} 是否属于该看板。
 */
export function inBoard(item, board) {
  return boardOf(item) === board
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
 * 帖子里的两份清单：参考（写作用）沿用老字段 inspirationIds，
 * 片源（剪辑用）放 footageIds。两个列表互不影响——在片源里删一条，参考里那条还在。
 * @param {object} post - 帖子。
 * @param {object[]} items - 全部条目。
 * @returns {{idea: object[], footage: object[]}} 两份清单解出来的素材。
 */
export function postRefs(post, items) {
  const byId = new Map((items ?? []).map(item => [item.id, item]))
  const take = ids => (ids ?? []).map(id => byId.get(id)).filter(Boolean)
  return { idea: take(post?.inspirationIds), footage: take(post?.footageIds) }
}

/**
 * 这个角色能挑哪些素材：参考看池（是不是灵感），片源看有没有视频。
 * @param {object} item - 条目。
 * @param {'idea'|'footage'} role - 参考还是片源。
 * @returns {boolean} 能不能出现在选择列表里。
 */
export function pickableFor(item, role) {
  if (role === 'footage') return Boolean(item?.clip?.video?.src) || item?.kind === 'video' || inPool(item, 'footage')
  return boardOf(item) === 'idea'
}

/**
 * 加/去一个 id（不改原数组）。帖子里的两个清单都用它，点一下就是切换。
 * @param {string[]} ids - 现有 id。
 * @param {string} id - 要切换的 id。
 * @returns {string[]} 新的 id 列表。
 */
export function toggleId(ids, id) {
  const list = Array.isArray(ids) ? ids : []
  return list.includes(id) ? list.filter(row => row !== id) : [...list, id]
}

/**
 * 去掉一个 id（不改原数组）。
 * @param {string[]} ids - 现有 id。
 * @param {string} id - 要去掉的 id。
 * @returns {string[]} 新的 id 列表。
 */
export function withoutId(ids, id) {
  return (Array.isArray(ids) ? ids : []).filter(row => row !== id)
}

/**
 * 老帖子的过渡补丁：之前参考和片源共用 inspirationIds，纯片源也会混在里面。
 * 见到还没有 footageIds 的帖子，就把里面纯片源的条目挪到 footageIds。
 * 两用（既在灵感池又在片源池）的不动——用户当时确实是当参考用的。
 * @param {object} post - 帖子。
 * @param {object[]} items - 全部条目。
 * @returns {{inspirationIds: string[], footageIds: string[]}|null} 需要写的补丁，没有就 null。
 */
export function legacyPostPatch(post, items) {
  if (!post || Array.isArray(post.footageIds)) return null
  const byId = new Map((items ?? []).map(item => [item.id, item]))
  const ids = Array.isArray(post.inspirationIds) ? post.inspirationIds : []
  const footage = ids.filter(id => {
    const item = byId.get(id)
    return item && isFootageOnly(item)
  })
  return {
    footageIds: footage,
    inspirationIds: ids.filter(id => !footage.includes(id)),
  }
}
