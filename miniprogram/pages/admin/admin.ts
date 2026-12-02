import {
  adminApi,
  api,
  isAdminUnlocked,
  lockAdmin,
  message,
  notify,
  unlockAdmin,
  usesDevelopmentLogin,
} from '../../services/api'
import { type Order, type Content, followUpLabels, presentInquiry } from '../../services/models'
import { fetchListPage, fetchPendingCount, ListResult } from '../../services/list-paging'

type Section = 'home' | 'case' | 'fabric' | 'orders'
type Inquiry = ReturnType<typeof presentInquiry>

const pageSize = 20

const sectionTitles: Record<Section, string> = {
  home: '闰姐工作台',
  case: '案例管理',
  fabric: '布料管理',
  orders: '客户需求',
}

Page({
  data: {
    authorized: false,
    development: false,
    section: 'home' as Section,
    filteredOrders: [] as Inquiry[],
    fabricNeedsPhotos: false,
    filteredContents: [] as Content[],
    pendingCount: null as number | null,
    pageOffset: 0,
    pageNumber: 1,
    hasMore: false,
    contentQuery: '',
    publication: '',
    search: '',
    status: '',
    loading: false,
    unlocking: false,
    locking: false,
    password: '',
    passwordFocused: false,
    error: '',
    filters: [
      { value: '', label: '全部' },
      { value: 'follow-up', label: '待跟进' },
      { value: 'unreplied', label: '待回复' },
      { value: 'replied', label: '已回复' },
      ...Object.entries(followUpLabels).map(([value, label]) => ({ value, label })),
    ],
    publicationFilters: [
      { value: '', label: '全部' },
      { value: 'published', label: '已发布' },
      { value: 'unpublished', label: '未发布' },
    ],
  },
  loadSequence: 0,
  searchTimer: null as ReturnType<typeof setTimeout> | null,
  onLoad(query?: Record<string, string | undefined>) {
    const section = query?.section
    if (section === 'case' || section === 'fabric' || section === 'orders') this.setData({ section })
    if (section === 'orders' && query?.filter === 'follow-up') this.setData({ status: 'follow-up' })
  },
  onUnload() {
    this.loadSequence++
    this.cancelSearch()
  },
  onShow() {
    this.setData({ development: usesDevelopmentLogin() })
    if (isAdminUnlocked()) return this.load()
    this.clearWorkspace()
  },
  async onPullDownRefresh() {
    try {
      if (this.data.authorized) await this.load()
    } finally {
      wx.stopPullDownRefresh()
    }
  },
  clearWorkspace() {
    this.setData({
      authorized: false,
      filteredOrders: [],
      fabricNeedsPhotos: false,
      filteredContents: [],
      pendingCount: null,
      pageOffset: 0,
      pageNumber: 1,
      hasMore: false,
      loading: false,
      password: '',
      passwordFocused: false,
    })
    if (this.data.section !== 'home') wx.setNavigationBarTitle({ title: sectionTitles.home })
  },
  focusPassword() {
    if (this.data.loading || this.data.locking || this.data.unlocking || this.data.passwordFocused) return
    this.setData({ passwordFocused: true })
  },
  blurPassword() {
    if (this.data.passwordFocused) this.setData({ passwordFocused: false })
  },
  passwordInput(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    this.setData({ password: e.detail.value, error: '' })
  },
  async unlock() {
    if (this.data.unlocking || this.data.locking || !this.data.password) return
    const password = this.data.password
    const sequence = this.loadSequence
    this.setData({ unlocking: true, password: '', passwordFocused: false, error: '' })
    try {
      await unlockAdmin(password)
    } catch (e) {
      if (sequence === this.loadSequence) this.setData({ error: message(e) })
      return
    } finally {
      if (sequence === this.loadSequence) this.setData({ unlocking: false })
    }
    if (sequence === this.loadSequence) await this.load()
  },
  async lock() {
    this.loadSequence++
    this.cancelSearch()
    this.clearWorkspace()
    this.setData({ locking: true, error: '' })
    try {
      await lockAdmin()
    } catch (e) {
      const status = (e as { status?: number }).status
      if (status !== 423 && status !== 403) this.setData({ error: message(e) })
    } finally {
      this.setData({ locking: false })
    }
  },
  load() {
    this.cancelSearch()
    return this.loadPage(this.data.pageOffset)
  },
  async loadPage(offset: number): Promise<void> {
    const sequence = ++this.loadSequence
    const { section, pageOffset, search, status, contentQuery, publication } = this.data
    if (!isAdminUnlocked()) {
      this.clearWorkspace()
      return
    }
    this.setData({ authorized: true, loading: true, error: '' })
    if (section !== 'home') wx.setNavigationBarTitle({ title: sectionTitles[section] })
    try {
      if (section === 'home') {
        const pendingCount = await fetchPendingCount(adminApi, () => sequence === this.loadSequence)
        if (sequence !== this.loadSequence) return
        this.setData({ pendingCount })
        return
      }
      const pagination = { pageOffset: offset, pageNumber: offset / pageSize + 1 }
      if (section === 'orders') {
        const page = await fetchListPage<Order>('/admin/orders?view=summary', { q: search.trim(), followUp: status },
          offset, pageSize, adminApi<ListResult<Order>>, () => sequence === this.loadSequence)
        if (sequence !== this.loadSequence) return
        if (!page.items.length && offset > 0) return await this.loadPage(offset > pageOffset ? pageOffset : 0)
        this.setData({ ...pagination, hasMore: page.hasMore, filteredOrders: page.items.map(presentInquiry) })
      } else {
        const [page, publicFabrics] = await Promise.all([
          fetchListPage<Content>('/admin/content?kind=' + section, { q: contentQuery.trim(), publication },
            offset, pageSize, adminApi<ListResult<Content>>, () => sequence === this.loadSequence),
          section === 'fabric' && offset === 0 && !contentQuery && !publication
            ? api<Content[]>('/content?kind=fabric&view=cover&limit=1').catch(() => null)
            : null,
        ])
        if (sequence !== this.loadSequence) return
        if (!page.items.length && offset > 0) return await this.loadPage(offset > pageOffset ? pageOffset : 0)
        this.setData({
          ...pagination, hasMore: page.hasMore, filteredContents: page.items,
          ...(publicFabrics ? { fabricNeedsPhotos: !publicFabrics.some((item) => item.images?.length) } : {}),
        })
      }
      if (offset !== pageOffset) wx.pageScrollTo?.({ scrollTop: 0, duration: 0 })
    } catch (e) {
      if (sequence !== this.loadSequence) return
      const status = (e as { status?: number }).status
      if (status === 401 || status === 403 || status === 423) this.clearWorkspace()
      this.setData({ error: message(e) })
      if (offset !== pageOffset) notify(e)
    } finally {
      if (sequence === this.loadSequence) this.setData({ loading: false })
    }
  },
  nextPage() {
    if (!this.data.loading && this.data.hasMore) return this.loadPage(this.data.pageOffset + pageSize)
  },
  previousPage() {
    if (!this.data.loading && this.data.pageOffset > 0) return this.loadPage(this.data.pageOffset - pageSize)
  },
  cancelSearch() {
    if (this.searchTimer) clearTimeout(this.searchTimer)
    this.searchTimer = null
  },
  resetPage(debounce = false) {
    this.cancelSearch()
    this.loadSequence++
    this.setData({ pageOffset: 0, pageNumber: 1, hasMore: false, filteredOrders: [], filteredContents: [], loading: true, error: '' })
    if (!debounce) return this.load()
    this.searchTimer = setTimeout(() => { void this.load() }, 250)
  },
  openSection(e: WechatMiniprogram.BaseEvent) {
    const { section, filter } = e.currentTarget.dataset
    if (section === 'case' || section === 'fabric' || section === 'orders') {
      const query = section === 'orders' && filter === 'follow-up' ? '&filter=follow-up' : ''
      wx.navigateTo({ url: '/pages/admin/admin?section=' + section + query, fail: notify })
    }
  },
  search(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    this.setData({ search: e.detail.value })
    return this.resetPage(true)
  },
  status(e: WechatMiniprogram.BaseEvent) {
    this.setData({ status: e.currentTarget.dataset.status })
    return this.resetPage()
  },
  clearOrderFilter() {
    this.setData({ search: '', status: '' })
    return this.resetPage()
  },
  contentSearch(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    this.setData({ contentQuery: e.detail.value })
    return this.resetPage(true)
  },
  contentStatus(e: WechatMiniprogram.BaseEvent) {
    this.setData({ publication: e.currentTarget.dataset.status })
    return this.resetPage()
  },
  clearContentFilter() {
    this.setData({ contentQuery: '', publication: '' })
    return this.resetPage()
  },
  order(e: WechatMiniprogram.BaseEvent) {
    wx.navigateTo({
      url: '/pages/admin-order/admin-order?id=' + encodeURIComponent(e.currentTarget.dataset.id),
      fail: notify,
    })
  },
  edit(e: WechatMiniprogram.BaseEvent) {
    wx.navigateTo({
      url: '/pages/editor/editor?id=' + encodeURIComponent(e.currentTarget.dataset.id) + '&kind=' + this.data.section,
      fail: notify,
    })
  },
  create() {
    wx.navigateTo({ url: '/pages/editor/editor?kind=' + this.data.section, fail: notify })
  },
  settings() {
    wx.navigateTo({ url: '/pages/settings/settings', fail: notify })
  },
  carousel() {
    wx.navigateTo({ url: '/pages/carousel/carousel', fail: notify })
  },
})
