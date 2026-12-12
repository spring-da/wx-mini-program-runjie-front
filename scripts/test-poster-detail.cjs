const fs = require('fs')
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
let componentDefinition
const storage = new Map()
const requests = []
const downloads = []
const savedAlbum = []
const clipboard = []
const previews = []
const toasts = []
const shareMenuCalls = []
let responders = []
let wxacodeFails = false
let failUrls = new Set()
let shareMenuMode = 'success'
let lastCanvas = null

global.Page = (value) => {
  pageDefinition = value
}

global.Component = (value) => {
  componentDefinition = value
}

function createMockCanvas() {
  const drawCalls = []
  const textCalls = []
  const textPositions = []
  const savedTransforms = []
  let transform = { x: 0, y: 0, scaleX: 1 }
  const textWidth = (text) => Array.from(text).reduce((w, char) => w + ({ 1: 3, 8: 9 }[char] || 7), 0)
  const canvas = {
    width: 0,
    height: 0,
    drawCalls,
    textCalls,
    textPositions,
    getContext: () => ({
      setTransform() {},
      translate(x, y) {
        transform = { ...transform, x: transform.x + x * transform.scaleX, y: transform.y + y }
      },
      scale(x) {
        transform = { ...transform, scaleX: transform.scaleX * x }
      },
      fillRect() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      arcTo() {},
      closePath() {},
      fill() {},
      stroke() {},
      clip() {},
      save() {
        savedTransforms.push(transform)
      },
      restore() {
        transform = savedTransforms.pop()
      },
      setLineDash() {},
      fillText(text, x, y) {
        textCalls.push(String(text || ''))
        textPositions.push({
          text,
          x: transform.x + x * transform.scaleX,
          y: transform.y + y,
          width: textWidth(text) * transform.scaleX,
        })
      },
      drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh) {
        drawCalls.push({ src: img.__src || '', dx, dy, dw, dh })
      },
      measureText: (text) => ({ width: textWidth(text) }),
    }),
    createImage() {
      const img = { width: 800, height: 600, onload: null, onerror: null, __src: '' }
      Object.defineProperty(img, 'src', {
        set(val) {
          img.__src = val
          queueMicrotask(() => (val ? img.onload?.() : img.onerror?.()))
        },
      })
      return img
    },
  }
  return canvas
}

function getPhoneLine(canvas) {
  const label = canvas.textPositions.find(({ text }) => text === '电话：')
  assert.ok(label)
  const glyphs = canvas.textPositions.filter((call) => call !== label && call.y === label.y)
  return { label, glyphs, number: glyphs.map(({ text }) => text).join('') }
}

function createSelectorQuery() {
  let selector = ''
  let rectCb = null
  const q = {
    in: () => q,
    select: (s) => {
      selector = s
      return q
    },
    fields: () => q,
    boundingClientRect: (cb) => {
      rectCb = cb
      return q
    },
    exec: (cb) => {
      if (selector === '#poster-canvas') {
        lastCanvas = createMockCanvas()
        cb?.([{ node: lastCanvas, width: 375, height: 530 }])
        return
      }
      const rect = selector === '.compare-stage' ? { left: 20, width: 200 } : { left: 0, width: 180 }
      rectCb?.(rect)
      cb?.([rect])
    },
  }
  return q
}

global.wx = {
  getStorageSync: (key) => storage.get(key),
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: (key) => storage.delete(key),
  hideShareMenu: () => {},
  showShareMenu: () => {},
  setNavigationBarTitle: () => {},
  switchTab: () => {},
  navigateTo: () => {},
  getWindowInfo: () => ({ statusBarHeight: 47, windowWidth: 390, windowHeight: 844 }),
  getMenuButtonBoundingClientRect: () => ({ top: 53, left: 280, height: 32 }),
  showLoading: () => {},
  hideLoading: () => {},
  showToast: (options) => toasts.push(options),
  showModal: (options) => options.success?.({ confirm: true }),
  setClipboardData: (options) => {
    clipboard.push(options.data)
    options.success?.()
  },
  previewImage: (options) => previews.push(options),
  showShareImageMenu: (options) => {
    shareMenuCalls.push(options)
    queueMicrotask(() => {
      if (shareMenuMode === 'cancel') options.fail?.({ errMsg: 'showShareImageMenu:fail cancel' })
      else if (shareMenuMode === 'error') options.fail?.({ errMsg: 'showShareImageMenu:fail not supported' })
      else options.success?.()
    })
  },
  requirePrivacyAuthorize: (options) => options.success?.(),
  saveImageToPhotosAlbum: (options) => {
    savedAlbum.push(options.filePath)
    queueMicrotask(() => options.success?.())
  },
  getImageInfo: (options) => queueMicrotask(() => options.success?.({ path: options.src })),
  canvasToTempFilePath: (options) =>
    queueMicrotask(() => options.success?.({ tempFilePath: '/tmp/poster-out.png' })),
  downloadFile: (options) => {
    downloads.push(options.url)
    queueMicrotask(() => {
      if ((wxacodeFails && options.url.includes('/wxacode')) || failUrls.has(options.url)) {
        options.success?.({ statusCode: 500, tempFilePath: '' })
        return
      }
      options.success?.({ statusCode: 200, tempFilePath: '/tmp/dl-' + downloads.length + '.png' })
    })
  },
  createSelectorQuery,
  request: (options) => {
    const url = new URL(options.url)
    const route = url.pathname.replace(/^\/api/, '') + url.search
    requests.push({ method: options.method || 'GET', route })
    const hit = responders.find((entry) => entry.match(options.method || 'GET', route))
    assert.ok(hit, `Unexpected request: ${options.method || 'GET'} ${route}`)
    const res = hit.handle(route)
    queueMicrotask(() => options.success({ statusCode: res.status || 200, data: res.data }))
  },
}

