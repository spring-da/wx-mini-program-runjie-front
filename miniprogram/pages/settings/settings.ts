import { adminApi, api, message } from '../../services/api'
import { Settings, defaultSettings, hasServiceArea, validPhone } from '../../services/models'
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
      await adminApi('/admin/session')
      const form = await api<Settings>('/settings')
      this.setData({ form, serviceAreaReady: hasServiceArea(form.serviceArea), ready: true, dirty: false, errorField: '' })
    } catch (e) {
      this.setData({ error: message(e) })
    } finally {
      this.setData({ loading: false })
    }
  },
  input(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const field = e.currentTarget.dataset.field as keyof Settings
    if (this.data.form[field] === e.detail.value) return
    this.setData({ ['form.' + field]: e.detail.value })
    if (field === 'serviceArea') this.setData({ serviceAreaReady: hasServiceArea(e.detail.value) })
    this.changed(field)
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
    if (this.data.busy || !sections.some((item) => item.id === section)) return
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
    if (this.data.busy || !this.data.ready) return
    const name = this.data.form.name.trim()
    const phone = this.data.form.phone.trim()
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
      const form = await adminApi<Settings>('/admin/settings', 'PUT', { ...this.data.form, name, phone })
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
