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

let definition
const storage = new Map()
const requests = []
const uploads = []
const clipboard = []
const toasts = []
const navigations = []
let modalConfirm = true
let responders = []

global.Page = (value) => {
  definition = value
}

global.wx = {
  getStorageSync: (key) => storage.get(key),
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: (key) => storage.delete(key),
  getWindowInfo: () => ({ statusBarHeight: 47, windowWidth: 390, windowHeight: 670 }),
  getMenuButtonBoundingClientRect: () => ({ top: 53, left: 280, height: 32 }),
  setNavigationBarTitle: () => {},
  pageScrollTo: () => {},
  showLoading: () => {},
  hideLoading: () => {},
  showToast: (options) => toasts.push(options),
  setClipboardData: (options) => {
    clipboard.push(options.data)
    options.success?.()
  },
  showModal: (options) => options.success?.({ confirm: modalConfirm }),
  navigateTo: (options) => navigations.push(options.url),
  requirePrivacyAuthorize: (options) => options.success?.(),
  chooseMedia: (options) =>
    options.success?.({
      tempFiles: [{ tempFilePath: '/tmp/shop-qr.png', size: 1024 }],
    }),
  uploadFile: (options) => {
    uploads.push(options)
    queueMicrotask(() =>
      options.success({
        statusCode: 201,
        data: JSON.stringify({
          id: 'm_shop_qr_1',
          url: 'https://features.test/api/media/m_shop_qr_1/file',
          thumbnailUrl: 'https://features.test/api/media/m_shop_qr_1/file?variant=thumb',
          purpose: 'shop',
          width: 400,
          height: 400,
          size: 1024,
        }),
      }),
    )
  },
  request: (options) => {
    const url = new URL(options.url)
    const route = url.pathname.replace(/^\/api/, '') + url.search
    requests.push({
      method: options.method,
      route,
      data: options.data,
      header: options.header,
    })
    const handler = responders.find((entry) => entry.match(options.method, route, url))
    assert.ok(handler, `No mock responder for ${options.method} ${route}`)
    const result = handler.handle({ method: options.method, route, url, data: options.data })
    queueMicrotask(() => options.success({ statusCode: result.status || 200, data: result.data }))
  },
}

const { config } = require('../miniprogram/config.ts')
Object.assign(config, {
  apiBase: 'https://features.test/api',
  developmentLogin: true,
  developmentIdentity: 'dev-sister',
})
storage.set('rj_session', {
  token: 'dev_0123456789abcdef0123456789abcdef',
  user: { id: 'u_admin', role: 'admin', createdAt: '2026-11-20T00:00:00Z' },
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  context: config.apiBase + '|dev:' + config.developmentIdentity,
})

const { unlockAdmin } = require('../miniprogram/services/api.ts')

function page(name) {
  const file = path.resolve('miniprogram/pages', name, name + '.ts')
  delete require.cache[file]
  require(file)
  const instance = { ...definition, data: structuredClone(definition.data) }
  instance.setData = (patch) => {
    for (const [key, value] of Object.entries(patch)) {
      const parts = key.split('.')
      let target = instance.data
      while (parts.length > 1) target = target[parts.shift()]
      target[parts[0]] = value
    }
  }
  return instance
}

function event(dataset = {}, detail = {}) {
  return { currentTarget: { dataset }, detail }
}

