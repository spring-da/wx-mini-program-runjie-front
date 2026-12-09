import { adminApi, chooseUploads, message, notify, preview, confirm } from '../../services/api'
import { Content, Media } from '../../services/models'
import { markUpdated } from '../../services/updates'
import { guardUnsavedChanges } from '../../utils/unsaved'
const emptyContent: Content = {
  id: '',
  kind: 'case',
  title: '',
  category: '其他',
  style: '',
  location: '',
  dimensions: '',
  description: '',
  fabricCode: '',
  color: '',
  material: '',
  care: '',
  available: true,
  published: false,
  sort: 0,
  mediaIds: [],
  beforeMediaIds: [],
  images: [],
  beforeImages: [],
  updatedAt: '',
}
Page({
  data: {
    form: { ...emptyContent },
    categories: ['单人', '双人', '三人', '转角', '组合', '其他'],
    stylePresets: ['简约素色', '雅致花纹', '蕾丝花边', '中式实木'],
    loading: true,
    ready: false,
    busy: false,
    uploading: false,
    dirty: false,
    live: false,
    detailsOpen: false,
    beforeOpen: false,
    fieldFocused: false,
    activeField: '',
    sortText: '',
    errorField: '',
    scrollTarget: '',
    error: '',
  },
  id: 'new',
  kind: 'case',
  disposed: false,
  onLoad(q: Record<string, string | undefined>) {
    this.id = q.id || 'new'
    this.kind = q.kind === 'fabric' ? 'fabric' : 'case'
    return this.load()
  },
  onUnload() {
    this.disposed = true
  },
  async load() {
    this.setData({ loading: true, ready: false, error: '' })
    try {
      let form: Content
      if (this.id !== 'new') {
        const saved = await adminApi<Content>('/admin/content/' + encodeURIComponent(this.id))
        form = { ...emptyContent, ...saved, images: saved.images || [], beforeImages: saved.beforeImages || [] }
      } else {
        await adminApi('/admin/session')
        form = { ...emptyContent, kind: this.kind }
      }
      wx.setNavigationBarTitle({
        title: (this.id === 'new' ? '新建' : '编辑') + (form.kind === 'case' ? '换新案例' : '布料样本'),
      })
      this.setData({
        form, live: form.published, ready: true, sortText: String(form.sort || 0),
        beforeOpen: false, detailsOpen: false,
      })
    } catch (e) {
      this.setData({ error: message(e) })
    } finally {
      this.setData({ loading: false })
    }
  },
  input(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const field = e.currentTarget.dataset.field as string
    if (field === 'sort') this.setData({ sortText: e.detail.value })
    else this.setData({ ['form.' + field]: e.detail.value })
    this.changed(field)
  },
  category(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    this.setData({ 'form.category': this.data.categories[Number(e.detail.value)] })
    this.changed('category')
  },
  chooseCategoryChip(e: WechatMiniprogram.BaseEvent) {
    if (this.data.busy) return
    const value = String(e.currentTarget.dataset.category || '')
    if (!value || value === this.data.form.category) return
    this.setData({ 'form.category': value })
    this.changed('category')
  },
  chooseStyle(e: WechatMiniprogram.CustomEvent) {
    if (this.data.busy) return
    const value = String(e.currentTarget.dataset.style || '')
    if (!value) return
    const next = this.data.form.style === value ? '' : value
    this.setData({ 'form.style': next })
    this.changed('style')
  },
  toggle(e: WechatMiniprogram.CustomEvent<{ value: boolean }>) {
    this.setData({ ['form.' + e.currentTarget.dataset.field]: e.detail.value })
    this.changed(e.currentTarget.dataset.field)
  },
  changed(field = '') {
    if (!this.data.dirty) {
      guardUnsavedChanges(true)
      this.setData({ dirty: true })
    }
    if (this.data.errorField === field) this.setData({ errorField: '', error: '' })
  },
  keyboardChange(e: WechatMiniprogram.CustomEvent<{ height: number }>) {
    this.setData({ fieldFocused: e.detail.height > 0 })
  },
  fieldFocus(e: WechatMiniprogram.BaseEvent) {
    this.setData({ activeField: e.currentTarget.dataset.field })
  },
  fieldBlur(e: WechatMiniprogram.BaseEvent) {
    if (this.data.activeField === e.currentTarget.dataset.field) this.setData({ activeField: '', fieldFocused: false })
  },
  toggleDetails() {
    this.setData({ detailsOpen: !this.data.detailsOpen })
  },
  toggleBefore() {
    this.setData({ beforeOpen: !this.data.beforeOpen })
  },
  async photos(e: WechatMiniprogram.BaseEvent) {
    if (!this.data.ready || this.data.uploading || this.data.busy) return
    const { before, cover } = e.currentTarget.dataset
    const field = before ? 'beforeImages' : 'images'
    const available = 12 - this.data.form.images.length - this.data.form.beforeImages.length
    const replacingCover = cover && this.data.form.images.length > 0
    if (available <= 0 && !replacingCover) return
    this.setData({ uploading: true })
    try {
      const photos = await chooseUploads(this.data.form.kind, cover ? 1 : Math.min(9, available))
      if (this.disposed || !photos.length) return
      const images = cover ? [photos[0], ...this.data.form.images.slice(1)] : [...this.data.form[field], ...photos]
      this.setData({ ['form.' + field]: images })
      this.changed(field)
    } catch (err) {
      notify(err)
    } finally {
      this.setData({ uploading: false })
    }
  },
  remove(e: WechatMiniprogram.BaseEvent) {
    if (this.data.uploading || this.data.busy) return
    const field = e.currentTarget.dataset.before ? 'beforeImages' : 'images'
    this.setData({
      ['form.' + field]: this.data.form[field].filter(
        (_: Media, i: number) => i !== Number(e.currentTarget.dataset.index),
      ),
    })
    this.changed(field)
  },
  setCover(e: WechatMiniprogram.BaseEvent) {
    if (this.data.uploading || this.data.busy) return
    const index = Number(e.currentTarget.dataset.index)
    const images = [...this.data.form.images]
    if (index <= 0 || !images[index]) return
    const [cover] = images.splice(index, 1)
    this.setData({ 'form.images': [cover, ...images] })
    this.changed('images')
  },
  movePhoto(e: WechatMiniprogram.BaseEvent) {
    if (this.data.busy || this.data.uploading || this.data.form.kind !== 'case') return
    const { index, step, before } = e.currentTarget.dataset
    const field = before ? 'beforeImages' : 'images'
    const from = Number(index)
    const direction = Number(step)
    const to = from + direction
    const images = [...this.data.form[field]]
    const first = before ? 0 : 1
    if (from < first || to < first || Math.abs(direction) !== 1 || !images[from] || !images[to]) return
    const [photo] = images.splice(from, 1)
    images.splice(to, 0, photo)
    this.setData({ ['form.' + field]: images })
    this.changed(field)
  },
  previewCase() {
    const { busy, form, ready, uploading } = this.data
    if (!ready || busy || uploading) return
    wx.navigateTo({
      url: '/pages/detail/detail?preview=1',
      success: ({ eventChannel }) => eventChannel.emit('casePreview', form),
      fail: notify,
    })
  },
  photo(e: WechatMiniprogram.BaseEvent) {
    preview(
      e.currentTarget.dataset.before ? this.data.form.beforeImages : this.data.form.images,
      Number(e.currentTarget.dataset.index),
    )
  },
  invalid(field: string, error: string) {
    this.setData({ errorField: field, error, scrollTarget: '', ...(field === 'sort' ? { detailsOpen: true } : {}) }, () => {
      if (!this.disposed && this.data.errorField === field) this.setData({ scrollTarget: 'editor-' + field })
    })
  },
  async deleteCase() {
    if (!this.data.ready || this.data.busy || this.data.uploading || this.id === 'new' || this.data.form.kind !== 'case') return
    this.setData({ busy: true, error: '', errorField: '' })
    try {
      if (!(await confirm('删除后，案例会从小程序和工作台列表移除。', '删除案例'))) return
      await adminApi('/admin/content/' + encodeURIComponent(this.id), 'DELETE')
      markUpdated('content', 'carousel')
      if (this.disposed) return
      this.setData({ dirty: false })
      wx.showToast({ title: '案例已删除', icon: 'success' })
      guardUnsavedChanges(false, () => {
        if (!this.disposed) wx.navigateBack()
      })
    } catch (e) {
      if (!this.disposed) this.setData({ error: message(e) })
    } finally {
      if (!this.disposed) this.setData({ busy: false })
    }
  },
  async save(e?: WechatMiniprogram.BaseEvent) {
    if (!this.data.ready || this.data.busy || this.data.uploading) return
    const f = this.data.form
    const action = e?.currentTarget.dataset.action
    const published = action ? action === 'publish' : f.published
    if (!f.title.trim()) {
      this.invalid('title', '请填写标题')
      return
    }
    if (published && !f.images.length) {
      this.invalid('images', '发布前请添加实物照片')
      return
    }
    if (f.kind === 'fabric' && !f.fabricCode.trim()) {
      this.invalid('fabricCode', '请填写布料编号')
      return
    }
    const sort = Number(this.data.sortText)
    if (!Number.isInteger(sort) || sort < -2147483648 || sort > 2147483647) {
      this.invalid('sort', '展示顺序请填写整数')
      return
    }
    this.setData({ busy: true, error: '', errorField: '' })
    try {
      if (published && !this.data.live && !(await confirm(
        '请确认照片和介绍真实准确，并已取得必要的案例展示同意。', '发布到小程序',
      ))) return
      if (action === 'unpublish' && !(await confirm(
        '保存后客户将看不到这条内容，您可以随时重新发布。', '下架并保存为草稿',
      ))) return
      const { id, updatedAt, images, beforeImages, ...fields } = f
      const saved = await adminApi<Content>(
        '/admin/content/' + encodeURIComponent(this.id),
        'PUT',
        {
          ...fields,
          published,
          sort,
          mediaIds: images.map((image) => image.id),
          beforeMediaIds: beforeImages.map((image) => image.id),
        },
      )
      this.id = saved.id
      markUpdated('content')
      if (this.disposed) return
      this.setData({ form: saved, dirty: false, live: saved.published })
      wx.showToast({ title: saved.published ? '发布内容已保存' : '草稿已保存', icon: 'success' })
      guardUnsavedChanges(false, () => {
        if (!this.disposed) wx.navigateBack()
      })
    } catch (e) {
      if (!this.disposed) this.setData({ error: message(e) })
    } finally {
      if (!this.disposed) this.setData({ busy: false })
    }
  },
})