const { config } = require('../miniprogram/config.ts')
Object.assign(config, { apiBase: 'https://poster.test/api', developmentLogin: false })

const { shopShare } = require('../miniprogram/services/sharing.ts')
const { defaultSettings, publicSettings } = require('../miniprogram/services/models.ts')

function mountPage(file) {
  delete require.cache[require.resolve(file)]
  require(file)
  const inst = {
    ...pageDefinition,
    data: JSON.parse(JSON.stringify(pageDefinition.data)),
    setData(patch) {
      Object.assign(this.data, patch)
    },
  }
  return inst
}

function mountComponent(file, initialProps = {}, onEvent = null) {
  delete require.cache[require.resolve(file)]
  require(file)
  const events = []
  const data = {
    ...Object.fromEntries(
      Object.entries(componentDefinition.properties || {}).map(([k, v]) => [k, v.value]),
    ),
    ...JSON.parse(JSON.stringify(componentDefinition.data || {})),
    ...initialProps,
  }
  const inst = {
    data,
    properties: data,
    createSelectorQuery,
    triggerEvent(name, detail) {
      events.push({ name, detail })
      onEvent?.(name, detail)
    },
    setData(patch) {
      Object.assign(this.data, patch)
      Object.assign(this.properties, patch)
    },
    events,
  }
  for (const [k, fn] of Object.entries(componentDefinition.methods || {})) {
    inst[k] = fn
  }
  return {
    inst,
    lifetimes: componentDefinition.lifetimes || {},
    pageLifetimes: componentDefinition.pageLifetimes || {},
    observers: componentDefinition.observers || {},
  }
}

function mountBottomSheet(overlayScope, onClose) {
  const mounted = mountComponent(
    '../miniprogram/components/bottom-sheet/bottom-sheet.ts',
    { overlayScope },
    (name) => {
      if (name === 'close') onClose?.()
    },
  )
  return {
    ...mounted,
    syncVisible(visible) {
      mounted.inst.setData({ visible })
      mounted.observers.visible?.call(mounted.inst, visible)
    },
    pageHide() {
      mounted.pageLifetimes.hide?.call(mounted.inst)
    },
    pageShow() {
      mounted.pageLifetimes.show?.call(mounted.inst)
    },
  }
}

const flush = () => new Promise((r) => setTimeout(r, 30))

