import { adminApi, api, chooseUploads, message, preview } from '../../services/api'
import { Settings, defaultSettings, hasServiceArea, imageLinksNeedRefresh, validPhone } from '../../services/models'
import { markUpdated } from '../../services/updates'
import { guardUnsavedChanges } from '../../utils/unsaved'

const sections = [
  { id: 'home', name: '首页文案' },
  { id: 'contact', name: '联系与服务' },
  { id: 'about', name: '关于闰姐' },
]

Page({
  data: {
    form: defaultSettings,
    serviceAreaReady: false,
    loading: true,
    ready: false,
    busy: false,
    uploading: false,
    notifyConfigured: false,
    testingNotify: false,
    notifyResult: '',
    dirty: false,
    fieldFocused: false,
    activeField: '',
    errorField: '',
    section: 'home',
    sections,
    error: '',
    states: [
      { id: 'open', text: '欢迎咨询' },
      { id: 'busy', text: '回复稍慢' },
      { id: 'paused', text: '请电话联系' },
    ],
  },
  disposed: false,
  onLoad(q?: Record<string, string | undefined>) {
    const section = q?.section
    if (section && sections.some((item) => item.id === section)) this.setData({ section })
    return this.load()
  },
  onUnload() {
    this.disposed = true
  },
  async load() {
    this.setData({ loading: true, ready: false, error: '' })
    try {
      const session = await adminApi<{ unlocked: boolean; notifyConfigured?: boolean }>('/admin/session')
      const form = await api<Settings>('/settings')
      this.setData({
        form,
        notifyConfigured: !!session?.notifyConfigured,
        notifyResult: '',
        serviceAreaReady: hasServiceArea(form.serviceArea),
        ready: true,
        dirty: false,
        errorField: '',
      })
    } catch (e) {
      this.setData({ error: message(e) })
    } finally {
      this.setData({ loading: false })
    }
  },
  input(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const field = e.currentTarget.dataset.field as keyof Settings
    if ((this.data.form[field] || '') === e.detail.value) return
    this.setData({ ['form.' + field]: e.detail.value })
    if (field === 'serviceArea') this.setData({ serviceAreaReady: hasServiceArea(e.detail.value) })
    this.changed(field)
  },
  async uploadQr() {
    if (this.data.busy || this.data.uploading) return
    this.setData({ uploading: true })
    try {
      const uploaded = await chooseUploads('shop', 1)
      if (!uploaded.length || this.disposed) return
      const qr = uploaded[0]
      this.setData({ 'form.wechatQrMediaId': qr.id, 'form.wechatQr': qr })
      this.changed('wechatQrMediaId')
    } catch (e) {
      if (!this.disposed) wx.showToast({ title: message(e), icon: 'none' })
    } finally {
      if (!this.disposed) this.setData({ uploading: false })
    }
  },
  removeQr() {
    if (this.data.busy || this.data.uploading) return
    if (!this.data.form.wechatQrMediaId && !this.data.form.wechatQr) return
    this.setData({ 'form.wechatQrMediaId': '', 'form.wechatQr': null })
    this.changed('wechatQrMediaId')
  },
  async previewQr() {
    const qr = this.data.form.wechatQr
    if (!qr) return
    if (!qr.localPath && imageLinksNeedRefresh([qr.url])) {
      try {
        const fresh = await api<Settings>('/settings')
        if (fresh.wechatQr && !this.disposed) this.setData({ 'form.wechatQr': fresh.wechatQr })
      } catch {
        // Keep the existing image candidate so preview can report if expired.
      }
    }
    const current = this.data.form.wechatQr
    if (!this.disposed && current) await preview([current])
  },
  async testNotify() {
    if (this.data.busy || this.data.testingNotify || !this.data.notifyConfigured) return
    this.setData({ testingNotify: true, notifyResult: '' })
    try {
      await adminApi('/admin/notify/test', 'POST', {})
      if (!this.disposed) {
        this.setData({ notifyResult: '测试提醒已发送，请检查接收端消息。' })
        wx.showToast({ title: '测试提醒已发送', icon: 'success' })
      }
    } catch (e) {
      if (!this.disposed) {
        const text = message(e)
        this.setData({ notifyResult: text })
        wx.showToast({ title: text, icon: 'none' })
      }
    } finally {
      if (!this.disposed) this.setData({ testingNotify: false })
    }
  },
  state(e: WechatMiniprogram.BaseEvent) {
    const id = e.currentTarget.dataset.id
    if (this.data.form.bookingStatus === id) return
    this.setData({ 'form.bookingStatus': id })
    this.changed('bookingStatus')
  },
  changed(field: string) {
    if (!this.data.dirty) {
      guardUnsavedChanges(true)
      this.setData({ dirty: true })
    }
    if (this.data.errorField === field) this.setData({ errorField: '', error: '' })
  },
  selectSection(e: WechatMiniprogram.BaseEvent) {
    const section = e.currentTarget.dataset.section
    if (this.data.busy || this.data.uploading || !sections.some((item) => item.id === section)) return
    this.setData({ section, fieldFocused: false, activeField: '' })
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
  async save() {
    if (this.data.busy || this.data.uploading || !this.data.ready) return
    const name = this.data.form.name.trim()
    const phone = this.data.form.phone.trim()
    const wechatId = (this.data.form.wechatId || '').trim()
    const wechatQrMediaId = (this.data.form.wechatQrMediaId || '').trim()
    if ([...name].length < 2) {
      this.setData({ section: 'home', errorField: 'name', error: '店铺名称至少填写 2 个字' })
      return
    }
    if (phone && !validPhone(phone)) {
      this.setData({ section: 'contact', errorField: 'phone', error: '请检查联系电话的格式' })
      return
    }
    this.setData({ busy: true, error: '', errorField: '' })
    try {
      const { wechatQr: _qr, ...payload } = this.data.form
      const form = await adminApi<Settings>('/admin/settings', 'PUT', {
        ...payload,
        name,
        phone,
        wechatId,
        wechatQrMediaId,
      })
      markUpdated('settings')
      if (this.disposed) return
      this.setData({ form, serviceAreaReady: hasServiceArea(form.serviceArea), dirty: false, fieldFocused: false })
      guardUnsavedChanges(false)
      wx.showToast({ title: '店铺资料已更新', icon: 'success' })
    } catch (e) {
      if (!this.disposed) this.setData({ error: message(e) })
    } finally {
      if (!this.disposed) this.setData({ busy: false })
    }
  },
})
