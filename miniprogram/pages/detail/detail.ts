import { api, message, preview, call } from '../../services/api'
import { Content, Settings, defaultSettings, imageLinksNeedRefresh } from '../../services/models'
import { enablePublicSharing, shopShare } from '../../services/sharing'
import { presentContentPhotos } from '../../services/content-photos'

Page({
  data: {
    item: null as Content | null,
    settings: defaultSettings,
    loading: true,
    error: '',
    unavailable: false,
    failedImages: {} as Record<string, boolean>,
    photoIndex: 0,
    draftPreview: false,
    compareBefore: false,
  },
  id: '',
  pendingLoad: null as Promise<void> | null,
  active: true,
  onLoad(q: Record<string, string | undefined>) {
    wx.hideShareMenu?.({ menus: ['shareAppMessage', 'shareTimeline'] })
    if (q.preview === '1') {
      this.setData({ draftPreview: true, loading: false, unavailable: true, error: '请从案例编辑页打开预览' })
      this.getOpenerEventChannel?.()?.once('casePreview', (item: Content) => {
        if (this.active && item.kind === 'case') this.setData({ item, unavailable: false, error: '' })
      })
      wx.setNavigationBarTitle({ title: '案例发布预览' })
      return
    }
    this.id = q.id || ''
    this.load()
  },
  onShow() {
    const item = this.data.item
    if (!this.data.draftPreview && item && imageLinksNeedRefresh([...item.images, ...item.beforeImages].map((x) => x.url)))
      return this.load()
  },
  onUnload() {
    this.active = false
  },
  load() {
    if (this.data.draftPreview) return
    if (this.pendingLoad) return this.pendingLoad
    if (!this.id) {
      this.setData({ loading: false, unavailable: true, error: '缺少案例或布料信息' })
      return
    }
    this.setData({ loading: !this.data.item, error: '', unavailable: false })
    this.pendingLoad = (async () => {
      try {
        const [content, settings] = await Promise.allSettled([
          api<Content>('/content/' + encodeURIComponent(this.id)),
          api<Settings>('/settings'),
        ])
        if (!this.active) return
        if (content.status === 'rejected') throw content.reason
        const item = presentContentPhotos(content.value)
        const compareBefore = this.data.compareBefore && !!item.beforeImages.length
        const field = compareBefore ? 'beforeImages' : 'images'
        const currentPhoto = this.data.item?.[field][this.data.photoIndex]?.id
        const photoIndex = Math.max(0, item[field].findIndex((image) => image.id === currentPhoto))
        this.setData({ item, compareBefore, photoIndex, failedImages: {} })
        if (settings.status === 'fulfilled') this.setData({ settings: settings.value })
        enablePublicSharing()
        wx.setNavigationBarTitle({ title: item.kind === 'case' ? '换新案例' : '布料详情' })
      } catch (e) {
        if (!this.active) return
        if ((e as { status?: number }).status === 404) {
          this.setData({ item: null, unavailable: true, error: '这项内容已下架或暂不可查看' })
          wx.hideShareMenu?.({ menus: ['shareAppMessage', 'shareTimeline'] })
        } else this.setData({ error: message(e) })
      } finally {
        this.pendingLoad = null
        if (this.active) this.setData({ loading: false })
      }
    })()
    return this.pendingLoad
  },
  galleryChange(e: WechatMiniprogram.CustomEvent<{ current: number }>) {
    this.setData({ photoIndex: e.detail.current })
  },
  imageError(e: WechatMiniprogram.BaseEvent) {
    const { key, url } = e.currentTarget.dataset
    const item = this.data.item
    if (!item || ![...item.images, ...item.beforeImages].some((image) => image.url === url || image.thumbnailUrl === url || image.localPath === url)) return
    this.setData({ ['failedImages.' + key]: true })
    if (!this.data.draftPreview && !this.data.error && imageLinksNeedRefresh([url], 0)) return this.load()
  },
  retryImage(e: WechatMiniprogram.BaseEvent) {
    if (!this.data.draftPreview) return this.load()
    const { key } = e.currentTarget.dataset
    this.setData({ ['failedImages.' + key]: false })
  },
  async photo(e: WechatMiniprogram.BaseEvent) {
    const { before, index } = e.currentTarget.dataset
    const field = before ? 'beforeImages' : 'images'
    const selected = this.data.item?.[field][Number(index)]
    if (!selected) return
    if (!this.data.draftPreview && !selected.localPath && imageLinksNeedRefresh([selected.previewUrl || selected.url]))
      await this.load()
    if (this.active && !this.data.error) {
      const images = this.data.item?.[field] || []
      const current = images.findIndex((x) => x.id === selected.id)
      if (current >= 0) await preview(images, current, false, !this.data.draftPreview)
    }
  },
  showComparison(e: WechatMiniprogram.BaseEvent) {
    const compareBefore = e.currentTarget.dataset.group === 'before'
    if (compareBefore !== this.data.compareBefore) this.setData({ compareBefore, photoIndex: 0 })
  },
  catalog() {
    wx.switchTab({ url: '/pages/catalog/catalog' })
  },
  consult() {
    if (!this.data.draftPreview && this.data.item) {
      wx.setStorageSync('rj_reference', { id: this.data.item.id, title: this.data.item.title })
      wx.switchTab({ url: '/pages/consult/consult' })
    }
  },
  phone() {
    call(this.data.settings.phone)
  },
  onShareAppMessage() {
    if (!this.data.item || this.data.draftPreview) return shopShare(this.data.settings)
    return {
      title: this.data.item.title,
      path: '/pages/detail/detail?id=' + encodeURIComponent(this.id),
    }
  },
  onShareTimeline() {
    if (!this.data.item || this.data.draftPreview) return { title: shopShare(this.data.settings).title, query: '' }
    return {
      title: this.data.item.title,
      query: 'id=' + encodeURIComponent(this.id),
    }
  },
})
