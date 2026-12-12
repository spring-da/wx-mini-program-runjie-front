// Run actual tab lifecycles with controlled requests; no live backend is used.
const fs = require('fs')
const path = require('path')
const assert = require('assert/strict')
const ts = require('typescript')
const { listFixture, needsFollowUp } = require('./list-fixture.cjs')
require.extensions['.ts'] = (module, file) =>
  module._compile(
    ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    }).outputText,
    file,
  )
let definition
global.Page = (value) => {
  definition = value
}
const storage = new Map(),
  requests = [],
  toasts = []
let stoppedRefreshes = 0
let envVersion = 'develop'
let platform = 'devtools'
global.wx = {
  getStorageSync: (key) => storage.get(key),
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: (key) => storage.delete(key),
  getAccountInfoSync: () => ({ miniProgram: { envVersion } }),
  getDeviceInfo: () => ({ platform }),
  getWindowInfo: () => ({ statusBarHeight: 47, windowWidth: 375, windowHeight: 671 }),
  getSystemInfoSync: () => ({ platform: 'devtools' }),
  getMenuButtonBoundingClientRect: () => ({ top: 53, height: 32 }),
  request: (options) => {
    requests.push(options)
  },
  stopPullDownRefresh: () => {
    stoppedRefreshes++
  },
  showToast: (options) => {
    toasts.push(options.title)
  },
  pageScrollTo: () => {},
  setNavigationBarTitle: () => {},
  navigateBack: () => {},
}
const { config, resolveApiConfig } = require('../miniprogram/config.ts')
const production = { apiBase: 'https://springda.top:18443/api', developmentLogin: false }
const local = { apiBase: 'http://127.0.0.1:18081/api', developmentLogin: true }
assert.deepEqual(resolveApiConfig(false), production)
assert.deepEqual(resolveApiConfig(true), local)
for (const phonePlatform of ['ios', 'android']) {
  platform = phonePlatform
  assert.deepEqual(resolveApiConfig(true), production)
}
platform = 'devtools'
for (const publishedVersion of ['trial', 'release']) {
  envVersion = publishedVersion
  assert.deepEqual(resolveApiConfig(true), production)
}
envVersion = 'develop'
const getDeviceInfo = wx.getDeviceInfo
delete wx.getDeviceInfo
assert.deepEqual(resolveApiConfig(true), local)
wx.getDeviceInfo = () => { throw new Error('Device platform unavailable') }
assert.deepEqual(resolveApiConfig(true), production)
wx.getDeviceInfo = getDeviceInfo
Object.assign(config, resolveApiConfig(true))
const { api, chooseUploads, listRecords } = require('../miniprogram/services/api.ts')
const { defaultSettings } = require('../miniprogram/services/models.ts')
const { dataVersion, markUpdated } = require('../miniprogram/services/updates.ts')
storage.set('rj_session', {
  token: 'tab-cache-test-session',
  user: { id: 'test-user', role: 'customer' },
  expiresAt: new Date(Date.now() + 3600000).toISOString(),
  context: config.apiBase + '|dev:' + config.developmentIdentity,
})
function page(name) {
  const file = path.resolve('miniprogram/pages', name, name + '.ts')
  delete require.cache[file]
  require(file)
  const value = { ...definition, data: structuredClone(definition.data) }
  value.setData = (patch, callback) => {
    for (const [key, next] of Object.entries(patch)) {
      const parts = key.split('.')
      let target = value.data
      while (parts.length > 1) target = target[parts.shift()]
      target[parts[0]] = next
    }
    callback?.()
  }
  return value
}
const order = (id, status = 'pending') => ({
  id,
  userId: 'test-user',
  status,
  version: 1,
  name: '联调测试',
  phone: '19999999999',
  village: '测试村',
  sofaType: '转角',
  createdAt: '2026-11-18T12:00:00Z',
  quotes: [],
  events: [],
  images: [],
})
const fixtureCase = {
  id: 'case-1',
  title: '米色转角',
  kind: 'case',
  style: '简约素色',
  category: '转角',
  published: true,
  images: [{ url: 'case-cover.jpg' }],
}
let settings = { ...defaultSettings, phone: '19999999999' }
let orders = [order('pending'), order('done', 'completed')]
const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}
async function finish(promise, overrides = {}, failRoute = '') {
  await flush()
  const values = {
    '/settings': settings,
    '/admin/session': { unlocked: true },
    '/admin/overview': {
      pendingOrders: 2,
      publishedCases: 1,
      draftCases: 0,
      publishedFabrics: 0,
      recentVisitorComments: 0,
      totalLikes: 0,
      totalFavorites: 0,
      topCases: [],
    },
    '/home-carousel': [],
    '/me': { id: 'test-user', role: 'customer' },
    '/admin/orders': orders,
    '/orders': orders,
    '/content?kind=case&view=cover': [fixtureCase],
    '/content?kind=case&view=cover&limit=4': [fixtureCase],
    '/content?kind=fabric&view=cover': [],
    '/content?kind=fabric&view=cover&limit=1': [],
    ...overrides,
  }
  for (const request of requests.filter((x) => !x.answered)) {
    request.answered = true
    const url = new URL(request.url.slice(config.apiBase.length), 'https://test.invalid')
    const params = new URLSearchParams(url.search)
    const paged = params.get('paged') === '1'
    const countOnly = params.get('view') === 'pending-count'
    if (paged) for (const key of ['paged', 'limit', 'offset', 'q', 'category', 'style', 'publication', 'facets', 'followUp'])
      url.searchParams.delete(key)
    if (['summary', 'pending-count'].includes(url.searchParams.get('view'))) url.searchParams.delete('view')
    const route = url.pathname + url.search
    if (route === failRoute) request.fail()
    else {
      assert.ok(route in values, 'Unexpected request: ' + route)
      const value = values[route]
      request.success({
        statusCode: 200,
        data: countOnly ? { pendingCount: value.filter(needsFollowUp).length } : paged ? listFixture(value, params) : value,
      })
    }
  }
  await promise
}
;(async () => {
  const pagePaths = []
  const paged = await listRecords('/orders?view=summary', async (route) => {
    pagePaths.push(route)
    return pagePaths.length === 1 ? Array.from({ length: 30 }, (_, i) => order('page-' + i))
      : [order('page-29'), order('page-30')]
  })
  assert.deepEqual(pagePaths, ['/orders?view=summary', '/orders?view=summary&offset=30'])
  assert.equal(paged.length, 31, 'Records moved between pages should only appear once')
  const tabs = Object.fromEntries(
    ['index', 'catalog', 'consult', 'mine'].map((name) => [name, page(name)]),
  )
  const { index: home, catalog, consult, mine } = tabs
  let measurements = 0
  home.fitTagline = () => {
    measurements++
  }
  home.onLoad()
  home.setData({ taglineFontSize: 24 })
  consult.onLoad()
  for (const [name, tab] of Object.entries(tabs)) {
    const json = JSON.parse(fs.readFileSync(`miniprogram/pages/${name}/${name}.json`, 'utf8'))
    assert.equal(json.enablePullDownRefresh, true, name + ' enables native pull refresh')
    assert.notEqual(json.disableScroll, true, name + ' must not disable native pull refresh')
    const loading = tab.onShow(),
      joined = tab.onShow()
    await finish(Promise.all([loading, joined]))
  }
  assert.equal(requests.length, 9, 'Each tab loads once, with concurrent onShow calls deduplicated')
  assert.equal(requests.filter((request) => request.url.includes('kind=fabric')).length, 1)
  assert.equal(home.data.fabricCover, '', 'Home falls back to an illustration when no fabric is published')
  const homeCases = home.data.cases,
    homeCover = home.data.caseCover
  const mineOrders = mine.data.orders
  consult.setData({
    'form.name': '测试称呼',
    'form.phone': '19999999999',
    'form.village': '测试村',
    images: [{ id: 'photo-1' }],
    accepted: true,
  })
  const draft = consult.data.form,
    photos = consult.data.images
  home.about()
  catalog.openFilter()
  consult.setData({ privacySheet: true, privacyAction: 'upload' })
  mine.service()
  for (let round = 0; round < 3; round++) {
    for (const tab of Object.values(tabs)) {
      tab.onHide()
      await tab.onShow()
    }
  }
  assert.equal(requests.length, 9, 'Repeated switching among four tabs performs no extra requests')
  assert.equal(home.data.sheetVisible, false)
  assert.equal(catalog.data.sheet, '')
  assert.equal(consult.data.privacySheet, false)
  assert.equal(consult.data.privacyAction, '')
  assert.equal(mine.data.serviceSheet, false)
  assert.equal(home.data.cases, homeCases)
  assert.equal(home.data.caseCover, homeCover)
  assert.equal(home.data.heroIndex, 0)
  assert.equal(home.data.heroSlides[0].caseId, fixtureCase.id)
  assert.equal(home.data.taglineFontSize, 24)
  assert.equal(measurements, 0, 'Returning does not reset or remeasure the unchanged slogan')
  assert.equal(mine.data.orders, mineOrders)
  assert.equal('activeCount' in mine.data, false)
  assert.equal(mine.onShareAppMessage().path, '/pages/index/index')
  assert.equal(consult.data.form, draft)
  assert.equal(consult.data.images, photos)
  assert.equal(consult.data.accepted, true)
  storage.set('rj_reference', { id: 'new-reference', title: '参考案例' })
  await consult.onShow()
  assert.equal(
    consult.data.reference.id,
    'new-reference',
    'New reference is consumed even with cached settings',
  )
  assert.equal(requests.length, 9)

  // Pull refresh retains the visible home and refreshes dependent tabs without loading placeholders.
  const refreshHome = home.onPullDownRefresh()
  assert.equal(home.data.loading, false)
  assert.equal(home.data.cases, homeCases)
  await finish(refreshHome)
  assert.equal(stoppedRefreshes, 1)
  for (const tab of [catalog, consult, mine]) {
    const updating = tab.onShow()
    assert.notEqual(tab.data.loading, true, 'A dependent tab refresh keeps its existing view')
    await finish(updating)
  }
  const countAfterRefresh = requests.length
  for (const tab of Object.values(tabs)) await tab.onShow()
  assert.equal(requests.length, countAfterRefresh)
  const refreshDraft = consult.onPullDownRefresh()
  await finish(refreshDraft)
  assert.equal(consult.data.form, draft)
  assert.equal(consult.data.images, photos)
  assert.equal(consult.data.accepted, true)
  assert.equal(stoppedRefreshes, 2)

  // A new consultation invalidates the cached order list only after successful submission.
  const created = order('created')
  const revisionBeforeSubmit = dataVersion('orders')
  await finish(consult.submit(), { '/orders': created })
  assert.notEqual(dataVersion('orders'), revisionBeforeSubmit)
  assert.equal(consult.data.successId, created.id)
  orders = [...orders, created]
  const reloadMine = mine.onShow()
  assert.equal(mine.data.loading, false)
  await finish(reloadMine)
  assert.equal(mine.data.orders.length, 3)
  assert.equal(mine.data.orders.find((x) => x.id === created.id).replyLabel, '待回复')
  consult.onHide()
  await consult.onShow()
  assert.equal(consult.data.successId, created.id, 'Tab switching preserves the submitted result')

  // Replies, shop settings and content edits invalidate their related tabs.
  const workspace = page('admin')
  const navigations = []
  const workbenchEvent = (dataset, detail = {}) => ({ currentTarget: { dataset }, detail })
  wx.navigateTo = ({ url }) => navigations.push(url)
  for (let i = 0; i < 5; i++) mine.adminTrigger()
  assert.deepEqual(navigations, [])
  mine.adminTrigger()
  assert.deepEqual(navigations, ['/pages/admin/admin'])
  config.developmentLogin = false
  mine.openWorkbench()
  assert.equal(navigations.length, 1)
  mine.setData({ user: { id: 'test-user', role: 'admin' } })
  mine.openWorkbench()
  assert.equal(navigations.length, 2)
  mine.setData({ user: { id: 'test-user', role: 'customer' } })
  config.developmentLogin = true
  workspace.onLoad({})
  await workspace.onShow()
  assert.equal(workspace.data.authorized, false)
  workspace.focusPassword()
  assert.equal(workspace.data.passwordFocused, true)
  workspace.blurPassword()
  assert.equal(workspace.data.passwordFocused, false)
  workspace.focusPassword()
  workspace.passwordInput({ detail: { value: 'test-password' } })
  const unlocking = workspace.unlock()
  workspace.focusPassword()
  assert.equal(workspace.data.passwordFocused, false, 'Submitting clears focus and prevents refocusing')
  await finish(Promise.resolve(), {
    '/admin/session': { token: 'workbench-grant', expiresAt: new Date(Date.now() + 3600000).toISOString() },
  })
  const workspaceOrders = [
    { ...orders[0], name: '李女士' },
    { ...orders[1], name: '张女士', replies: [{ id: 'reply-existing', text: '已回复', createdAt: new Date().toISOString() }] },
    created,
  ]
  const workspaceResponses = { '/admin/orders': workspaceOrders }
  await finish(unlocking, workspaceResponses)
  assert.equal(workspace.data.authorized, true)
  assert.equal(workspace.data.password, '')
  assert.equal(workspace.data.pendingCount, 2)
  assert.equal(requests.at(-1).header['X-Admin-Token'], 'workbench-grant')
  await finish(workspace.load(), {}, '/admin/orders')
  assert.equal(workspace.data.authorized, true, 'A transient network error keeps the workbench open')
  assert.ok(workspace.data.error)
  await finish(workspace.load(), workspaceResponses)
  assert.equal(workspace.data.error, '')
  for (const section of ['case', 'fabric', 'orders']) {
    workspace.openSection(workbenchEvent({ section }))
    assert.equal(navigations.at(-1), '/pages/admin/admin?section=' + section)
  }
  workspace.openSection(workbenchEvent({ section: 'orders', filter: 'follow-up' }))
  assert.equal(navigations.at(-1), '/pages/admin/admin?section=orders&filter=follow-up')
  const followUp = page('admin')
  followUp.onLoad({ section: 'orders', filter: 'follow-up' })
  await finish(followUp.onShow(), { '/admin/orders': [
    workspaceOrders[0],
    { ...workspaceOrders[1], followUp: 'customer_updated' },
    { ...created, followUp: 'contacted' },
  ] })
  assert.deepEqual(followUp.data.filteredOrders.map(({ id }) => id), ['pending', 'done'])
  workspace.carousel()
  assert.equal(navigations.at(-1), '/pages/carousel/carousel')
  workspace.settings()
  assert.equal(navigations.at(-1), '/pages/settings/settings')

  const caseList = page('admin')
  caseList.onLoad({ section: 'case' })
  const draftCase = { ...fixtureCase, id: 'draft-case', title: '雾蓝直排', published: false }
  const caseResponses = { '/admin/content?kind=case': [fixtureCase, draftCase] }
  await finish(caseList.onShow(), caseResponses)
  assert.deepEqual(caseList.data.filteredContents.map((item) => item.id), ['case-1', 'draft-case'])
  await finish(caseList.contentStatus(workbenchEvent({ status: 'unpublished' })), caseResponses)
  assert.deepEqual(caseList.data.filteredContents.map((item) => item.id), ['draft-case'])
  caseList.contentSearch(workbenchEvent({}, { value: '米色' }))
  await finish(caseList.load(), caseResponses)
  assert.equal(caseList.data.filteredContents.length, 0)
  await finish(caseList.clearContentFilter(), caseResponses)
  assert.equal(caseList.data.filteredContents.length, 2)
  caseList.edit(workbenchEvent({ id: fixtureCase.id }))
  assert.equal(navigations.at(-1), '/pages/editor/editor?id=case-1&kind=case')

  const fabricList = page('admin')
  fabricList.onLoad({ section: 'fabric' })
  const fabric = { ...fixtureCase, id: 'fabric-1', kind: 'fabric', title: '灯芯绒', fabricCode: 'RJ-208' }
  const fabricResponses = { '/admin/content?kind=fabric': [fabric] }
  await finish(fabricList.onShow(), fabricResponses)
  fabricList.contentSearch(workbenchEvent({}, { value: 'rj-208' }))
  await finish(fabricList.load(), fabricResponses)
  assert.deepEqual(fabricList.data.filteredContents.map((item) => item.id), ['fabric-1'])
  fabricList.create()
  assert.equal(navigations.at(-1), '/pages/editor/editor?kind=fabric')

  const inbox = page('admin')
  inbox.onLoad({ section: 'orders' })
  await finish(inbox.onShow(), workspaceResponses)
  await finish(inbox.status(workbenchEvent({ status: 'replied' })), workspaceResponses)
  assert.deepEqual(inbox.data.filteredOrders.map((item) => item.id), ['done'])
  inbox.search(workbenchEvent({}, { value: '李女士' }))
  await finish(inbox.load(), workspaceResponses)
  assert.equal(inbox.data.filteredOrders.length, 0)
  await finish(inbox.clearOrderFilter(), workspaceResponses)
  assert.equal(inbox.data.filteredOrders.length, 3)
  inbox.order(workbenchEvent({ id: 'pending' }))
  assert.equal(navigations.at(-1), '/pages/admin-order/admin-order?id=pending')

  const manyCases = Array.from({ length: 125 }, (_, index) => ({
    ...fixtureCase, id: 'many-case-' + index, title: '案例 ' + index, style: index === 124 ? '复古绒面' : fixtureCase.style,
  }))
  const manyOrders = Array.from({ length: 125 }, (_, index) => ({ ...order('many-order-' + index), name: '顾客 ' + index }))
  const many = {
    '/content?kind=case&view=cover': manyCases, '/orders': manyOrders, '/admin/orders': manyOrders,
  }
  const longCatalog = page('catalog')
  const longMine = page('mine')
  await finish(longCatalog.onShow(), many)
  await finish(longMine.onShow(), many)
  assert.equal(longCatalog.data.items.length, 12)
  assert.equal(longMine.data.orders.length, 12)
  await finish(longCatalog.onReachBottom(), many, '/content?kind=case&view=cover')
  assert.equal(longCatalog.data.items.length, 12)
  assert.ok(longCatalog.data.moreError)
  const afterFailure = requests.length
  await longCatalog.onReachBottom()
  assert.equal(requests.length, afterFailure, 'A failed request waits for an explicit retry')
  const append = longCatalog.loadMore()
  longCatalog.onReachBottom()
  assert.equal(requests.length, afterFailure + 1, 'Repeated bottom events share one page request')
  await finish(append, many)
  await finish(longCatalog.onReachBottom(), many)
  await finish(longCatalog.onReachBottom(), many)
  assert.equal(longCatalog.data.items.length, 48)
  assert.equal(longCatalog.data.groupStart, 0)
  const atGroupEnd = requests.length
  await longCatalog.onReachBottom()
  assert.equal(requests.length, atGroupEnd, 'A section never silently grows past 48 cards')
  await finish(longCatalog.loadMore(), many)
  assert.equal(longCatalog.data.items[0].id, 'many-case-48')
  await finish(longCatalog.previousGroup(), many)
  assert.equal(longCatalog.data.items[0].id, 'many-case-0')
  longCatalog.search(workbenchEvent({}, { value: '复古绒面' }))
  await finish(longCatalog.load(), many)
  assert.deepEqual(longCatalog.data.items.map((item) => item.id), ['many-case-124'])
  assert.equal(longCatalog.data.hasMore, false)
  assert.ok(longCatalog.data.styles.includes('复古绒面'))
  await finish(longCatalog.clearResults(), many)
  const staleAppend = longCatalog.onReachBottom()
  longCatalog.search(workbenchEvent({}, { value: '复古绒面' }))
  await finish(Promise.all([staleAppend, longCatalog.load()]), many)
  assert.deepEqual(longCatalog.data.items.map((item) => item.id), ['many-case-124'], 'Late append cannot overwrite a new search')
  await finish(longMine.reachListEnd(), many)
  assert.equal(longMine.data.orders.length, 24)
  const longInbox = page('admin')
  longInbox.onLoad({ section: 'orders' })
  await finish(longInbox.onShow(), many)
  assert.equal(longInbox.data.filteredOrders.length, 20)
  await finish(longInbox.nextPage(), many)
  assert.equal(longInbox.data.filteredOrders[0].id, 'many-order-20')
  longInbox.search(workbenchEvent({}, { value: '顾客 124' }))
  await finish(longInbox.load(), many)
  assert.deepEqual(longInbox.data.filteredOrders.map((item) => item.id), ['many-order-124'])
  assert.equal(longInbox.data.pageNumber, 1)

  const admin = page('admin-order')
  admin.id = created.id
  admin.setOrder(created)
  admin.setData({ replyText: '可以换套，欢迎电话聊聊。' })
  const beforeReply = dataVersion('orders')
  const replied = {
    ...created,
    version: 2,
    replies: [{ id: 'reply-1', text: admin.data.replyText, createdAt: new Date().toISOString() }],
  }
  await finish(admin.sendReply(), { ['/admin/orders/' + created.id + '/action']: replied })
  assert.notEqual(dataVersion('orders'), beforeReply)
  assert.equal(admin.data.replyText, '')
  orders = [orders[0], orders[1], replied]
  await finish(mine.onShow())
  assert.equal(mine.data.orders.find((x) => x.id === created.id).replyLabel, '已回复')
  assert.equal(mine.data.orders.find((x) => x.id === created.id).newReply, true)
  const detail = page('order')
  detail.id = created.id
  await finish(detail.load(), { ['/orders/' + created.id]: replied })
  assert.equal(detail.data.order.replies[0].text, replied.replies[0].text)
  await mine.onShow()
  assert.equal(mine.data.orders.find((x) => x.id === created.id).newReply, false)
  const externalReply = { ...replied, replies: [...replied.replies, { ...replied.replies[0], id: 'reply-2' }] }
  orders = [orders[0], orders[1], externalReply]
  mine.lastOrderCheck -= 61_000
  await finish(mine.onShow())
  assert.equal(mine.data.orders.find((x) => x.id === created.id).newReply, true)

  // An outage on the public settings route must not hide a customer's own records.
  const initialMine = page('mine')
  await finish(initialMine.onShow(), {}, '/settings')
  assert.equal(initialMine.data.error, '')
  assert.equal(initialMine.data.orders.find((item) => item.id === created.id).replyLabel, '已回复')
  const initialDetail = page('order')
  initialDetail.onLoad({ id: created.id })
  const expiredOrderPhoto = { id: 'order-photo', url: 'https://example.test/private-photo?expires=100' }
  const freshOrderPhoto = { ...expiredOrderPhoto, url: 'https://example.test/refreshed-photo' }
  const withExpiredPhoto = { ...replied, images: [expiredOrderPhoto] }
  const withFreshPhoto = { ...replied, images: [freshOrderPhoto] }
  await finish(initialDetail.onShow(), { ['/orders/' + created.id]: withExpiredPhoto }, '/settings')
  assert.equal(initialDetail.data.error, '')
  assert.equal(initialDetail.data.order.replies[0].text, replied.replies[0].text)
  const previews = []
  const downloadedPhotos = []
  wx.showLoading = () => {}
  wx.hideLoading = () => {}
  wx.downloadFile = (options) => {
    downloadedPhotos.push(options.url)
    options.success({ statusCode: 200, tempFilePath: 'wxfile://tab-cache-photo' })
  }
  wx.previewImage = ({ current, urls }) => previews.push(current || urls[0])
  await finish(initialDetail.photo(workbenchEvent({ index: 0 })), { ['/orders/' + created.id]: withFreshPhoto })
  assert.deepEqual(downloadedPhotos, [freshOrderPhoto.url], 'Preview downloads the freshly signed photo')
  assert.deepEqual(previews, ['wxfile://tab-cache-photo'])
  const unavailableDetail = initialDetail.onShow()
  await flush()
  const detailRequest = requests.find((request) =>
    !request.answered && request.url.endsWith('/orders/' + created.id))
  detailRequest.answered = true
  detailRequest.success({ statusCode: 404, data: { error: '记录不存在' } })
  await finish(unavailableDetail)
  assert.equal(initialDetail.data.order, null, 'An unavailable private record is removed from the page')
  assert.equal(initialDetail.data.error, '记录不存在')

  const expiredCarousel = [{
    caseId: '', mediaId: 'carousel-photo', title: '沙发套活动',
    image: {
      id: 'carousel-photo',
      thumbnailUrl: 'https://example.test/thumbnail',
      url: 'https://example.test/original?expires=100',
    },
  }]
  const freshCarousel = structuredClone(expiredCarousel)
  freshCarousel[0].image.url = 'https://example.test/fresh-original'
  freshCarousel[0].image.previewUrl = 'https://example.test/same-origin-preview'
  await finish(home.load(), { '/home-carousel': expiredCarousel })
  await finish(home.openFeatured(), { '/home-carousel': freshCarousel })
  assert.equal(downloadedPhotos.at(-1), freshCarousel[0].image.previewUrl, 'Preview refreshes the original even when the thumbnail is fresh')
  assert.equal(previews.at(-1), 'wxfile://tab-cache-photo')
  const previewCount = previews.length
  const downloadPhoto = wx.downloadFile
  wx.downloadFile = ({ success }) => success({ statusCode: 503 })
  await home.openFeatured()
  assert.equal(previews.length, previewCount, 'A failed download must not open a blank preview')
  assert.match(toasts.at(-1), /无法下载照片/)
  wx.downloadFile = downloadPhoto
  await home.openFeatured()
  assert.equal(previews.length, previewCount + 1, 'The viewer can retry immediately after a download error')
  const eightSlides = Array.from({ length: 8 }, (_, i) => ({ ...freshCarousel[0], title: '轮播 ' + (i + 1) }))
  await finish(home.load(), { '/home-carousel': eightSlides })
  assert.equal(home.data.heroSlides.length, 8)
  assert.equal(home.data.heroSlides.at(-1).alt, '轮播 8')

  const sharedFabricList = page('catalog')
  const sharedFabricLoad = sharedFabricList.onLoad({ kind: 'fabric' })
  await finish(Promise.all([sharedFabricLoad, sharedFabricList.onShow()]), {
    '/content?kind=fabric&view=cover': [fabric],
  })
  assert.equal(sharedFabricList.data.kind, 'fabric')
  assert.deepEqual(sharedFabricList.data.items.map((item) => item.id), [fabric.id])

  const shop = page('settings')
  await flush()
  const shopLoad = shop.onLoad()
  await finish(Promise.resolve())
  await finish(shopLoad)
  shop.input(workbenchEvent({ field: 'phone' }, { value: '18888888888' }))
  shop.input(workbenchEvent({ field: 'name' }, { value: '沙发套工作室' }))
  settings = { ...settings, phone: '18888888888', name: '沙发套工作室' }
  await finish(shop.save(), { '/admin/settings': settings })
  await finish(home.onShow())
  await finish(consult.onShow())
  assert.equal(home.data.settings.phone, settings.phone)
  assert.equal(consult.data.settings.phone, settings.phone)
  await finish(mine.onShow())
  assert.match(mine.onShareAppMessage().title, /^沙发套工作室/)
  const editor = page('editor')
  await finish(editor.onLoad({}))
  editor.setData({ 'form.title': '更新案例', 'form.published': true, 'form.images': [{ id: 'case-image' }] })
  const confirmations = []
  wx.showModal = (options) => confirmations.push(options)
  const saveCase = editor.save()
  await editor.save()
  assert.equal(confirmations.length, 1, 'A second tap cannot start another publication')
  confirmations[0].success({ confirm: true })
  await finish(saveCase, { '/admin/content/new': { ...editor.data.form, id: 'saved-case' } })
  const oldList = catalog.data.items
  const contentUpdate = catalog.onShow()
  assert.equal(catalog.data.items, oldList)
  assert.equal(catalog.data.loading, false)
  await finish(contentUpdate)
  await finish(home.onShow())

  // Failed refreshes do not remove a successfully loaded page.
  const retainedOrders = mine.data.orders,
    toastCount = toasts.length
  await finish(mine.onPullDownRefresh(), {}, '/orders')
  assert.equal(mine.data.orders, retainedOrders)
  assert.equal(mine.data.loading, false)
  assert.equal(mine.data.error, '')
  assert.equal(toasts.length, toastCount + 1)
  assert.equal(stoppedRefreshes, 3)
  // Invalidation during an in-flight request remains visible to the next visit.
  const updatingHome = home.load()
  markUpdated('content')
  await finish(updatingHome)
  const beforeNextShow = requests.length
  await finish(home.onShow())
  assert.equal(requests.length, beforeNextShow + 4)
  const unloaded = page('index')
  unloaded.fitTagline = () => {}
  const lateLoad = unloaded.onShow()
  unloaded.onUnload()
  await finish(lateLoad)
  assert.equal(unloaded.data.cases.length, 0, 'Unloaded pages ignore late responses')
  const expiredCase = { ...fixtureCase, images: [{ url: 'https://example.test/file?expires=100' }] }
  await finish(catalog.load(), { '/content?kind=case&view=cover': [expiredCase] })
  const refreshExpired = catalog.onShow()
  assert.equal(catalog.data.items[0].images[0].url, expiredCase.images[0].url)
  assert.equal(catalog.data.loading, false)
  await finish(refreshExpired)
  assert.equal(catalog.data.items[0].images[0].url, fixtureCase.images[0].url)

  const savedPhotoId = 'm_' + 'a'.repeat(32)
  const savedRequestKey = 'recovered-submit-key'
  storage.set('rj_consult_draft', {
    form: { name: '林女士', phone: '13800000000', village: '测试村' },
    key: savedRequestKey,
    mediaIds: [savedPhotoId],
    reference: { id: 'reference', title: '参考案例' },
    retryPending: true,
  })
  const restored = page('consult')
  restored.onLoad()
  assert.equal(restored.data.reference.title, '参考案例')
  assert.equal(restored.data.draftPhotoCount, 1)
  const draftRoute = '/media/consultation-draft?ids=' + savedPhotoId
  await finish(restored.loadDraftPhotos(), {}, draftRoute)
  assert.equal(restored.data.draftPhotoCount, 1, 'A network error keeps saved photo IDs')
  await finish(restored.loadDraftPhotos(), { [draftRoute]: [{ id: savedPhotoId, url: '/photo' }] })
  assert.equal(restored.data.images[0].id, savedPhotoId)
  restored.setData({ accepted: true, 'settings.bookingStatus': 'paused' })
  await finish(restored.submit(), { '/orders': order('restored-order') })
  const retry = requests.at(-1)
  assert.equal(retry.data.requestKey, savedRequestKey)
  assert.deepEqual(retry.data.mediaIds, [savedPhotoId])
  assert.equal(restored.data.successId, 'restored-order')
  assert.equal(storage.has('rj_consult_draft'), false)

  // A customer can switch to another case while an earlier inquiry is submitting.
  const originalReference = { id: 'original-case', title: '先前参考' }
  const nextReference = { id: 'next-case', title: '新的参考' }
  function inquiryWithReference() {
    storage.delete('rj_consult_draft')
    const inquiry = page('consult')
    inquiry.onLoad()
    inquiry.setData({
      accepted: true,
      'form.name': '林女士',
      'form.phone': '13800000000',
      'form.village': '测试村',
      reference: originalReference,
    })
    return inquiry
  }
  const queuedInquiry = inquiryWithReference()
  const submittingInquiry = queuedInquiry.submit()
  await flush()
  const sentInquiry = requests.at(-1)
  assert.match(sentInquiry.url, /\/orders$/)
  storage.set('rj_reference', nextReference)
  await finish(Promise.all([submittingInquiry, queuedInquiry.onShow()]), {
    '/orders': order('first-reference-order'),
  })
  assert.equal(sentInquiry.data.referenceId, 'original-case')
  assert.deepEqual(queuedInquiry.data.reference, nextReference)
  assert.equal(queuedInquiry.data.successId, '')
  assert.equal(storage.has('rj_reference'), false)

  const retryingInquiry = inquiryWithReference()
  const unansweredInquiry = retryingInquiry.submit()
  await flush()
  const unansweredRequest = requests.at(-1)
  storage.set('rj_reference', nextReference)
  await finish(Promise.all([unansweredInquiry, retryingInquiry.onShow()]), {}, '/orders')
  assert.equal(retryingInquiry.data.retryPending, true)
  assert.deepEqual(retryingInquiry.data.reference, originalReference)
  assert.deepEqual(storage.get('rj_reference'), nextReference)
  retryingInquiry.input(workbenchEvent({ field: 'phone' }, { value: '13900000000' }))
  retryingInquiry.clearReference()
  assert.equal(retryingInquiry.data.form.phone, '13800000000')
  assert.deepEqual(retryingInquiry.data.reference, originalReference)
  await finish(retryingInquiry.submit(), { '/orders': order('first-reference-order') })
  const repeatedRequest = requests.at(-1)
  assert.equal(repeatedRequest.data.requestKey, unansweredRequest.data.requestKey)
  assert.equal(repeatedRequest.data.referenceId, originalReference.id)
  assert.deepEqual(retryingInquiry.data.reference, nextReference)
  assert.equal(storage.has('rj_reference'), false)

  const legacyInquiry = inquiryWithReference()
  legacyInquiry.setData({ retryPending: true, 'form.phone': '1555555' })
  const legacyRetry = legacyInquiry.submit()
  await flush()
  const legacyRequest = requests.at(-1)
  assert.match(legacyRequest.url, /\/orders$/)
  assert.equal(legacyRequest.data.phone, '1555555')
  legacyRequest.answered = true
  legacyRequest.success({ statusCode: 400, data: { error: '请输入有效的 11 位中国大陆手机号' } })
  await legacyRetry
  assert.equal(legacyInquiry.data.retryPending, false)
  assert.equal(legacyInquiry.data.invalidField, 'phone')
  legacyInquiry.input(workbenchEvent({ field: 'phone' }, { value: '0086 138-0013-8000' }))
  await finish(legacyInquiry.submit(), { '/orders': order('corrected-inquiry') })
  assert.equal(requests.at(-1).data.phone, '13800138000')
  assert.equal(requests.at(-1).data.requestKey, legacyRequest.data.requestKey)
  assert.equal(legacyInquiry.data.successId, 'corrected-inquiry')

  const invalidResponse = api('/settings')
  requests.at(-1).success({ statusCode: 502, data: null })
  await assert.rejects(invalidResponse, (error) => error.status === 502)

  const previous = storage.get('rj_session')
  const first = api('/me', 'GET', {}, true)
  const second = api('/orders', 'GET', {}, true)
  await flush()
  const [pendingMe, pendingOrders] = requests.slice(-2)
  pendingMe.success({ statusCode: 401, data: null })
  await flush()
  const login = requests.at(-1)
  assert.match(login.url, /auth\/development$/)
  login.success({ statusCode: 200, data: { ...previous, token: 'refreshed-token' } })
  await flush()
  requests.at(-1).success({ statusCode: 200, data: previous.user })
  await first
  pendingOrders.success({ statusCode: 401, data: '' })
  await flush()
  assert.match(requests.at(-1).url, /\/orders$/)
  assert.equal(requests.at(-1).header.Authorization, 'Bearer refreshed-token')
  requests.at(-1).success({ statusCode: 200, data: [] })
  await second

  const files = ['too-large', 'upload-breaks', 'good']
  wx.chooseMedia = (options) => options.success({
    tempFiles: files.map((tempFilePath, i) => ({ tempFilePath, size: i ? 100 : 9 * 1024 * 1024 })),
  })
  wx.showLoading = () => {}
  wx.hideLoading = () => {}
  wx.uploadFile = (options) => {
    if (options.filePath === 'upload-breaks') options.fail()
    else options.success({ statusCode: 201, data: '{"id":"uploaded","url":"/file"}' })
  }
  const uploaded = await chooseUploads('consultation')
  assert.deepEqual(uploaded.map((item) => [item.id, item.localPath]), [['uploaded', 'good']])
  wx.chooseMedia = (options) => options.fail({ errMsg: 'chooseMedia:fail cancel' })
  assert.deepEqual(await chooseUploads('consultation'), [])

  const previousRefreshes = stoppedRefreshes
  const refreshing = caseList.onPullDownRefresh()
  await flush()
  const lockedRequest = requests.at(-1)
  assert.match(lockedRequest.url, /\/admin\/content\?kind=case&paged=1/)
  lockedRequest.success({ statusCode: 423, data: { error: '请重新解锁工作台' } })
  await refreshing
  assert.equal(stoppedRefreshes, previousRefreshes + 1)
  assert.equal(caseList.data.authorized, false)
  assert.deepEqual(caseList.data.filteredContents, [])
  assert.match(caseList.data.error, /重新解锁/)
  console.log(
    'PASS: bounded lists with 125 records, retries and global search, four-tab cache, workbench access, and partial uploads.',
  )
})().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
