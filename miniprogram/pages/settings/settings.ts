import { adminApi, api, chooseUploads, message, preview } from '../../services/api'
import {
  Content,
  Settings,
  defaultSettings,
  hasServiceArea,
  imageLinksNeedRefresh,
  legacyShopName,
  normalizeShopName,
  validPhone,
} from '../../services/models'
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
    casePickerOpen: false,
    caseOptions: [] as Content[],
    loadingCases: false,
    casePickerError: '',
    error: '',
    states: [
      { id: 'open', text: '欢迎咨询' },
      { id: 'busy', text: '回复稍慢' },
      { id: 'paused', text: '请电话联系' },
    ],
  },
  disposed: false,
  initialHomeCaseId: '',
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
      const raw = await api<Settings>('/settings')
      const upgradedName = raw.name?.trim() === legacyShopName
      const form = upgradedName ? { ...raw, name: normalizeShopName(raw.name) } : raw
      this.initialHomeCaseId = form.homeCaseId || ''
      this.setData({
        form,
        notifyConfigured: !!session?.notifyConfigured,
        notifyResult: '',
        serviceAreaReady: hasServiceArea(form.serviceArea),
        ready: true,
        dirty: upgradedName,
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
  async openHomeCasePicker() {
    if (this.data.busy) return
    this.setData({ casePickerOpen: true, casePickerError: '' })
    if (this.data.caseOptions.length || this.data.loadingCases) return
    this.setData({ loadingCases: true })
    try {
      const list = await api<Content[]>('/content?kind=case&view=cover&limit=30')
      if (!this.disposed) {
        this.setData({ caseOptions: list.filter((item) => item.images && item.images.length > 0) })
      }
    } catch (e) {
      if (!this.disposed) this.setData({ casePickerError: message(e) })
    } finally {
      if (!this.disposed) this.setData({ loadingCases: false })
    }
  },
  closeHomeCasePicker() {
    this.setData({ casePickerOpen: false })
  },
  selectHomeCase(e: WechatMiniprogram.BaseEvent) {
    const id = String(e.currentTarget.dataset.id || '')
    if (!id) {
      this.setData({
        'form.homeCaseId': '',
        'form.homeCaseTitle': '',
        'form.homeCaseCover': null,
        casePickerOpen: false,
      })
      this.changed('homeCaseId')
      return
    }
    const chosen = this.data.caseOptions.find((item) => item.id === id)
    if (!chosen) return
    this.setData({
      'form.homeCaseId': chosen.id,
      'form.homeCaseTitle': chosen.title,
      'form.homeCaseCover': chosen.images[0] || null,
      casePickerOpen: false,
    })
    this.changed('homeCaseId')
  },
  clearHomeCase() {
    if (this.data.busy || !this.data.form.homeCaseId) return
    this.setData({
      'form.homeCaseId': '',
      'form.homeCaseTitle': '',
      'form.homeCaseCover': null,
    })
    this.changed('homeCaseId')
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
      const {
        wechatQr: _qr,
        homeCaseCover: _hc,
        homeCaseTitle: _ht,
        homeCaseId: rawHomeCaseId,
        ...payload
      } = this.data.form
      const homeCaseId = (rawHomeCaseId || '').trim()
      const form = await adminApi<Settings>('/admin/settings', 'PUT', {
        ...payload,
        name,
        phone,
        wechatId,
        wechatQrMediaId,
        ...(homeCaseId || this.initialHomeCaseId ? { homeCaseId } : {}),
      })
      markUpdated('settings')
      if (this.disposed) return
      this.initialHomeCaseId = form.homeCaseId || ''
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
