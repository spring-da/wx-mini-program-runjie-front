import { api, message } from '../../services/api'
import { Content } from '../../services/models'
import { dataVersion } from '../../services/updates'
import { fetchListPage, ListResult } from '../../services/list-paging'

const pageSize = 12
Page({
  data: { items: [] as Content[], loading: false, error: '', offset: 0, hasMore: false },
  sequence: 0,
  loadedVersion: '',
  onShow() {
    if (this.loadedVersion !== dataVersion('favorites', 'content'))
      return this.loadPage(this.data.offset)
  },
  onUnload() {
    this.sequence++
  },
  async onPullDownRefresh() {
    try {
      await this.loadPage(0)
    } finally {
      wx.stopPullDownRefresh()
    }
  },
  load() {
    return this.loadPage(this.data.offset)
  },
  async loadPage(offset: number): Promise<void> {
    const sequence = ++this.sequence
    const version = dataVersion('favorites', 'content')
    this.setData({ loading: true, error: '' })
    try {
      const page = await fetchListPage<Content>(
        '/favorites?view=cover',
        {},
        offset,
        pageSize,
        (path) => api<ListResult<Content>>(path, 'GET', {}, true),
      )
      if (sequence !== this.sequence) return
      if (!page.items.length && offset > 0) return await this.loadPage(0)
      this.setData({ items: page.items, offset, hasMore: page.hasMore })
      this.loadedVersion = version
      wx.pageScrollTo?.({ scrollTop: 0, duration: 0 })
    } catch (e) {
      if (sequence === this.sequence)
        this.setData({
          error:
            (e as { status?: number }).status === 404
              ? '收藏功能暂未就绪，请更新后端后重试'
              : message(e),
        })
    } finally {
      if (sequence === this.sequence) this.setData({ loading: false })
    }
  },
  nextPage() {
    if (!this.data.loading && this.data.hasMore) return this.loadPage(this.data.offset + pageSize)
  },
  previousPage() {
    if (!this.data.loading && this.data.offset > 0)
      return this.loadPage(this.data.offset - pageSize)
  },
  browse() {
    wx.switchTab({ url: '/pages/catalog/catalog' })
  },
})
