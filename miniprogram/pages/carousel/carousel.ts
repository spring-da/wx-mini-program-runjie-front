import { adminApi, api, chooseUploads, confirm, message, preview, listRecords } from '../../services/api'
import { CarouselItem, CarouselSlide, Content, Media } from '../../services/models'
import { markUpdated } from '../../services/updates'
import { guardUnsavedChanges } from '../../utils/unsaved'

const maxSlides = 8
const carouselPath = '/admin/home-carousel'
type Draft = CarouselSlide & { key: number; upload?: Media | null }
type CaseOption = { id: string; title: string; cover?: Media; position: number }

function slidePayload(slides: CarouselSlide[]): CarouselSlide[] {
  return slides.map(({ mediaId, caseId, title }) => ({ mediaId, caseId, title: title.trim() }))
}

Page({
  data: {
    slides: [] as Draft[],
    cases: [] as CaseOption[],
    caseById: {} as Record<string, CaseOption>,
    maxSlides,
    ready: false,
    loading: true,
    saving: false,
    uploading: false,
    fieldFocused: false,
    activeKey: 0,
    scrollTarget: '',
    shortPreview: false,
    dirty: false,
    error: '',
  },
  nextKey: 0,
  savedSlides: '[]',
  disposed: false,
  onLoad() {
    return this.load()
  },
  onUnload() {
    this.disposed = true
  },
  async load() {
    this.setData({ ready: false, loading: true, error: '' })
    try {
      const [list, published] = await Promise.all([
        adminApi<CarouselItem[]>(carouselPath),
        listRecords('/content?kind=case&view=cover', api<Content[]>),
      ])
      const cases = [
        { id: '', title: '仅展示图片', position: 0 },
        ...published.filter((item) => item.images.length).map((item, i) => ({
          id: item.id, title: item.title, cover: item.images[0], position: i + 1,
        })),
      ]
      this.savedSlides = JSON.stringify(slidePayload(list))
      this.setData({
        ready: true,
        slides: list.map(({ mediaId, caseId, title, image }) => ({
          key: ++this.nextKey, mediaId, caseId, title, upload: mediaId ? image : null,
        })),
        cases,
        caseById: Object.fromEntries(cases.filter((item) => item.id).map((item) => [item.id, item])),
      })
    } catch (e) {
      this.setData({ error: message(e) })
    } finally {
      this.setData({ loading: false })
    }
  },
  updateSlides(slides: Draft[], activeKey?: number) {
    const dirty = JSON.stringify(slidePayload(slides)) !== this.savedSlides
    if (dirty !== this.data.dirty) guardUnsavedChanges(dirty)
    this.setData({ slides, dirty, activeKey: activeKey ?? this.data.activeKey, error: '' })
  },
  keyboardChange(e: WechatMiniprogram.CustomEvent<{ height: number }>) {
    this.setData({ fieldFocused: e.detail.height > 0 })
  },
  fieldBlur() {
    this.setData({ fieldFocused: false })
  },
  toggleSlide(e: WechatMiniprogram.BaseEvent) {
    const slide = this.data.slides[Number(e.currentTarget.dataset.index)]
    if (!slide) return
    this.setData({ activeKey: this.data.activeKey === slide.key ? 0 : slide.key })
  },
  add() {
    if (this.data.saving || this.data.uploading || this.data.slides.length >= maxSlides) return
    const slide = { key: ++this.nextKey, title: '', mediaId: '', caseId: '' }
    this.updateSlides([...this.data.slides, slide], slide.key)
    this.revealSlide(slide.key)
  },
  revealSlide(key: number) {
    this.setData({ scrollTarget: '' }, () => {
      if (!this.disposed && this.data.activeKey === key) this.setData({ scrollTarget: 'slide-' + key })
    })
  },
  editSlide(index: number, changes: Partial<Draft>) {
    if (!this.data.slides[index]) return
    this.updateSlides(this.data.slides.map((item, i) => i === index ? { ...item, ...changes } : item))
  },
  titleInput(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    this.editSlide(Number(e.currentTarget.dataset.index), { title: e.detail.value })
  },
  selectCase(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const selected = this.data.cases[Number(e.detail.value)]
    if (selected) {
      this.editSlide(Number(e.currentTarget.dataset.index), { caseId: selected.id })
    }
  },
  async photo(e: WechatMiniprogram.BaseEvent) {
    if (this.data.uploading || this.data.saving) return
    const key = this.data.slides[Number(e.currentTarget.dataset.index)]?.key
    if (!key) return
    this.setData({ uploading: true, error: '' })
    try {
      const [image] = await chooseUploads('carousel', 1)
      if (image) {
        const slides = this.data.slides.map((item) => (
          item.key === key ? { ...item, mediaId: image.id, upload: image } : item
        ))
        this.updateSlides(slides)
      }
    } catch (e) {
      this.setData({ error: message(e) })
    } finally {
      this.setData({ uploading: false })
    }
  },
  clearPhoto(e: WechatMiniprogram.BaseEvent) {
    this.editSlide(Number(e.currentTarget.dataset.index), { upload: null, mediaId: '' })
  },
  setPreviewShape(e: WechatMiniprogram.BaseEvent) {
    this.setData({ shortPreview: e.currentTarget.dataset.shape === 'short' })
  },
  async previewPhoto(e: WechatMiniprogram.BaseEvent) {
    const slide = this.data.slides[Number(e.currentTarget.dataset.index)]
    const image = slide?.upload || this.data.caseById[slide?.caseId]?.cover
    if (image) await preview([image])
  },
  move(e: WechatMiniprogram.BaseEvent) {
    if (this.data.saving || this.data.uploading) return
    const { index, step } = e.currentTarget.dataset
    const from = Number(index)
    const to = from + Number(step)
    const slides = [...this.data.slides]
    if (to < 0 || to >= slides.length || !slides[from]) return
    const [slide] = slides.splice(from, 1)
    slides.splice(to, 0, slide)
    this.updateSlides(slides)
  },
  remove(e: WechatMiniprogram.BaseEvent) {
    if (this.data.saving || this.data.uploading) return
    const index = Number(e.currentTarget.dataset.index)
    const activeKey = this.data.slides[index]?.key === this.data.activeKey ? 0 : this.data.activeKey
    this.updateSlides(this.data.slides.filter((_, i) => i !== index), activeKey)
  },
  async resetSlides() {
    if (this.data.saving || this.data.uploading || !this.data.slides.length) return
    if (await confirm('保存后，首页将自动展示已发布的案例。', '恢复自动轮播')) {
      this.updateSlides([], 0)
    }
  },
  async save() {
    if (!this.data.ready || this.data.saving || this.data.uploading) return
    const slides = slidePayload(this.data.slides)
    if (slides.length > maxSlides) {
      this.setData({ error: '首页轮播最多 ' + maxSlides + ' 张，请先移除多余图片' })
      return
    }
    const incomplete = slides.findIndex((item) =>
      item.caseId ? !this.data.caseById[item.caseId] : !item.mediaId,
    )
    if (incomplete >= 0) {
      const { key } = this.data.slides[incomplete]
      const hint = slides[incomplete].caseId ? '请重新选择关联案例' : '请上传图片或选择案例'
      this.setData({ activeKey: key, error: '第 ' + (incomplete + 1) + ' 张：' + hint })
      this.revealSlide(key)
      return
    }
    this.setData({ saving: true, error: '' })
    try {
      await adminApi(carouselPath, 'PUT', { slides })
      markUpdated('carousel')
      if (this.disposed) return
      this.savedSlides = JSON.stringify(slides)
      this.setData({ dirty: false, activeKey: 0, fieldFocused: false })
      guardUnsavedChanges(false)
      wx.showToast({ title: '首页轮播已更新', icon: 'success' })
    } catch (e) {
      if (!this.disposed) this.setData({ error: message(e) })
    } finally {
      if (!this.disposed) this.setData({ saving: false })
    }
  },
})
