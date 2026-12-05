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

let pageDefinition
global.Page = (value) => {
  pageDefinition = value
}

const storage = new Map()
const switchTabCalls = []
let switchTabShouldFail = false

global.wx = {
  getStorageSync: (key) => storage.get(key),
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: (key) => storage.delete(key),
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'develop' } }),
  getDeviceInfo: () => ({ platform: 'devtools' }),
  getWindowInfo: () => ({ statusBarHeight: 24, windowWidth: 375, windowHeight: 667 }),
  getSystemInfoSync: () => ({ statusBarHeight: 24, windowWidth: 375, windowHeight: 667 }),
  getMenuButtonBoundingClientRect: () => ({ top: 28, left: 280, height: 32 }),
  request: () => {},
  showToast: () => {},
  stopPullDownRefresh: () => {},
  pageScrollTo: () => {},
  setNavigationBarTitle: () => {},
  navigateBack: () => {},
  switchTab: (options) => {
    switchTabCalls.push(options.url)
    if (switchTabShouldFail) options.fail?.()
    else options.success?.()
  },
}

const {
  HOME_TAB,
  getTabHistory,
  navigateBackTab,
  popPreviousTab,
  recordTabVisit,
  resetTabHistory,
} = require('../miniprogram/services/tab-history.ts')

