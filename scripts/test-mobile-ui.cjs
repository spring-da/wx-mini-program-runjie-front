const fs = require('fs')
const path = require('path')
const assert = require('assert/strict')
const ts = require('typescript')
const { listFixture } = require('./list-fixture.cjs')
require.extensions['.ts'] = (module, file) =>
  module._compile(
    ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    }).outputText,
    file,
  )
let pageDefinition, componentDefinition
const storage = new Map(),
  calls = []
global.Page = (value) => {
  pageDefinition = value
}
global.Component = (value) => {
  componentDefinition = value
}
global.wx = {
  getStorageSync: (key) => storage.get(key),
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: (key) => storage.delete(key),
  hideTabBar: () => calls.push('hideTabBar'),
  showTabBar: () => calls.push('showTabBar'),
  switchTab: (options) => calls.push(options.url),
  request: () => {
    throw new Error('Unexpected server request before consent')
  },
}
function instance(definition, data = {}) {
  const value = {
    ...definition,
    ...definition.methods,
    data: { ...structuredClone(definition.data || {}), ...data },
    events: [],
  }
  value.triggerEvent = (name) => value.events.push(name)
  value.setData = (patch) => {
    for (const [key, next] of Object.entries(patch)) {
      const parts = key.split('.')
      let target = value.data
      while (parts.length > 1) target = target[parts.shift()]
      target[parts[0]] = next
    }
  }
  return value
}
function page(name) {
  const file = path.resolve('miniprogram/pages', name, name + '.ts')
  delete require.cache[file]
  require(file)
  return instance(pageDefinition)
}
const event = (dataset) => ({ currentTarget: { dataset } })
;(async () => {
  const home = page('index')
  assert.ok(fs.existsSync(path.resolve('miniprogram/assets/fabric-swatches-v1.jpg')))
  global.wx.getWindowInfo = () => ({ statusBarHeight: 47, windowWidth: 375, windowHeight: 585 })
  global.wx.getMenuButtonBoundingClientRect = () => ({ top: 53, left: 280, height: 32 })
  home.onLoad()
  assert.equal(home.data.viewportHeight, 585)
  assert.equal(home.data.navRight, 103)
  assert.equal(home.data.compact, true)
  const fitTagline = home.fitTagline
  home.fitTagline = () => {}
  home.onResize({ size: { windowHeight: 762 } })
  assert.equal(home.data.viewportHeight, 762)
  assert.equal(home.data.compact, false)
  home.fitTagline = fitTagline
  home.load = () => {}
  home.onShow()
  assert.equal(home.data.heroSlides.length, 3)
  for (const slide of home.data.heroSlides)
    assert.ok(fs.existsSync(path.join('miniprogram', slide.src)))
  home.heroChanged({ detail: { current: 2 } })
  assert.equal(home.data.heroIndex, 2)
  home.heroChanged({ detail: { current: 0 } })
  assert.equal(home.data.heroIndex, 0)
  home.about()
  assert.equal(home.data.sheet, 'about')
  assert.equal(home.data.sheetVisible, true)
  home.service()
  assert.equal(home.data.sheet, 'service')
  assert.equal(home.data.sheetVisible, true)
  home.onHide()
  assert.equal(home.data.sheetVisible, false)
  assert.equal(home.data.sheet, 'service', 'Closing keeps the same sheet content through the exit animation')
  const beforeShare = { ...home.data }
  assert.equal(home.onShareAppMessage().path, '/pages/index/index')
  assert.deepEqual(home.data, beforeShare, 'Native sharing leaves the home layout state intact')
  home.setData({ 'settings.name': '沙发套工作室' })
  assert.match(home.onShareAppMessage().title, /^沙发套工作室/)
  home.onShow()
  home.catalog()
  assert.equal(calls.at(-1), '/pages/catalog/catalog')
  home.fabrics()
  assert.equal(storage.get('rj_catalog_kind'), 'fabric')
  assert.equal(calls.at(-1), '/pages/catalog/catalog')
  storage.delete('rj_catalog_kind')

  const catalog = page('catalog')
  const defaultRequest = wx.request
  let catalogCases = [
    { id: 'one', category: '单人', color: '米白' },
    { id: 'three', category: '三人', color: '浅灰' },
  ]
  let catalogFabrics = []
  wx.request = (options) => {
    const params = new URL(options.url).searchParams
    const data = listFixture(params.get('kind') === 'fabric' ? catalogFabrics : catalogCases, params)
    options.success({ statusCode: 200, data })
  }
  await catalog.load()
  assert.equal(catalog.onShareAppMessage().path, '/pages/catalog/catalog?kind=case')
  assert.equal(catalog.onShareTimeline().query, 'kind=case')
  catalog.openFilter()
  catalog.chooseCategory(event({ category: '三人' }))
  assert.equal(catalog.data.category, '全部')
  assert.equal(catalog.data.items.length, 2)
  catalog.closeSheet()
  assert.equal(catalog.data.category, '全部')
  catalog.openFilter()
  assert.equal(catalog.data.draftCategory, '全部')
  catalog.chooseCategory(event({ category: '三人' }))
  await catalog.confirmFilter()
  assert.deepEqual(
    catalog.data.items.map((x) => x.id),
    ['three'],
  )
  assert.equal(catalog.data.sheet, '')
  catalog.search({ detail: { value: '浅灰 三人' } })
  await catalog.load()
  assert.deepEqual(catalog.data.items.map((x) => x.id), ['three'])
  catalog.search({ detail: { value: '米白' } })
  await catalog.load()
  assert.equal(catalog.data.items.length, 0, 'Search respects the selected sofa type')
  await catalog.clearResults()
  assert.equal(catalog.data.items.length, 2)
  catalog.openFilter()
  catalog.resetFilter()
  await catalog.confirmFilter()
  assert.equal(catalog.data.items.length, 2)

  catalog.setData({ category: '三人' })
  storage.set('rj_catalog_kind', 'fabric')
  await catalog.onShow()
  assert.equal(catalog.data.kind, 'fabric')
  assert.equal(catalog.data.category, '全部')
  assert.equal(catalog.onShareAppMessage().path, '/pages/catalog/catalog?kind=fabric')
  assert.equal(catalog.onShareTimeline().query, 'kind=fabric')
  const fabric = {
    id: 'fabric-1',
    kind: 'fabric',
    title: '橄榄绿织纹',
    fabricCode: 'A-017',
    color: '橄榄绿',
    available: false,
    images: [{ id: 'image-1', url: '/full.jpg', thumbnailUrl: '/thumb.jpg' }],
  }
  catalogFabrics = [fabric, { id: 'fabric-2' }]
  catalog.setData({ category: '三人' })
  await catalog.load()
  assert.equal(catalog.data.items.length, 2, 'Case categories must not filter fabrics')
  catalog.search({ detail: { value: 'a-017 橄榄绿' } })
  await catalog.load()
  assert.deepEqual(catalog.data.items.map((item) => item.id), [fabric.id])
  await catalog.clearResults()

  require(path.resolve('miniprogram/components/content-card/content-card.ts'))
  const fabricCard = instance(componentDefinition, { item: fabric })
  wx.navigateTo = (options) => calls.push(options.url)
  fabricCard.open()
  assert.equal(calls.at(-1), '/pages/detail/detail?id=' + fabric.id)
  fabricCard.coverError(event({ url: '/thumb.jpg' }))
  assert.equal(fabricCard.data.failedUrl, '/thumb.jpg')
  assert.deepEqual(fabricCard.events, ['covererror'])

  const fabricDetail = page('detail')
  fabricDetail.setData({ item: fabric })
  wx.previewImage = (options) => calls.push(options.current)
  await fabricDetail.photo(event({ index: 0 }))
  assert.equal(calls.at(-1), '/full.jpg', 'Photo viewer uses the original photo')
  fabricDetail.consult()
  assert.deepEqual(storage.get('rj_reference'), { id: fabric.id, title: fabric.title })
  storage.delete('rj_reference')

  const demoFabric = {
    ...fabric,
    id: 'c_debug_fabric_cream',
    fabricCode: 'TEST-A01',
    images: [{ id: 'm_debug_fabric_cream', url: '/old-flat.png', thumbnailUrl: '/old-thumb.png' }],
    beforeImages: [],
  }
  const realReplacement = { ...demoFabric, images: fabric.images }
  const originalRequest = wx.request
  wx.request = (options) => {
    const response = options.url.includes('kind=fabric') ? { items: [demoFabric, realReplacement], hasMore: false }
      : options.url.endsWith('/settings') ? {} : demoFabric
    options.success({ statusCode: 200, data: response })
  }
  const demoCatalog = page('catalog')
  demoCatalog.setData({ kind: 'fabric' })
  await demoCatalog.load()
  const illustrated = demoCatalog.data.items[0].images[0]
  assert.equal(illustrated.url, '/assets/fabric-demo-cream-v1.jpg')
  assert.equal(illustrated.thumbnailUrl, illustrated.url)
  assert.equal(illustrated.illustration, true)
  assert.deepEqual(demoCatalog.data.items[1].images, fabric.images, 'Uploaded photos stay intact on old demo records')
  assert.equal(demoFabric.images[0].url, '/old-flat.png', 'Fixture metadata is never mutated')
  for (const shade of ['cream', 'sage', 'clay'])
    assert.ok(fs.existsSync(path.resolve('miniprogram/assets/fabric-demo-' + shade + '-v1.jpg')))
  const demoDetail = page('detail')
  wx.setNavigationBarTitle = () => {}
  demoDetail.onLoad({ id: demoFabric.id })
  await demoDetail.pendingLoad
  wx.request = originalRequest
  assert.deepEqual(demoDetail.data.item.images[0], illustrated, 'Detail shows the same image as the list')
  wx.compressImage = (options) => {
    assert.equal(options.src, illustrated.url)
    options.success({ tempFilePath: 'wxfile://preview-demo.jpg' })
  }
  await demoDetail.photo(event({ index: 0 }))
  assert.equal(calls.at(-1), 'wxfile://preview-demo.jpg')

  catalogCases = [
      { id: 'lace-corner', category: '转角', style: '蕾丝花边' },
      { id: 'plain-corner', category: '转角', style: '简约素色' },
      { id: 'lace-group', category: '组合', style: '蕾丝花边' },
  ]
  await catalog.selectKind('case')
  catalog.openFilter()
  catalog.chooseStyle(event({ style: '蕾丝花边' }))
  catalog.closeSheet()
  assert.equal(catalog.data.style, '全部', 'Closing must discard the draft style')
  catalog.openFilter()
  catalog.chooseStyle(event({ style: '蕾丝花边' }))
  catalog.chooseCategory(event({ category: '转角' }))
  await catalog.confirmFilter()
  assert.deepEqual(
    catalog.data.items.map((x) => x.id),
    ['lace-corner'],
  )
  catalog.openFilter()
  catalog.resetFilter()
  await catalog.confirmFilter()
  assert.equal(catalog.data.items.length, 3)
  wx.request = defaultRequest

  // Exercise real page lifecycle/request handling, including late network responses.
  const savedRequest = wx.request
  const requests = []
  let stoppedRefreshes = 0
  wx.request = (options) => {
    requests.push(options)
  }
  wx.stopPullDownRefresh = () => {
    stoppedRefreshes++
  }
  const loadedCatalog = page('catalog')
  const firstLoad = loadedCatalog.onShow()
  assert.equal(requests.length, 1, 'First entry loads the catalog')
  const joinedLoad = loadedCatalog.onShow()
  assert.equal(requests.length, 1, 'Repeated onShow joins the in-flight request')
  requests[0].success({
    statusCode: 200,
    data: { items: [{ id: 'real-case', category: '转角', style: '蕾丝花边' }], hasMore: false },
  })
  await Promise.all([firstLoad, joinedLoad])
  loadedCatalog.setData({ category: '转角', style: '蕾丝花边' })
  const savedItems = loadedCatalog.data.items
  loadedCatalog.onHide()
  await loadedCatalog.onShow()
  assert.equal(requests.length, 1, 'Returning from details must not refetch')
  assert.equal(loadedCatalog.data.items, savedItems)
  assert.equal(loadedCatalog.data.category, '转角')
  assert.equal(loadedCatalog.data.style, '蕾丝花边')
  assert.equal(loadedCatalog.data.loading, false)
  storage.set('rj_catalog_kind', 'case')
  await loadedCatalog.onShow()
  assert.equal(requests.length, 1, 'Opening the current kind from home keeps its list')
  assert.equal(storage.has('rj_catalog_kind'), false)
  assert.equal(loadedCatalog.data.category, '转角')
  const refresh = loadedCatalog.onPullDownRefresh()
  assert.equal(requests.length, 2, 'Pull-down explicitly requests fresh data')
  requests[1].success({
    statusCode: 200,
    data: { items: [{ id: 'updated-case', category: '转角', style: '蕾丝花边' }], hasMore: false },
  })
  await refresh
  assert.equal(loadedCatalog.data.items[0].id, 'updated-case')
  assert.equal(stoppedRefreshes, 1)
  const fabricsLoad = loadedCatalog.switchKind(event({ kind: 'fabric' }))
  requests[2].success({ statusCode: 200, data: { items: [], hasMore: false } })
  await fabricsLoad
  loadedCatalog.onHide()
  await loadedCatalog.onShow()
  assert.equal(requests.length, 3, 'An empty successful result is cached too')
  const oldCases = loadedCatalog.switchKind(event({ kind: 'case' }))
  const oldFabrics = loadedCatalog.switchKind(event({ kind: 'fabric' }))
  const latestCases = loadedCatalog.switchKind(event({ kind: 'case' }))
  requests[5].success({ statusCode: 200, data: { items: [{ id: 'latest-case' }], hasMore: false } })
  await latestCases
  requests[3].success({ statusCode: 200, data: { items: [{ id: 'stale-case' }], hasMore: false } })
  requests[4].success({ statusCode: 200, data: { items: [{ id: 'stale-fabric' }], hasMore: false } })
  await Promise.all([oldCases, oldFabrics])
  assert.equal(
    loadedCatalog.data.items[0].id,
    'latest-case',
    'Late responses cannot overwrite the current list',
  )
  const failedRefresh = loadedCatalog.onPullDownRefresh()
  requests[6].fail()
  await failedRefresh
  assert.equal(
    loadedCatalog.data.items[0].id,
    'latest-case',
    'Failed refresh retains existing content',
  )
  assert.ok(loadedCatalog.data.error)
  assert.equal(loadedCatalog.data.loading, false)
  assert.equal(stoppedRefreshes, 2, 'Failed refresh also stops the native spinner')
  const interruptedFabrics = loadedCatalog.switchKind(event({ kind: 'fabric' }))
  storage.set('rj_catalog_kind', 'case')
  const homeCases = loadedCatalog.onShow()
  requests[7].success({ statusCode: 200, data: { items: [{ id: 'interrupted-fabric' }], hasMore: false } })
  await interruptedFabrics
  assert.equal(loadedCatalog.data.loading, true, 'The home destination still owns the pending load')
  requests[8].success({ statusCode: 200, data: { items: [{ id: 'home-case' }], hasMore: false } })
  await homeCases
  assert.equal(loadedCatalog.data.kind, 'case')
  assert.equal(loadedCatalog.data.items[0].id, 'home-case')
  wx.request = savedRequest

  const consult = page('consult')
  consult.onLoad()
  consult.onResize({ size: { windowHeight: 395 } })
  assert.equal(consult.data.viewportHeight, 395)
  assert.equal(consult.data.compact, true)
  consult.focusField(event({ field: 'phone' }))
  assert.equal(consult.data.focusedField, 'phone')
  consult.blurField()
  assert.equal(consult.data.focusedField, '')
  consult.setData({ images: [{ id: 'photo-1', url: '/assets/hero-cream-v1.jpg' }] })
  consult.openPhotos()
  assert.equal(consult.data.photosOpen, true)
  consult.closePhotos()
  assert.equal(consult.data.photosOpen, false)
  consult.setData({ images: [] })
  consult.setData({
    'form.name': '测试称呼',
    'form.phone': '13800000000',
    'form.village': '测试村',
  })
  consult.openPreferences()
  consult.setData({ 'preferenceDraft.needs': '米色', 'preferenceDraft.sofaType': '三人' })
  consult.closePreferences()
  assert.equal(consult.data.form.needs, '')
  consult.openPreferences()
  assert.equal(consult.data.preferenceDraft.needs, '')
  consult.setData({ 'preferenceDraft.needs': '米色', 'preferenceDraft.sofaType': '三人' })
  consult.savePreferences()
  assert.equal(consult.data.form.name, '测试称呼')
  assert.equal(consult.data.form.phone, '13800000000')
  assert.equal(consult.data.form.needs, '米色')
  assert.match(consult.data.preferenceSummary, /三人/)
  await consult.photos()
  assert.equal(consult.data.privacyAction, 'upload')
  assert.equal(consult.data.privacySheet, true)
  consult.closePrivacy()
  assert.equal(consult.data.accepted, false)
  consult.setData({ 'form.phone': '++----' })
  await consult.submit()
  assert.equal(consult.data.invalidField, 'phone')
  consult.input({ ...event({ field: 'phone' }), detail: { value: '13800000000' } })
  await consult.submit()
  assert.equal(consult.data.privacyAction, 'submit')
  assert.equal(consult.data.accepted, false)
  consult.closePrivacy()
  let continued = 0
  consult.photos = async () => {
    continued++
  }
  consult.setData({ privacySheet: true, privacyAction: 'upload' })
  await consult.agreePrivacy()
  assert.equal(consult.data.accepted, true)
  assert.equal(continued, 1)
  assert.equal(consult.data.privacySheet, false)

  consult.openLocationDetails()
  assert.equal(consult.data.locationDetailsOpen, false)
  const pin = { name: '村口', address: '测试路', latitude: 36.19, longitude: 118.17 }
  consult.setData({ 'form.location': pin })
  consult.openLocationDetails()
  assert.equal(consult.data.locationDetailsOpen, true)
  consult.input({ ...event({ field: 'village' }), detail: { value: '测试村' } })
  consult.closeLocationDetails()
  assert.deepEqual(storage.get('rj_consult_draft').form.location, pin)
  assert.equal(storage.get('rj_consult_draft').form.village, '测试村')
  consult.openLocationDetails()
  consult.onHide()
  assert.equal(consult.data.locationDetailsOpen, false)

  const mine = page('mine')
  mine.setData({ orders: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] })
  mine.onResize({ size: { windowHeight: 395 } })
  assert.equal(mine.data.orders.length, 3, 'All inquiries remain available on small screens')
  assert.equal('activeCount' in mine.data, false)
  assert.equal('viewStatus' in mine.data, false)
  mine.service()
  mine.onHide()
  assert.equal(mine.data.serviceSheet, false)

  require(path.resolve('miniprogram/components/bottom-sheet/bottom-sheet.ts'))
  const tabCalls = calls.length
  const sheet = instance(componentDefinition)
  const setVisible = (visible) => {
    sheet.setData({ visible })
    componentDefinition.observers.visible.call(sheet, visible)
  }
  setVisible(true)
  assert.equal(sheet.data.rendered, true)
  sheet.close()
  assert.deepEqual(sheet.events, ['close'])
  setVisible(false)
  assert.equal(sheet.data.closing, true)
  sheet.close()
  assert.deepEqual(sheet.events, ['close'], 'Ignore a second close during the exit animation')
  await new Promise((resolve) => setTimeout(resolve, 220))
  assert.equal(sheet.data.rendered, false)
  setVisible(true)
  setVisible(false)
  setVisible(true)
  await new Promise((resolve) => setTimeout(resolve, 220))
  assert.equal(sheet.data.rendered, true, 'Rapid reopening must cancel delayed removal')
  componentDefinition.pageLifetimes.hide.call(sheet)
  assert.deepEqual(sheet.events, ['close', 'close'], 'Backgrounding an open sheet asks its page to close it')
  assert.equal(sheet.data.rendered, false)
  assert.equal(sheet.data.closing, false)
  setVisible(false)
  setVisible(true)
  setVisible(false)
  componentDefinition.pageLifetimes.hide.call(sheet)
  setVisible(true)
  await new Promise((resolve) => setTimeout(resolve, 220))
  assert.equal(sheet.data.rendered, true, 'An earlier exit cannot dismiss a sheet after returning')
  componentDefinition.lifetimes.detached.call(sheet)
  assert.equal(calls.length, tabCalls, 'Sheet lifecycle never hides or shows native navigation')
  console.log(
    'PASS: catalog return cache/pull refresh/request races, filter draft/confirm/reset, optional fields save/cancel, privacy consent, inquiry list and stable navigation through sheet lifecycles.',
  )
})().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
