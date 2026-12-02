// Run real list pages against both deployed array responses and paged responses.
const fs = require('fs')
const path = require('path')
const assert = require('assert/strict')
const ts = require('typescript')
const { listFixture, needsFollowUp } = require('./list-fixture.cjs')
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
}).outputText, file)

let definition
let legacy = false
const storage = new Map()
const requests = []
const cases = Array.from({ length: 125 }, (_, index) => ({
  id: 'case-' + index, kind: 'case', title: '案例 ' + index, category: '转角',
  style: index === 124 ? '复古花纹' : '简约素色', published: index !== 124,
  images: [{ id: 'image-' + index, url: '/photo-' + index }], beforeImages: [],
}))
const orders = Array.from({ length: 125 }, (_, index) => ({
  id: 'order-' + index, userId: 'test-user', name: '顾客 ' + index, status: 'pending',
  createdAt: '2026-11-22T00:00:00Z', images: [], mediaIds: [],
  followUp: index === 124 ? 'customer_updated' : 'contacted', replies: [],
}))
global.Page = (value) => { definition = value }
global.wx = {
  getStorageSync: (key) => storage.get(key),
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: (key) => storage.delete(key),
  getWindowInfo: () => ({ statusBarHeight: 47, windowWidth: 390, windowHeight: 670 }),
  pageScrollTo: () => {},
  setNavigationBarTitle: () => {},
  showToast: () => {},
  request: (options) => {
    requests.push(options.url)
    const url = new URL(options.url)
    const route = url.pathname.replace('/api', '')
    const params = url.searchParams
    let data
    if (route === '/me') data = { id: 'test-user', role: 'admin' }
    else if (route === '/settings') data = { phone: '', serviceArea: '' }
    else if (route === '/admin/session') data = { token: 'admin-grant', expiresAt: new Date(Date.now() + 3_600_000).toISOString() }
    else {
      const rows = route.includes('content') ? cases : orders
      if (params.get('view') === 'pending-count' && !legacy) {
        data = { pendingCount: rows.filter(needsFollowUp).length }
      } else if (!legacy && params.get('paged') === '1') {
        data = listFixture(rows, params)
      } else {
        const offset = Number(params.get('offset') || 0)
        data = rows.slice(offset, offset + Number(params.get('limit') || 30))
      }
    }
    queueMicrotask(() => options.success({ statusCode: 200, data }))
  },
}
const { config } = require('../miniprogram/config.ts')
Object.assign(config, { apiBase: 'https://paging.test/api', developmentLogin: true })
storage.set('rj_session', {
  token: 'customer-session', user: { id: 'test-user', role: 'admin' },
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  context: config.apiBase + '|dev:' + config.developmentIdentity,
})
const { unlockAdmin } = require('../miniprogram/services/api.ts')
const { fetchListPage } = require('../miniprogram/services/list-paging.ts')
const event = (dataset, detail = {}) => ({ currentTarget: { dataset }, detail })
function page(name) {
  const file = path.resolve('miniprogram/pages', name, name + '.ts')
  delete require.cache[file]
  require(file)
  const instance = { ...definition, data: structuredClone(definition.data) }
  instance.setData = (values) => Object.assign(instance.data, values)
  return instance
}

;(async () => {
  await unlockAdmin('test-password')
  for (legacy of [true, false]) {
    const catalog = page('catalog')
    await catalog.load()
    assert.equal(catalog.data.error, '')
    assert.equal(catalog.data.items.length, 12)
    assert.equal(catalog.data.hasMore, true)
    assert.ok(catalog.data.styles.includes('复古花纹'), 'A style outside the first page stays selectable')
    await catalog.loadMore()
    assert.equal(catalog.data.items.length, 24)
    catalog.setData({ category: '转角', style: '复古花纹' })
    await catalog.resetList()
    assert.deepEqual(catalog.data.items.map(({ id }) => id), ['case-124'])
    assert.equal(catalog.data.hasMore, false)

    const mine = page('mine')
    await mine.load()
    assert.equal(mine.data.error, '')
    assert.equal(mine.data.orders.length, 12)
    await mine.loadMore()
    assert.equal(mine.data.orders.length, 24)

    const home = page('admin')
    await home.load()
    assert.equal(home.data.error, '')
    assert.equal(home.data.pendingCount, 1, 'Pending count covers orders beyond the first legacy page')

    const inbox = page('admin')
    inbox.onLoad({ section: 'orders' })
    await inbox.load()
    assert.equal(inbox.data.error, '')
    assert.equal(inbox.data.filteredOrders.length, 20)
    await inbox.nextPage()
    assert.equal(inbox.data.filteredOrders[0].id, 'order-20')
    inbox.setData({ search: '顾客 124', status: 'follow-up' })
    await inbox.resetPage()
    assert.deepEqual(inbox.data.filteredOrders.map(({ id }) => id), ['order-124'])
    assert.equal(inbox.data.hasMore, false)

    const content = page('admin')
    content.onLoad({ section: 'case' })
    await content.load()
    assert.equal(content.data.error, '')
    assert.equal(content.data.filteredContents.length, 20)
    content.setData({ contentQuery: '案例 124', publication: 'unpublished' })
    await content.resetPage()
    assert.deepEqual(content.data.filteredContents.map(({ id }) => id), ['case-124'])
    console.log('PASS: all list pages, continuation, full search, filters, styles and counts with ' + (legacy ? 'legacy arrays.' : 'paged objects.'))
  }
  let readPages = 0
  let current = true
  await assert.rejects(fetchListPage('/content?kind=case', { q: 'missing' }, 0, 12, async () => {
    readPages++
    current = false
    return cases.slice(0, 12)
  }, () => current), /查询已更新/)
  assert.equal(readPages, 1, 'An obsolete search cannot keep scanning old server pages')
  await assert.rejects(fetchListPage('/content?kind=case', {}, 0, 12, async () => null), /列表暂不可用/)
})().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
