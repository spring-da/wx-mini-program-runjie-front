import { api, clearTransientOverlay, message, notify } from '../../services/api'
import { Content, imageLinksNeedRefresh } from '../../services/models'
import { dataVersion, markUpdated } from '../../services/updates'
import { enablePublicSharing } from '../../services/sharing'
import { presentContentPhotos } from '../../services/content-photos'
import { appendUnique, batchSize, fetchListPage, groupSize, initialList, ListResult } from '../../services/list-paging'
import {
  armTabBackGuard,
  cleanupTabBackGuard,
  disarmTabBackGuard,
  handleBackGuardAfterLeave,
  handleBackGuardLeave,
} from '../../services/tab-history'

function catalogVersion(kind: string) {
  return kind === 'case' ? dataVersion('content', 'caseLikes') : dataVersion('content')
}

function catalogShare(kind: string) {
  return kind === 'fabric'
    ? { title: '看看闰姐的布料样本', query: 'kind=fabric' }
    : { title: '看看闰姐做的沙发套', query: 'kind=case' }
}

Page({
  data: {
    kind: 'case',
    items: [] as Content[],
    ...initialList,
    batchSize,
    category: '全部',
    style: '全部',
    query: '',
    styles: ['全部'] as string[],
    categories: ['全部', '单人', '双人', '三人', '转角', '组合', '其他'],
    loading: false,
    refreshingSearch: false,
    error: '',
    sheet: '',
    draftCategory: '全部',
    draftStyle: '全部',
    backGuard: false,
  },
  loadedKind: '',
  onLoad(query?: Record<string, string | undefined>) {
    if (query?.kind === 'fabric' || query?.kind === 'case') {
      wx.removeStorageSync('rj_catalog_kind')
      this.setData({ kind: query.kind })
    }
    enablePublicSharing()
  },
  loadedVersion: '',
  loadSequence: 0,
  pendingLoad: null as { key: string; promise: Promise<void> } | null,
  searchTimer: null as ReturnType<typeof setTimeout> | null,
  onShow() {
    clearTransientOverlay()
    armTabBackGuard(this, '/pages/catalog/catalog')
    const kind = wx.getStorageSync('rj_catalog_kind')
    if (kind) wx.removeStorageSync('rj_catalog_kind')
    if ((kind === 'case' || kind === 'fabric') && kind !== this.data.kind) {
      return this.selectKind(kind)
    }
    // The tab page stays alive behind details: preserve its list, filters and scroll.
    if (
      this.loadedKind !== this.data.kind ||
      this.loadedVersion !== catalogVersion(this.data.kind) ||
      this.data.error ||
      this.data.items.some((item) => {
        const image = item.images?.[0]
        return image && imageLinksNeedRefresh([image.thumbnailUrl || image.url])
      })
    )
      return this.load()
  },
  async onPullDownRefresh() {
    markUpdated('content')
    try {
      await this.load()
    } finally {
      wx.stopPullDownRefresh()
    }
  },
  onHide() {
    disarmTabBackGuard(this)
    this.closeSheet()
  },
  onUnload() {
    cleanupTabBackGuard(this)
    this.cancelSearch()
    this.loadSequence++
    this.pendingLoad = null
  },
  requestPage(offset: number, limit: number, facets = false) {
    const { kind, query, category, style } = this.data
    const sequence = this.loadSequence
    return fetchListPage<Content>('/content?kind=' + kind + '&view=cover', {
      q: query.trim(),
      category: kind === 'case' && category !== '全部' ? category : '',
      style: kind === 'case' && style !== '全部' ? style : '',
      facets: facets && kind === 'case' ? '1' : '',
    }, offset, limit, api<ListResult<Content>>, () => sequence === this.loadSequence)
  },
  load() {
    this.cancelSearch()
    return this.loadGroup(this.data.groupStart, Math.max(batchSize, this.data.nextOffset - this.data.groupStart))
  },
  loadGroup(offset: number, limit = batchSize): Promise<void> {
    const { kind, query, category, style, groupStart } = this.data
    const version = catalogVersion(kind)
    const key = JSON.stringify([kind, query, category, style, offset, limit, version])
    if (this.pendingLoad?.key === key) return this.pendingLoad.promise
    const sequence = ++this.loadSequence
    const switchingGroup = offset !== groupStart
    const fromSearch = this.data.refreshingSearch
    this.setData({ loading: !this.data.items.length, loadingMore: switchingGroup, error: '', moreError: '' })
    const promise = (async () => {
      try {
        const page = await this.requestPage(offset, limit, true)
        if (sequence !== this.loadSequence) return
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
          styles: ['全部', ...(page.styles || [])],
          groupStart: offset,
          nextOffset: offset + page.items.length,
          hasMore: page.hasMore,
        })
        this.loadedKind = kind
        this.loadedVersion = version
        if (switchingGroup || fromSearch) wx.pageScrollTo?.({ scrollTop: 0, duration: 0 })
      } catch (e) {
        if (sequence !== this.loadSequence) return
        if (switchingGroup) {
          if (offset > groupStart) this.setData({ moreError: message(e) })
          else notify(e)
        } else this.setData({ error: message(e) })
      } finally {
        if (sequence === this.loadSequence) {
          this.pendingLoad = null
          this.setData({ loading: false, loadingMore: false, refreshingSearch: false })
        }
      }
    })()
    this.pendingLoad = { key, promise }
    return promise
  },
  onReachBottom() {
    if (this.data.moreError || this.data.nextOffset >= this.data.groupStart + groupSize) return
    return this.loadMore()
  },
  async loadMore() {
    const { groupStart, nextOffset, hasMore, loadingMore, error } = this.data
    if (!hasMore || loadingMore || this.pendingLoad || this.searchTimer || error) return
    if (nextOffset >= groupStart + groupSize) return this.loadGroup(groupStart + groupSize)
    const sequence = ++this.loadSequence
    this.setData({ loadingMore: true, moreError: '' })
    try {
      const page = await this.requestPage(nextOffset, Math.min(batchSize, groupStart + groupSize - nextOffset))
      if (sequence !== this.loadSequence) return
      this.setData({
        items: appendUnique(this.data.items, page.items.map(presentContentPhotos)),
        nextOffset: nextOffset + page.items.length, hasMore: page.hasMore,
      })
    } catch (e) {
      if (sequence === this.loadSequence) this.setData({ moreError: message(e) })
    } finally {
      if (sequence === this.loadSequence) this.setData({ loadingMore: false })
    }
  },
  previousGroup() {
    if (!this.data.groupStart || this.data.loadingMore || this.pendingLoad) return
    return this.loadGroup(this.data.groupStart - groupSize, groupSize)
  },
  cancelSearch() {
    if (this.searchTimer) clearTimeout(this.searchTimer)
    this.searchTimer = null
  },
  resetList(debounce = false) {
    this.cancelSearch()
    this.loadSequence++
    this.pendingLoad = null
    this.loadedKind = ''
    if (debounce && this.data.items.length) {
      this.setData({ ...initialList, error: '', refreshingSearch: true })
    } else {
      this.setData({ ...initialList, items: [], error: '', loading: true, refreshingSearch: false })
      wx.pageScrollTo?.({ scrollTop: 0, duration: 0 })
    }
    if (!debounce) return this.load()
    this.searchTimer = setTimeout(() => { void this.load() }, 250)
  },
  switchKind(e: WechatMiniprogram.BaseEvent) {
    const kind = e.currentTarget.dataset.kind
    if ((kind !== 'case' && kind !== 'fabric') || kind === this.data.kind) return
    return this.selectKind(kind)
  },
  selectKind(kind: string) {
    this.loadedKind = ''
    this.setData({
      kind,
      items: [],
      styles: ['全部'],
      category: '全部',
      style: '全部',
      query: '',
      sheet: '',
    })
    return this.resetList()
  },
  chooseCategory(e: WechatMiniprogram.BaseEvent) {
    this.setData({ draftCategory: e.currentTarget.dataset.category })
  },
  quickCategory(e: WechatMiniprogram.BaseEvent) {
    const category = e.currentTarget.dataset.category
    if (!category || category === this.data.category) return
    this.setData({ category, draftCategory: category })
    return this.resetList()
  },
  openFilter() {
    this.setData({
      sheet: 'filter',
      draftCategory: this.data.category,
      draftStyle: this.data.style,
    })
  },
  chooseStyle(e: WechatMiniprogram.BaseEvent) {
    this.setData({ draftStyle: e.currentTarget.dataset.style })
  },
  openFabricHelp() {
    this.setData({ sheet: 'fabric' })
  },
  closeSheet() {
    this.setData({ sheet: '' })
  },
  onBackGuardLeave() {
    handleBackGuardLeave(this, '/pages/catalog/catalog', () => {
      if (this.data.sheet) {
        this.closeSheet()
        return true
      }
      return false
    })
  },
  onBackGuardAfterLeave() {
    handleBackGuardAfterLeave(this, '/pages/catalog/catalog')
  },
  resetFilter() {
    this.setData({ draftCategory: '全部', draftStyle: '全部' })
  },
  confirmFilter() {
    const changed = this.data.category !== this.data.draftCategory || this.data.style !== this.data.draftStyle
    this.setData({ category: this.data.draftCategory, style: this.data.draftStyle, sheet: '' })
    if (changed) return this.resetList()
  },
  search(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    this.setData({ query: e.detail.value })
    return this.resetList(true)
  },
  clearSearch() {
    this.setData({ query: '' })
    return this.resetList()
  },
  clearResults() {
    this.setData({ query: '', category: '全部', style: '全部' })
    return this.resetList()
  },
  coverFailed(e: WechatMiniprogram.CustomEvent<{ url: string }>) {
    if (!this.data.error && imageLinksNeedRefresh([e.detail.url], 0)) return this.load()
  },
  consult() {
    wx.setStorageSync('rj_new_inquiry', true)
    wx.switchTab({ url: '/pages/consult/consult' })
  },
  onShareAppMessage() {
    const share = catalogShare(this.data.kind)
    return { title: share.title, path: '/pages/catalog/catalog?' + share.query }
  },
  onShareTimeline() {
    return catalogShare(this.data.kind)
  },
})