function page(name) {
  const file = path.resolve('miniprogram/pages', name, name + '.ts')
  delete require.cache[file]
  require(file)
  const inst = { ...pageDefinition, data: structuredClone(pageDefinition.data) }
  inst.setData = (patch, callback) => {
    for (const [key, next] of Object.entries(patch)) {
      const parts = key.split('.')
      let target = inst.data
      while (parts.length > 1) target = target[parts.shift()]
      target[parts[0]] = next
    }
    callback?.()
  }
  if (typeof inst.load === 'function') inst.load = async () => {}
  if (typeof inst.loadProfile === 'function') inst.loadProfile = async () => {}
  if (typeof inst.loadSettings === 'function') inst.loadSettings = async () => {}
  if (typeof inst.loadDraftPhotos === 'function') inst.loadDraftPhotos = async () => {}
  if (typeof inst.fitTagline === 'function') inst.fitTagline = () => {}
  return inst
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

;(async () => {
  // 1. Pure tab history stack behavior
  resetTabHistory()
  recordTabVisit('/pages/index/index')
  recordTabVisit('/pages/catalog/catalog')
  recordTabVisit('/pages/consult/consult')
  recordTabVisit('/pages/mine/mine')
  assert.deepEqual(getTabHistory(), [
    '/pages/index/index',
    '/pages/catalog/catalog',
    '/pages/consult/consult',
  ])

  switchTabCalls.length = 0
  assert.equal(navigateBackTab('/pages/mine/mine'), true)
  assert.equal(switchTabCalls.at(-1), '/pages/consult/consult')
  recordTabVisit('/pages/consult/consult')

  assert.equal(navigateBackTab('/pages/consult/consult'), true)
  assert.equal(switchTabCalls.at(-1), '/pages/catalog/catalog')
  recordTabVisit('/pages/catalog/catalog')

  assert.equal(navigateBackTab('/pages/catalog/catalog'), true)
  assert.equal(switchTabCalls.at(-1), '/pages/index/index')
  recordTabVisit('/pages/index/index')

  assert.equal(navigateBackTab('/pages/index/index'), false)
  assert.deepEqual(getTabHistory(), [])

  // Cyclic bounce avoids loops / duplicates
  recordTabVisit('/pages/index/index')
  recordTabVisit('/pages/catalog/catalog')
  recordTabVisit('/pages/consult/consult')
  recordTabVisit('/pages/catalog/catalog')
  assert.deepEqual(getTabHistory(), ['/pages/index/index', '/pages/consult/consult'])
  assert.equal(popPreviousTab('/pages/catalog/catalog'), '/pages/consult/consult')
  recordTabVisit('/pages/consult/consult')
  assert.equal(popPreviousTab('/pages/consult/consult'), '/pages/index/index')
  recordTabVisit('/pages/index/index')
  assert.deepEqual(getTabHistory(), [])

  // Forward switch to home clears history
  recordTabVisit('/pages/catalog/catalog')
  recordTabVisit('/pages/consult/consult')
  assert.equal(getTabHistory().length, 2)
  recordTabVisit(HOME_TAB)
  assert.deepEqual(getTabHistory(), [])

  // Same-tab re-show (returning from child detail page) keeps history intact
  recordTabVisit('/pages/catalog/catalog')
  recordTabVisit('/pages/consult/consult')
  recordTabVisit('/pages/consult/consult')
  assert.deepEqual(getTabHistory(), ['/pages/index/index', '/pages/catalog/catalog'])

  // Direct entry into non-home tab falls back to HOME_TAB
  resetTabHistory()
  recordTabVisit('/pages/catalog/catalog')
  assert.deepEqual(getTabHistory(), [])
  switchTabCalls.length = 0
  assert.equal(navigateBackTab('/pages/catalog/catalog'), true)
  assert.equal(switchTabCalls.at(-1), HOME_TAB)

  // Failed switchTab clears returningTo safely
  resetTabHistory()
  recordTabVisit('/pages/index/index')
  recordTabVisit('/pages/catalog/catalog')
  switchTabShouldFail = true
  navigateBackTab('/pages/catalog/catalog')
  switchTabShouldFail = false
  recordTabVisit('/pages/index/index')
  assert.deepEqual(getTabHistory(), [])

  // 2. Real TabBar pages integration
  resetTabHistory()
  switchTabCalls.length = 0
  const home = page('index')
  const catalog = page('catalog')
  const consult = page('consult')
  const mine = page('mine')

  home.onLoad()
  home.onShow()
  assert.equal(home.data.backGuard, false)

  // Home overlay arm + manual close disarm
  home.service()
  assert.equal(home.data.sheetVisible, true)
  assert.equal(home.data.backGuard, true)
  home.closeSheet()
  assert.equal(home.data.sheetVisible, false)
  assert.equal(home.data.backGuard, false)
  // Synthetic beforeleave from manual close is ignored
  home.onBackGuardLeave()
  assert.equal(switchTabCalls.length, 0)
  home.onBackGuardAfterLeave()

  // Home overlay swipe-back closes sheet without re-arming or switching tab
  home.about()
  assert.equal(home.data.sheetVisible, true)
  assert.equal(home.data.backGuard, true)
  home.onBackGuardLeave()
  assert.equal(home.data.sheetVisible, false)
  assert.equal(home.data.backGuard, false)
  home.onBackGuardAfterLeave()
  await wait(100)
  assert.equal(home.data.backGuard, false)
  assert.equal(switchTabCalls.length, 0)

  // Home poster swipe-back closes poster cleanly
  home.openPoster()
  assert.equal(home.data.posterOpen, true)
  assert.equal(home.data.backGuard, true)
  home.onBackGuardLeave()
  assert.equal(home.data.posterOpen, false)
  assert.equal(home.data.backGuard, false)
  home.onBackGuardAfterLeave()

  // Switch home -> catalog -> consult -> mine; onHide disarms without triggering switchTab
  home.onHide()
  catalog.onLoad()
  catalog.onShow()
  assert.equal(catalog.data.backGuard, true)
  catalog.onHide()
  assert.equal(catalog.data.backGuard, false)
  catalog.onBackGuardLeave()
  assert.equal(switchTabCalls.length, 0)
  catalog.onBackGuardAfterLeave()

  consult.onLoad()
  consult.onShow()
  assert.equal(consult.data.backGuard, true)
  consult.onHide()

  mine.onShow()
  assert.equal(mine.data.backGuard, true)

  // Mine: swipe closes serviceSheet first, waits for re-arm, next swipe backs to consult
  mine.service()
  assert.equal(mine.data.serviceSheet, true)
  mine.onBackGuardLeave()
  assert.equal(mine.data.serviceSheet, false)
  assert.equal(switchTabCalls.length, 0)
  // Fallback 80ms re-arm when afterleave is skipped
  await wait(110)
  assert.equal(mine.data.backGuard, true)

  mine.onBackGuardLeave()
  // Re-entrant onBackGuardLeave fires at most once
  mine.onBackGuardLeave()
  assert.deepEqual(switchTabCalls, ['/pages/consult/consult'])
  mine.onHide()
  mine.onBackGuardAfterLeave()

  // Consult: 4 overlays close in z-order before switching tab to catalog
  switchTabCalls.length = 0
  consult.onShow()
  consult.setData({
    privacySheet: true,
    privacyAction: 'submit',
    preferencesOpen: true,
    photosOpen: true,
    locationDetailsOpen: true,
  })
  for (const field of ['privacySheet', 'preferencesOpen', 'photosOpen', 'locationDetailsOpen']) {
    assert.equal(consult.data.backGuard, true, `backGuard armed before closing ${field}`)
    consult.onBackGuardLeave()
    assert.equal(consult.data[field], false, `${field} closed by swipe-back`)
    assert.equal(switchTabCalls.length, 0)
    consult.onBackGuardAfterLeave()
    await wait(50)
  }
  assert.equal(consult.data.backGuard, true)
  consult.onBackGuardLeave()
  assert.deepEqual(switchTabCalls, ['/pages/catalog/catalog'])
  consult.onHide()
  consult.onBackGuardAfterLeave()

  // Catalog: filter sheet closes first, re-arms after afterleave, second swipe backs to home
  switchTabCalls.length = 0
  catalog.onShow()
  catalog.openFilter()
  assert.equal(catalog.data.sheet, 'filter')
  catalog.onBackGuardLeave()
  assert.equal(catalog.data.sheet, '')
  assert.equal(switchTabCalls.length, 0)
  catalog.onBackGuardAfterLeave()
  await wait(50)
  assert.equal(catalog.data.backGuard, true)
  catalog.onBackGuardLeave()
  assert.deepEqual(switchTabCalls, ['/pages/index/index'])
  catalog.onHide()
  catalog.onBackGuardAfterLeave()

  home.onShow()
  assert.equal(home.data.backGuard, false)

  home.onUnload()
  catalog.onUnload()
  consult.onUnload()
  mine.onUnload()

  console.log('PASS: tab history stack, page-container back guard, overlay priority close, and re-arm lifecycle.')
})().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
