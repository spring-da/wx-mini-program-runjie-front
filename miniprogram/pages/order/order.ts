import {
  api,
  clearTransientOverlay,
  consumeTransientOverlayHide,
  copyWechat,
  message,
  call,
  preview,
  chooseUploads,
  confirm,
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
  presentInquiry,
} from '../../services/models'
import { chooseInquiryLocation, openInquiryLocation, sameInquiryLocation } from '../../services/inquiry-location'
import { markUpdated } from '../../services/updates'
import { guardUnsavedChanges } from '../../utils/unsaved'
import { markReplyRead } from '../../services/inquiry-replies'
Page({
  data: {
    order: null as ReturnType<typeof presentInquiry> | null,
    settings: defaultSettings,
    loading: true,
    refreshing: false,
    error: '',
    editing: false,
    scrollTarget: '',
    editPhone: '',
    editVillage: '',
    editNeeds: '',
    editLocation: null as InquiryLocation | null,
    choosingLocation: false,
    editError: '',
    editDirty: false,
    newPhotos: [] as Media[],
    uploading: false,
    saving: false,
    wechatSheet: false,
    photoLimit: maxConsultationPhotos,
  },
  id: '',
  active: true,
  pendingLoad: null as Promise<boolean> | null,
  pendingSettings: null as Promise<void> | null,
  photoLoadSequence: 0,
  editBase: null as Pick<Order, 'version' | 'phone' | 'village' | 'location' | 'needs'> | null,
  onLoad(q: Record<string, string | undefined>) {
    this.id = q.id || ''
  },
  onShow() {
    clearTransientOverlay()
    return this.load()
  },
  async refreshOrder() {
    if (this.data.refreshing || this.data.editing) return
    this.setData({ refreshing: true })
    try {
      await this.load()
    } finally {
      if (this.active) this.setData({ refreshing: false })
    }
  },
  onHide() {
    if (consumeTransientOverlayHide('order')) return
    if (this.data.wechatSheet) this.setData({ wechatSheet: false })
  },
  onUnload() {
    this.active = false
    clearTransientOverlay('order')
  },
  load(): Promise<boolean> {
    if (this.pendingLoad) return this.pendingLoad
    if (!this.id) {
      this.setData({ loading: false, order: null, error: '缺少需求编号' })
      return Promise.resolve(false)
    }
    this.setData({ loading: !this.data.order, error: '' })
    if (!this.pendingSettings) {
      this.pendingSettings = api<Settings>('/settings').then(
        (settings) => {
          if (this.active) this.setData({ settings: { ...settings, name: normalizeShopName(settings.name) } })
        },
        () => { /* The public contact details can be refreshed independently. */ },
      ).finally(() => { this.pendingSettings = null })
    }
    this.pendingLoad = (async () => {
      try {
        const order = await api<Order>('/orders/' + encodeURIComponent(this.id), 'GET', {}, true)
        if (!this.active) return false
        await this.setOrder(order)
        return true
      } catch (e) {
        if (this.active) {
          const status = (e as { status?: number }).status
          if (status === 401 || status === 403 || status === 404) {
            if (this.data.editing) this.resetEdit()
            this.setData({ order: null })
          }
          this.setData({ error: message(e) })
        }
        return false
      } finally {
        this.pendingLoad = null
        if (this.active) this.setData({ loading: false })
      }
    })()
    return this.pendingLoad
  },
  async setOrder(order: Order) {
    if (!this.active || (this.data.order && this.data.order.version > order.version)) return
    const sequence = ++this.photoLoadSequence
    const detail = presentInquiry(order)
    this.setData({ order: detail })
    markReplyRead(order)
    if (!detail.canSupplement && this.data.editing) this.resetEdit()
    const images = await preparePhotoPreviews(order.images || [])
    if (this.active && this.data.order && sequence === this.photoLoadSequence)
      this.setData({ 'order.images': images })
  },
  openEdit() {
    const order = this.data.order
    if (!order?.canSupplement || this.data.editing) return
    this.editBase = { version: order.version, phone: order.phone, village: order.village, location: order.location, needs: order.needs || '' }
    this.setData({
      editing: true,
      editPhone: order.phone,
      editVillage: order.village,
      editNeeds: order.needs || '',
      editLocation: order.location ?? null,
    }, () => {
      if (this.active && this.data.editing) this.setData({ scrollTarget: 'supplement-inquiry' })
    })
  },
  resetEdit() {
    this.editBase = null
    this.setData({
      editing: false, scrollTarget: '', editPhone: '', editVillage: '', editNeeds: '', editLocation: null,
      newPhotos: [], editError: '', editDirty: false,
    })
    guardUnsavedChanges(false)
  },
  async cancelEdit() {
    if (this.data.saving || this.data.uploading || this.data.choosingLocation) return
    if (this.data.editDirty && !(await confirm('这次修改的资料将不会保存。', '取消本次修改'))) return
    if (this.active) this.resetEdit()
  },
  setEdit(editPhone: string, newPhotos: Media[], editVillage?: string, editLocation?: InquiryLocation | null, editNeeds?: string) {
    editVillage ??= this.data.editVillage
    if (editLocation === undefined) editLocation = this.data.editLocation
    editNeeds ??= this.data.editNeeds
    const editDirty = !!this.editBase && (editPhone.trim() !== this.editBase.phone ||
      editVillage.trim() !== this.editBase.village ||
      editNeeds.trim() !== (this.editBase.needs || '').trim() ||
      !sameInquiryLocation(editLocation, this.editBase.location ?? null) ||
      newPhotos.length > 0)
    if (editDirty !== this.data.editDirty) guardUnsavedChanges(editDirty)
    this.setData({ editPhone, editVillage, editNeeds, editLocation, newPhotos, editDirty, editError: '' })
  },
  editPhoneInput(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    if (!this.data.saving) this.setEdit(e.detail.value, this.data.newPhotos)
  },
  editVillageInput(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    if (!this.data.saving) this.setEdit(this.data.editPhone, this.data.newPhotos, e.detail.value)
  },
  editNeedsInput(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    if (!this.data.saving) this.setEdit(this.data.editPhone, this.data.newPhotos, this.data.editVillage, this.data.editLocation, e.detail.value)
  },
  async chooseLocation() {
    if (!this.data.editing || this.data.saving || this.data.choosingLocation) return
    this.setData({ choosingLocation: true, editError: '' })
    try {
      const location = await chooseInquiryLocation(this.data.editLocation)
      if (this.active && this.data.editing && location)
        this.setEdit(this.data.editPhone, this.data.newPhotos, this.data.editVillage, location)
    } catch (e) {
      if (this.active && this.data.editing) this.setData({ editError: message(e) })
    } finally {
      if (this.active) this.setData({ choosingLocation: false })
    }
  },
  clearLocation() {
    if (this.data.editing && !this.data.saving && !this.data.choosingLocation)
      this.setEdit(this.data.editPhone, this.data.newPhotos, this.data.editVillage, null)
  },
  viewLocation() {
    openInquiryLocation(this.data.order?.location)
  },
  async addPhotos() {
    const { order, newPhotos, uploading, saving, editing } = this.data
    if (!editing || !order?.canSupplement || uploading || saving) return
    const remaining = maxConsultationPhotos - order.photoCount - newPhotos.length
    if (remaining <= 0) return
    this.setData({ uploading: true, editError: '' })
    try {
      const images = await chooseUploads('consultation', remaining)
      if (this.active && this.data.editing && images.length) {
        this.setEdit(this.data.editPhone, [...this.data.newPhotos, ...images])
      }
    } catch (e) {
      if (this.active && this.data.editing) this.setData({ editError: message(e) })
    } finally {
      if (this.active) this.setData({ uploading: false })
    }
  },
  removeNewPhoto(e: WechatMiniprogram.BaseEvent) {
    if (this.data.saving || this.data.uploading) return
    const index = Number(e.currentTarget.dataset.index)
    this.setEdit(this.data.editPhone, this.data.newPhotos.filter((_, i) => i !== index))
  },
  previewNewPhoto(e: WechatMiniprogram.BaseEvent) {
    preview(this.data.newPhotos, Number(e.currentTarget.dataset.index))
  },
  async saveEdit() {
    const { order, editPhone, editVillage, editNeeds, editLocation, newPhotos, editDirty, saving, uploading, choosingLocation } = this.data
    const base = this.editBase
    if (!base || !order?.canSupplement || !editDirty || saving || uploading || choosingLocation) return
    const phoneChanged = editPhone.trim() !== base.phone
    const phone = normalizeInquiryMobile(editPhone)
    const village = editVillage.trim()
    const villageChanged = village !== base.village
    const needs = editNeeds.trim()
    const needsChanged = needs !== (base.needs || '').trim()
    const locationChanged = !sameInquiryLocation(editLocation, base.location ?? null)
    if (phoneChanged && !phone) {
      this.setData({ editError: inquiryMobileError })
      return
    }
    if ((villageChanged || locationChanged) && !village && !editLocation) {
      this.setData({ editError: '请填写所在村镇或选择地图位置' })
      return
    }
    const addedCount = newPhotos.filter((image) => !order.mediaIds?.includes(image.id)).length
    if (addedCount > 0 && order.photoCount + addedCount > maxConsultationPhotos) {
      this.setData({ editError: '咨询照片最多保留 6 张，请移除多余的新照片。' })
      return
    }
    this.setData({ saving: true, editError: '' })
    try {
      const updated = await api<Order>('/orders/' + encodeURIComponent(this.id) + '/action', 'POST', {
        action: 'supplement',
        version: base.version,
        ...(phoneChanged ? { phone } : {}),
        ...(villageChanged ? { village } : {}),
        ...(needsChanged ? { needs } : {}),
        ...(locationChanged ? { location: editLocation } : {}),
        mediaIds: newPhotos.map((image) => image.id),
      }, true)
      markUpdated('orders')
      if (!this.active) return
      await this.setOrder(updated)
      this.resetEdit()
      wx.showToast({ title: '资料已更新', icon: 'success' })
    } catch (e) {
      if (!this.active) return
      const status = (e as { status?: number }).status
      if (status === 409 || status === 401 || status === 403 || status === 404) await this.load()
      if (!this.active || !this.data.editing) return
      const latest = this.data.order
      if (status === 409 && latest && !this.data.error) {
        this.editBase = { version: latest.version, phone: latest.phone, village: latest.village, location: latest.location, needs: latest.needs || '' }
        this.setEdit(
          phoneChanged ? editPhone : latest.phone,
          newPhotos.filter((image) => !latest.mediaIds?.includes(image.id)),
          villageChanged ? editVillage : latest.village,
          locationChanged ? editLocation : latest.location ?? null,
          needsChanged ? editNeeds : latest.needs || '',
        )
        this.setData({ editError: '已载入最新资料，请核对后再保存。' })
      } else {
        this.setData({ editError: message(e) })
      }
    } finally {
      if (this.active) this.setData({ saving: false })
    }
  },
  openReference() {
    const id = this.data.order?.referenceId
    if (id) wx.navigateTo({ url: '/pages/detail/detail?id=' + encodeURIComponent(id) })
  },
  openWechat() {
    this.setData({ wechatSheet: true })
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
    if (this.active && fresh) await preview([fresh], 0, false, true, 'order')
  },
  async saveWechatQr() {
    const qr = this.data.settings.wechatQr
    if (!qr) return
    if (imageLinksNeedRefresh([qr.url])) await this.load()
    const fresh = this.data.settings.wechatQr
    if (this.active && fresh) await savePublicImage(fresh, 'order')
  },
  phone() {
    call(this.data.settings.phone)
  },
  async photo(e: WechatMiniprogram.BaseEvent) {
    const images = this.data.order?.images || []
    const selected = images[Number(e.currentTarget.dataset.index)]
    if (!selected) return
    if (imageLinksNeedRefresh(images.map((image) => image.url)) && !(await this.load())) return
    const fresh = this.data.order?.images || []
    const index = fresh.findIndex((image) => image.id === selected.id)
    if (this.active && index >= 0) await preview(fresh, index)
  },
})