;(async () => {
  // 1. shopShare defaults and custom real cover override
  const defShare = shopShare({ name: '闰姐的沙发衣橱', tagline: '让旧沙发焕然一新' })
  assert.equal(defShare.imageUrl, '/assets/hero-cream-v1.jpg')
  const customShare = shopShare({ name: '闰姐的沙发衣橱' }, 'https://poster.test/media/hero.jpg')
  assert.equal(customShare.imageUrl, 'https://poster.test/media/hero.jpg')

  // 2. Detail page: 32-hex scene decoding, slider comparison, WeChat sheet, poster trigger, real share cover
  const hexId = '0123456789abcdef0123456789abcdef'
  const casePayload = {
    id: 'c_' + hexId,
    kind: 'case',
    title: '米白裙边 · 组合换新',
    category: '组合',
    style: '简约素色',
    description: '手工量体打版，全拆可洗。',
    images: [
      {
        id: 'img_after_1',
        url: 'https://poster.test/api/media/after1/file',
        thumbnailUrl: 'https://poster.test/api/media/after1/file?variant=thumb',
      },
      {
        id: 'img_after_2',
        url: 'https://poster.test/api/media/after2/file',
        thumbnailUrl: 'https://poster.test/api/media/after2/file?variant=thumb',
      },
      {
        id: 'img_after_3',
        url: 'https://poster.test/api/media/after3/file',
        thumbnailUrl: 'https://poster.test/api/media/after3/file?variant=thumb',
      },
    ],
    beforeImages: [
      {
        id: 'img_before_1',
        url: 'https://poster.test/api/media/before1/file',
        thumbnailUrl: 'https://poster.test/api/media/before1/file?variant=thumb',
      },
    ],
  }
  const shopSettings = {
    name: '闰姐的沙发衣橱',
    tagline: '换个沙发套，家里新模样。',
    introduction: '在家做沙发套十几年。',
    phone: '13800000000',
    serviceArea: '春和镇及周边村庄',
    wechatId: 'runjie_sofa_88',
    wechatQr: {
      id: 'm_qr',
      url: 'https://poster.test/api/media/qr/file',
      thumbnailUrl: 'https://poster.test/api/media/qr/file?variant=thumb',
    },
  }

  responders = [
    { match: (m, r) => m === 'GET' && r === '/content/c_' + hexId, handle: () => ({ data: casePayload }) },
    { match: (m, r) => m === 'GET' && r === '/content/c_legacy99', handle: () => ({ data: { ...casePayload, id: 'c_legacy99' } }) },
    { match: (m, r) => m === 'GET' && r === '/settings', handle: () => ({ data: shopSettings }) },
  ]

  const detail = mountPage('../miniprogram/pages/detail/detail.ts')
  detail.onLoad({ scene: hexId })
  await detail.pendingLoad
  assert.equal(detail.id, 'c_' + hexId)
  assert.equal(detail.data.compareMode, 'split')
  assert.equal(detail.data.compareBefore, false)
  assert.equal(detail.data.compareSplit, 50)
  assert.deepEqual(detail.data.posterTags, ['组合', '简约素色'])
  assert.deepEqual(detail.data.posterImages, [
    'https://poster.test/api/media/after1/file?variant=thumb',
    'https://poster.test/api/media/after2/file?variant=thumb',
    'https://poster.test/api/media/after3/file?variant=thumb',
  ])

  detail.showComparison({ currentTarget: { dataset: { group: 'before' } } })
  assert.equal(detail.data.compareBefore, true)
  assert.equal(detail.data.compareMode, 'before')
  detail.showComparison({ currentTarget: { dataset: { group: 'split' } } })
  assert.equal(detail.data.compareBefore, false)
  assert.equal(detail.data.compareMode, 'split')

  // Touch drag bounds (compare-stage left=20, width=200)
  detail.compareTouchStart({ touches: [{ clientX: 120 }] })
  assert.equal(detail.data.compareTouched, true)
  assert.equal(detail.data.compareSplit, 50)
  detail.compareTouchMove({ touches: [{ clientX: 180 }] })
  assert.equal(detail.data.compareSplit, 80)
  detail.compareTouchMove({ touches: [{ clientX: -10 }] })
  assert.equal(detail.data.compareSplit, 8)
  detail.compareTouchMove({ touches: [{ clientX: 400 }] })
  assert.equal(detail.data.compareSplit, 92)

  // WeChat sheet & Poster modal transitions
  detail.openWechat()
  assert.equal(detail.data.wechatSheet, true)
  detail.copyWechat()
  assert.equal(clipboard.at(-1), 'runjie_sofa_88')
  detail.openPoster()
  assert.equal(detail.data.posterOpen, true)
  assert.equal(detail.data.wechatSheet, false)
  detail.closePoster()
  assert.equal(detail.data.posterOpen, false)

  // Share cover uses real thumbnail URL and draftPreview guards it
  const shared = detail.onShareAppMessage()
  assert.equal(shared.imageUrl, 'https://poster.test/api/media/after1/file?variant=thumb')
  assert.equal(shared.path, '/pages/detail/detail?id=c_' + hexId)
  assert.equal(detail.onShareTimeline().imageUrl, 'https://poster.test/api/media/after1/file?variant=thumb')

  detail.setData({ draftPreview: true })
  assert.equal(detail.onShareAppMessage().path, '/pages/index/index')

  // Legacy short scene without 32-hex prefix
  const legacy = mountPage('../miniprogram/pages/detail/detail.ts')
  legacy.onLoad({ scene: encodeURIComponent('c_legacy99') })
  await legacy.pendingLoad
  assert.equal(legacy.id, 'c_legacy99')

  const invalidEntry = mountPage('../miniprogram/pages/detail/detail.ts')
  const beforeInvalidEntry = requests.length
  assert.doesNotThrow(() => invalidEntry.onLoad({ scene: '%E4%B8' }))
  assert.equal(invalidEntry.data.loading, false)
  assert.equal(invalidEntry.data.unavailable, true)
  assert.match(invalidEntry.data.error, /案例入口无效/)
  assert.equal(requests.length, beforeInvalidEntry)
  storage.set('rj_catalog_kind', 'fabric')
  invalidEntry.catalog()
  assert.equal(storage.get('rj_catalog_kind'), 'case')
  storage.delete('rj_catalog_kind')

  // 3. Home page shop poster modal & real cover share
  const indexPage = mountPage('../miniprogram/pages/index/index.ts')
  indexPage.setData({
    settings: shopSettings,
    heroSlides: [
      { id: 's0', src: 'https://poster.test/api/media/hero-slide-0/file', alt: '实拍0', kind: 'case' },
      { id: 's1', src: 'https://poster.test/api/media/hero-slide/file', alt: '实拍', kind: 'case' },
      { id: 's2', src: 'https://poster.test/api/media/hero-slide-2/file', alt: '实拍2', kind: 'case' },
    ],
    heroIndex: 1,
  })
  indexPage.service()
  assert.equal(indexPage.data.sheetVisible, true)
  indexPage.openPoster()
  assert.equal(indexPage.data.sheetVisible, false)
  assert.equal(indexPage.data.posterOpen, true)
  assert.deepEqual(indexPage.data.posterImages, [
    'https://poster.test/api/media/hero-slide/file',
    'https://poster.test/api/media/hero-slide-0/file',
    'https://poster.test/api/media/hero-slide-2/file',
  ])
  assert.equal(indexPage.onShareAppMessage().imageUrl, 'https://poster.test/api/media/hero-slide/file')
  assert.equal(indexPage.onShareTimeline().imageUrl, 'https://poster.test/api/media/hero-slide/file')
  indexPage.onHide()
  assert.equal(indexPage.data.posterOpen, false)
  assert.equal(indexPage.data.sheetVisible, false)

  // 4. share-poster editorial layouts: calm default single -> Before/After pair -> 3-photo collage -> cover picker -> reset
  wxacodeFails = false
  failUrls = new Set()

  // 4a. Default 'single' layout on multi-photo Before/After case (1 before + 6 after)
  const dlBeforeSingle = downloads.length
  const { inst: posterMany, lifetimes: lifeMany } = mountComponent('../miniprogram/components/share-poster/share-poster.ts', {
    visible: true,
    mode: 'case',
    caseId: 'c_many',
    title: '奶油风七图案例',
    subtitle: '手工量体打版，全拆可洗',
    phone: '138 0013 8000',
    wechatId: shopSettings.wechatId,
    serviceArea: shopSettings.serviceArea,
    beforeUrl: 'https://poster.test/api/media/before-many/file',
    images: [
      'https://poster.test/api/media/m1/file',
      'https://poster.test/api/media/m2/file',
      'https://poster.test/api/media/m3/file',
      'https://poster.test/api/media/m4/file',
      'https://poster.test/api/media/m5/file',
      'https://poster.test/api/media/m6/file',
    ],
  })
  await posterMany.generate(true)
  await flush()
  const singleDownloads = downloads.slice(dlBeforeSingle).filter((u) => !u.includes('/wxacode'))
  assert.equal(posterMany.data.layoutStyle, 'single')
  assert.equal(posterMany.data.canCollage, true)
  assert.equal(posterMany.data.hasBefore, true)
  assert.equal(posterMany.data.coverChoices.length, 6)
  assert.equal(singleDownloads.length, 1, 'Default single layout downloads only 1 photo')
  assert.equal(lastCanvas.height, 544 * 2)
  assert.equal(lastCanvas.drawCalls.length, 2)
  assert.ok(lastCanvas.textCalls.includes('共 7 张实拍'))
  assert.ok(!lastCanvas.textCalls.includes('换套前'))
  const phoneLine = getPhoneLine(lastCanvas)
  assert.equal(phoneLine.number, '13800138000')
  const centers = phoneLine.glyphs.map(({ x, width }) => x + width / 2)
  assert.ok(centers.slice(1).every((x, index) => x - centers[index] === centers[1] - centers[0]))
  const wechatLine = lastCanvas.textPositions.find(({ text }) => text === `微信：${shopSettings.wechatId}`)
  assert.equal(wechatLine?.x, phoneLine.label.x)
  assert.equal(wechatLine?.y, phoneLine.label.y + 18)
  assert.ok(!lastCanvas.textCalls.includes(shopSettings.serviceArea))

  // 4b. Toggle to Before/After collage -> strictly 2 photos + 1 QR, generous vertical gap
  const dlBeforePair = downloads.length
  posterMany.switchLayout({ currentTarget: { dataset: { style: 'collage' } } })
  await flush()
  assert.equal(posterMany.data.generating, false)
  assert.equal(posterMany.data.layoutStyle, 'collage')
  const pairDownloads = downloads.slice(dlBeforePair).filter((u) => !u.includes('/wxacode'))
  assert.equal(pairDownloads.length, 2)
  assert.equal(lastCanvas.height, 598 * 2)
  assert.equal(lastCanvas.drawCalls.length, 3)
  assert.ok(lastCanvas.drawCalls[1].dy >= lastCanvas.drawCalls[0].dy + lastCanvas.drawCalls[0].dh + 8)
  assert.ok(lastCanvas.textCalls.includes('换套后'))
  assert.ok(lastCanvas.textCalls.includes('换套前'))
  assert.ok(lastCanvas.textCalls.includes('共 7 张实拍'))
  assert.equal(getPhoneLine(lastCanvas).number, phoneLine.number)

  // Select cover index 1 while in collage mode switches hero cleanly
  posterMany.selectCover({ currentTarget: { dataset: { index: 1 } } })
  await flush()
  assert.equal(posterMany.data.selectedCoverIndex, 1)
  assert.equal(lastCanvas.height, 598 * 2)
  assert.equal(lastCanvas.drawCalls.length, 3)

  // Changing item props resets layoutStyle to 'single' and selectedCoverIndex to 0
  posterMany.setData({
    caseId: 'c_other',
    beforeUrl: '',
    coverUrl: 'https://poster.test/api/media/other1/file',
    images: ['https://poster.test/api/media/other1/file'],
  })
  await posterMany.generate(false)
  await flush()
  assert.equal(posterMany.data.layoutStyle, 'single')
  assert.equal(posterMany.data.selectedCoverIndex, 0)
  assert.equal(posterMany.data.canCollage, false)
  assert.equal(lastCanvas.height, 544 * 2)
  assert.equal(lastCanvas.drawCalls.length, 2)
  lifeMany.detached?.call(posterMany)

  // 4c. Collage without beforeUrl (5 after photos) -> strictly max 3 photos (1 hero + 2 side-by-side tiles) + '+2 张'
  const dlBeforeTrio = downloads.length
  const { inst: posterTrio, lifetimes: lifeTrio } = mountComponent('../miniprogram/components/share-poster/share-poster.ts', {
    visible: true,
    mode: 'case',
    caseId: 'c_trio5',
    title: '五图无旧照精选拼图',
    images: [
      'https://poster.test/api/media/a1/file',
      'https://poster.test/api/media/a2/file',
      'https://poster.test/api/media/a3/file',
      'https://poster.test/api/media/a4/file',
      'https://poster.test/api/media/a5/file',
    ],
  })
  await posterTrio.generate(true)
  await flush()
  assert.equal(posterTrio.data.hasBefore, false)
  assert.equal(posterTrio.data.canCollage, true)
  assert.equal(lastCanvas.height, 544 * 2)

  posterTrio.switchLayout({ currentTarget: { dataset: { style: 'collage' } } })
  await flush()
  const trioDownloads = downloads.slice(dlBeforeTrio + 1).filter((u) => !u.includes('/wxacode'))
  assert.equal(trioDownloads.length, 3)
  assert.equal(lastCanvas.height, 598 * 2)
  assert.equal(lastCanvas.drawCalls.length, 4)
  assert.equal(lastCanvas.drawCalls[1].dy, lastCanvas.drawCalls[2].dy)
  assert.ok(lastCanvas.drawCalls[2].dx >= lastCanvas.drawCalls[1].dx + lastCanvas.drawCalls[1].dw + 6)
  assert.ok(lastCanvas.textCalls.includes('+2 张'))

  // Selecting cover index 1 while in 3-photo collage redraws with chosen cover and no duplicate in strip
  posterTrio.selectCover({ currentTarget: { dataset: { index: 1 } } })
  await flush()
  assert.equal(posterTrio.data.selectedCoverIndex, 1)
  assert.equal(lastCanvas.height, 598 * 2)
  assert.equal(lastCanvas.drawCalls.length, 4)
  lifeTrio.detached?.call(posterTrio)

  // 4d. Partial secondary download failure degrades smoothly without throwing
  failUrls = new Set(['https://poster.test/api/media/fail-sec/file'])
  const { inst: posterPartial, lifetimes: lifePartial } = mountComponent('../miniprogram/components/share-poster/share-poster.ts', {
    visible: true,
    mode: 'case',
    caseId: 'c_partial',
    title: '部分失败降级',
    coverUrl: 'https://poster.test/api/media/ok1/file',
    images: [
      'https://poster.test/api/media/ok1/file',
      'https://poster.test/api/media/fail-sec/file',
      'https://poster.test/api/media/ok2/file',
    ],
  })
  await posterPartial.generate(true)
  await flush()
  posterPartial.switchLayout({ currentTarget: { dataset: { style: 'collage' } } })
  await flush()
  assert.equal(posterPartial.data.posterPath, '/tmp/poster-out.png')
  assert.equal(lastCanvas.height, 598 * 2)
  assert.equal(lastCanvas.drawCalls.length, 3)
  lifePartial.detached?.call(posterPartial)
  failUrls = new Set()

  // 5. Native showShareImageMenu + fallbacks
  const { inst: posterMenu, lifetimes: lifeMenu } = mountComponent('../miniprogram/components/share-poster/share-poster.ts', {
    visible: true,
    mode: 'case',
    caseId: 'c_' + hexId,
    title: '米白裙边 · 组合换新',
    subtitle: '手工量体打版',
    tags: ['组合', '简约素色'],
    coverUrl: 'https://poster.test/api/media/after1/file',
    beforeUrl: 'https://poster.test/api/media/before1/file',
    wechatQrUrl: 'https://poster.test/api/media/qr/file',
  })
  await posterMenu.generate(false)
  await flush()
  assert.equal(posterMenu.data.qrKind, 'wxacode')
  assert.equal(posterMenu.data.posterPath, '/tmp/poster-out.png')
  assert.ok(downloads.some((u) => u.endsWith('/api/wxacode?caseId=c_' + hexId)))
  await posterMenu.savePoster()
  assert.equal(savedAlbum.at(-1), '/tmp/poster-out.png')

  shareMenuCalls.length = 0
  const albumBeforeMenu = savedAlbum.length
  shareMenuMode = 'success'
  await posterMenu.sharePoster()
  assert.equal(shareMenuCalls.length, 1)
  assert.deepEqual(shareMenuCalls[0].path, '/tmp/poster-out.png')
  assert.equal(shareMenuCalls[0].needShowEntrance, true)
  assert.equal(shareMenuCalls[0].entrancePath, '/pages/detail/detail?id=c_' + hexId)
  assert.equal(savedAlbum.length, albumBeforeMenu, 'Native share menu skips duplicate album save on success')

  // Cancel in share menu does not trigger fallback album save
  shareMenuMode = 'cancel'
  await posterMenu.sharePoster()
  assert.equal(savedAlbum.length, albumBeforeMenu)

  // Non-cancel error falls back to saveImageToPhotosAlbum
  shareMenuMode = 'error'
  await posterMenu.sharePoster()
  assert.equal(savedAlbum.length, albumBeforeMenu + 1)

  // Removed showShareImageMenu (older client) falls back directly to saveImageToPhotosAlbum
  const origShareMenu = global.wx.showShareImageMenu
  delete global.wx.showShareImageMenu
  await posterMenu.sharePoster()
  assert.equal(savedAlbum.length, albumBeforeMenu + 2)
  global.wx.showShareImageMenu = origShareMenu
  lifeMenu.detached?.call(posterMenu)

  // 6. wechatQrUrl fallback & typographic seal fallback: skips showShareImageMenu
  wxacodeFails = true
  shareMenuCalls.length = 0
  shareMenuMode = 'success'
  const formattedPhone = '+86 (010) 8888-8888 8888'
  const { inst: poster2 } = mountComponent('../miniprogram/components/share-poster/share-poster.ts', {
    visible: true,
    mode: 'shop',
    caseId: '',
    title: '闰姐的沙发衣橱',
    phone: formattedPhone,
    coverUrl: '/assets/hero-cream-v1.jpg',
    wechatQrUrl: 'https://poster.test/api/media/qr/file',
  })
  await poster2.generate(true)
  await flush()
  assert.equal(poster2.data.qrKind, 'wechat')
  const formattedLine = getPhoneLine(lastCanvas)
  assert.equal(formattedLine.number, formattedPhone)
  const lastGlyph = formattedLine.glyphs.at(-1)
  assert.ok(lastGlyph.x + lastGlyph.width <= lastCanvas.drawCalls.at(-1).dx - 16)
  const albumBeforeWechatQr = savedAlbum.length
  await poster2.sharePoster()
  assert.equal(shareMenuCalls.length, 0, 'Personal WeChat QR skips Moments share menu')
  assert.equal(savedAlbum.length, albumBeforeWechatQr + 1)

  const { inst: poster3 } = mountComponent('../miniprogram/components/share-poster/share-poster.ts', {
    visible: true,
    mode: 'shop',
    caseId: '',
    title: '闰姐的沙发衣橱',
    coverUrl: '/assets/hero-cream-v1.jpg',
    wechatQrUrl: '',
  })
  await poster3.generate(true)
  await flush()
  assert.equal(poster3.data.qrKind, '')
  assert.equal(poster3.data.posterPath, '/tmp/poster-out.png')
  assert.ok(lastCanvas.textCalls.includes('按沙发实测尺寸一针一线定制'))

  // 7. Production OSS regression: url & thumbnailUrl fail wx.downloadFile (307 to OSS), while previewUrl succeeds
  wxacodeFails = false
  const ossCasePayload = {
    id: 'c_oss_case',
    kind: 'case',
    title: '银灰花边 · 转角换新',
    category: '转角',
    style: '蕾丝花边',
    description: '银灰色套面搭配浅色蕾丝花边。',
    images: [
      {
        id: 'oss_a1',
        url: 'https://poster.test/api/media/oss-a1/file',
        thumbnailUrl: 'https://poster.test/api/media/oss-a1/file?variant=thumb',
        previewUrl: 'https://poster.test/api/media/oss-a1/file?variant=preview',
      },
      {
        id: 'oss_a2',
        url: 'https://poster.test/api/media/oss-a2/file',
        thumbnailUrl: 'https://poster.test/api/media/oss-a2/file?variant=thumb',
        previewUrl: 'https://poster.test/api/media/oss-a2/file?variant=preview',
      },
    ],
    beforeImages: [
      {
        id: 'oss_b1',
        url: 'https://poster.test/api/media/oss-b1/file',
        thumbnailUrl: 'https://poster.test/api/media/oss-b1/file?variant=thumb',
        previewUrl: 'https://poster.test/api/media/oss-b1/file?variant=preview',
      },
    ],
  }
  const ossSettings = {
    ...shopSettings,
    wechatQr: {
      id: 'm_oss_qr',
      url: 'https://poster.test/api/media/oss-qr/file',
      thumbnailUrl: 'https://poster.test/api/media/oss-qr/file?variant=thumb',
      previewUrl: 'https://poster.test/api/media/oss-qr/file?variant=preview',
    },
  }
  failUrls = new Set([
    'https://poster.test/api/media/oss-a1/file',
    'https://poster.test/api/media/oss-a1/file?variant=thumb',
    'https://poster.test/api/media/oss-a2/file',
    'https://poster.test/api/media/oss-a2/file?variant=thumb',
    'https://poster.test/api/media/oss-b1/file',
    'https://poster.test/api/media/oss-b1/file?variant=thumb',
    'https://poster.test/api/media/oss-qr/file',
    'https://poster.test/api/media/oss-qr/file?variant=thumb',
  ])
  responders = [
    { match: (m, r) => m === 'GET' && r === '/content/c_oss_case', handle: () => ({ data: ossCasePayload }) },
    { match: (m, r) => m === 'GET' && r === '/settings', handle: () => ({ data: ossSettings }) },
    { match: (m, r) => m === 'GET' && r.startsWith('/content?kind=case'), handle: () => ({ data: [ossCasePayload] }) },
    { match: (m, r) => m === 'GET' && r === '/home-carousel', handle: () => ({ data: [] }) },
    { match: (m, r) => m === 'GET' && r.startsWith('/content?kind=fabric'), handle: () => ({ data: [] }) },
  ]

  const ossDetail = mountPage('../miniprogram/pages/detail/detail.ts')
  ossDetail.onLoad({ id: 'c_oss_case' })
  await ossDetail.pendingLoad
  assert.deepEqual(ossDetail.data.posterImages, [
    'https://poster.test/api/media/oss-a1/file?variant=thumb',
    'https://poster.test/api/media/oss-a2/file?variant=thumb',
  ])
  assert.deepEqual(ossDetail.data.posterDownloadUrls, [
    'https://poster.test/api/media/oss-a1/file?variant=preview',
    'https://poster.test/api/media/oss-a2/file?variant=preview',
  ])

  const dlBeforeOssSingle = downloads.length
  const { inst: ossPoster, lifetimes: lifeOss } = mountComponent('../miniprogram/components/share-poster/share-poster.ts', {
    visible: true,
    mode: 'case',
    caseId: ossCasePayload.id,
    title: ossCasePayload.title,
    coverUrl: ossCasePayload.images[0].thumbnailUrl,
    coverDownloadUrl: ossCasePayload.images[0].previewUrl,
    beforeUrl: ossCasePayload.beforeImages[0].thumbnailUrl,
    beforeDownloadUrl: ossCasePayload.beforeImages[0].previewUrl,
    images: ossDetail.data.posterImages,
    downloadUrls: ossDetail.data.posterDownloadUrls,
    wechatQrUrl: ossSettings.wechatQr.previewUrl,
  })
  await ossPoster.generate(true)
  await flush()
  const ossSingleDls = downloads.slice(dlBeforeOssSingle).filter((u) => !u.includes('/wxacode'))
  assert.deepEqual(ossSingleDls, ['https://poster.test/api/media/oss-a1/file?variant=preview'])
  assert.equal(lastCanvas.drawCalls.length, 2)
  assert.notEqual(lastCanvas.drawCalls[0].src, '/assets/hero-cream-v1.jpg')

  // Switch to cover index 1 + collage -> both after2 & before1 download via variant=preview without fallback
  const dlBeforeOssCollage = downloads.length
  ossPoster.selectCover({ currentTarget: { dataset: { index: 1 } } })
  await flush()
  ossPoster.switchLayout({ currentTarget: { dataset: { style: 'collage' } } })
  await flush()
  const ossCollageDls = downloads.slice(dlBeforeOssCollage).filter((u) => !u.includes('/wxacode'))
  assert.ok(ossCollageDls.includes('https://poster.test/api/media/oss-a2/file?variant=preview'))
  assert.ok(ossCollageDls.includes('https://poster.test/api/media/oss-b1/file?variant=preview'))
  assert.equal(lastCanvas.drawCalls.length, 3)
  assert.ok(lastCanvas.drawCalls.every((call) => call.src !== '/assets/hero-cream-v1.jpg'))

  // When wxacode fails, wechatQrUrl (previewUrl) still renders on Canvas
  wxacodeFails = true
  await ossPoster.generate(true)
  await flush()
  assert.equal(ossPoster.data.qrKind, 'wechat')
  assert.ok(downloads.includes('https://poster.test/api/media/oss-qr/file?variant=preview'))
  lifeOss.detached?.call(ossPoster)

  // Home page shop poster pairs thumbnailUrl (display) with previewUrl (Canvas download)
  const ossIndex = mountPage('../miniprogram/pages/index/index.ts')
  await ossIndex.load()
  ossIndex.openPoster()
  assert.deepEqual(ossIndex.data.posterImages, [
    'https://poster.test/api/media/oss-a1/file?variant=thumb',
  ])
  assert.deepEqual(ossIndex.data.posterDownloadUrls, [
    'https://poster.test/api/media/oss-a1/file?variant=preview',
  ])
  assert.equal(ossIndex.data.caseCoverDownload, 'https://poster.test/api/media/oss-a1/file?variant=preview')

  failUrls = new Set()
  wxacodeFails = false

  // 8. Native full-screen preview (wx.previewImage) triggers BOTH Page.onHide and <bottom-sheet> pageLifetimes.hide:
  // open sheets/posters must remain open & rendered on return regardless of callback order, while real onHide still closes them.
  ossIndex.closePoster()
  const homeSheet = mountBottomSheet('index', () => {
    ossIndex.closeSheet()
    homeSheet.syncVisible(false)
  })
  ossIndex.onShow()
  ossIndex.service()
  homeSheet.syncVisible(true)
  assert.equal(ossIndex.data.sheet, 'service')
  assert.equal(ossIndex.data.sheetVisible, true)
  assert.equal(homeSheet.inst.data.rendered, true)
  assert.equal(ossIndex.data.backGuard, true)
  const previewsBeforeHomeQr = previews.length
  await ossIndex.previewWechatQr()
  assert.equal(previews.length, previewsBeforeHomeQr + 1)
  // Order A: Page.onHide fires first, then <bottom-sheet> pageLifetimes.hide fires
  ossIndex.onHide()
  homeSheet.pageHide()
  assert.equal(ossIndex.data.sheetVisible, true, 'QR fullscreen preview must not close home service sheet')
  assert.equal(homeSheet.inst.data.rendered, true, '<bottom-sheet> must stay rendered during QR preview')
  assert.equal(ossIndex.data.sheet, 'service')
  assert.equal(ossIndex.data.backGuard, false, 'backGuard disarms while native preview is active')
  ossIndex.onShow()
  homeSheet.pageShow()
  assert.equal(ossIndex.data.sheetVisible, true)
  assert.equal(homeSheet.inst.data.rendered, true)
  assert.equal(ossIndex.data.sheet, 'service')
  assert.equal(ossIndex.data.backGuard, true, 'backGuard re-arms on return to open home service sheet')
  homeSheet.pageHide()
  ossIndex.onHide()
  assert.equal(ossIndex.data.sheetVisible, false, 'Real tab switch after return still closes home service sheet')
  assert.equal(homeSheet.inst.data.rendered, false)
  assert.equal(ossIndex.data.backGuard, false)

  // Home poster modal survives previewPoster() full-screen zoom
  ossIndex.onShow()
  ossIndex.openPoster()
  assert.equal(ossIndex.data.posterOpen, true)
  assert.equal(ossIndex.data.backGuard, true)
  poster3.previewPoster()
  ossIndex.onHide()
  assert.equal(ossIndex.data.posterOpen, true)
  assert.equal(ossIndex.data.backGuard, false)
  ossIndex.onShow()
  assert.equal(ossIndex.data.posterOpen, true)
  assert.equal(ossIndex.data.backGuard, true)
  ossIndex.onHide()
  assert.equal(ossIndex.data.posterOpen, false)

  // Detail WeChat QR sheet survives previewWechatQr() when <bottom-sheet> pageLifetimes.hide fires BEFORE Page.onHide
  const detailSheet = mountBottomSheet('detail', () => {
    ossDetail.closeWechat()
    detailSheet.syncVisible(false)
  })
  ossDetail.openWechat()
  detailSheet.syncVisible(true)
  assert.equal(ossDetail.data.wechatSheet, true)
  assert.equal(detailSheet.inst.data.rendered, true)
  await ossDetail.previewWechatQr()
  // Order B: <bottom-sheet> pageLifetimes.hide fires first, then Page.onHide fires
  detailSheet.pageHide()
  ossDetail.onHide()
  assert.equal(ossDetail.data.wechatSheet, true)
  assert.equal(detailSheet.inst.data.rendered, true)
  detailSheet.pageShow()
  ossDetail.onShow()
  assert.equal(ossDetail.data.wechatSheet, true)
  assert.equal(detailSheet.inst.data.rendered, true)
  detailSheet.pageHide()
  ossDetail.onHide()
  assert.equal(ossDetail.data.wechatSheet, false)
  assert.equal(detailSheet.inst.data.rendered, false)

  // Mine service sheet survives previewWechatQr() with mounted <bottom-sheet>
  const ossMine = mountPage('../miniprogram/pages/mine/mine.ts')
  ossMine.load = async () => {}
  ossMine.loadProfile = async () => {}
  ossMine.setData({ settings: ossSettings })
  const mineSheet = mountBottomSheet('mine', () => {
    ossMine.closeService()
    mineSheet.syncVisible(false)
  })
  ossMine.onShow()
  ossMine.service()
  mineSheet.syncVisible(true)
  assert.equal(ossMine.data.serviceSheet, true)
  await ossMine.previewWechatQr()
  mineSheet.pageHide()
  ossMine.onHide()
  assert.equal(ossMine.data.serviceSheet, true)
  assert.equal(mineSheet.inst.data.rendered, true)
  ossMine.onShow()
  mineSheet.pageShow()
  assert.equal(ossMine.data.serviceSheet, true)
  assert.equal(mineSheet.inst.data.rendered, true)
  assert.equal(ossMine.data.backGuard, true)
  ossMine.onHide()
  mineSheet.pageHide()
  assert.equal(ossMine.data.serviceSheet, false)
  assert.equal(mineSheet.inst.data.rendered, false)

  // Order detail WeChat QR sheet survives previewWechatQr() with mounted <bottom-sheet>
  const ossOrder = mountPage('../miniprogram/pages/order/order.ts')
  ossOrder.load = async () => true
  ossOrder.setData({ settings: ossSettings })
  const orderSheet = mountBottomSheet('order', () => {
    ossOrder.closeWechat()
    orderSheet.syncVisible(false)
  })
  ossOrder.openWechat()
  orderSheet.syncVisible(true)
  await ossOrder.previewWechatQr()
  orderSheet.pageHide()
  ossOrder.onHide()
  assert.equal(ossOrder.data.wechatSheet, true)
  assert.equal(orderSheet.inst.data.rendered, true)
  ossOrder.onShow()
  orderSheet.pageShow()
  assert.equal(ossOrder.data.wechatSheet, true)
  assert.equal(orderSheet.inst.data.rendered, true)
  orderSheet.pageHide()
  ossOrder.onHide()
  assert.equal(ossOrder.data.wechatSheet, false)
  assert.equal(orderSheet.inst.data.rendered, false)

  // 9. Legacy shop name upgrade ('闰姐沙发换衣铺' -> '闰姐的沙发衣橱') while preserving custom names
  assert.equal(
    publicSettings({ ...defaultSettings, name: '闰姐沙发换衣铺' }).name,
    '闰姐的沙发衣橱',
  )
  assert.equal(
    publicSettings({ ...defaultSettings, name: '沙发套工作室' }).name,
    '沙发套工作室',
  )
  assert.match(shopShare({ name: '闰姐沙发换衣铺', tagline: '换个沙发套' }).title, /^闰姐的沙发衣橱/)

  console.log('PASS: detail slider, 32-hex scene decode, real share covers, multi-photo collage, OSS previewUrl downloads, transient preview bottom-sheet preservation, shop name upgrade, and share-poster menus/fallbacks.')
})().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
