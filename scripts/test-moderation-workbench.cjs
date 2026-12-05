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
const clipboard = []
const toasts = []
let confirmAnswer = true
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
  showModal: (options) => options.success?.({ confirm: confirmAnswer }),
  setClipboardData: (options) => {
    clipboard.push(options.data)
    options.success?.()
  },
  navigateTo: () => {},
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
  apiBase: 'https://moderation.test/api',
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

function mountPage(file) {
  delete require.cache[require.resolve(file)]
  require(file)
  return {
    ...definition,
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(patch) {
      for (const [k, v] of Object.entries(patch)) {
        if (k.includes('.')) {
          const [parent, child] = k.split('.')
          if (this.data[parent]) this.data[parent][child] = v
        } else {
          this.data[k] = v
        }
      }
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

  let userBlocked = false
  const visitorId = 'u_abuser_1'
  const evidenceData = {
    userId: visitorId,
    userTag: 'U-9A2B1C',
    openid: 'wx-abuser-openid',
    createdAt: '2026-12-05T06:00:00Z',
    blocked: false,
    orders: [
      {
        id: 'o_1',
        name: '某人',
        phone: '13800138000',
        village: '大张庄',
        needs: '恶意骚扰说明',
        submitIp: '203.0.113.8',
        createdAt: '2026-12-05T06:10:00Z',
      },
    ],
    comments: [
      { id: 'cc_1', caseId: 'c_1', caseTitle: '米白裙边', text: '不文明留言', createdAt: '2026-12-05T06:12:00Z' },
    ],
    moderationLogs: [
      {
        id: 'ml_1',
        userId: visitorId,
        userTag: 'U-9A2B1C',
        openid: 'wx-abuser-openid',
        clientIp: '203.0.113.8',
        scene: 'order_create',
        reason: '本地敏感词拦截（含不文明用语）',
        excerpt: '某人 / 傻*逼',
        createdAt: '2026-12-05T06:15:00Z',
        userBlocked: false,
      },
    ],
  }

  responders = [
    {
      match: (m, r) => m === 'GET' && r.startsWith('/admin/moderation'),
      handle: () => ({
        data: {
          items: evidenceData.moderationLogs.map((entry) => ({ ...entry, userBlocked })),
          blockedUsers: userBlocked
            ? [{ userId: visitorId, userTag: 'U-9A2B1C', openid: 'wx-abuser-openid', reason: '风控中心标记限制', blockedAt: '2026-12-05T06:20:00Z' }]
            : [],
          hasMore: false,
        },
      }),
    },
    {
      match: (m, r) => m === 'GET' && r.startsWith('/admin/comments'),
      handle: () => ({
        data: {
          items: [
            {
              id: 'cc_1',
              caseId: 'c_1',
              caseTitle: '米白裙边',
              userId: visitorId,
              userTag: 'U-9A2B1C',
              userBlocked,
              author: '访客 9A2B1C',
              merchant: false,
              text: '评价内容',
              createdAt: '2026-12-05T06:12:00Z',
              canDelete: true,
            },
          ],
          hasMore: false,
        },
      }),
    },
    {
      match: (m, r) => m === 'GET' && r === '/admin/users/' + visitorId + '/evidence',
      handle: () => ({ data: { ...evidenceData, blocked: userBlocked } }),
    },
    {
      match: (m, r) => m === 'POST' && r === '/admin/users/' + visitorId + '/block',
      handle: (_r, body) => {
        userBlocked = Boolean(body.blocked)
        return { data: { userId: visitorId, userTag: 'U-9A2B1C', blocked: userBlocked } }
      },
    },
    {
      match: (m, r) => m === 'GET' && r === '/admin/orders/o_1',
      handle: () => ({
        data: {
          id: 'o_1',
          userId: visitorId,
          userTag: 'U-9A2B1C',
          submitIp: '203.0.113.8',
          userBlocked,
          name: '某人',
          phone: '13800138000',
          village: '大张庄',
          sofaType: '三人',
          needs: '普通咨询',
          desiredDate: '',
          referenceId: '',
          referenceTitle: '',
          mediaIds: [],
          images: [],
          status: 'pending',
          version: 1,
          quotes: [],
          events: [],
          replies: [],
          changeRequest: '',
          createdAt: '2026-12-05T06:10:00Z',
          updatedAt: '2026-12-05T06:10:00Z',
        },
      }),
    },
  ]

  // 1. Workbench moderation section: load logs, copy evidence, block/unblock, switch tabs
  const modPage = mountPage('../miniprogram/pages/admin/admin.ts')
  modPage.onLoad({ section: 'moderation' })
  await modPage.onShow()
  assert.equal(modPage.data.moderationLogs.length, 1)
  assert.equal(modPage.data.moderationLogs[0].sceneLabel, '提交需求')

  await modPage.copyModerationEvidence({ currentTarget: { dataset: { userId: visitorId } } })
  assert.ok(clipboard.at(-1).includes('U-9A2B1C'))
  assert.ok(clipboard.at(-1).includes('wx-abuser-openid'))
  assert.ok(clipboard.at(-1).includes('203.0.113.8'))
  assert.equal(toasts.at(-1).title, '取证摘要已复制')

  confirmAnswer = true
  await modPage.toggleBlockUser({ currentTarget: { dataset: { userId: visitorId, blocked: '0' } } })
  assert.equal(userBlocked, true)
  assert.equal(modPage.data.blockedUsers.length, 1)
  assert.equal(modPage.data.moderationLogs[0].userBlocked, true)
  assert.equal(toasts.at(-1).title, '已限制该访客')

  modPage.switchModerationTab({ currentTarget: { dataset: { tab: 'blocked' } } })
  assert.equal(modPage.data.moderationTab, 'blocked')

  // 2. Workbench comments card can unblock visitor directly
  const commentPage = mountPage('../miniprogram/pages/admin/admin.ts')
  commentPage.onLoad({ section: 'comments' })
  await commentPage.onShow()
  assert.equal(commentPage.data.filteredComments[0].userTag, 'U-9A2B1C')
  assert.equal(commentPage.data.filteredComments[0].userBlocked, true)
  await commentPage.toggleBlockUser({ currentTarget: { dataset: { userId: visitorId, blocked: '1' } } })
  assert.equal(userBlocked, false)
  assert.equal(commentPage.data.filteredComments[0].userBlocked, false)

  // 3. Admin order detail displays trace fields, copies evidence, and blocks visitor
  const orderPage = mountPage('../miniprogram/pages/admin-order/admin-order.ts')
  orderPage.onLoad({ id: 'o_1' })
  await orderPage.onShow()
  assert.equal(orderPage.data.order.userTag, 'U-9A2B1C')
  assert.equal(orderPage.data.order.submitIp, '203.0.113.8')
  await orderPage.copyEvidence()
  assert.ok(clipboard.at(-1).includes('恶意骚扰说明'))
  await orderPage.toggleBlockUser()
  assert.equal(userBlocked, true)
  assert.equal(orderPage.data.order.userBlocked, true)

  console.log('PASS: workbench moderation, evidence copy, comment visitor block, and order trace.')
})().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
