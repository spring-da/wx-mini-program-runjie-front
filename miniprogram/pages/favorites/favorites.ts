import { api, message, notify } from '../../services/api'
import { Content, imageLinksNeedRefresh } from '../../services/models'
import { dataVersion, markUpdated } from '../../services/updates'
import { appendUnique, batchSize, fetchListPage, groupSize, initialList, ListResult } from '../../services/list-paging'
import { presentContentPhotos } from '../../services/content-photos'

Page({
  data: {
    items: [] as Content[],
    ...initialList,
    batchSize,
    loading: false,
    error: '',
    removingId: '',
  },
  sequence: 0,
  loadedVersion: '',
  pendingLoad: null as Promise<void> | null,
  active: true,
  onShow() {
    const expired = imageLinksNeedRefresh(
      this.data.items.flatMap((item) => item.images.map((image) => image.thumbnailUrl || image.url)),
    )
    if (this.loadedVersion !== dataVersion('favorites', 'content') || expired) {
      return this.loadGroup(
        this.data.groupStart,
        Math.max(batchSize, this.data.nextOffset - this.data.groupStart),
      )
    }
  },
  onUnload() {
    this.active = false
    this.sequence++
    this.pendingLoad = null
  },
  async onPullDownRefresh() {
    try {
      await this.loadGroup(0)
    } finally {
      wx.stopPullDownRefresh()
    }
  },
  load() {
    return this.loadGroup(
      this.data.groupStart,
      Math.max(batchSize, this.data.nextOffset - this.data.groupStart),
    )
  },
  requestPage(offset: number, limit: number) {
    const sequence = this.sequence
    return fetchListPage<Content>(
      '/favorites?view=cover',
      {},
      offset,
      limit,
      (path) => api<ListResult<Content>>(path, 'GET', {}, true),
      () => sequence === this.sequence,
    )
  },
  loadGroup(offset: number, limit = batchSize): Promise<void> {
    if (this.pendingLoad) return this.pendingLoad
    const { groupStart } = this.data
    const switchingGroup = offset !== groupStart
    const sequence = ++this.sequence
    const version = dataVersion('favorites', 'content')
    this.setData({
      loading: !this.data.items.length && !switchingGroup,
      loadingMore: switchingGroup,
      error: '',
      moreError: '',
    })
    const promise = (async () => {
      try {
        const page = await this.requestPage(offset, limit)
        if (!this.active || sequence !== this.sequence) return
        if (!page.items.length && offset > 0) {
          if (offset > groupStart) {
            this.setData({ hasMore: false })
            return
          }
          this.pendingLoad = null
          return await this.loadGroup(0)
        }
        this.setData({
          items: page.items.map(presentContentPhotos),
          groupStart: offset,
          nextOffset: offset + page.items.length,
          hasMore: page.hasMore,
        })
        this.loadedVersion = version
        if (switchingGroup) wx.pageScrollTo?.({ scrollTop: 0, duration: 0 })
      } catch (e) {
        if (!this.active || sequence !== this.sequence) return
        const errText =
          (e as { status?: number }).status === 404
            ? '收藏功能暂未就绪，请更新后端后重试'
            : message(e)
        if (switchingGroup && offset > groupStart) this.setData({ moreError: errText })
        else if (this.data.items.length) notify(e)
        else this.setData({ error: errText })
      } finally {
        if (sequence === this.sequence) {
          this.pendingLoad = null
          if (this.active) this.setData({ loading: false, loadingMore: false })
        }
      }
    })()
    this.pendingLoad = promise
    return promise
  },
  onReachBottom() {
    if (this.data.moreError || this.data.nextOffset >= this.data.groupStart + groupSize) return
    return this.loadMore()
  },
  async loadMore() {
    const { groupStart, nextOffset, hasMore, loadingMore } = this.data
    if (!hasMore || loadingMore || this.pendingLoad) return
    if (nextOffset >= groupStart + groupSize) return this.loadGroup(groupStart + groupSize)
    const sequence = ++this.sequence
    this.setData({ loadingMore: true, moreError: '' })
    try {
      const page = await this.requestPage(
        nextOffset,
        Math.min(batchSize, groupStart + groupSize - nextOffset),
      )
      if (!this.active || sequence !== this.sequence) return
      this.setData({
        items: appendUnique(this.data.items, page.items.map(presentContentPhotos)),
        nextOffset: nextOffset + page.items.length,
        hasMore: page.hasMore,
      })
    } catch (e) {
      if (this.active && sequence === this.sequence) this.setData({ moreError: message(e) })
    } finally {
      if (this.active && sequence === this.sequence) this.setData({ loadingMore: false })
    }
  },
  previousGroup() {
    if (!this.data.groupStart || this.data.loadingMore || this.pendingLoad) return
    return this.loadGroup(this.data.groupStart - groupSize, groupSize)
  },
  coverFailed(e: WechatMiniprogram.CustomEvent<{ url?: string }>) {
    const url = e.detail?.url || ''
    if (!this.data.error && url && imageLinksNeedRefresh([url], 0)) void this.load()
  },
  async unfavorite(e: WechatMiniprogram.BaseEvent) {
    const id = String(e.currentTarget.dataset.id || '')
    if (!id || this.data.removingId) return
    this.setData({ removingId: id })
    try {
      await api('/cases/' + encodeURIComponent(id) + '/reaction', 'PUT', { kind: 'favorite', active: false }, true)
      markUpdated('favorites')
      if (!this.active) return
      const items = this.data.items.filter((item) => item.id !== id)
      const nextOffset = Math.max(this.data.groupStart, this.data.nextOffset - 1)
      this.setData({ items, nextOffset })
      this.loadedVersion = dataVersion('favorites', 'content')
      wx.showToast({ title: '已取消收藏', icon: 'none' })
      if (!items.length && this.data.groupStart > 0) {
        await this.loadGroup(Math.max(0, this.data.groupStart - groupSize), groupSize)
      }
    } catch (e) {
      notify(e)
    } finally {
      if (this.active) this.setData({ removingId: '' })
    }
  },
  browse() {
    wx.switchTab({ url: '/pages/catalog/catalog' })
  },
})
