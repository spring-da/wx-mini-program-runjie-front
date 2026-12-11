import {
  api,
  clearTransientOverlay,
  consumeTransientOverlayHide,
  copyWechat,
  message,
  preview,
  call,
  savePublicImage,
} from '../../services/api'
import { Content, Settings, defaultSettings, imageLinksNeedRefresh, publicSettings } from '../../services/models'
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
    compareMode: '' as '' | 'split' | 'after' | 'before',
    compareSplit: 50,
    compareTouched: false,
    wechatSheet: false,
    posterOpen: false,
    posterTags: [] as string[],
    posterImages: [] as string[],
    posterDownloadUrls: [] as string[],
    standaloneEntry: false,
  },
  id: '',
  pendingLoad: null as Promise<void> | null,
  active: true,
  compareRect: null as { left: number; width: number } | null,
  onLoad(q: Record<string, string | undefined>) {
    wx.hideShareMenu?.({ menus: ['shareAppMessage', 'shareTimeline'] })
    const standaloneEntry = typeof getCurrentPages === 'function' && getCurrentPages().length === 1
    if (standaloneEntry !== this.data.standaloneEntry) this.setData({ standaloneEntry })
    if (q.preview === '1') {
      this.setData({ draftPreview: true, loading: false, unavailable: true, error: '请从编辑页打开预览' })
      this.getOpenerEventChannel?.()?.once('casePreview', (item: Content) => {
        if (this.active && (item.kind === 'case' || item.kind === 'fabric')) {
          this.setData({ item, unavailable: false, error: '' })
          wx.setNavigationBarTitle({ title: item.kind === 'case' ? '案例发布预览' : '布料发布预览' })
        }
      })
      wx.setNavigationBarTitle({ title: '发布预览' })
      return
    }
    let id = q.id || ''
    if (!id && q.scene) {
      try {
        const raw = decodeURIComponent(q.scene).trim()
        id = /^[a-f0-9]{32}$/i.test(raw) ? 'c_' + raw : raw
      } catch {
        this.setData({ loading: false, unavailable: true, error: '案例入口无效，请从案例列表重新打开' })
        return
      }
    }
    this.id = id
    this.load()
  },
  onShow() {
    clearTransientOverlay()
    const standaloneEntry = typeof getCurrentPages === 'function' && getCurrentPages().length === 1
    if (standaloneEntry !== this.data.standaloneEntry) this.setData({ standaloneEntry })
    const item = this.data.item
    if (!this.data.draftPreview && item && imageLinksNeedRefresh([...item.images, ...item.beforeImages].map((x) => x.url)))
      return this.load()
  },
  onUnload() {
    this.active = false
    clearTransientOverlay('detail')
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
        const hasSplit = item.kind === 'case' && item.beforeImages.length > 0 && item.images.length > 0
        const compareMode = this.data.compareMode || (hasSplit ? 'split' : 'after')
        const compareBefore = compareMode === 'before' && item.beforeImages.length > 0
        const field = compareBefore ? 'beforeImages' : 'images'
        const currentPhoto = this.data.item?.[field][this.data.photoIndex]?.id
        const photoIndex = Math.max(0, item[field].findIndex((image) => image.id === currentPhoto))
        const posterTags = (item.kind === 'case'
          ? [item.category || '沙发套定制', item.style]
          : [item.fabricCode, item.available ? '可咨询' : '暂不可选']
        ).filter((tag): tag is string => Boolean(tag))
        const posterSourcePhotos = (item.images.length ? item.images : item.beforeImages).filter(
          (image) => Boolean(image.localPath || image.thumbnailUrl || image.url || image.previewUrl),
        )
        const posterImages = posterSourcePhotos.map(
          (image) => image.localPath || image.thumbnailUrl || image.url || image.previewUrl || '',
        )
        const posterDownloadUrls = posterSourcePhotos.map(
          (image) => image.localPath || image.previewUrl || image.thumbnailUrl || image.url || '',
        )
        this.setData({
          item,
          compareBefore,
          compareMode: compareBefore ? 'before' : hasSplit && compareMode === 'split' ? 'split' : 'after',
          photoIndex,
          posterTags,
          posterImages,
          posterDownloadUrls,
          failedImages: {},
        })
        if (settings.status === 'fulfilled') this.setData({ settings: publicSettings(settings.value) })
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
    const group = String(e.currentTarget.dataset.group || 'after') as 'split' | 'after' | 'before'
    const compareBefore = group === 'before'
    if (group === this.data.compareMode && compareBefore === this.data.compareBefore) return
    this.compareRect = null
    this.setData({ compareMode: group, compareBefore, photoIndex: 0 })
  },
  measureCompareStage(clientX: number) {
    wx.createSelectorQuery()
      .in(this)
      .select('.compare-stage')
      .boundingClientRect((rect) => {
        const box = Array.isArray(rect) ? rect[0] : rect
        if (!box || !box.width) return
        this.compareRect = { left: box.left, width: box.width }
        this.updateCompareFromX(clientX)
      })
      .exec()
  },
  updateCompareFromX(clientX: number) {
    if (!this.compareRect || !this.compareRect.width) {
      this.measureCompareStage(clientX)
      return
    }
    const ratio = ((clientX - this.compareRect.left) / this.compareRect.width) * 100
    const compareSplit = Math.round(Math.max(8, Math.min(92, ratio)))
    if (compareSplit !== this.data.compareSplit || !this.data.compareTouched) {
      this.setData({ compareSplit, compareTouched: true })
    }
  },
  compareTouchStart(e: WechatMiniprogram.TouchEvent) {
    const x = e.touches?.[0]?.clientX
    if (typeof x === 'number') this.measureCompareStage(x)
  },
  compareTouchMove(e: WechatMiniprogram.TouchEvent) {
    const x = e.touches?.[0]?.clientX
    if (typeof x === 'number') this.updateCompareFromX(x)
  },
  compareTap(e: WechatMiniprogram.BaseEvent & { detail?: { x?: number }; touches?: Array<{ clientX: number }> }) {
    const x = e.detail?.x ?? e.touches?.[0]?.clientX
    if (typeof x === 'number') this.measureCompareStage(x)
  },
  openWechat() {
    if (!this.data.draftPreview) this.setData({ wechatSheet: true })
  },
  closeWechat() {
    this.setData({ wechatSheet: false })
  },
  copyWechat() {
    copyWechat(this.data.settings.wechatId)
  },
  async previewWechatQr() {
    const qr = this.data.settings.wechatQr
    if (!qr) return
    if (imageLinksNeedRefresh([qr.url])) await this.load()
    const fresh = this.data.settings.wechatQr
    if (this.active && fresh) await preview([fresh], 0, false, true, 'detail')
  },
  async saveWechatQr() {
    const qr = this.data.settings.wechatQr
    if (!qr) return
    if (imageLinksNeedRefresh([qr.url])) await this.load()
    const fresh = this.data.settings.wechatQr
    if (this.active && fresh) await savePublicImage(fresh, 'detail')
  },
  openPoster() {
    if (this.data.draftPreview || !this.data.item) return
    this.setData({ posterOpen: true, wechatSheet: false })
    const urls = [
      ...this.data.item.images.map((x) => x.previewUrl || x.url),
      ...this.data.item.beforeImages.map((x) => x.previewUrl || x.url),
      this.data.settings.wechatQr?.previewUrl || this.data.settings.wechatQr?.url || '',
    ]
    if (imageLinksNeedRefresh(urls)) void this.load()
  },
  closePoster() {
    this.setData({ posterOpen: false })
  },
  onHide() {
    if (consumeTransientOverlayHide('detail')) return
    if (this.data.posterOpen || this.data.wechatSheet) this.setData({ posterOpen: false, wechatSheet: false })
  },
  goHome() {
    wx.switchTab({ url: '/pages/index/index' })
  },
  catalog() {
    wx.setStorageSync('rj_catalog_kind', 'case')
    wx.switchTab({ url: '/pages/catalog/catalog' })
  },
  consult() {
    if (!this.data.draftPreview && this.data.item) {
      wx.setStorageSync('rj_reference', { id: this.data.item.id, title: this.data.item.title })
      wx.setStorageSync('rj_reference_kind', this.data.item.kind)
      wx.switchTab({ url: '/pages/consult/consult' })
    }
  },
  phone() {
    call(this.data.settings.phone)
  },
  shareCoverUrl() {
    const item = this.data.item
    const photo = item?.images[0] || item?.beforeImages[0]
    return photo?.thumbnailUrl || photo?.url || ''
  },
  shareTitleText() {
    const item = this.data.item
    if (!item) return shopShare(this.data.settings).title
    if (item.kind === 'case') return item.title ? `${item.title} · 闰姐沙发换新` : '闰姐沙发换新案例'
    return `${item.title || '布料样本'}${item.fabricCode ? ` (${item.fabricCode})` : ''} · 闰姐选布`
  },
  onShareAppMessage() {
    if (!this.data.item || this.data.draftPreview) return shopShare(this.data.settings)
    const imageUrl = this.shareCoverUrl()
    return {
      title: this.shareTitleText(),
      path: '/pages/detail/detail?id=' + encodeURIComponent(this.id),
      ...(imageUrl ? { imageUrl } : {}),
    }
  },
  onShareTimeline() {
    if (!this.data.item || this.data.draftPreview) return { title: shopShare(this.data.settings).title, query: '' }
    const imageUrl = this.shareCoverUrl()
    return {
      title: this.shareTitleText(),
      query: 'id=' + encodeURIComponent(this.id),
      ...(imageUrl ? { imageUrl } : {}),
    }
  },
})