;(async () => {
  let serverOrder = {
    id: 'ord-1',
    userId: 'u_cust',
    name: '林女士',
    phone: '13800138000',
    village: '春和镇',
    sofaType: '转角',
    needs: '米白亚麻',
    desiredDate: '',
    referenceId: '',
    referenceTitle: '',
    mediaIds: [],
    images: [],
    status: 'pending',
    version: 2,
    quotes: [],
    events: [],
    replies: [],
    internalNote: '初始备注',
    changeRequest: '',
    createdAt: '2026-11-22T08:00:00Z',
    updatedAt: '2026-11-22T08:00:00Z',
  }
  let shopSettings = {
    name: '闰姐的沙发衣橱',
    tagline: '换个沙发套，家里新模样。',
    introduction: '认真做好每一套沙发套。',
    phone: '13900001111',
    serviceArea: '春和镇及周边村庄',
    contactHours: '每日 08:30 - 20:00',
    bookingStatus: 'open',
    bookingNotice: '先聊需求',
    wechatId: 'runjie_old',
    wechatQrMediaId: '',
  }
  let commentsStore = [
    {
      id: 'cc-vis-1',
      caseId: 'case-a',
      caseTitle: '米白裙边',
      author: '访客 A6F210',
      merchant: false,
      text: '这个布料耐洗吗？',
      createdAt: '2026-11-22T09:00:00Z',
      canDelete: true,
    },
    {
      id: 'cc-mer-1',
      caseId: 'case-a',
      caseTitle: '米白裙边',
      parentId: 'cc-vis-1',
      replyTo: '访客 A6F210',
      author: '闰姐',
      merchant: true,
      text: '全棉水洗后不容易缩水。',
      createdAt: '2026-11-22T09:10:00Z',
      canDelete: true,
    },
  ]
  let conflictOnce = false
  let sentNotifyTest = false

  responders = [
    {
      match: (m, r) => m === 'POST' && r === '/admin/session',
      handle: () => ({
        data: { token: '0123456789abcdef0123456789abcdef', expiresAt: new Date(Date.now() + 3_600_000).toISOString() },
      }),
    },
    {
      match: (m, r) => m === 'GET' && r === '/admin/session',
      handle: () => ({ data: { unlocked: true, notifyConfigured: true } }),
    },
    {
      match: (m, r) => m === 'GET' && r === '/admin/orders/ord-1',
      handle: () => ({ data: serverOrder }),
    },
    {
      match: (m, r) => m === 'POST' && r === '/admin/orders/ord-1/action',
      handle: ({ data }) => {
        if (conflictOnce) {
          conflictOnce = false
          serverOrder = { ...serverOrder, version: serverOrder.version + 1 }
          return { status: 409, data: { error: '记录已更新' } }
        }
        assert.equal(data.action, 'note')
        serverOrder = { ...serverOrder, version: serverOrder.version + 1, internalNote: data.note }
        return { data: serverOrder }
      },
    },
    {
      match: (m, r) => m === 'GET' && r === '/settings',
      handle: () => ({ data: shopSettings }),
    },
    {
      match: (m, r) => m === 'PUT' && r === '/admin/settings',
      handle: ({ data }) => {
        assert.equal('wechatQr' in data, false, 'client should strip transient wechatQr object before PUT')
        shopSettings = {
          ...data,
          ...(data.wechatQrMediaId
            ? {
                wechatQr: {
                  id: data.wechatQrMediaId,
                  url: 'https://features.test/api/media/' + data.wechatQrMediaId + '/file',
                  thumbnailUrl: 'https://features.test/api/media/' + data.wechatQrMediaId + '/file?variant=thumb',
                  purpose: 'shop',
                  width: 400,
                  height: 400,
                  size: 1024,
                },
              }
            : {}),
        }
        return { data: shopSettings }
      },
    },
    {
      match: (m, r) => m === 'POST' && r === '/admin/notify/test',
      handle: () => {
        sentNotifyTest = true
        return { data: { sent: true } }
      },
    },
    {
      match: (m, r) => m === 'GET' && r.startsWith('/admin/comments'),
      handle: ({ url }) => {
        const role = url.searchParams.get('role') || ''
        const items = commentsStore.filter((item) => !role || (role === 'merchant' ? item.merchant : !item.merchant))
        return { data: { items, hasMore: false } }
      },
    },
    {
      match: (m, r) => m === 'POST' && r === '/admin/cases/case-a/comments',
      handle: ({ data }) => {
        const created = {
          id: 'cc-mer-new',
          caseId: 'case-a',
          caseTitle: '米白裙边',
          parentId: data.parentId,
          replyTo: '访客 A6F210',
          author: '闰姐',
          merchant: true,
          text: data.text,
          createdAt: '2026-11-22T10:00:00Z',
          canDelete: true,
        }
        commentsStore = [created, ...commentsStore]
        return { status: 201, data: created }
      },
    },
    {
      match: (m, r) => m === 'DELETE' && r === '/admin/cases/case-a/comments/cc-vis-1',
      handle: () => {
        commentsStore = commentsStore.filter((item) => item.id !== 'cc-vis-1')
        return { data: { deleted: true } }
      },
    },
  ]

  await unlockAdmin('test-password')

  // 1. Order private notes, preset append, clipboard copy, and 409 conflict draft retention
  const adminOrder = page('admin-order')
  adminOrder.onLoad({ id: 'ord-1' })
  await adminOrder.onShow()
  assert.equal(adminOrder.data.noteText, '初始备注')
  assert.equal(adminOrder.data.noteDirty, false)

  adminOrder.copyPhone()
  assert.equal(clipboard.at(-1), '13800138000')

  adminOrder.appendNotePreset(event({ preset: '约上门量尺' }))
  adminOrder.appendNotePreset(event({ preset: '约上门量尺' }))
  assert.equal(adminOrder.data.noteText, '初始备注；约上门量尺')
  assert.equal(adminOrder.data.noteDirty, true)
  await adminOrder.saveNote()
  assert.equal(serverOrder.internalNote, '初始备注；约上门量尺')
  assert.equal(adminOrder.data.noteDirty, false)

  adminOrder.noteInput(event({}, { value: '改约周六上午' }))
  conflictOnce = true
  await adminOrder.saveNote()
  assert.equal(adminOrder.data.noteText, '改约周六上午', '409 refresh should preserve unsaved note draft')
  assert.equal(adminOrder.data.noteDirty, true)
  assert.ok(adminOrder.data.noteError)

  // 2. Settings WeChat QR upload/remove and webhook test notification
  const settingsPage = page('settings')
  await settingsPage.onLoad()
  assert.equal(settingsPage.data.notifyConfigured, true)
  assert.equal(settingsPage.data.form.wechatId, 'runjie_old')

  await settingsPage.uploadQr()
  assert.equal(uploads.at(-1).url, 'https://features.test/api/media?purpose=shop')
  assert.equal(settingsPage.data.form.wechatQrMediaId, 'm_shop_qr_1')
  assert.equal(settingsPage.data.dirty, true)

  settingsPage.input(event({ field: 'wechatId' }, { value: '  runjie_wechat_88  ' }))
  await settingsPage.save()
  assert.equal(settingsPage.data.dirty, false)
  assert.equal(settingsPage.data.form.wechatId, 'runjie_wechat_88')
  assert.equal(settingsPage.data.form.wechatQr.id, 'm_shop_qr_1')

  await settingsPage.testNotify()
  assert.equal(sentNotifyTest, true)
  assert.ok(settingsPage.data.notifyResult.includes('已发送'))

  settingsPage.removeQr()
  assert.equal(settingsPage.data.form.wechatQrMediaId, '')
  assert.equal(settingsPage.data.dirty, true)

  // 3. Admin comments list, role filtering, reply, navigation and delete
  const adminComments = page('admin')
  adminComments.onLoad({ section: 'comments' })
  await adminComments.onShow()
  assert.equal(adminComments.data.filteredComments.length, 2)
  assert.ok(adminComments.data.filteredComments[0].timeText)

  await adminComments.commentRoleFilter(event({ role: 'visitor' }))
  assert.equal(adminComments.data.filteredComments.length, 1)
  assert.equal(adminComments.data.filteredComments[0].id, 'cc-vis-1')

  adminComments.openCommentCase(event({ caseId: 'case-a' }))
  assert.equal(navigations.at(-1), '/pages/detail/detail?id=case-a')

  adminComments.startCommentReply(event({ id: 'cc-vis-1', caseId: 'case-a', author: '访客 A6F210' }))
  adminComments.commentReplyInput(event({}, { value: '支持上门带色卡看面料。' }))
  await adminComments.sendCommentReply()
  assert.equal(adminComments.data.replyingCommentId, '')
  assert.equal(commentsStore[0].text, '支持上门带色卡看面料。')

  await adminComments.commentRoleFilter(event({ role: '' }))
  assert.equal(adminComments.data.filteredComments.length, 3)

  await adminComments.deleteAdminComment(event({ id: 'cc-vis-1', caseId: 'case-a' }))
  assert.equal(commentsStore.some((item) => item.id === 'cc-vis-1'), false)

  console.log('PASS: admin order private notes, shop WeChat QR + webhook test, and admin comments management.')
})()
