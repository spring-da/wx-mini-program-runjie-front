import { adminApi, message, call, preview, preparePhotoPreviews } from '../../services/api'
import { Order, followUpLabels, imageLinksNeedRefresh, presentInquiry } from '../../services/models'
import { openInquiryLocation } from '../../services/inquiry-location'
import { markUpdated } from '../../services/updates'
import { guardUnsavedChanges } from '../../utils/unsaved'
Page({
  data: {
    order: null as ReturnType<typeof presentInquiry> | null,
    loading: true,
    busy: '' as '' | 'reply' | 'follow_up' | 'note',
    error: '',
    replyText: '',
    replyError: '',
    noteText: '',
    noteDirty: false,
    noteError: '',
    notePresets: ['已电话沟通', '约上门量尺', '已选好布料', '待确认尺寸'],
    followUpError: '',
    followUpOptions: [
      { id: 'contacted', label: followUpLabels.contacted },
      { id: 'waiting_customer', label: followUpLabels.waiting_customer },
    ],
    replies: [] as ReturnType<typeof presentInquiry>['replies'],
  },
  viewLocation() {
    openInquiryLocation(this.data.order?.location)
  },
  id: '',
  disposed: false,
  photoLoadSequence: 0,
  onLoad(q: Record<string, string | undefined>) {
    this.id = q.id || ''
  },
  onShow() {
    return this.load()
  },
  onUnload() {
    this.disposed = true
  },
  async load() {
    this.setData({ loading: !this.data.order, error: '' })
    try {
      await this.setOrder(await adminApi<Order>('/admin/orders/' + encodeURIComponent(this.id)))
    } catch (e) {
      const status = (e as { status?: number }).status
      if (status === 401 || status === 403 || status === 423) {
        this.setData({ order: null, replies: [], replyText: '', noteText: '', noteDirty: false, noteError: '' })
        guardUnsavedChanges(false)
      }
      this.setData({ error: message(e) })
    } finally {
      this.setData({ loading: false })
    }
  },
  async setOrder(o: Order) {
    const current = this.data.order
    if (this.disposed || (current?.id === o.id && current.version > o.version)) return
    const sequence = ++this.photoLoadSequence
    const order = presentInquiry(o)
    const keepNoteDraft = current?.id === o.id && this.data.noteDirty
    this.setData({
      order,
      replies: [...order.replies].reverse(),
      ...(keepNoteDraft ? {} : { noteText: o.internalNote || '', noteDirty: false, noteError: '' }),
    })
    this.syncUnsaved(this.data.replyText, keepNoteDraft)
    const images = await preparePhotoPreviews(o.images || [], true)
    if (!this.disposed && this.data.order && sequence === this.photoLoadSequence)
      this.setData({ 'order.images': images })
  },
  syncUnsaved(replyText: string, noteDirty: boolean) {
    guardUnsavedChanges(!!replyText.trim() || noteDirty)
  },
  replyInput(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const replyText = e.detail.value
    if (!!replyText.trim() !== !!this.data.replyText.trim()) this.syncUnsaved(replyText, this.data.noteDirty)
    this.setData({ replyText, replyError: '' })
  },
  noteInput(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const noteText = e.detail.value
    const noteDirty = noteText.trim() !== (this.data.order?.internalNote || '').trim()
    this.setData({ noteText, noteDirty, noteError: '' })
    this.syncUnsaved(this.data.replyText, noteDirty)
  },
  appendNotePreset(e: WechatMiniprogram.BaseEvent) {
    if (this.data.busy || !this.data.order) return
    const preset = String(e.currentTarget.dataset.preset || '').trim()
    if (!preset) return
    const current = this.data.noteText.trim()
    if (current.includes(preset)) return
    const next = current ? current + '；' + preset : preset
    if ([...next].length > 1000) return
    const noteDirty = next !== (this.data.order.internalNote || '').trim()
    this.setData({ noteText: next, noteDirty, noteError: '' })
    this.syncUnsaved(this.data.replyText, noteDirty)
  },
  writeReply() {
    wx.pageScrollTo({ selector: '#write-reply', duration: 180, offsetTop: -10 })
  },
  async act(action: 'reply' | 'follow_up' | 'note', extra: object) {
    if (!this.data.order || this.data.busy) return false
    const errorField = action === 'reply' ? 'replyError' : action === 'note' ? 'noteError' : 'followUpError'
    this.setData({ busy: action, [errorField]: '' })
    try {
      const o = await adminApi<Order>(
        '/admin/orders/' + encodeURIComponent(this.id) + '/action',
        'POST',
        { action, version: this.data.order.version, ...extra },
      )
      markUpdated('orders')
      if (this.disposed) return false
      if (action === 'note') this.setData({ noteDirty: false, noteError: '' })
      await this.setOrder(o)
      return true
    } catch (e) {
      if (this.disposed) return false
      const status = (e as { status?: number }).status
      if (status === 401 || status === 403 || status === 423 || status === 409) await this.load()
      if (!this.disposed && this.data.order) this.setData({
        [errorField]: status === 409 && !this.data.error ? '这条需求有新更新。已刷新记录，请核对后再试。' : message(e),
      })
      return false
    } finally {
      if (!this.disposed) this.setData({ busy: '' })
    }
  },
  async saveNote() {
    if (!this.data.order || !this.data.noteDirty || this.data.busy) return
    if (await this.act('note', { note: this.data.noteText.trim() })) {
      wx.showToast({ title: '私密备注已保存', icon: 'success' })
    }
  },
  async setFollowUp(e: WechatMiniprogram.BaseEvent) {
    const { status } = e.currentTarget.dataset
    if (await this.act('follow_up', { status })) {
      wx.showToast({ title: '跟进状态已更新', icon: 'success' })
    }
  },
  async sendReply() {
    const text = this.data.replyText.trim()
    if (!text) {
      this.setData({ replyError: '请先填写回复内容' })
      return
    }
    if (await this.act('reply', { message: text })) {
      this.setData({ replyText: '', replyError: '' })
      this.syncUnsaved('', this.data.noteDirty)
      wx.showToast({ title: '回复已发送', icon: 'success' })
    }
  },
  copyPhone() {
    const phone = this.data.order?.phone
    if (!phone) return
    wx.setClipboardData({
      data: phone,
      success: () => wx.showToast({ title: '电话已复制', icon: 'success' }),
    })
  },
  phone() {
    if (this.data.order) call(this.data.order.phone)
  },
  async photo(e: WechatMiniprogram.BaseEvent) {
    const images = this.data.order?.images || []
    const selected = images[Number(e.currentTarget.dataset.index)]
    if (!selected) return
    if (imageLinksNeedRefresh(images.map((image) => image.url))) {
      await this.load()
      if (this.data.error) return
    }
    const fresh = this.data.order?.images || []
    const index = fresh.findIndex((image) => image.id === selected.id)
    if (!this.disposed && index >= 0) await preview(fresh, index, true)
  },
})
