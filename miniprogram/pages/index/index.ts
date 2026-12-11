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
} from '../../services/api'
import { dataVersion, markUpdated } from '../../services/updates'
import { enablePublicSharing, shopShare } from '../../services/sharing'
import { CarouselItem, Content, Media, Settings, defaultSettings, imageLinksNeedRefresh, publicSettings } from '../../services/models'
import {
  HOME_TAB,
  armTabBackGuard,
  cleanupTabBackGuard,
  disarmTabBackGuard,
  handleBackGuardAfterLeave,
  handleBackGuardLeave,
  syncOverlayBackGuard,
} from '../../services/tab-history'

interface HeroSlide {
  id: string
  src: string
  alt: string
  caseId?: string
  photo?: Media
}

const inspiration: HeroSlide[] = [
  { id: 'cream', src: '/assets/hero-cream-v1.jpg', alt: '奶油原木风米白布艺沙发家居灵感' },
  { id: 'modern', src: '/assets/hero-modern-v1.jpg', alt: '现代极简风蓝灰布艺沙发家居灵感' },
  { id: 'retro', src: '/assets/hero-retro-v1.jpg', alt: '复古中古风焦糖橙布艺沙发家居灵感' },
]
function cover(item?: Content) {
  return item?.images?.[0]?.thumbnailUrl || item?.images?.[0]?.url || ''
}
function orderedPosterSlides(slides: HeroSlide[], heroIndex: number): HeroSlide[] {
  const active = slides[heroIndex]
  return active ? [active, ...slides.filter((_, idx) => idx !== heroIndex)] : slides
}
Page({
  data: {
    settings: defaultSettings,
    cases: [] as Content[],
    carousel: [] as CarouselItem[],
    loading: true,
    error: '',
    statusBarHeight: 24,
    navHeight: 44,
    navRight: 110,
    viewportHeight: 0,
    compact: false,
    taglineFontSize: 0,
    heroIndex: 0,
    caseCover: '',
    caseCoverDownload: '',
    fabricCover: '',
    fabricListEmpty: false,
    heroSlides: inspiration,
    failedHero: {} as Record<string, boolean>,
    sheet: 'about',
    sheetVisible: false,
    posterOpen: false,
    posterTags: ['量体打版', '全拆可洗', '线下选布'],
    posterImages: [] as string[],
    posterDownloadUrls: [] as string[],
    backGuard: false,
  },
  loadedVersion: '',
  pendingLoad: null as Promise<void> | null,
  loadSequence: 0,
  visible: true,
  onLoad() {
    this.updateLayout()
    enablePublicSharing()
  },
  updateLayout(windowHeight?: number) {
    try {
      const windowInfo = wx.getWindowInfo?.() ?? wx.getSystemInfoSync()
      const capsule = wx.getMenuButtonBoundingClientRect()
      const statusBarHeight = windowInfo.statusBarHeight || 24
      const navHeight = Math.max(44, (capsule.top - statusBarHeight) * 2 + capsule.height)
      const viewportHeight = windowHeight || windowInfo.windowHeight
      this.setData({
        statusBarHeight,
        navHeight,
        navRight: capsule.left > 0 ? Math.max(16, windowInfo.windowWidth - capsule.left + 8) : 110,
        viewportHeight,
        compact: viewportHeight - statusBarHeight - navHeight < 500,
      })
    } catch {
      /* Older simulators use the safe default geometry. */
    }
  },
  onShow() {
    clearTransientOverlay()
    this.visible = true
    armTabBackGuard(this, HOME_TAB, this.data.sheetVisible || this.data.posterOpen)
    if (
      this.loadedVersion !== dataVersion('settings', 'content', 'carousel') ||
      this.data.error ||
      imageLinksNeedRefresh([
        ...this.data.heroSlides.map((slide) => slide.src),
        this.data.caseCover,
        this.data.fabricCover,
        this.data.settings.wechatQr?.url || '',
        this.data.settings.homeCaseCover?.url || '',
      ])
    )
      return this.load()
  },
  async onPullDownRefresh() {
    markUpdated('settings', 'content', 'carousel')
    try {
      await this.load()
    } finally {
      wx.stopPullDownRefresh()
    }
  },
  onUnload() {
    this.visible = false
    clearTransientOverlay('index')
    cleanupTabBackGuard(this)
    this.loadSequence++
    this.pendingLoad = null
  },
  onReady() {
    this.updateLayout()
    this.fitTagline()
  },
  onResize(e) {
    this.updateLayout(e.size.windowHeight)
    this.fitTagline()
  },
  onHide() {
    this.visible = false
    disarmTabBackGuard(this)
    if (consumeTransientOverlayHide('index')) return
    this.closeSheet()
    this.closePoster()
  },
  fitTagline() {
    // Measure the actual system font, including punctuation, against the padded content width.
    wx.createSelectorQuery()
      .select('.home-tagline')
      .boundingClientRect()
      .select('.tagline-measure')
      .boundingClientRect()
      .exec((rects) => {
        const container = rects[0],
          measure = rects[1]
        if (!container?.width || !measure?.width) return
        const size = Math.max(
          18,
          Math.min(24, Math.floor(((container.width - 4) / measure.width) * 200) / 10),
        )
        this.setData({ taglineFontSize: size })
      })
  },
  heroChanged(e: WechatMiniprogram.CustomEvent<{ current: number }>) {
    const index = e.detail.current
    if (this.data.heroSlides[index]) this.setData({ heroIndex: index })
  },
  async openFeatured() {
    const slide = this.data.heroSlides[this.data.heroIndex]
    if (!slide) return
    if (slide.caseId) {
      wx.navigateTo({
        url: '/pages/detail/detail?id=' + encodeURIComponent(slide.caseId),
        fail: () => notify(new Error('暂时无法打开案例，请稍后重试')),
      })
    } else if (slide.photo) {
      if (imageLinksNeedRefresh([slide.photo.previewUrl || slide.photo.url])) await this.load()
      if (!this.visible) return
      const current = this.data.heroSlides.find((item) => item.id === slide.id && item.photo?.id === slide.photo?.id)
      if (!current?.photo || imageLinksNeedRefresh([current.photo.previewUrl || current.photo.url], 0)) {
        notify(new Error('照片暂时无法打开，请稍后重试'))
        return
      }
      await preview([current.photo])
    } else {
      this.catalog()
    }
  },
  heroError(e: WechatMiniprogram.BaseEvent) {
    const { id, src } = e.currentTarget.dataset
    if (!this.data.heroSlides.some((slide) => slide.id === id && slide.src === src)) return
    this.setData({ ['failedHero.' + id]: true })
    if (!this.data.error && imageLinksNeedRefresh([src], 0)) this.load()
  },
  coverError(e: WechatMiniprogram.BaseEvent) {
    const { src } = e.currentTarget.dataset
    if (this.data.caseCover !== src) return
    this.setData({ caseCover: '', caseCoverDownload: '' })
    if (!this.data.error && imageLinksNeedRefresh([src], 0)) this.load()
  },
  fabricCoverError(e: WechatMiniprogram.BaseEvent) {
    const { src } = e.currentTarget.dataset
    if (src !== this.data.fabricCover) return
    this.setData({ fabricCover: '' })
    if (imageLinksNeedRefresh([src], 0)) this.load()
  },
  load(): Promise<void> {
    if (this.pendingLoad) return this.pendingLoad
    const version = dataVersion('settings', 'content', 'carousel')
    const sequence = ++this.loadSequence
    this.setData({ loading: !this.loadedVersion, error: '' })
    const promise = (async () => {
      try {
        const [settingsResult, casesResult, carouselResult, fabricResult] = await Promise.allSettled([
          api<Settings>('/settings'),
          api<Content[]>('/content?kind=case&view=cover&limit=4'),
          api<CarouselItem[]>('/home-carousel'),
          api<Content[]>('/content?kind=fabric&view=cover&limit=1'),
        ])
        if (sequence !== this.loadSequence) return
        const settings = settingsResult.status === 'fulfilled' ? publicSettings(settingsResult.value) : this.data.settings
        const cases = casesResult.status === 'fulfilled' ? casesResult.value : this.data.cases
        const carousel = carouselResult.status === 'fulfilled' ? carouselResult.value : this.data.carousel
        const featured = cases.filter((item) => cover(item)).map((item): HeroSlide => ({
          id: item.id,
          caseId: item.id,
          photo: item.images?.[0],
          src: cover(item),
          alt: item.title,
        }))
        const custom = carousel.flatMap((item, index): HeroSlide[] => {
          if (!item.image?.url) return []
          return [{
            id: 'custom-' + index,
            caseId: item.caseId,
            photo: item.image,
            src: item.image.thumbnailUrl || item.image.url,
            alt: item.title || settings.name,
          }]
        })
        const heroSlides = custom.length ? custom : featured.length ? featured : inspiration
        const failures = [settingsResult, casesResult, carouselResult, fabricResult].filter(
          (result) => result.status === 'rejected',
        )
        const activeId = this.data.heroSlides[this.data.heroIndex]?.id
        const measureTagline =
          settings.tagline !== this.data.settings.tagline || !this.data.taglineFontSize
        const autoCase =
          casesResult.status === 'fulfilled'
            ? cases.find((item) => cover(item) && cover(item) !== heroSlides[0]?.src) ||
              cases[1] ||
              cases[0]
            : undefined
        const configuredHomeCover = settings.homeCaseCover
        const caseCover =
          configuredHomeCover?.thumbnailUrl ||
          configuredHomeCover?.url ||
          (casesResult.status === 'fulfilled' ? cover(autoCase) : this.data.caseCover)
        const caseCoverDownload =
          configuredHomeCover?.localPath ||
          configuredHomeCover?.previewUrl ||
          configuredHomeCover?.url ||
          (casesResult.status === 'fulfilled'
            ? autoCase?.images?.[0]?.localPath ||
              autoCase?.images?.[0]?.previewUrl ||
              autoCase?.images?.[0]?.url ||
              cover(autoCase)
            : this.data.caseCoverDownload)
        this.setData(
          {
            settings,
            cases,
            carousel,
            heroSlides,
            heroIndex: Math.max(0, heroSlides.findIndex((slide) => slide.id === activeId)),
            failedHero: (custom.length ? carouselResult : casesResult).status === 'fulfilled' ? {} : this.data.failedHero,
            caseCover,
            caseCoverDownload,
            fabricCover: fabricResult.status === 'fulfilled'
              ? cover(fabricResult.value.find((item) => !item.id.startsWith('c_debug_')))
              : this.data.fabricCover,
            fabricListEmpty: fabricResult.status === 'fulfilled' ? !fabricResult.value.length : this.data.fabricListEmpty,
            error: failures.length ? message(failures[0].reason) : '',
          },
          () => {
            if (measureTagline) this.fitTagline()
          },
        )
        if (!failures.length) this.loadedVersion = version
      } catch (e) {
        if (sequence === this.loadSequence) {
          if (this.loadedVersion) notify(e)
          else this.setData({ error: message(e) })
        }
      } finally {
        if (sequence === this.loadSequence) {
          this.pendingLoad = null
          this.setData({ loading: false })
        }
      }
    })()
    this.pendingLoad = promise
    return promise
  },
  consult() {
    wx.setStorageSync('rj_new_inquiry', true)
    wx.switchTab({ url: '/pages/consult/consult' })
  },
  catalog() {
    wx.setStorageSync('rj_catalog_kind', 'case')
    wx.switchTab({ url: '/pages/catalog/catalog' })
  },
  fabrics() {
    wx.setStorageSync('rj_catalog_kind', 'fabric')
    wx.switchTab({ url: '/pages/catalog/catalog' })
  },
  phone() {
    call(this.data.settings.phone)
  },
  copyWechat() {
    copyWechat(this.data.settings.wechatId)
  },
  async previewWechatQr() {
    const qr = this.data.settings.wechatQr
    if (!qr) return
    if (imageLinksNeedRefresh([qr.url])) await this.load()
    const fresh = this.data.settings.wechatQr
    if (this.visible && fresh) await preview([fresh], 0, false, true, 'index')
  },
  async saveWechatQr() {
    const qr = this.data.settings.wechatQr
    if (!qr) return
    if (imageLinksNeedRefresh([qr.url])) await this.load()
    const fresh = this.data.settings.wechatQr
    if (this.visible && fresh) await savePublicImage(fresh, 'index')
  },
  service() {
    this.setData({ sheet: 'service', sheetVisible: true })
    syncOverlayBackGuard(this, HOME_TAB, true)
  },
  about() {
    this.setData({ sheet: 'about', sheetVisible: true })
    syncOverlayBackGuard(this, HOME_TAB, true)
  },
  openShareSheet() {
    this.setData({ sheet: 'share', sheetVisible: true })
    syncOverlayBackGuard(this, HOME_TAB, true)
  },
  closeSheet() {
    this.setData({ sheetVisible: false })
    syncOverlayBackGuard(this, HOME_TAB, this.data.posterOpen)
  },
  posterSlides(): string[] {
    const urls = orderedPosterSlides(this.data.heroSlides || [], this.data.heroIndex)
      .map((slide) => slide.photo?.thumbnailUrl || slide.photo?.url || slide.src)
      .filter(Boolean)
    return urls.length ? urls : this.data.caseCover ? [this.data.caseCover] : []
  },
  posterDownloadSlides(): string[] {
    const slides = orderedPosterSlides(this.data.heroSlides || [], this.data.heroIndex).filter((slide) =>
      Boolean(slide.photo?.thumbnailUrl || slide.photo?.url || slide.src),
    )
    const urls = slides.map(
      (slide) => slide.photo?.localPath || slide.photo?.previewUrl || slide.photo?.url || slide.src,
    )
    if (urls.length) return urls
    const fallback = this.data.caseCoverDownload || this.data.caseCover
    return fallback ? [fallback] : []
  },
  openPoster() {
    this.setData({
      sheetVisible: false,
      posterOpen: true,
      posterImages: this.posterSlides(),
      posterDownloadUrls: this.posterDownloadSlides(),
    })
    syncOverlayBackGuard(this, HOME_TAB, true)
    const urls = [
      ...this.data.heroSlides.map((slide) => slide.photo?.previewUrl || slide.photo?.url || slide.src),
      this.data.caseCoverDownload || this.data.caseCover,
      this.data.settings.wechatQr?.previewUrl || this.data.settings.wechatQr?.url || '',
    ]
    if (imageLinksNeedRefresh(urls)) {
      void this.load().then(() => {
        if (this.visible && this.data.posterOpen) {
          this.setData({
            posterImages: this.posterSlides(),
            posterDownloadUrls: this.posterDownloadSlides(),
          })
        }
      })
    }
  },
  closePoster() {
    this.setData({ posterOpen: false })
    syncOverlayBackGuard(this, HOME_TAB, this.data.sheetVisible)
  },
  onBackGuardLeave() {
    handleBackGuardLeave(this, HOME_TAB, () => {
      if (this.data.posterOpen) {
        this.closePoster()
        return true
      }
      if (this.data.sheetVisible) {
        this.closeSheet()
        return true
      }
      return false
    })
  },
  onBackGuardAfterLeave() {
    handleBackGuardAfterLeave(this, HOME_TAB)
  },
  shareCoverUrl() {
    const slide = this.data.heroSlides[this.data.heroIndex] || this.data.heroSlides[0]
    return slide?.photo?.thumbnailUrl || slide?.photo?.url || slide?.src || this.data.caseCover || ''
  },
  onShareAppMessage() {
    return shopShare(this.data.settings, this.shareCoverUrl())
  },
  onShareTimeline() {
    const { title, imageUrl } = shopShare(this.data.settings, this.shareCoverUrl())
    return { title, imageUrl }
  },
})
