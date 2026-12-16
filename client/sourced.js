// 把“素材”和“拆解”摆正：一个素材只显示一张卡，灵感是素材的来源信息，拆解是素材上的状态。
// creatorVideos 只作为素材的拆解载体，不再和灵感并排成两份对象。

function preferredVideo(videos) {
  return [...videos].sort((a, b) => {
    const score = video => {
      if (video.analysis?.status === 'done') return 4
      if (video.analysis?.status === 'running') return 3
      if (video.clip?.video?.src) return 2
      return 1
    }
    return score(b) - score(a) || String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''))
  })[0] ?? null
}

/**
 * @param {object[]} videos 该博主的 creatorVideos
 * @param {object[]} items 该博主关联的灵感
 * @returns {{sources: object[], related: object[]}}
 */
export function buildCreatorSources(videos = [], items = []) {
  const groups = new Map()
  const groupFor = (key) => {
    let group = groups.get(key)
    if (!group) {
      group = { key, videos: [], items: [] }
      groups.set(key, group)
    }
    return group
  }
  for (const video of videos ?? []) {
    const key = video?.sourceKey || `video:${video?.id ?? ''}`
    groupFor(key).videos.push(video)
  }
  const withVideo = []
  const withoutVideo = []
  for (const item of items ?? []) {
    const sourceable = Boolean(item?.clip?.video?.src)
    if (!sourceable) {
      withoutVideo.push(item)
      continue
    }
    withVideo.push(item)
    groupFor(item?.sourceKey || `item:${item?.id ?? ''}`).items.push(item)
  }
  const related = []
  for (const item of withoutVideo) {
    const group = item?.sourceKey ? groups.get(item.sourceKey) : null
    if (group) group.items.push(item)
    else related.push(item)
  }
  const sources = [...groups.values()].map(group => {
    const video = preferredVideo(group.videos)
    const item = group.items[0] ?? null
    const primary = video ?? item
    const clip = video?.clip ?? item?.clip ?? null
    return {
      key: group.key,
      video,
      videos: group.videos,
      item,
      items: group.items,
      title: video?.title || item?.clip?.title || item?.title || '',
      platform: video?.platform || item?.clip?.platform || item?.platform || '',
      cover: video?.clip?.video?.poster || item?.clip?.video?.poster || '',
      clip,
      hasVideo: Boolean(clip?.video?.src),
      hadVideoRecord: group.videos.length > 0,
      createdAt: primary?.createdAt ?? '',
    }
  })
  sources.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  related.sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
  return { sources, related }
}
