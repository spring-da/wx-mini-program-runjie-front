import {
  api,
  chooseUploads,
  clearTransientOverlay,
  confirm,
  consumeTransientOverlayHide,
  copyWechat,
  notify,
  message,
  preview,
  call,
  preparePhotoPreviews,
  savePublicImage,
} from '../../services/api'
import {
  InquiryLocation,
  Media,
  Order,
  Settings,
  defaultSettings,
  imageLinksNeedRefresh,
  inquiryMobileError,
  maxConsultationPhotos,
  normalizeInquiryMobile,
  normalizeShopName,
} from '../../services/models'
import { chooseInquiryLocation } from '../../services/inquiry-location'
import { screenLayout } from '../../utils/layout'
import { dataVersion, markUpdated } from '../../services/updates'
import {
  armTabBackGuard,
  cleanupTabBackGuard,
  disarmTabBackGuard,
  handleBackGuardAfterLeave,
  handleBackGuardLeave,
} from '../../services/tab-history'
const emptyForm = {
  name: '',
  phone: '',
  village: '',
  location: null as InquiryLocation | null,
  sofaType: '不清楚',
  needs: '',
  desiredDate: '',
}
function preferencesSummary(form: typeof emptyForm): string {
  return (
    [form.sofaType !== '不清楚' ? form.sofaType : '', form.needs ? '已填需求说明' : '']
      .filter(Boolean)
      .join(' · ') || '类型、颜色或想咨询的问题'
  )
}
function hasDraftContent(saved: {
  form?: Partial<typeof emptyForm>
  reference?: { id?: string }
  fabricReference?: { id?: string }
  mediaIds?: unknown[]
}): boolean {
  const f = saved.form || {}
  return Boolean(
    f.name?.trim() ||
    f.phone?.trim() ||
    f.village?.trim() ||
    f.location ||
    (f.sofaType && f.sofaType !== '不清楚') ||
    f.needs?.trim() ||
    saved.reference?.id ||
    saved.fabricReference?.id ||
    (Array.isArray(saved.mediaIds) && saved.mediaIds.length > 0),
  )
}
Page({
  data: {
    form: { ...emptyForm },
    images: [] as Media[],
    draftPhotoCount: 0,
    draftPhotosLoading: false,
    draftPhotoError: '',
    reference: { id: '', title: '' },
    referenceKind: '' as '' | 'case' | 'fabric',
    fabricReference: { id: '', title: '' },
    draftRestored: false,
    submittedScrollTop: 0,
    settings: defaultSettings,
    photoLimit: maxConsultationPhotos,
    bookingNotice: '',
    types: ['不清楚', '单人', '双人', '三人', '转角', '组合', '其他'],
    accepted: false,
    submitting: false,
    retryPending: false,
    uploading: false,
    choosingLocation: false,
    locationError: '',
    locationDetailsOpen: false,
    error: '',
    invalidField: '',
    successId: '',
    preferencesOpen: false,
    preferenceDraft: { sofaType: '不清楚', needs: '', desiredDate: '' },
    preferenceTypeIndex: 0,
    preferenceSummary: '类型、颜色或想咨询的问题',
    privacySheet: false,
    privacyAction: '',
    viewportHeight: 0,
    compact: false,
    focusedField: '',
    photosOpen: false,
    backGuard: false,
  },
  requestKey: '',
  draftPhotoIds: [] as string[],
  active: true,
  visible: true,
  settingsVersion: '',
  pendingSettings: null as Promise<void> | null,
  settingsSequence: 0,
  onLoad() {
    this.updateLayout()
    const saved = wx.getStorageSync('rj_consult_draft')
    if (saved) {
      if (Array.isArray(saved.mediaIds)) {
        this.draftPhotoIds = Array.from(new Set<string>(
          saved.mediaIds.filter((id: unknown) => typeof id === 'string' && /^m_[a-f0-9]{32}$/.test(id)),
        )).slice(0, maxConsultationPhotos)
      }
      this.setData({
        form: { ...emptyForm, ...saved.form },
        reference: saved.reference || this.data.reference,
        referenceKind: saved.referenceKind || '',
        fabricReference: saved.fabricReference || this.data.fabricReference,
        draftPhotoCount: this.draftPhotoIds.length,
        retryPending: saved.retryPending === true,
        draftRestored: saved.retryPending !== true && hasDraftContent(saved),
      })
      this.requestKey = saved.key || ''
    }
    if (!this.requestKey)
      this.requestKey = 'req-' + Date.now() + '-' + Math.random().toString(36).slice(2)
    this.setData({ preferenceSummary: preferencesSummary(this.data.form) })
  },
  onShow() {
    clearTransientOverlay()
    this.visible = true
    armTabBackGuard(this, '/pages/consult/consult')
    this.updateLayout()
    this.applyEntryIntent()
    void this.loadDraftPhotos()
    if (this.settingsVersion !== dataVersion('settings')) return this.loadSettings()
  },
  applyEntryIntent() {
    if (this.data.submitting || this.data.retryPending) return
    if (wx.getStorageSync('rj_new_inquiry')) {
      this.setData({ successId: '' })
      wx.removeStorageSync('rj_new_inquiry')
    }
    const reference = wx.getStorageSync('rj_reference')
    if (reference) {
      const kind = (wx.getStorageSync('rj_reference_kind') || '') as '' | 'case' | 'fabric'
      wx.removeStorageSync('rj_reference')
      wx.removeStorageSync('rj_reference_kind')
      if (kind === 'fabric') {
        if (this.data.reference.id && this.data.referenceKind === 'case') {
          this.setData({ fabricReference: reference, successId: '', error: '' })
        } else {
          this.setData({
            reference,
            referenceKind: 'fabric',
            fabricReference: { id: '', title: '' },
            successId: '',
            error: '',
          })
        }
      } else if (kind === 'case') {
        if (this.data.reference.id && this.data.referenceKind === 'fabric') {
          this.setData({
            reference,
            referenceKind: 'case',
            fabricReference: this.data.reference,
            successId: '',
            error: '',
          })
        } else {
          this.setData({ reference, referenceKind: 'case', successId: '', error: '' })
        }
      } else {
        this.setData({ reference, referenceKind: '', successId: '', error: '' })
      }
      this.saveDraft()
    }
  },
  loadSettings(): Promise<void> {
    if (this.pendingSettings) return this.pendingSettings
    const version = dataVersion('settings')
    const sequence = ++this.settingsSequence
    const promise = (async () => {
      try {
        const raw = await api<Settings>('/settings')
        const settings = { ...raw, name: normalizeShopName(raw.name) }
        if (sequence !== this.settingsSequence) return
        const customNotice = settings.bookingNotice?.trim()
        this.setData({
          settings,
          bookingNotice: customNotice && customNotice !== defaultSettings.bookingNotice
            ? customNotice
            : settings.bookingStatus === 'busy' ? '闰姐正在忙，回复可能稍慢。' : '',
        })
        this.settingsVersion = version
      } catch (e) {
        if (sequence === this.settingsSequence) notify(e)
      } finally {
        if (sequence === this.settingsSequence) this.pendingSettings = null
      }
    })()
    this.pendingSettings = promise
    return promise
  },
  async onPullDownRefresh() {
    markUpdated('settings')
    try {
      await this.loadSettings()
    } finally {
      wx.stopPullDownRefresh()
    }
  },
  onHide() {
    this.visible = false
    disarmTabBackGuard(this)
    this.saveDraft()
    if (consumeTransientOverlayHide('consult')) {
      this.setData({ focusedField: '' })
      return
    }
    this.setData({
      preferencesOpen: false,
      privacySheet: false,
      privacyAction: '',
      photosOpen: false,
      locationDetailsOpen: false,
      focusedField: '',
    })
  },
  onUnload() {
    this.active = false
    this.visible = false
    clearTransientOverlay('consult')
    cleanupTabBackGuard(this)
    this.settingsSequence++
    this.pendingSettings = null
    this.saveDraft()
  },
  updateLayout(windowHeight?: number) {
    const layout = screenLayout(windowHeight)
    if (layout.viewportHeight !== this.data.viewportHeight || layout.compact !== this.data.compact)
      this.setData(layout)
  },
  onResize(e) {
    this.updateLayout(e.size.windowHeight)
  },
  focusField(e: WechatMiniprogram.BaseEvent) {
    this.setData({ focusedField: e.currentTarget.dataset.field })
  },
  blurField() {
    this.setData({ focusedField: '' })
    this.saveDraft()
  },
  openPhotos() {
    this.setData({ photosOpen: true })
    if (this.draftPhotoIds.length) void this.loadDraftPhotos()
  },
  async loadDraftPhotos() {
    const ids = this.draftPhotoIds
    if (!ids.length || this.data.draftPhotosLoading || this.data.uploading) return
    const current = this.data.images
    if (current.length === ids.length &&
      current.every((image) => image.localPath || image.previewPath) &&
      !imageLinksNeedRefresh(current.filter((image) => !image.localPath).map((image) => image.url))) return
    this.setData({ draftPhotosLoading: true, draftPhotoError: '' })
    try {
      const photos = await api<Media[]>(
        '/media/consultation-draft?ids=' + encodeURIComponent(ids.join(',')), 'GET', {}, true,
      )
      const restored = await preparePhotoPreviews(photos.map((image) => ({
        ...image,
        localPath: current.find((previous) => previous.id === image.id)?.localPath || '',
      })))
      if (!this.active || ids !== this.draftPhotoIds) return
      if (this.data.retryPending) {
        // Confirmation must reuse the original list of photos even when previews fail.
        this.setData({ images: restored, draftPhotoError: '' })
      } else this.setPhotos(restored)
      if (photos.length < ids.length) notify(new Error('部分草稿照片已失效，可重新添加'))
    } catch (e) {
      if (this.active && ids === this.draftPhotoIds)
        this.setData({ draftPhotoError: message(e) })
    } finally {
      if (this.active) this.setData({ draftPhotosLoading: false })
    }
  },
  setPhotos(images: Media[]) {
    this.draftPhotoIds = images.map((image) => image.id)
    this.setData({ images, draftPhotoCount: images.length, draftPhotoError: '' })
    this.saveDraft()
  },
  clearDraftPhotos() {
    if (!this.data.retryPending) this.setPhotos([])
  },
  closePhotos() {
    this.setData({ photosOpen: false })
  },
  saveDraft() {
    if (!this.data.successId) {
      wx.setStorageSync('rj_consult_draft', {
        form: this.data.form,
        key: this.requestKey,
        reference: this.data.reference,
        referenceKind: this.data.referenceKind,
        fabricReference: this.data.fabricReference,
        mediaIds: this.draftPhotoIds,
        retryPending: this.data.retryPending,
      })
    }
  },
  async resetDraft() {
    if (this.data.submitting || this.data.uploading || this.data.retryPending) return
    if (!(await confirm('清空已填写的联系信息、参考款式和照片草稿？', '清空草稿'))) return
    this.draftPhotoIds = []
    wx.removeStorageSync('rj_consult_draft')
    this.requestKey = 'req-' + Date.now() + '-' + Math.random().toString(36).slice(2)
    this.setData({
      form: { ...emptyForm },
      images: [],
      draftPhotoCount: 0,
      draftPhotosLoading: false,
      draftPhotoError: '',
      reference: { id: '', title: '' },
      referenceKind: '',
      fabricReference: { id: '', title: '' },
      draftRestored: false,
      locationError: '',
      error: '',
      invalidField: '',
      preferenceSummary: '类型、颜色或想咨询的问题',
    })
  },
  input(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    if (this.data.retryPending) return
    this.setData({
      ['form.' + e.currentTarget.dataset.field]: e.detail.value,
      error: '',
      invalidField: '',
    })
  },
  agreement(e: WechatMiniprogram.CustomEvent<{ value: string[] }>) {
    this.setData({ accepted: e.detail.value.includes('agree') })
  },
  privacy() {
    this.setData({ privacySheet: true, privacyAction: 'info' })
  },
  closePrivacy() {
    this.setData({ privacySheet: false, privacyAction: '' })
  },
  fullPrivacy() {
    this.closePrivacy()
    wx.navigateTo({ url: '/pages/privacy/privacy' })
  },
  async agreePrivacy() {
    const action = this.data.privacyAction
    this.setData({ accepted: true, privacySheet: false, privacyAction: '' })
    if (action === 'upload') await this.photos()
    else if (action === 'location') await this.chooseLocation()
    else if (action === 'submit') await this.submit()
  },
  async chooseLocation() {
    if (this.data.choosingLocation || this.data.submitting || this.data.retryPending) return
    if (!this.data.accepted) {
      this.setData({ privacySheet: true, privacyAction: 'location' })
      return
    }
    this.setData({ choosingLocation: true, locationError: '' })
    try {
      const location = await chooseInquiryLocation(this.data.form.location)
      if (this.active && location) {
        this.setData({ 'form.location': location, invalidField: '', error: '' })
        this.saveDraft()
      }
    } catch (e) {
      if (this.active) this.setData({ locationError: message(e) })
    } finally {
      if (this.active) this.setData({ choosingLocation: false })
    }
  },
  clearLocation() {
    if (this.data.choosingLocation || this.data.submitting || this.data.retryPending) return
    this.setData({ 'form.location': null, locationError: '', invalidField: '', error: '' })
    this.saveDraft()
  },
  openLocationDetails() {
    if (this.data.form.location) this.setData({ locationDetailsOpen: true })
  },
  closeLocationDetails() {
    this.setData({ locationDetailsOpen: false })
    this.saveDraft()
  },
  openPreferences() {
    if (this.data.retryPending) return
    const { sofaType, needs, desiredDate } = this.data.form
    this.setData({
      preferencesOpen: true,
      preferenceDraft: { sofaType, needs, desiredDate },
      preferenceTypeIndex: Math.max(0, this.data.types.indexOf(sofaType)),
    })
  },
  closePreferences() {
    this.setData({ preferencesOpen: false })
  },
  preferenceType(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const index = Number(e.detail.value)
    this.setData({ 'preferenceDraft.sofaType': this.data.types[index], preferenceTypeIndex: index })
  },
  choosePreferenceType(e: WechatMiniprogram.BaseEvent) {
    const sofaType = String(e.currentTarget.dataset.type || '不清楚')
    const index = Math.max(0, this.data.types.indexOf(sofaType))
    this.setData({ 'preferenceDraft.sofaType': sofaType, preferenceTypeIndex: index })
  },
  preferenceInput(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    this.setData({ 'preferenceDraft.needs': e.detail.value })
  },
  savePreferences() {
    if (this.data.retryPending) return
    const form = { ...this.data.form, ...this.data.preferenceDraft }
    this.setData({ form, preferencesOpen: false, preferenceSummary: preferencesSummary(form) })
    this.saveDraft()
  },
  clearReference() {
    if (this.data.retryPending) return
    if (this.data.fabricReference.id) {
      this.setData({
        reference: this.data.fabricReference,
        referenceKind: 'fabric',
        fabricReference: { id: '', title: '' },
        error: '',
      })
    } else {
      this.setData({ reference: { id: '', title: '' }, referenceKind: '', error: '' })
    }
    this.saveDraft()
  },
  clearFabricReference() {
    if (this.data.retryPending) return
    this.setData({ fabricReference: { id: '', title: '' }, error: '' })
    this.saveDraft()
  },
  async photos() {
    if (this.data.uploading || this.data.retryPending || this.data.draftPhotosLoading ||
      this.data.draftPhotoError || this.data.images.length >= maxConsultationPhotos) return
    if (!this.data.accepted) {
      this.setData({ photosOpen: false, privacySheet: true, privacyAction: 'upload' })
      return
    }
    const wasOpen = this.data.photosOpen
    this.setData({ uploading: true, error: '', photosOpen: false })
    try {
      const images = await chooseUploads('consultation', maxConsultationPhotos - this.data.images.length)
      if (!this.active) return
      if (images.length) this.setPhotos([...this.data.images, ...images])
      if (this.visible && (images.length || wasOpen)) this.setData({ photosOpen: true })
    } catch (e) {
      if (this.visible) {
        if (wasOpen) this.setData({ photosOpen: true })
        notify(e)
      }
    } finally {
      if (this.active) this.setData({ uploading: false })
    }
  },
  remove(e: WechatMiniprogram.BaseEvent) {
    if (!this.data.draftPhotosLoading && !this.data.retryPending) {
      this.setPhotos(this.data.images.filter((_, i) => i !== Number(e.currentTarget.dataset.index)))
    }
  },
  photo(e: WechatMiniprogram.BaseEvent) {
    preview(
      this.data.images,
      Number(e.currentTarget.dataset.index),
      false,
      true,
      this.data.photosOpen ? 'consult' : '',
    )
  },
  async submit() {
    if (this.data.submitting || this.data.uploading || this.data.choosingLocation) return
    if (!this.data.retryPending && (this.data.draftPhotosLoading || this.data.draftPhotoError)) {
      this.openPhotos()
      return
    }
    if (this.data.settings.bookingStatus === 'paused' && !this.data.retryPending) return
    const f = this.data.form
    const phone = normalizeInquiryMobile(f.phone)
    // A draft awaiting confirmation may belong to an order saved before the mobile rule changed.
    const missing = !f.name.trim() ? ['name', '请填写您的称呼']
      : !phone && !this.data.retryPending ? ['phone', inquiryMobileError]
      : !f.village.trim() && !f.location ? ['village', '请填写所在村镇或选择地图位置'] : null
    if (missing) {
      this.setData({ invalidField: missing[0], error: missing[1] })
      return
    }
    if (!this.data.accepted) {
      this.setData({ privacySheet: true, privacyAction: 'submit' })
      return
    }
    const requestKey = this.requestKey
    this.setData({ submitting: true, retryPending: true, error: '', invalidField: '' })
    this.saveDraft()
    try {
      const { location, ...fields } = f
      let needs = fields.needs
      if (this.data.reference.id && this.data.fabricReference.id) {
        const fabricNote = `【意向布料：${this.data.fabricReference.title}】`
        const raw = needs || ''
        const combined = raw.includes(fabricNote) ? raw : raw ? `${fabricNote}\n${raw}` : fabricNote
        needs = Array.from(combined).slice(0, 1000).join('')
      }
      const o = await api<Order>(
        '/orders',
        'POST',
        {
          ...fields,
          needs,
          ...(location ? { location } : {}),
          phone: phone || f.phone.trim(),
          referenceId: this.data.reference.id || this.data.fabricReference.id,
          mediaIds: this.draftPhotoIds,
          requestKey,
          privacyAccepted: true,
        },
        true,
      )
      markUpdated('orders')
      if (wx.getStorageSync('rj_consult_draft')?.key === requestKey)
        wx.removeStorageSync('rj_consult_draft')
      if (!this.active) return
      this.draftPhotoIds = []
      this.setData({
        successId: o.id,
        submittedScrollTop: 0,
        form: { ...emptyForm },
        images: [],
        draftPhotoCount: 0,
        draftPhotosLoading: false,
        draftPhotoError: '',
        locationError: '',
        retryPending: false,
        reference: { id: '', title: '' },
        referenceKind: '',
        fabricReference: { id: '', title: '' },
        draftRestored: false,
        accepted: false,
        preferenceSummary: '类型、颜色或想咨询的问题',
        photosOpen: false,
      })
      this.requestKey = 'req-' + Date.now() + '-' + Math.random().toString(36).slice(2)
      if (this.visible) wx.pageScrollTo({ scrollTop: 0 })
    } catch (e) {
      if (!this.active) return
      const status = (e as { status?: number }).status
      if (status && status >= 400 && status < 500 && status !== 408)
        this.setData({ retryPending: false })
      const error = message(e)
      this.setData({ error, invalidField: error === inquiryMobileError ? 'phone' : '' })
      this.saveDraft()
    } finally {
      if (this.active) {
        this.setData({ submitting: false })
        if (this.visible) this.applyEntryIntent()
      }
    }
  },
  viewOrder() {
    wx.navigateTo({ url: '/pages/order/order?id=' + this.data.successId })
  },
  again() {
    this.setData({ successId: '' })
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
    if (imageLinksNeedRefresh([qr.url])) await this.loadSettings()
    const fresh = this.data.settings.wechatQr
    if (this.active && fresh) await preview([fresh])
  },
  async saveWechatQr() {
    const qr = this.data.settings.wechatQr
    if (!qr) return
    if (imageLinksNeedRefresh([qr.url])) await this.loadSettings()
    const fresh = this.data.settings.wechatQr
    if (this.active && fresh) await savePublicImage(fresh)
  },
  onBackGuardLeave() {
    handleBackGuardLeave(this, '/pages/consult/consult', () => {
      if (this.data.privacySheet) {
        this.closePrivacy()
        return true
      }
      if (this.data.preferencesOpen) {
        this.closePreferences()
        return true
      }
      if (this.data.photosOpen) {
        this.closePhotos()
        return true
      }
      if (this.data.locationDetailsOpen) {
        this.closeLocationDetails()
        return true
      }
      return false
    })
  },
  onBackGuardAfterLeave() {
    handleBackGuardAfterLeave(this, '/pages/consult/consult')
  },
})
