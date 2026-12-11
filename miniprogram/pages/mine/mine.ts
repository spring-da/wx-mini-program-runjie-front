import {
  api,
  clearTransientOverlay,
  consumeTransientOverlayHide,
  copyWechat,
  message,
  call,
  notify,
  preview,
  savePublicImage,
  usesDevelopmentLogin,
} from '../../services/api'
import { User, Order, Settings, defaultSettings, imageLinksNeedRefresh, presentInquiry, publicSettings } from '../../services/models'
import { screenLayout } from '../../utils/layout'
import { dataVersion, markUpdated } from '../../services/updates'
import { shopShare } from '../../services/sharing'
import { latestReplyId, readReplies } from '../../services/inquiry-replies'
import { appendUnique, batchSize, fetchListPage, groupSize, initialList, ListResult } from '../../services/list-paging'
import {
  armTabBackGuard,
  cleanupTabBackGuard,
  disarmTabBackGuard,
  handleBackGuardAfterLeave,
  handleBackGuardLeave,
} from '../../services/tab-history'

const refreshInterval = 60_000
type InquiryCard = ReturnType<typeof presentInquiry> & { newReply: boolean }

function showNewReplies<T extends Order>(orders: T[], userId?: string): (T & { newReply: boolean })[] {
  const read = readReplies(orders[0]?.userId || userId)
  return orders.map((order) => {
    const reply = latestReplyId(order)
    return { ...order, newReply: !!reply && read[order.id] !== reply }
  })
}
Page({
  data: {
    user: null as User | null,
    orders: [] as InquiryCard[],
    ...initialList,
    batchSize,
    listAnchor: '',
    settings: defaultSettings,
    loading: true,
    refreshing: false,
    error: '',
    serviceSheet: false,
    viewportHeight: 0,
    compact: false,
    backGuard: false,
  },
  loadedVersion: '',
  settingsVersion: '',
  active: true,
  pendingProfile: null as Promise<void> | null,
  pendingLoad: null as Promise<void> | null,
  loadSequence: 0,
  lastOrderCheck: 0,
  adminTaps: 0,
  adminTapStartedAt: 0,
  onShow() {
    clearTransientOverlay()
    armTabBackGuard(this, '/pages/mine/mine')
    this.updateLayout()
    const orders = showNewReplies(this.data.orders, this.data.user?.id)
    if (orders.some((order, index) => order.newReply !== this.data.orders[index].newReply)) this.setData({ orders })
    if (this.loadedVersion !== dataVersion('settings', 'orders') || Date.now() - this.lastOrderCheck >= refreshInterval)
      return this.load()
    if (this.settingsVersion !== dataVersion('settings') || !this.data.user) return this.loadProfile()
  },
  async onPullDownRefresh() {
    markUpdated('settings', 'orders')
    try {
      await this.load()
    } finally {
      wx.stopPullDownRefresh()
    }
  },
  async refreshList() {
    if (this.data.refreshing) return
    this.setData({ refreshing: true })
    await this.load()
    if (this.active) this.setData({ refreshing: false })
  },
  onUnload() {
    clearTransientOverlay('mine')
    cleanupTabBackGuard(this)
    this.active = false
    this.loadSequence++
    this.pendingLoad = null
  },
  onHide() {
    disarmTabBackGuard(this)
    this.adminTaps = 0
    if (consumeTransientOverlayHide('mine')) return
    this.closeService()
  },
  updateLayout(windowHeight?: number) {
    const layout = screenLayout(windowHeight)
    if (layout.viewportHeight !== this.data.viewportHeight || layout.compact !== this.data.compact)
      this.setData(layout)
  },
  onResize(e) {
    this.updateLayout(e.size.windowHeight)
  },
  loadProfile(): Promise<void> {
    if (this.pendingProfile) return this.pendingProfile
    const version = dataVersion('settings')
    this.pendingProfile = Promise.allSettled([
      api<User>('/me', 'GET', {}, true).then((user) => {
        if (this.active) this.setData({ user })
      }),
      api<Settings>('/settings').then((settings) => {
        if (!this.active) return
        this.settingsVersion = version
        this.setData({ settings: publicSettings(settings) })
      }),
    ]).then(() => { this.pendingProfile = null })
    return this.pendingProfile
  },
  requestPage(offset: number, limit: number) {
    const sequence = this.loadSequence
    return fetchListPage<Order>('/orders?view=summary', {}, offset, limit,
      (path) => api<ListResult<Order>>(path, 'GET', {}, true), () => sequence === this.loadSequence)
  },
  load(): Promise<void> {
    return this.loadGroup(this.data.groupStart, Math.max(batchSize, this.data.nextOffset - this.data.groupStart))
  },
  loadGroup(offset: number, limit = batchSize): Promise<void> {
    if (this.pendingLoad) return this.pendingLoad
    const { groupStart } = this.data
    const switchingGroup = offset !== groupStart
    const version = dataVersion('settings', 'orders'),
      sequence = ++this.loadSequence
    this.lastOrderCheck = Date.now()
    this.setData({ loading: !this.loadedVersion, loadingMore: switchingGroup, error: '', moreError: '' })
    if (!switchingGroup) void this.loadProfile()
    const promise = (async () => {
      try {
        const page = await this.requestPage(offset, limit)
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
          orders: showNewReplies(page.items.map(presentInquiry), this.data.user?.id),
          groupStart: offset,
          nextOffset: offset + page.items.length,
          hasMore: page.hasMore,
          ...(switchingGroup ? { listAnchor: 'mine-list-' + offset } : {}),
        })
        this.loadedVersion = version
      } catch (e) {
        if (sequence === this.loadSequence) {
          if (this.clearUnauthorized(e)) return
          if (switchingGroup && offset > groupStart) this.setData({ moreError: message(e) })
          else if (this.loadedVersion) notify(e)
          else this.setData({ error: message(e) })
        }
      } finally {
        if (sequence === this.loadSequence) {
          this.pendingLoad = null
          this.setData({ loading: false, loadingMore: false })
        }
      }
    })()
    this.pendingLoad = promise
    return promise
  },
  clearUnauthorized(e: unknown): boolean {
    const status = (e as { status?: number }).status
    if (status !== 401 && status !== 403) return false
    this.loadedVersion = ''
    this.setData({ ...initialList, user: null, orders: [], listAnchor: '', error: message(e) })
    return true
  },
  reachListEnd() {
    if (this.data.moreError || this.data.nextOffset >= this.data.groupStart + groupSize) return
    return this.loadMore()
  },
  async loadMore() {
    const { groupStart, nextOffset, hasMore, loadingMore } = this.data
    if (!hasMore || loadingMore || this.pendingLoad) return
    if (nextOffset >= groupStart + groupSize) return this.loadGroup(groupStart + groupSize)
    const sequence = ++this.loadSequence
    this.setData({ loadingMore: true, moreError: '' })
    try {
      const page = await this.requestPage(nextOffset, Math.min(batchSize, groupStart + groupSize - nextOffset))
      if (sequence !== this.loadSequence) return
      this.setData({
        orders: appendUnique(this.data.orders, showNewReplies(page.items.map(presentInquiry), this.data.user?.id)),
        nextOffset: nextOffset + page.items.length,
        hasMore: page.hasMore,
      })
    } catch (e) {
      if (sequence === this.loadSequence && !this.clearUnauthorized(e)) this.setData({ moreError: message(e) })
    } finally {
      if (sequence === this.loadSequence) this.setData({ loadingMore: false })
    }
  },
  previousGroup() {
    if (!this.data.groupStart || this.data.loadingMore || this.pendingLoad) return
    return this.loadGroup(this.data.groupStart - groupSize, groupSize)
  },
  open(e: WechatMiniprogram.BaseEvent) {
    wx.navigateTo({ url: '/pages/order/order?id=' + encodeURIComponent(e.currentTarget.dataset.id) })
  },
  service() {
    this.setData({ serviceSheet: true })
  },
  closeService() {
    this.setData({ serviceSheet: false })
  },
  onBackGuardLeave() {
    handleBackGuardLeave(this, '/pages/mine/mine', () => {
      if (this.data.serviceSheet) {
        this.closeService()
        return true
      }
      return false
    })
  },
  onBackGuardAfterLeave() {
    handleBackGuardAfterLeave(this, '/pages/mine/mine')
  },
  adminTrigger() {
    if (!usesDevelopmentLogin()) return
    const now = Date.now()
    if (!this.adminTaps || now - this.adminTapStartedAt > 3000) {
      this.adminTapStartedAt = now
      this.adminTaps = 0
    }
    if (++this.adminTaps === 6) {
      this.adminTaps = 0
      this.openWorkbench()
    }
  },
  openWorkbench() {
    if (this.data.user?.role === 'admin' || usesDevelopmentLogin())
      wx.navigateTo({ url: '/pages/admin/admin', fail: notify })
  },
  privacy() {
    wx.navigateTo({ url: '/pages/privacy/privacy' })
  },
  favorites() {
    wx.navigateTo({ url: '/pages/favorites/favorites', fail: notify })
  },
  phone() {
    if (this.data.settings.phone) call(this.data.settings.phone)
    else this.consult()
  },
  copyWechat() {
    copyWechat(this.data.settings.wechatId)
  },
  async previewWechatQr() {
    const qr = this.data.settings.wechatQr
    if (!qr) return
    if (imageLinksNeedRefresh([qr.url])) await this.loadProfile()
    const fresh = this.data.settings.wechatQr
    if (this.active && fresh) await preview([fresh], 0, false, true, 'mine')
  },
  async saveWechatQr() {
    const qr = this.data.settings.wechatQr
    if (!qr) return
    if (imageLinksNeedRefresh([qr.url])) await this.loadProfile()
    const fresh = this.data.settings.wechatQr
    if (this.active && fresh) await savePublicImage(fresh, 'mine')
  },
  copy() {
    if (this.data.user) wx.setClipboardData({ data: this.data.user.id, fail: notify })
  },
  consult() {
    wx.setStorageSync('rj_new_inquiry', true)
    wx.switchTab({ url: '/pages/consult/consult' })
  },
  onShareAppMessage() {
    return shopShare(this.data.settings)
  },
})
