import { adminApi, confirm, message, call, preview, preparePhotoPreviews } from '../../services/api'
import { Order, UserEvidence, followUpLabels, formatUserEvidence, imageLinksNeedRefresh, presentInquiry } from '../../services/models'
import { openInquiryLocation } from '../../services/inquiry-location'
import { markUpdated } from '../../services/updates'
import { guardUnsavedChanges } from '../../utils/unsaved'
Page({
  data: {
    order: null as ReturnType<typeof presentInquiry> | null,
    loading: true,
    busy: '' as '' | 'reply' | 'follow_up' | 'note' | 'block' | 'evidence',
    error: '',
    replyText: '',
    replyError: '',
    noteText: '',
    noteDirty: false,
    noteError: '',
    notePresets: ['已电话沟通', '约上门量尺', '已选好布料', '待确认尺寸'],
    replyPresets: ['已收到，稍后电话联系您', '方便的话发张沙发全景照给我看看', '这款布料目前可选，可约时间上门量尺寸'],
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
  appendReplyPreset(e: WechatMiniprogram.BaseEvent) {
    if (this.data.busy || !this.data.order) return
    const preset = String(e.currentTarget.dataset.preset || '').trim()
    if (!preset) return
    const current = this.data.replyText.trim()
    if (current.includes(preset)) return
    const next = current ? current + '。' + preset : preset
    if ([...next].length > 500) return
    this.setData({ replyText: next, replyError: '' })
    this.syncUnsaved(next, this.data.noteDirty)
  },
  openReference() {
    const id = this.data.order?.referenceId
    if (id) wx.navigateTo({ url: '/pages/detail/detail?id=' + encodeURIComponent(id) })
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
  async copyEvidence() {
    const userId = this.data.order?.userId
    if (!userId || this.data.busy) return
    this.setData({ busy: 'evidence' })
    try {
      const ev = await adminApi<UserEvidence>('/admin/users/' + encodeURIComponent(userId) + '/evidence')
      if (!this.disposed) {
        wx.setClipboardData({
          data: formatUserEvidence(ev),
          success: () => wx.showToast({ title: '取证摘要已复制', icon: 'success' }),
        })
      }
    } catch (e) {
      if (!this.disposed) wx.showToast({ title: message(e), icon: 'none' })
    } finally {
      if (!this.disposed) this.setData({ busy: '' })
    }
  },
  async toggleBlockUser() {
    const order = this.data.order
    if (!order?.userId || this.data.busy) return
    const blocking = !order.userBlocked
    const ok = await confirm(
      blocking
        ? '限制后该访客将无法再提交需求或发表案例留言，历史记录会保留以便取证。'
        : '解除限制后，该访客可以重新提交需求与发表留言。',
      blocking ? '限制该访客提交吗？' : '解除限制吗？',
    )
    if (!ok || this.disposed) return
    this.setData({ busy: 'block' })
    try {
      await adminApi('/admin/users/' + encodeURIComponent(order.userId) + '/block', 'POST', {
        blocked: blocking,
        reason: '工作台需求页标记',
      })
      if (!this.disposed) {
        this.setData({ 'order.userBlocked': blocking, busy: '' })
        wx.showToast({ title: blocking ? '已限制该访客' : '已解除提交限制', icon: 'success' })
      }
    } catch (e) {
      if (!this.disposed) {
        this.setData({ busy: '' })
        wx.showToast({ title: message(e), icon: 'none' })
      }
    }
  },
})
