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
let responders = []
let wxacodeFails = false

global.Page = (value) => {
  pageDefinition = value
}

global.Component = (value) => {
  componentDefinition = value
}

function createMockCanvas() {
  return {
    width: 0,
    height: 0,
    getContext: () => ({
      setTransform() {},
      fillRect() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      arcTo() {},
      closePath() {},
      fill() {},
      stroke() {},
      clip() {},
      save() {},
      restore() {},
      setLineDash() {},
      fillText() {},
      drawImage() {},
      measureText: (text) => ({ width: String(text || '').length * 7 }),
    }),
    createImage() {
      const img = { width: 800, height: 600, onload: null, onerror: null }
      Object.defineProperty(img, 'src', {
        set(val) {
          queueMicrotask(() => (val ? img.onload?.() : img.onerror?.()))
        },
      })
      return img
    },
  }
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
        cb?.([{ node: createMockCanvas(), width: 375, height: 530 }])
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
      if (wxacodeFails && options.url.includes('/wxacode')) {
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

function mountComponent(file, initialProps = {}) {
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
  return { inst, lifetimes: componentDefinition.lifetimes || {} }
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

  // 3. Home page shop poster modal & real cover share
  const indexPage = mountPage('../miniprogram/pages/index/index.ts')
  indexPage.setData({
    settings: shopSettings,
    heroSlides: [{ id: 's1', src: 'https://poster.test/api/media/hero-slide/file', alt: '实拍', kind: 'case' }],
    heroIndex: 0,
  })
  indexPage.service()
  assert.equal(indexPage.data.sheetVisible, true)
  indexPage.openPoster()
  assert.equal(indexPage.data.sheetVisible, false)
  assert.equal(indexPage.data.posterOpen, true)
  assert.equal(indexPage.onShareAppMessage().imageUrl, 'https://poster.test/api/media/hero-slide/file')
  assert.equal(indexPage.onShareTimeline().imageUrl, 'https://poster.test/api/media/hero-slide/file')
  indexPage.onHide()
  assert.equal(indexPage.data.posterOpen, false)
  assert.equal(indexPage.data.sheetVisible, false)

  // 4. share-poster component: official wxacode -> wechatQrUrl fallback -> typographic seal fallback
  wxacodeFails = false
  const { inst: poster1, lifetimes: life1 } = mountComponent('../miniprogram/components/share-poster/share-poster.ts', {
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
  await poster1.generate(false)
  await flush()
  assert.equal(poster1.data.qrKind, 'wxacode')
  assert.equal(poster1.data.posterPath, '/tmp/poster-out.png')
  assert.ok(downloads.some((u) => u.endsWith('/api/wxacode?caseId=c_' + hexId)))
  await poster1.savePoster()
  assert.equal(savedAlbum.at(-1), '/tmp/poster-out.png')
  life1.detached?.call(poster1)

  wxacodeFails = true
  const { inst: poster2 } = mountComponent('../miniprogram/components/share-poster/share-poster.ts', {
    visible: true,
    mode: 'shop',
    caseId: '',
    title: '闰姐的沙发衣橱',
    coverUrl: '/assets/hero-cream-v1.jpg',
    wechatQrUrl: 'https://poster.test/api/media/qr/file',
  })
  await poster2.generate(true)
  await flush()
  assert.equal(poster2.data.qrKind, 'wechat')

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

  console.log('PASS: detail slider, 32-hex scene decode, real share covers, and share-poster fallbacks.')
})().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
