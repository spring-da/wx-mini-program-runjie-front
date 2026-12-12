// Runs the actual TypeScript page methods against an isolated development API.
const fs = require('fs')
const path = require('path')
const assert = require('assert/strict')
const ts = require('typescript')
require.extensions['.ts'] = (module, file) =>
  module._compile(
    ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    }).outputText,
    file,
  )
const storage = new Map()
let lastPage
let lastComponent
let exitWarning = false
let dropNextOrderResponse = false
global.Page = (options) => {
  lastPage = options
}
global.Component = (options) => { lastComponent = options }
global.wx = {
  getStorageSync: (key) => storage.get(key),
  setStorageSync: (key, v) => storage.set(key, v),
  removeStorageSync: (key) => storage.delete(key),
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  request: (options) => {
    const headers = { 'Content-Type': 'application/json', ...options.header }
    fetch(options.url, {
      method: options.method || 'GET',
      headers,
      ...(options.method && options.method !== 'GET' ? { body: JSON.stringify(options.data) } : {}),
    })
      .then(async (res) => {
        const data = await res.json()
        if (dropNextOrderResponse && options.method === 'POST' && options.url.endsWith('/orders') && res.ok) {
          dropNextOrderResponse = false
          options.fail({ errMsg: 'request:fail simulated response loss' })
        } else {
          options.success({ statusCode: res.status, data })
        }
      })
      .catch((e) => options.fail(e))
  },
  downloadFile: (options) => {
    fetch(options.url, { headers: options.header, redirect: 'error' })
      .then(async (res) => {
        const data = await res.arrayBuffer()
        options.success({
          statusCode: res.status,
          tempFilePath: res.ok && data.byteLength ? 'wxfile://smoke-photo' : '',
        })
      })
      .catch((e) => options.fail(e))
  },
  showToast: () => {},
  nextTick: (ready) => ready(),
  pageScrollTo: () => {},
  enableAlertBeforeUnload: () => { exitWarning = true },
  disableAlertBeforeUnload: ({ complete } = {}) => {
    exitWarning = false
    complete?.()
  },
  showModal: (o) => o.success({ confirm: true, content: '测试沟通结果' }),
  setNavigationBarTitle: () => {},
  navigateBack: () => {},
  switchTab: () => {},
  navigateTo: () => {},
  stopPullDownRefresh: () => {},
}
const { config } = require('../miniprogram/config.ts')
config.apiBase = process.env.SMOKE_API_BASE || 'http://127.0.0.1:18081/api'
config.developmentLogin = true
config.developmentIdentity = 'dev-customer'
const { adminApi, api } = require('../miniprogram/services/api.ts')
const event = (dataset = {}, detail = {}) => ({ currentTarget: { dataset }, detail })
function page(name) {
  const file = path.resolve(__dirname, `../miniprogram/pages/${name}/${name}.ts`)
  delete require.cache[file]
  require(file)
  return instantiate(lastPage)
}
function instantiate(definition) {
  const instance = { ...definition, ...definition.methods, data: structuredClone(definition.data) }
  instance.setData = (values, complete) => {
    for (const [key, value] of Object.entries(values)) {
      const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.')
      let current = instance.data
      while (parts.length > 1) {
        current = current[parts.shift()]
      }
      current[parts[0]] = value
    }
    complete?.()
  }
  return instance
}
function community(caseId) {
  const file = path.resolve(__dirname, '../miniprogram/components/case-community/case-community.ts')
  delete require.cache[file]
  require(file)
  const value = instantiate(lastComponent)
  value.data.caseId = caseId
  return value
}
;(async () => {
  const customer = await api('/me', 'GET', {}, true)
  assert.equal(customer.role, 'customer')
  const form = page('consult')
  form.onLoad()
  form.setData({
    form: {
      name: '流程测试客户',
      phone: '19999999999',
      village: '调试村',
      sofaType: '三人',
      needs: '测试需求',
      desiredDate: '',
    },
    accepted: true,
  })
  await form.submit()
  assert.equal(form.data.error, '')
  const orderID = form.data.successId
  assert.ok(orderID)
  const mine = page('mine')
  await mine.load()
  assert.ok(mine.data.orders.some((x) => x.id === orderID))
  const password = process.env.SMOKE_ADMIN_PASSWORD || '88888888'
  await assert.rejects(api('/admin/orders', 'GET', {}, true), /解锁/)
  const workspace = page('admin')
  workspace.onLoad({})
  await workspace.onShow()
  assert.equal(workspace.data.development, true)
  workspace.passwordInput({ detail: { value: password + '-wrong' } })
  await workspace.unlock()
  assert.equal(workspace.data.error, '密码不正确')
  workspace.passwordInput({ detail: { value: password } })
  await workspace.unlock()
  assert.equal(workspace.data.authorized, true, workspace.data.error)
  assert.equal(workspace.data.pendingCount, 1)
  assert.deepEqual(await api('/me', 'GET', {}, true), customer)
  const management = page('admin-order')
  management.onLoad({ id: orderID })
  await management.onShow()
  assert.equal(management.data.error, '')
  assert.equal(management.data.order.status, 'pending')
  const draftReply = '可以换套，方便的话先发一张沙发照片，或者直接电话聊聊。'
  management.replyInput(event({}, { value: draftReply }))
  const newerOrder = await adminApi('/admin/orders/' + orderID + '/action', 'POST', {
    action: 'note',
    version: management.data.order.version,
    note: '由另一端更新的自动化测试记录',
  })
  await management.sendReply()
  assert.equal(management.data.replyText, draftReply, 'A conflicting update keeps the unsent reply')
  assert.match(management.data.replyError, /已刷新记录/)
  assert.equal(management.data.order.version, newerOrder.version)
  assert.equal(management.data.order.replies.length, 0)
  await management.sendReply()
  assert.equal(management.data.order.replies.length, 1)
  assert.equal(management.data.replyText, '')
  const detail = page('order')
  detail.id = orderID
  await detail.load()
  assert.equal(detail.data.error, '')
  assert.equal(detail.data.order.replies.length, 1)
  assert.match(detail.data.order.replies[0].text, /可以换套/)
  await mine.load()
  assert.equal(mine.data.orders.find((x) => x.id === orderID).replyLabel, '已回复')
  await workspace.onShow()
  assert.equal(workspace.data.pendingCount, 0)

  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  )
  const body = new FormData()
  body.append('file', new Blob([png], { type: 'image/png' }), 'sample.png')
  wx.chooseMedia = ({ success }) => success({ tempFiles: [{ tempFilePath: 'sample.png', size: png.length }] })
  wx.showLoading = () => {}
  wx.hideLoading = () => {}
  wx.uploadFile = (options) => {
    fetch(options.url, { method: 'POST', headers: options.header, body })
      .then(async (res) => options.success({ statusCode: res.status, data: await res.text() }))
      .catch((error) => options.fail(error))
  }
  const caseEditor = page('editor')
  await caseEditor.onLoad({ kind: 'case' })
  caseEditor.input(event({ field: 'title' }, { value: '流程测试案例' }))
  await caseEditor.save(event({ action: 'publish' }))
  assert.match(caseEditor.data.error, /照片/)
  assert.equal(caseEditor.data.scrollTarget, 'editor-images')
  await caseEditor.photos(event({ cover: true }))
  await caseEditor.photos(event())
  await caseEditor.photos(event())
  await caseEditor.photos(event({ before: true }))
  const [firstPhoto, secondPhoto, thirdPhoto] = caseEditor.data.form.images
  caseEditor.setCover(event({ index: 1 }))
  caseEditor.movePhoto(event({ index: 2, step: -1 }))
  caseEditor.movePhoto(event({ index: 1, step: -1 }))
  const photoOrder = [secondPhoto.id, thirdPhoto.id, firstPhoto.id]
  const casePreview = page('detail')
  let showDraft
  casePreview.getOpenerEventChannel = () => ({ once: (name, callback) => { showDraft = callback } })
  const navigateTo = wx.navigateTo
  wx.navigateTo = ({ url, success }) => {
    assert.equal(url, '/pages/detail/detail?preview=1')
    casePreview.onLoad({ preview: '1' })
    success({ eventChannel: { emit: (name, item) => showDraft(structuredClone(item)) } })
  }
  caseEditor.previewCase()
  wx.navigateTo = navigateTo
  assert.equal(casePreview.data.draftPreview, true)
  assert.deepEqual(casePreview.data.item.images.map((item) => item.id), photoOrder)
  assert.equal(casePreview.data.item.beforeImages.length, 1)
  assert.equal(casePreview.onShareAppMessage().path, '/pages/index/index')
  caseEditor.input(event({ field: 'sort' }, { value: '1.5' }))
  await caseEditor.save(event({ action: 'publish' }))
  assert.equal(caseEditor.data.detailsOpen, true)
  assert.equal(caseEditor.data.scrollTarget, 'editor-sort')
  caseEditor.input(event({ field: 'sort' }, { value: '2' }))
  await caseEditor.save(event({ action: 'publish' }))
  assert.equal(caseEditor.data.error, '')
  const content = caseEditor.data.form
  assert.equal(content.published, true)
  assert.equal(content.sort, 2)
  assert.deepEqual(content.images.map((item) => item.id), photoOrder)
  const catalog = page('catalog')
  await catalog.load()
  const catalogLikes = () => catalog.data.items.find((x) => x.id === content.id)?.likeCount
  assert.equal(catalogLikes(), 0)
  const image = await fetch(content.images[0].url)
  assert.equal(image.status, 200)
  const discussion = community(content.id)
  await discussion.loadPage(0)
  assert.equal(discussion.data.ready, true, discussion.data.error)
  await discussion.react(event({ kind: 'like' }))
  await catalog.onShow()
  assert.equal(catalogLikes(), 1, 'Returning after a like refreshes the cached catalog')
  await discussion.react(event({ kind: 'favorite' }))
  assert.equal(discussion.data.activity.liked, true)
  assert.equal(discussion.data.activity.favorited, true)
  assert.equal(discussion.data.activity.likeCount, 1)
  const favoritesPage = page('favorites')
  await favoritesPage.onShow()
  assert.equal(favoritesPage.data.items[0].id, content.id)
  discussion.input(event({}, { value: '这款米色看起来很舒服' }))
  const requestBeforeComment = wx.request
  let loseCommentResponse = true
  let commentWrites = 0
  wx.request = (options) => {
    if (options.method === 'POST' && options.url.endsWith('/comments')) {
      commentWrites++
      const success = options.success
      options.success = (response) => {
        if (loseCommentResponse) { loseCommentResponse = false; options.fail({ errMsg: 'lost response' }) }
        else success(response)
      }
    }
    return requestBeforeComment(options)
  }
  try {
    await discussion.send()
    assert.ok(discussion.data.sendError)
    assert.equal(discussion.data.text, '这款米色看起来很舒服')
    const restoredDiscussion = community(content.id)
    await restoredDiscussion.loadPage(0)
    assert.equal(restoredDiscussion.data.text, discussion.data.text)
    await restoredDiscussion.send()
    assert.equal(restoredDiscussion.data.activity.commentCount, 1, 'Retry after a lost response cannot duplicate a comment')
    assert.equal(commentWrites, 2)
    assert.equal(restoredDiscussion.data.text, '')
    const firstComment = restoredDiscussion.data.comments[0]
    restoredDiscussion.reply(event({ id: firstComment.id }))
    restoredDiscussion.input(event({}, { value: '想了解一下布料手感' }))
    await restoredDiscussion.send()
    assert.equal(restoredDiscussion.data.activity.commentCount, 2)
    assert.equal(restoredDiscussion.data.comments.find((item) => item.parentId === firstComment.id).replyTo, firstComment.author)
    await restoredDiscussion.remove(event({ id: firstComment.id }))
    assert.equal(restoredDiscussion.data.activity.commentCount, 1)
    await restoredDiscussion.react(event({ kind: 'favorite' }))
    await favoritesPage.onShow()
    assert.equal(favoritesPage.data.items.length, 0)
    await restoredDiscussion.react(event({ kind: 'like' }))
    await catalog.onShow()
    assert.equal(catalogLikes(), 0, 'Returning after an unlike restores the zero badge')
  } finally { wx.request = requestBeforeComment }

  const fabricEditor = page('editor')
  await fabricEditor.onLoad({ kind: 'fabric' })
  fabricEditor.input(event({ field: 'title' }, { value: '流程测试布料' }))
  fabricEditor.input(event({ field: 'fabricCode' }, { value: 'RJ-SMOKE' }))
  await fabricEditor.save(event({ action: 'draft' }))
  assert.equal(fabricEditor.data.error, '')
  const fabricID = fabricEditor.data.form.id
  assert.ok(fabricID)
  assert.ok(!(await api('/content?kind=fabric')).some((item) => item.id === fabricID))
  const reopenedFabric = page('editor')
  await reopenedFabric.onLoad({ kind: 'fabric', id: fabricID })
  assert.equal(reopenedFabric.data.form.fabricCode, 'RJ-SMOKE')
  await reopenedFabric.photos(event())
  await reopenedFabric.save(event({ action: 'publish' }))
  assert.ok((await api('/content?kind=fabric')).some((item) => item.id === fabricID))
  const fabricHome = page('index')
  fabricHome.fitTagline = () => {}
  await fabricHome.load()
  assert.equal((await fetch(fabricHome.data.fabricCover)).status, 200)
  const publishedFabric = page('editor')
  await publishedFabric.onLoad({ kind: 'fabric', id: fabricID })
  await publishedFabric.save(event({ action: 'unpublish' }))
  assert.ok(!(await api('/content?kind=fabric')).some((item) => item.id === fabricID))

  const carousel = page('carousel')
  await carousel.load()
  const slideEvent = (index, step) => ({ currentTarget: { dataset: { index, step } } })
  const casePosition = carousel.data.cases.findIndex((item) => item.id === content.id)
  carousel.add()
  const firstSlideKey = carousel.data.slides[0].key
  await carousel.save()
  assert.match(carousel.data.error, /上传图片或选择案例/)
  assert.equal(carousel.data.scrollTarget, 'slide-' + firstSlideKey)
  carousel.selectCase({ ...slideEvent(0), detail: { value: String(casePosition) } })
  let carouselPhoto = ''
  wx.previewImage = ({ current }) => { carouselPhoto = current }
  await carousel.previewPhoto(slideEvent(0))
  assert.equal(carouselPhoto, 'wxfile://smoke-photo', 'The linked case cover opens a full-frame preview')
  carousel.add()
  const customSlideKey = carousel.data.slides[1].key
  carousel.toggleSlide(slideEvent(1))
  assert.equal(carousel.data.activeKey, 0)
  carousel.toggleSlide(slideEvent(1))
  await carousel.photo(slideEvent(1))
  assert.equal(carousel.data.shortPreview, false)
  carousel.setPreviewShape(event({ shape: 'short' }))
  assert.equal(carousel.data.shortPreview, true)
  await carousel.previewPhoto(slideEvent(1))
  const localCarouselPhoto = carousel.data.slides[1].upload.localPath
  assert.ok(localCarouselPhoto)
  assert.equal(carouselPhoto, localCarouselPhoto, 'The unsaved upload opens its local photo')
  carousel.titleInput({ ...slideEvent(1), detail: { value: '首页联调展示' } })
  carousel.move(slideEvent(1, -1))
  assert.equal(carousel.data.activeKey, customSlideKey, 'Editing follows the slide when it moves')
  assert.equal(carousel.data.dirty, true)
  assert.equal(exitWarning, true)
  let carouselBacks = 0
  wx.navigateBack = () => { carouselBacks++ }
  await carousel.save()
  assert.equal(carousel.data.error, '')
  assert.equal(carousel.data.dirty, false)
  assert.equal(exitWarning, false)
  const savedSlides = structuredClone(carousel.data.slides)
  carousel.setPreviewShape(event({ shape: 'regular' }))
  assert.equal(carousel.data.shortPreview, false)
  assert.equal(carousel.data.dirty, false, 'Changing crop preview does not mark saved slides dirty')
  assert.deepEqual(carousel.data.slides, savedSlides)
  assert.equal(carouselBacks, 0, 'Saving keeps the carousel editor open')
  const home = page('index')
  home.fitTagline = () => {}
  await home.load()
  assert.equal(home.data.heroSlides[0].alt, '首页联调展示')
  assert.equal(home.data.heroSlides[1].caseId, content.id)
  assert.equal((await fetch(home.data.heroSlides[0].src)).status, 200)
  const destinations = []
  wx.navigateTo = ({ url }) => destinations.push(url)
  home.heroChanged({ detail: { current: 1 } })
  await home.openFeatured()
  assert.deepEqual(destinations, ['/pages/detail/detail?id=' + content.id])
  const confirmModal = wx.showModal
  wx.showModal = (options) => options.success({ confirm: false })
  await carousel.resetSlides()
  assert.equal(carousel.data.slides.length, 2)
  assert.equal(carousel.data.dirty, false)
  wx.showModal = confirmModal
  await carousel.resetSlides()
  assert.equal(carousel.data.slides.length, 0)
  await carousel.save()
  await home.onShow()
  assert.equal(home.data.heroSlides.length, 1)
  assert.equal(home.data.heroSlides[0].id, content.id)

  const removableCase = await adminApi('/admin/content/new', 'PUT', { title: '待删除草稿', kind: 'case' })
  const deleteEditor = page('editor')
  await deleteEditor.onLoad({ id: removableCase.id })
  wx.showModal = (options) => options.success({ confirm: false })
  await deleteEditor.deleteCase()
  assert.equal((await adminApi('/admin/content/' + removableCase.id)).id, removableCase.id)
  wx.showModal = confirmModal
  await deleteEditor.deleteCase()
  assert.equal(deleteEditor.data.error, '')
  await assert.rejects(adminApi('/admin/content/' + removableCase.id), (error) => error.status === 404)

  const shop = page('settings')
  await shop.onLoad()
  const previousSettings = await api('/settings')
  shop.selectSection(event({ section: 'home' }))
  shop.input(event({ field: 'tagline' }, { value: '换新测试宣传语' }))
  shop.selectSection(event({ section: 'contact' }))
  shop.input(event({ field: 'phone' }, { value: '电话填写错误' }))
  shop.selectSection(event({ section: 'about' }))
  await shop.save()
  assert.equal(shop.data.section, 'contact')
  assert.equal(shop.data.errorField, 'phone')
  assert.equal((await api('/settings')).tagline, previousSettings.tagline)
  shop.input(event({ field: 'phone' }, { value: '18888888888' }))
  shop.input(event({ field: 'measurementService' }, { value: '可以预约上门量尺寸' }))
  shop.input(event({ field: 'replyWindow' }, { value: '当天傍晚回复' }))
  shop.input(event({ field: 'bookingNotice' }, { value: '这几天回复可能晚些，急事请打电话。' }))
  shop.state(event({ id: 'busy' }))
  shop.selectSection(event({ section: 'about' }))
  shop.input(event({ field: 'introduction' }, { value: '本地联调店铺介绍' }))
  await shop.save()
  assert.equal(shop.data.error, '')
  assert.deepEqual(await api('/settings'), {
    ...previousSettings,
    tagline: '换新测试宣传语',
    phone: '18888888888',
    measurementService: '可以预约上门量尺寸',
    replyWindow: '当天傍晚回复',
    introduction: '本地联调店铺介绍',
    bookingStatus: 'busy',
    bookingNotice: '这几天回复可能晚些，急事请打电话。',
  })
  await home.onShow()
  assert.equal(home.data.settings.tagline, '换新测试宣传语')

  await workspace.lock()
  assert.equal(workspace.data.authorized, false)
  await assert.rejects(adminApi('/admin/orders'), /解锁/)

  const publicDetail = page('detail')
  publicDetail.onLoad({ id: content.id })
  await publicDetail.load()
  assert.equal(publicDetail.data.item.id, content.id)
  assert.equal(publicDetail.data.photoIndex, 0)
  publicDetail.galleryChange(event({}, { current: 1 }))
  assert.equal(publicDetail.data.photoIndex, 1)
  const download = wx.downloadFile
  const requestedPhotos = []
  let zoomedPhoto
  wx.previewImage = (options) => { zoomedPhoto = options }
  wx.downloadFile = (options) => {
    requestedPhotos.push(options.url)
    if (requestedPhotos.length === 1) options.fail()
    else download(options)
  }
  try {
    await publicDetail.photo(event({ index: 1 }))
    assert.equal(zoomedPhoto, undefined, 'A failed download must not open a blank viewer')
    assert.equal(requestedPhotos.length, 1)
    await publicDetail.photo(event({ index: 1 }))
    assert.equal(zoomedPhoto.current, 'wxfile://smoke-photo')
    assert.equal(zoomedPhoto.showmenu, true)
    assert.equal(publicDetail.data.photoIndex, 1)
    publicDetail.showComparison(event({ group: 'before' }))
    assert.equal(publicDetail.data.photoIndex, 0)
    await publicDetail.photo(event({ index: 0, before: true }))
    assert.ok(requestedPhotos.at(-1).includes(content.beforeImages[0].id))
    const draftDetail = page('detail')
    draftDetail.setData({ draftPreview: true, item: { ...content, images: [{ id: 'local', localPath: 'wxfile://draft.jpg' }] } })
    await draftDetail.photo(event({ index: 0 }))
    assert.equal(zoomedPhoto.current, 'wxfile://draft.jpg')
    assert.equal(zoomedPhoto.showmenu, false)
  } finally {
    wx.downloadFile = download
  }
  const detailShare = publicDetail.onShareAppMessage()
  assert.equal(detailShare.path, '/pages/detail/detail?id=' + content.id)
  wx.switchTab = ({ url }) => destinations.push(url)
  publicDetail.consult()
  assert.equal(destinations.at(-1), '/pages/consult/consult')

  const draft = page('consult')
  draft.onLoad()
  await draft.onShow()
  assert.deepEqual(draft.data.reference, { id: content.id, title: content.title })
  assert.equal(draft.data.bookingNotice, '这几天回复可能晚些，急事请打电话。')
  draft.input(event({ field: 'name' }, { value: '带照片流程测试客户' }))
  draft.input(event({ field: 'phone' }, { value: '+86 138-0013-8000' }))
  wx.chooseLocation = () => assert.fail('The map must not open before the user consents')
  await draft.chooseLocation()
  assert.equal(draft.data.privacyAction, 'location')
  draft.closePrivacy()
  await draft.photos()
  assert.equal(draft.data.privacyAction, 'upload')
  assert.equal(draft.data.images.length, 0)
  await draft.agreePrivacy()
  assert.equal(draft.data.images.length, 1, draft.data.error)
  const location = { name: '测试村口', address: '测试路 1 号', latitude: 36.19, longitude: 118.17 }
  wx.chooseLocation = (options) => options.success({ ...location, latitude: String(location.latitude), longitude: String(location.longitude) })
  await draft.chooseLocation()
  assert.deepEqual(draft.data.form.location, location)
  wx.chooseLocation = (options) => options.fail({ errMsg: 'chooseLocation:fail cancel' })
  await draft.chooseLocation()
  assert.equal(draft.data.locationError, '')
  assert.deepEqual(draft.data.form.location, location)
  wx.chooseLocation = (options) => options.fail({ errMsg: 'chooseLocation:fail auth deny' })
  await draft.chooseLocation()
  assert.match(draft.data.locationError, /手填村镇/)
  assert.deepEqual(draft.data.form.location, location)
  const privatePhoto = draft.data.images[0]
  const restored = page('consult')
  restored.onLoad()
  assert.equal(restored.data.accepted, false)
  assert.equal(restored.data.form.name, '带照片流程测试客户')
  assert.deepEqual(restored.data.form.location, location)
  await restored.loadDraftPhotos()
  assert.equal(restored.data.images[0].id, privatePhoto.id)
  assert.equal(restored.data.images[0].previewPath, 'wxfile://smoke-photo')
  assert.equal((await fetch(restored.data.images[0].url)).status, 401)
  await restored.submit()
  assert.equal(restored.data.privacyAction, 'submit')
  dropNextOrderResponse = true
  await restored.agreePrivacy()
  assert.equal(restored.data.retryPending, true)
  assert.match(restored.data.error, /网络/)
  const ownRecords = await api('/orders', 'GET', {}, true)
  const previouslyReceived = ownRecords.find((record) => record.referenceId === content.id)
  assert.ok(previouslyReceived, 'The server received the order before losing the response')
  assert.equal(previouslyReceived.location, undefined)
  await restored.submit()
  assert.equal(restored.data.successId, previouslyReceived.id)
  const afterRetry = await api('/orders', 'GET', {}, true)
  assert.equal(afterRetry.length, ownRecords.length, 'Retrying the same submission creates no duplicate')
  const customerDetail = page('order')
  customerDetail.onLoad({ id: previouslyReceived.id })
  await customerDetail.onShow()
  const refreshing = customerDetail.refreshOrder()
  assert.equal(customerDetail.data.refreshing, true)
  await refreshing
  assert.equal(customerDetail.data.refreshing, false)
  assert.equal(customerDetail.data.order.images[0].id, privatePhoto.id)
  assert.equal(customerDetail.data.order.images[0].previewPath, 'wxfile://smoke-photo')
  assert.equal(customerDetail.data.order.referenceTitle, content.title)
  assert.equal(customerDetail.data.order.phone, '13800138000')
  assert.deepEqual(customerDetail.data.order.location, location)
  workspace.passwordInput({ detail: { value: password } })
  await workspace.unlock()
  const supplementAdmin = page('admin-order')
  supplementAdmin.onLoad({ id: previouslyReceived.id })
  await supplementAdmin.onShow()
  let openedMap
  wx.openLocation = (options) => { openedMap = options }
  supplementAdmin.viewLocation()
  assert.equal(openedMap.latitude, location.latitude)
  assert.equal(openedMap.longitude, location.longitude)
  customerDetail.openEdit()
  assert.equal(customerDetail.data.scrollTarget, 'supplement-inquiry')
  const replacement = { ...location, name: '改选地点', latitude: 36.2 }
  wx.chooseLocation = (options) => {
    assert.equal(options.latitude, location.latitude)
    assert.equal(options.longitude, location.longitude)
    options.success(replacement)
  }
  await customerDetail.chooseLocation()
  customerDetail.editPhoneInput({ detail: { value: '1555555' } })
  await customerDetail.saveEdit()
  assert.match(customerDetail.data.editError, /11 位中国大陆手机号/)
  customerDetail.editPhoneInput({ detail: { value: '+86 139 1234 5678' } })
  await customerDetail.addPhotos()
  assert.equal(customerDetail.data.newPhotos.length, 1)
  await supplementAdmin.setFollowUp(event({ status: 'waiting_customer' }))
  assert.equal(supplementAdmin.data.order.followUp, 'waiting_customer')
  await customerDetail.saveEdit()
  assert.match(customerDetail.data.editError, /已载入最新资料/)
  assert.equal(customerDetail.data.editPhone, '+86 139 1234 5678')
  assert.deepEqual(customerDetail.data.editLocation, replacement)
  assert.equal(customerDetail.data.newPhotos.length, 1)
  await customerDetail.saveEdit()
  assert.equal(customerDetail.data.editing, false)
  assert.equal(customerDetail.data.scrollTarget, '')
  assert.equal(customerDetail.data.order.id, previouslyReceived.id)
  assert.equal(customerDetail.data.order.images.length, 2)
  assert.equal(customerDetail.data.order.phone, '13912345678')
  assert.equal(customerDetail.data.order.followUp, undefined)
  await supplementAdmin.onShow()
  assert.equal(supplementAdmin.data.order.followUp, 'customer_updated')
  assert.equal(supplementAdmin.data.order.images.length, 2)
  assert.deepEqual(supplementAdmin.data.order.location, replacement)
  customerDetail.openEdit()
  customerDetail.clearLocation()
  await customerDetail.saveEdit()
  assert.match(customerDetail.data.editError, /村镇/)
  customerDetail.editVillageInput({ detail: { value: '手填测试村' } })
  await customerDetail.saveEdit()
  assert.equal(customerDetail.data.order.village, '手填测试村')
  assert.equal(customerDetail.data.order.location, undefined)

  config.developmentIdentity = 'dev-other'
  const drafts = await api('/media/consultation-draft?ids=' + privatePhoto.id, 'GET', {}, true)
  assert.deepEqual(drafts, [])
  assert.equal((await api('/orders', 'GET', {}, true)).length, 0)
  await assert.rejects(api('/orders/' + orderID, 'GET', {}, true), /记录不存在/)
  await assert.rejects(api('/orders/' + previouslyReceived.id, 'GET', {}, true), /记录不存在/)
  await assert.rejects(api('/admin/content?kind=case', 'GET', {}, true), /解锁/)
  console.log(
    'PASS: Workbench access, follow-up, settings, public content and carousel, reply conflicts, consultation supplements, safe retries, and customer isolation against the HTTP API.',
  )
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
