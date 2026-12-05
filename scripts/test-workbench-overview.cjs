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

let definition
const storage = new Map()
const requests = []
const navigations = []
const toasts = []
let responders = []

global.Page = (value) => {
  definition = value
}

global.wx = {
  getStorageSync: (key) => storage.get(key),
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: (key) => storage.delete(key),
  setNavigationBarTitle: () => {},
  pageScrollTo: () => {},
  showLoading: () => {},
  hideLoading: () => {},
  showToast: (options) => toasts.push(options),
  showModal: (options) => options.success?.({ confirm: true }),
  navigateTo: (options) => navigations.push(options.url),
  request: (options) => {
    const url = new URL(options.url)
    const route = url.pathname.replace(/^\/api/, '') + url.search
    requests.push({ method: options.method || 'GET', route, data: options.data })
    const hit = responders.find((entry) => entry.match(options.method || 'GET', route, url))
    assert.ok(hit, `Unexpected request: ${options.method || 'GET'} ${route}`)
    const res = hit.handle(route, options.data)
    queueMicrotask(() => options.success({ statusCode: res.status || 200, data: res.data }))
  },
}

const { config } = require('../miniprogram/config.ts')
Object.assign(config, {
  apiBase: 'https://overview.test/api',
  developmentLogin: true,
  developmentIdentity: 'dev-sister',
})
const { unlockAdmin } = require('../miniprogram/services/api.ts')

storage.set('rj_session', {
  token: 'session-token',
  user: { id: 'admin-user', role: 'admin' },
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  context: config.apiBase + '|dev:' + config.developmentIdentity,
})

function mountAdmin() {
  delete require.cache[require.resolve('../miniprogram/pages/admin/admin.ts')]
  require('../miniprogram/pages/admin/admin.ts')
  return {
    ...definition,
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(patch) {
      Object.assign(this.data, patch)
    },
  }
}

;(async () => {
  responders = [
    {
      match: (m, r) => m === 'POST' && r === '/admin/session',
      handle: () => ({ data: { token: 'admin-grant-token', expiresAt: new Date(Date.now() + 3_600_000).toISOString() } }),
    },
  ]
  await unlockAdmin('pass12345')

  // 1. Workbench home loads /admin/overview + pendingCount and navigates to filtered comments & popular case detail
  const overviewPayload = {
    pendingOrders: 3,
    publishedCases: 12,
    draftCases: 2,
    publishedFabrics: 6,
    recentVisitorComments: 4,
    totalLikes: 38,
    totalFavorites: 19,
    topCases: [
      {
        id: 'c_pop_1',
        title: '米白裙边 · 组合换新',
        category: '组合',
        coverUrl: 'https://overview.test/api/media/c1/file?variant=thumb',
        sort: -10,
        likeCount: 18,
        favoriteCount: 9,
        commentCount: 5,
      },
    ],
  }
  responders = [
    { match: (m, r) => m === 'GET' && r.startsWith('/admin/orders?view=pending-count'), handle: () => ({ data: { pendingCount: 3 } }) },
    { match: (m, r) => m === 'GET' && r === '/admin/overview', handle: () => ({ data: overviewPayload }) },
  ]

  const home = mountAdmin()
  await home.onShow()
  assert.equal(home.data.authorized, true)
  assert.equal(home.data.pendingCount, 3)
  assert.deepEqual(home.data.overview, overviewPayload)

  home.openSection({ currentTarget: { dataset: { section: 'comments', role: 'visitor' } } })
  assert.equal(navigations.at(-1), '/pages/admin/admin?section=comments&role=visitor')

  home.openPopularCase({ currentTarget: { dataset: { id: 'c_pop_1' } } })
  assert.equal(navigations.at(-1), '/pages/detail/detail?id=c_pop_1')

  // comments page initializes commentRole from query
  const commentsPage = mountAdmin()
  commentsPage.onLoad({ section: 'comments', role: 'visitor' })
  assert.equal(commentsPage.data.section, 'comments')
  assert.equal(commentsPage.data.commentRole, 'visitor')

  // 2. Fallback when /admin/overview returns 404 (older backend) still preserves pendingCount
  responders = [
    { match: (m, r) => m === 'GET' && r.startsWith('/admin/orders?view=pending-count'), handle: () => ({ data: { pendingCount: 2 } }) },
    { match: (m, r) => m === 'GET' && r === '/admin/overview', handle: () => ({ status: 404, data: { error: 'not found' } }) },
  ]
  const legacyHome = mountAdmin()
  await legacyHome.onShow()
  assert.equal(legacyHome.data.pendingCount, 2)
  assert.equal(legacyHome.data.overview, null)
  assert.equal(legacyHome.data.error, '')

  // 3. Pin and unpin toggle marks content updated and reloads list
  let pinFlag = false
  responders = [
    {
      match: (m, r) => m === 'GET' && r.startsWith('/admin/content?kind=case'),
      handle: () => ({
        data: {
          items: [
            { id: 'c_1', kind: 'case', title: '案例一', published: true, sort: pinFlag ? -10 : 20, images: [], beforeImages: [] },
          ],
          hasMore: false,
        },
      }),
    },
    {
      match: (m, r) => m === 'POST' && r === '/admin/content/c_1/pin',
      handle: (_r, body) => {
        pinFlag = Boolean(body.pinned)
        return { data: { id: 'c_1', kind: 'case', title: '案例一', published: true, sort: pinFlag ? -10 : 20 } }
      },
    },
  ]

  const caseList = mountAdmin()
  caseList.onLoad({ section: 'case' })
  await caseList.onShow()
  assert.equal(caseList.data.filteredContents[0].sort, 20)

  const { dataVersion } = require('../miniprogram/services/updates.ts')
  const beforeVer = dataVersion('content')
  await caseList.togglePin({ currentTarget: { dataset: { id: 'c_1', pinned: '0' } } })
  assert.equal(pinFlag, true)
  assert.equal(caseList.data.filteredContents[0].sort, -10)
  assert.equal(caseList.data.pinBusyId, '')
  assert.notEqual(dataVersion('content'), beforeVer)
  assert.equal(toasts.at(-1).title, '已置顶到最前')

  await caseList.togglePin({ currentTarget: { dataset: { id: 'c_1', pinned: '1' } } })
  assert.equal(pinFlag, false)
  assert.equal(caseList.data.filteredContents[0].sort, 20)
  assert.equal(toasts.at(-1).title, '已取消置顶')

  caseList.openContentDetail({ currentTarget: { dataset: { id: 'c_1' } } })
  assert.equal(navigations.at(-1), '/pages/detail/detail?id=c_1')

  console.log('PASS: workbench overview, comment reminder shortcut, popular case nav, and case pin/unpin.')
})().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
