// A development-only HTML rendering of the actual WXML/WXSS, for visual review.
// It does not emulate WeChat APIs or replace device testing.
const fs = require('fs')
const path = require('path')
const { pathToFileURL } = require('url')
const { XMLParser } = require('fast-xml-parser')
const ts = require('typescript')
const root = path.resolve('miniprogram')
const width = Number(process.argv[2] || 375)
const output = path.resolve(process.env.PREVIEW_OUTPUT || '.cache/style-preview')
fs.mkdirSync(output, { recursive: true })
require.extensions['.ts'] = (module, file) =>
  module._compile(
    ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    }).outputText,
    file,
  )
let pageDefinition
let componentDefinition
global.Page = (v) => {
  pageDefinition = v
}
global.Component = (v) => {
  componentDefinition = v
}
global.wx = {}
const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'))
const components = { ...app.usingComponents }
for (const page of app.pages) {
  const config = JSON.parse(fs.readFileSync(path.join(root, page + '.json'), 'utf8'))
  Object.assign(components, config.usingComponents)
}
const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  allowBooleanAttributes: true,
  attributeNamePrefix: '',
  trimValues: false,
  parseTagValue: false,
})
const escape = (v) =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
function evaluate(expr, data) {
  try {
    return Function('data', 'with(data){return (' + expr + ')}')(data)
  } catch {
    return ''
  }
}
function value(v, data) {
  if (typeof v !== 'string') return v
  const full = v.match(/^\{\{((?:(?!\{\{|\}\})[\s\S])*)\}\}$/)
  if (full) return evaluate(full[1], data)
  return v.replace(/\{\{([\s\S]*?)\}\}/g, (_, expr) => String(evaluate(expr, data) ?? ''))
}
const templates = new Map()
function parse(file) {
  const nodes = parser.parse(
    fs
      .readFileSync(file, 'utf8')
      .replace(/\{\{[\s\S]*?\}\}/g, (v) => v.replaceAll('&', '&amp;').replaceAll('<', '&lt;')),
  )
  return nodes.filter((node) => {
    if (!node.import) return true
    for (const definition of parse(path.resolve(path.dirname(file), node[':@'].src))) {
      if (definition.template) templates.set(definition[':@'].name, definition.template)
    }
    return false
  })
}
function readStyles(file) {
  return fs.readFileSync(file, 'utf8').replace(
    /^\s*@import\s+(['"])(\.[^'"]+)\1\s*;/gm,
    (_, quote, ref) => readStyles(path.resolve(path.dirname(file), ref)),
  )
}
function css(file, scope = '') {
  let source = readStyles(file)
  if (scope) {
    source = source.replace(
      /([^{}]+)\{([^{}]*)\}/g,
      (_, selectors, body) =>
        selectors
          .split(',')
          .map((s) => scope + ' ' + s.trim())
          .join(',') +
        '{' +
        body +
        '}',
    )
  }
  return source
    .replace(
      /(^|[,\s>+~])(page|view|text|image)(?=[\s.#:\[>+~,{])/g,
      (_, before, tag) => before + { page: 'body', view: 'div', text: 'span', image: 'img' }[tag],
    )
    .replace(/(-?\d*\.?\d+)rpx/g, (_, n) => (Number(n) * width) / 750 + 'px')
}
let componentCSS = ''
const componentDefaults = {}
for (const [name, ref] of Object.entries(components)) {
  componentCSS += css(
    path.join(root, ref + '.wxss'),
    name === 'bottom-sheet' ? '' : '[data-component="' + name + '"]',
  )
  require(path.join(root, ref + '.ts'))
  componentDefaults[name] = {
    ...componentDefinition.data,
    ...Object.fromEntries(
      Object.entries(componentDefinition.properties || {}).map(([key, definition]) => [
        key,
        definition.value,
      ]),
    ),
  }
}
function render(nodes, data, slots = {}) {
  let html = ''
  let branch = null
  for (const node of nodes) {
    const tag = Object.keys(node).find((k) => k !== ':@')
    if (tag === '#text') {
      html += escape(value(node[tag], data))
      continue
    }
    if (!tag || tag.startsWith('?')) continue
    if (tag === 'page-container') continue
    const attrs = node[':@'] || {}
    if ('wx:for' in attrs) {
      const list = value(attrs['wx:for'], data) || []
      for (let i = 0; i < list.length; i++) {
        const a = { ...attrs }
        delete a['wx:for']
        html += render(
          [{ [tag]: node[tag], ':@': a }],
          {
            ...data,
            [attrs['wx:for-item'] || 'item']: list[i],
            [attrs['wx:for-index'] || 'index']: i,
          },
          slots,
        )
      }
      continue
    }
    let show = true
    if ('wx:if' in attrs) {
      show = !!value(attrs['wx:if'], data)
      branch = show
    } else if ('wx:elif' in attrs) {
      show = !branch && !!value(attrs['wx:elif'], data)
      branch = branch || show
    } else if ('wx:else' in attrs) {
      show = !branch
      branch = null
    } else {
      branch = null
    }
    if (!show) continue
    if (
      tag === 'swiper-item' &&
      data.__swiperIndex !== undefined &&
      data.index !== data.__swiperIndex
    )
      continue
    if (tag === 'slot') {
      html += slots[attrs.name || 'default'] || ''
      continue
    }
    if (tag === 'block') {
      html += render(node[tag], data, slots)
      continue
    }
    if (tag === 'template') {
      const template = templates.get(value(attrs.is, data))
      const args = evaluate('{' + attrs.data.slice(2, -2) + '}', data)
      if (template) html += render(template, args, slots)
      continue
    }
    if (components[tag]) {
      const props = { ...componentDefaults[tag] }
      for (const [k, v] of Object.entries(attrs))
        props[k.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = value(v, data)
      if (tag === 'case-community' && data.communityPreview) Object.assign(props, data.communityPreview)
      if (tag === 'share-poster' && data.posterPreview) Object.assign(props, data.posterPreview)
      if (tag === 'bottom-sheet' && props.visible) props.rendered = true
      const componentSlots = {},
        slotNodes = {}
      for (const child of node[tag] || []) {
        const name = child[':@']?.slot || 'default'
        ;(slotNodes[name] ||= []).push(child)
      }
      for (const [name, children] of Object.entries(slotNodes))
        componentSlots[name] = render(children, data, slots)
      html +=
        '<div data-component="' +
        tag +
        '">' +
        render(parse(path.join(root, components[tag] + '.wxml')), props, componentSlots) +
        '</div>'
      continue
    }
    const name =
      {
        view: 'div',
        text: 'span',
        image: 'img',
        picker: 'div',
        'checkbox-group': 'div',
        checkbox: 'input',
        'scroll-view': 'div',
        swiper: 'div',
        'swiper-item': 'div',
      }[tag] || tag
    let rendered = ''
    if (tag === 'swiper-item') rendered += ' style="height:100%"'
    for (const [k, raw] of Object.entries(attrs)) {
      if (k.startsWith('wx:') || k.startsWith('bind') || k.startsWith('catch') || k === 'maxlength')
        continue
      const v = value(raw, data)
      if (k === 'checked' || k === 'disabled') {
        if (v) rendered += ' ' + k
        continue
      }
      if (k === 'src') {
        rendered +=
          ' src="' +
          escape(String(v).startsWith('/') ? pathToFileURL(path.join(root, v)).href : v) +
          '"'
        continue
      }
      if (k === 'value' && tag === 'textarea') continue
      rendered += ' ' + k + '="' + escape(v) + '"'
    }
    if (tag === 'checkbox') rendered += ' type="checkbox"'
    if (tag === 'input' && value(attrs.password, data)) {
      rendered = rendered.replace(/ type="[^"]*"/, '') + ' type="password"'
    }
    if (tag === 'input' && attrs.type === 'number')
      rendered = rendered.replace('type="number"', 'type="tel"')
    if (name === 'img' || name === 'input') {
      html += '<' + name + rendered + '>'
    } else {
      html +=
        '<' +
        name +
        rendered +
        '>' +
        (tag === 'textarea'
          ? escape(value(attrs.value || '', data))
          : render(
              node[tag] || [],
              tag === 'swiper' ? { ...data, __swiperIndex: value(attrs.current, data) || 0 } : data,
              slots,
            )) +
        '</' +
        name +
        '>'
    }
  }
  return html
}
const previewAtelierUrl = pathToFileURL(path.resolve('scripts/fixtures/hero-atelier-v2.jpg')).href
const cases = [
  {
    id: 'preview-1',
    kind: 'case',
    title: '三人沙发 · 奶油米色',
    category: '三人',
    style: '简约素色',
    beforeMediaIds: ['before-1'],
    images: [{ url: previewAtelierUrl }],
  },
  {
    id: 'preview-2',
    kind: 'case',
    title: '组合沙发换新',
    category: '组合',
    images: [{ url: previewAtelierUrl }],
  },
]
const realRoot = path.resolve('../../mini-program-interface/runjie-sofa-interface')
const manifestPath = path.join(realRoot, 'content/cases-2026-11/manifest.json')
const preparedPath = path.join(realRoot, 'data/cases-2026-11/prepared.json')
const realCases =
  fs.existsSync(manifestPath) && fs.existsSync(preparedPath)
    ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')).map((entry) => ({
        ...entry,
        kind: 'case',
        beforeImages: [],
        images: JSON.parse(fs.readFileSync(preparedPath, 'utf8'))
          .filter((photo) => photo.caseId === entry.id)
          .map((photo) => ({
            id: photo.mediaId,
            url: pathToFileURL(path.join(realRoot, 'data/cases-2026-11', photo.file)).href,
          })),
      }))
    : []
const caseStyles = ['全部', '简约素色', '雅致花纹', '蕾丝花边', '中式实木']
const { presentContentPhotos } = require(path.join(root, 'services/content-photos.ts'))
const fabrics = [
  { shade: 'cream', title: '【调试】暖米色织纹', fabricCode: 'TEST-A01', color: '暖米色', available: true },
  { shade: 'sage', title: '【调试】苔绿织纹', fabricCode: 'TEST-A02', color: '苔绿', available: true },
  {
    shade: 'clay',
    title: '【调试】陶土织纹（暂不可选）',
    fabricCode: 'TEST-A03',
    color: '陶土橙',
    available: false,
  },
].map(({ shade, ...item }) => presentContentPhotos({
  ...item,
  id: 'c_debug_fabric_' + shade,
  kind: 'fabric',
  images: [
    {
      id: 'm_debug_fabric_' + shade,
      url: pathToFileURL(path.join(realRoot, 'testdata/debug-assets', 'fabric-' + shade + '.png')).href,
    },
  ],
}))
const previewPhotoUrl = '/assets/hero-cream-v1.jpg'
const previewPhotos = Array.from({ length: 6 }, (_, i) => ({
  id: 'photo-' + i,
  url: previewPhotoUrl,
  previewPath: previewPhotoUrl,
}))
const previewOrders = Array.from({ length: 5 }, (_, i) => ({
  id: 'order-' + i,
  sofaType: '转角',
  name: '林女士',
  phone: '19999999999',
  village: '春和镇',
  needs: '想换浅色沙发套，请问可以做哪些款式？',
  internalNote: i === 1 ? '已电话沟通，约周五上午带米白亚麻色卡上门量尺。' : '',
  createdText: '11月18日 14:30',
  shortId: 'TEST000' + i,
  hasReply: i > 0,
  replyLabel: i ? '已回复' : '待回复',
  canSupplement: true,
  photoCount: 0,
  latestReply: i ? '可以先发张沙发照片，或者打电话聊聊喜欢的款式。' : '',
  replies: i
    ? [
        {
          id: 'reply-' + i,
          text: '可以先发张沙发照片，或者打电话聊聊喜欢的款式。',
          timeText: '11月18日 15:10',
        },
      ]
    : [],
  images: [],
}))
const fabricDetail = {
  ...fabrics[0],
  beforeImages: [],
  description: '布局调试说明，不代表实际布料参数。'.repeat(10),
  color: '暖米色（调试示例）',
  material: '以实物沟通为准',
  care: '实际清洗方式请向闰姐确认。'.repeat(8),
}
// Fixtures appear only in generated development previews, never in app data.
const carouselPreview = {
  ready: true,
  dirty: true,
  activeKey: 1,
  slides: [
    { key: 1, mediaId: 'photo-1', caseId: '', title: '本月沙发套换新', upload: previewPhotos[0] },
    { key: 2, mediaId: '', caseId: cases[0].id, title: '' },
  ],
  cases: [{ id: '', title: '仅展示图片', position: 0 }, { id: cases[0].id, title: cases[0].title, position: 1 }],
  caseById: {
    [cases[0].id]: { id: cases[0].id, title: cases[0].title, cover: cases[0].images[0], position: 1 },
  },
}
const variants = [
  ['workbench-lock', 'admin', { development: true }],
  ['workbench-home', 'admin', {
    authorized: true,
    pendingCount: 2,
    overview: {
      pendingOrders: 2,
      publishedCases: 12,
      draftCases: 1,
      publishedFabrics: 8,
      recentVisitorComments: 3,
      totalLikes: 38,
      totalFavorites: 19,
      topCases: [
        {
          id: cases[0].id,
          title: '米白裙边 · 组合换新',
          category: '组合',
          coverUrl: '/assets/hero-cream-v1.jpg',
          sort: -10,
          likeCount: 18,
          favoriteCount: 9,
          commentCount: 5,
        },
        {
          id: cases[1].id,
          title: '三人沙发 · 奶油米色',
          category: '三人',
          coverUrl: previewAtelierUrl,
          sort: 10,
          likeCount: 11,
          favoriteCount: 6,
          commentCount: 2,
        },
        {
          id: 'preview-3',
          title: '灰绿包边 · 转角换新',
          category: '转角',
          coverUrl: '/assets/hero-cream-v1.jpg',
          sort: 20,
          likeCount: 7,
          favoriteCount: 4,
          commentCount: 1,
        },
      ],
    },
  }],
  ['workbench-content', 'admin', {
    authorized: true,
    section: 'case',
    filteredContents: [
      { ...cases[0], published: true, sort: -10 },
      { ...cases[1], published: true, sort: 20 },
    ],
  }],
  ['workbench-fabrics', 'admin', {
    authorized: true, section: 'fabric', filteredContents: fabrics.map((item) => ({ ...item, published: true })),
  }],
  ['workbench-orders', 'admin', { authorized: true, section: 'orders', filteredOrders: previewOrders, hasMore: true }],
  ['workbench-comments', 'admin', {
    authorized: true,
    section: 'comments',
    replyingCommentId: 'comment-1',
    replyingCaseId: cases[0].id,
    replyingAuthor: '访客 A6F210',
    commentReplyText: '可以定做的，欢迎发沙发全景照给我看看尺寸。',
    filteredComments: [
      {
        id: 'comment-1',
        caseId: cases[0].id,
        caseTitle: '奶油米色 · 转角沙发裙边换新',
        userId: 'u_vis_1',
        userTag: 'U-A6F210',
        userBlocked: false,
        author: '访客 A6F210',
        merchant: false,
        text: '请问我家的异形转角也能加这种百褶裙边吗？',
        createdAt: '2026-11-22T15:20:00Z',
        timeText: '2026-11-22 15:20',
        canDelete: true,
      },
      {
        id: 'comment-2',
        caseId: cases[1] ? cases[1].id : cases[0].id,
        caseTitle: cases[1] ? cases[1].title : cases[0].title,
        parentId: 'comment-0',
        replyTo: '访客 B9E102',
        author: '闰姐',
        merchant: true,
        text: '这款是加厚斜纹棉麻，支持整套拆下来机洗。',
        createdAt: '2026-11-22T14:05:00Z',
        timeText: '2026-11-22 14:05',
        canDelete: true,
      },
    ],
    hasMore: false,
  }],
  ['workbench-moderation', 'admin', {
    authorized: true,
    section: 'moderation',
    moderationTab: 'logs',
    moderationLogs: [
      {
        id: 'ml-preview-1',
        userId: 'u_vis_bad',
        userTag: 'U-9A2B1C',
        openid: 'oAbC1234567890xYz',
        clientIp: '203.0.113.42',
        scene: 'order_create',
        sceneLabel: '提交需求',
        reason: '本地敏感词拦截（含不文明用语）',
        excerpt: '某人 / 大张庄 / 包含不文明测试文本示例',
        createdAt: '2026-12-05T06:15:00Z',
        timeText: '12月5日 14:15',
        userBlocked: true,
      },
      {
        id: 'ml-preview-2',
        userId: 'u_vis_2',
        userTag: 'U-3E8F04',
        openid: 'oDeF0987654321wUv',
        clientIp: '198.51.100.17',
        scene: 'case_comment',
        sceneLabel: '案例留言',
        reason: '微信内容安全拦截（标签 20003）',
        excerpt: '待核实内容示例',
        createdAt: '2026-12-05T05:40:00Z',
        timeText: '12月5日 13:40',
        userBlocked: false,
      },
    ],
    blockedUsers: [
      {
        userId: 'u_vis_bad',
        userTag: 'U-9A2B1C',
        openid: 'oAbC1234567890xYz',
        reason: '多次恶意辱骂',
        blockedAt: '2026-12-05T06:20:00Z',
        timeText: '12月5日 14:20',
      },
    ],
  }],
  ['workbench-settings', 'settings', { ready: true, section: 'contact', dirty: true }],
  ['workbench-settings-wechat', 'settings', {
    ready: true,
    section: 'contact',
    dirty: true,
    notifyConfigured: true,
    notifyResult: '测试提醒已发送，请检查接收端消息。',
    form: {
      name: '闰姐的沙发衣橱',
      tagline: '换个沙发套，家里新模样。',
      introduction: '闰姐在家做沙发套，一针一线认真做。',
      phone: '19999999999',
      serviceArea: '春和镇及周边村庄（可上门沟通）',
      contactHours: '每日 08:30 - 20:00',
      measurementService: '周边乡镇可预约免费上门量尺',
      replyWindow: '每日 12:00 - 21:00 尽快回复',
      bookingStatus: 'open',
      bookingNotice: '先聊需求，再确认报价与工期',
      wechatId: 'runjie_sofa_88',
      wechatQrMediaId: 'photo-0',
      wechatQr: previewPhotos[0],
    },
  }],
  ['workbench-settings-error', 'settings', {
    ready: true, section: 'contact', dirty: true,
    error: '暂时未能保存，请核对店铺电话、服务区域和联系时段。您的修改还在，恢复网络连接后可重新提交。',
  }],
  ['workbench-editor', 'editor', { ready: true, live: true, form: {
    id: cases[0].id, kind: 'case', title: cases[0].title, category: cases[0].category,
    images: previewPhotos.slice(0, 3), beforeImages: [], description: '保留原有靠背轮廓，重新包边。',
  } }],
  ['workbench-carousel', 'carousel', carouselPreview],
  ['workbench-carousel-short', 'carousel', { ...carouselPreview, activeKey: 2, shortPreview: true }],
  ['index', 'index', {}],
  ['catalog', 'catalog', {}],
  ['catalog-fabric', 'catalog', { kind: 'fabric' }],
  ['catalog-fabric-content', 'catalog', { kind: 'fabric', items: fabrics }],
  [
    'catalog-fabric-missing',
    'catalog',
    { kind: 'fabric', items: [{ ...fabrics[0], images: [] }] },
  ],
  ['detail-fabric-long', 'detail', { item: fabricDetail }],
  ['detail-community', 'detail', {
    item: {
      ...cases[0],
      title: '奶油米色 · 转角沙发裙边换新',
      images: previewPhotos.slice(0, 2),
      beforeImages: [],
    },
    communityPreview: {
      ready: true,
      text: '喜欢这个米色和裙边的搭配。',
      activity: { liked: true, favorited: true, likeCount: 18, favoriteCount: 7, commentCount: 12 },
      hasMore: true,
      comments: [
        { id: 'comment-1', author: '访客 A6F210', text: '这个米色很耐看，转角沙发也可以做这样的裙边吗？', timeText: '11月22日 15:20', canDelete: true, mine: true },
        { id: 'comment-2', author: '闰姐', merchant: true, replyTo: '访客 A6F210', text: '可以的，方便时发张沙发照片，我们聊聊尺寸和布料。', timeText: '11月22日 15:25', canDelete: false },
      ],
    },
  }],
  ['favorites-content', 'favorites', { items: realCases.length ? realCases.slice(0,12) : cases, hasMore: true }],
  ['detail-case-gallery', 'detail', { item: { ...cases[0], images: previewPhotos.slice(0, 2), beforeImages: [] } }],
  ['detail-case-preview', 'detail', { draftPreview: true, compareBefore: true, item: {
    ...cases[0], images: previewPhotos.slice(0, 2), beforeImages: previewPhotos.slice(2, 3),
  } }],
  ['detail-compare-split', 'detail', {
    compareMode: 'split',
    compareSplit: 50,
    compareBefore: false,
    posterTags: ['组合', '简约素色'],
    item: {
      ...cases[0],
      title: '米白裙边 · 组合换新',
      style: '简约素色',
      description: '按原沙发尺寸手工打版缝制，坐垫套全拆可洗，保留原有抱枕与裙边褶皱比例。',
      images: previewPhotos.slice(0, 2),
      beforeImages: [{ id: 'before-1', url: previewAtelierUrl }],
    },
    settings: {
      name: '闰姐的沙发衣橱',
      tagline: '换个沙发套，家里新模样。',
      introduction: '闰姐在家做沙发套，一针一线认真做。',
      phone: '19999999999',
      wechatId: 'runjie_sofa_88',
      wechatQr: previewPhotos[0],
    },
  }],
  ['detail-wechat-sheet', 'detail', {
    compareMode: 'split',
    compareSplit: 50,
    compareBefore: false,
    wechatSheet: true,
    posterTags: ['组合', '简约素色'],
    item: {
      ...cases[0],
      title: '米白裙边 · 组合换新',
      style: '简约素色',
      images: previewPhotos.slice(0, 2),
      beforeImages: [{ id: 'before-1', url: previewAtelierUrl }],
    },
    settings: {
      name: '闰姐的沙发衣橱',
      tagline: '换个沙发套，家里新模样。',
      introduction: '闰姐在家做沙发套，一针一线认真做。',
      phone: '19999999999',
      wechatId: 'runjie_sofa_88',
      wechatQr: previewPhotos[0],
    },
  }],
  ['detail-poster', 'detail', {
    compareMode: 'split',
    compareSplit: 50,
    compareBefore: false,
    posterOpen: true,
    posterTags: ['组合', '简约素色'],
    item: {
      ...cases[0],
      title: '米白裙边 · 组合换新',
      style: '简约素色',
      images: previewPhotos.slice(0, 2),
      beforeImages: [{ id: 'before-1', url: previewAtelierUrl }],
    },
    posterPreview: {
      posterPath: '/assets/hero-cream-v1.jpg',
      generating: false,
      error: '',
      qrKind: 'wxacode',
      canCollage: true,
      hasBefore: true,
      layoutStyle: 'single',
      selectedCoverIndex: 0,
      coverChoices: previewPhotos.slice(0, 2).map((p) => p.url),
    },
  }],
  ['detail-fabric-clay', 'detail', { item: { ...fabricDetail, ...fabrics[2] } }],
  ['inquiry-detail', 'order', {
    order: {
      ...previewOrders[1], images: previewPhotos.slice(0, 3), photoCount: 3,
      replies: Array.from({ length: 4 }, (_, index) => ({
        id: 'long-reply-' + index,
        text: '可以先发张沙发全景照片，再电话沟通尺寸和喜欢的布料。'.repeat(index + 1),
        timeText: '11月18日 15:1' + index,
      })),
    },
  }],
  ['inquiry-detail-no-phone', 'order', {
    order: { ...previewOrders[0], images: [], replies: [] }, settings: { phone: '' },
  }],
  ['inquiry-supplement', 'order', {
    order: previewOrders[1], editing: true, editPhone: previewOrders[1].phone,
    newPhotos: previewPhotos.slice(0, 2), editDirty: true,
  }],
  [
    'inquiry-reply',
    'admin-order',
    {
      order: {
        ...previewOrders[1],
        userId: 'u_vis_1',
        userTag: 'U-A6F210',
        submitIp: '203.0.113.42',
        userBlocked: false,
        followUpLabel: '客户已补资料',
      },
      replies: previewOrders[1].replies,
      replyText: '可以的，方便的话电话聊聊。',
      noteText: previewOrders[1].internalNote,
    },
  ],
  ['consult', 'consult', {}],
  ['consult-location', 'consult', { accepted: true, form: {
    name: '林女士', phone: '13800000000', village: '', sofaType: '不清楚', needs: '', desiredDate: '',
    location: { name: '村口便民服务站', address: '春和镇苏家村东路 18 号便民服务中心南门旁的停车入口', latitude: 36.19, longitude: 118.17 },
  } }],
  ['mine', 'mine', {}],
  ['mine-account', 'mine', { user: { id: 'preview-customer', role: 'customer' } }],
  ['mine-admin-empty', 'mine', { user: { id: 'preview-admin', role: 'admin' } }],
  ['mine-viewport-mismatch', 'mine', { viewportHeight: 1200, loading: false, user: { id: 'preview-admin', role: 'admin' } }],
  [
    'index-content',
    'index',
    {
      cases,
      ...(realCases.length ? {
        heroSlides: realCases.filter((entry) => entry.images.length).slice(0, 4).map((entry) => ({
          id: entry.id,
          caseId: entry.id,
          src: entry.images[0].url,
          alt: entry.title,
        })),
      } : {}),
      caseCover: realCases[1]?.images[0]?.url || '/assets/hero-cream-v1.jpg',
    },
  ],
  ['index-loading', 'index', { loading: true }],
  ['index-error', 'index', { error: '暂时无法加载，请稍后再试' }],
  ['index-modern', 'index', { heroIndex: 1 }],
  ['index-retro', 'index', { heroIndex: 2 }],
  ['catalog-content', 'catalog', {
    items: [
      { ...cases[0], likeCount: 1000 },
      { ...cases[1], likeCount: 999 },
      { ...cases[0], id: 'preview-zero', likeCount: 0 },
    ],
    hasMore: true, nextOffset: 3,
  }],
  ['catalog-filter', 'catalog', { sheet: 'filter', draftCategory: '三人', styles: caseStyles }],
  ...(realCases.length
    ? [
        ['catalog-real', 'catalog', { items: realCases.slice(0, 12), styles: caseStyles, hasMore: realCases.length > 12, nextOffset: 12 }],
        ['detail-real', 'detail', { item: realCases.find((x) => x.images.length > 1) }],
        ['editor-real', 'editor', { ready: true, form: realCases[0], live: true }],
      ]
    : []),
  ['index-about', 'index', { sheet: 'about', sheetVisible: true }],
  ['index-service', 'index', { sheet: 'service', sheetVisible: true }],
  ['index-service-wechat', 'index', {
    sheet: 'service',
    sheetVisible: true,
    settings: {
      name: '闰姐的沙发衣橱',
      tagline: '换个沙发套，家里新模样。',
      introduction: '闰姐在家做沙发套，一针一线认真做。',
      phone: '19999999999',
      serviceArea: '春和镇及周边村庄（可上门量尺）',
      contactHours: '每日 08:30 - 20:00',
      measurementService: '周边乡镇可免费上门量尺寸',
      replyWindow: '每日 12:00 - 21:00 尽快回复',
      bookingStatus: 'open',
      bookingNotice: '先聊需求，再确认报价与工期',
      wechatId: 'runjie_sofa_88',
      wechatQr: previewPhotos[0],
    },
  }],
  ['consult-preferences', 'consult', { preferencesOpen: true }],
  ['consult-privacy', 'consult', { privacySheet: true, privacyAction: 'upload' }],
  [
    'consult-filled',
    'consult',
    {
      images: previewPhotos,
      draftPhotoCount: previewPhotos.length,
      reference: { id: 'preview', title: '三人沙发 · 奶油米色' },
      form: {
        name: '林女士',
        phone: '13800000000',
        village: '春和镇',
        sofaType: '三人',
        needs: '米色棉麻',
        desiredDate: '',
      },
      preferenceSummary: '三人 · 已填需求说明',
    },
  ],
  ['consult-photos', 'consult', { photosOpen: true, images: previewPhotos, draftPhotoCount: previewPhotos.length }],
  ['consult-success', 'consult', { successId: 'preview-order' }],
  ['consult-success-wechat', 'consult', {
    successId: 'preview-order',
    settings: {
      name: '闰姐的沙发衣橱',
      tagline: '换个沙发套，家里新模样。',
      introduction: '闰姐在家做沙发套，一针一线认真做。',
      phone: '19999999999',
      serviceArea: '春和镇及周边村庄',
      contactHours: '每日 08:30 - 20:00',
      replyWindow: '每日 12:00 - 21:00 尽快回复',
      bookingStatus: 'open',
      bookingNotice: '先聊需求',
      wechatId: 'runjie_sofa_88',
      wechatQr: previewPhotos[0],
    },
  }],
  [
    'mine-content',
    'mine',
    {
      user: { id: 'preview', role: 'customer' },
      orders: previewOrders.map((order, index) => ({ ...order, newReply: index === 1 })),
      hasMore: true,
      nextOffset: previewOrders.length,
    },
  ],
  [
    'mine-admin',
    'mine',
    {
      user: { id: 'preview', role: 'admin' },
      orders: previewOrders,
    },
  ],
  [
    'mine-records',
    'mine',
    {
      user: { id: 'preview', role: 'customer' },
      orders: previewOrders,
    },
  ],
  ['mine-loading', 'mine', { loading: true }],
  ['mine-error', 'mine', { error: '暂时无法加载，请稍后再试' }],
  ['mine-service', 'mine', { serviceSheet: true }],
]
for (const [variant, name, override] of variants) {
  const stem = path.join(root, 'pages', name, name)
  delete require.cache[stem + '.ts']
  require(stem + '.ts')
  const data = {
    ...pageDefinition.data,
    statusBarHeight: 47,
    settings: { ...pageDefinition.data.settings, phone: '19999999999' },
    loading: false,
    error: '',
    ...override,
  }
  const content = render(parse(stem + '.wxml'), data)
  const nativeHeader =
    name === 'index'
      ? ''
      : '<div class="native-title">' +
        {
          catalog: '看案例与布料',
          consult: '留个需求',
          mine: '我的咨询',
          order: '需求与回复',
          'admin-order': '回复客户需求',
          admin: '闰姐工作台',
          carousel: '首页轮播图',
          settings: '店铺资料',
          detail: data.item?.kind === 'fabric' ? '布料详情' : '换新案例',
          editor: '编辑换新案例',
          favorites: '我收藏的案例',
        }[name] +
        '</div>'
  const isTabPage = app.tabBar.list.some((tab) => tab.pagePath.endsWith('/' + name))
  const bar = app.tabBar.list
    .map(
      (t) =>
        '<div class="native-tab ' +
        (t.pagePath.endsWith('/' + name) ? 'selected' : '') +
        '"><img src="' +
        pathToFileURL(
          path.join(root, t.pagePath.endsWith('/' + name) ? t.selectedIconPath : t.iconPath),
        ).href +
        '"><span>' +
        t.text +
        '</span></div>',
    )
    .join('')
  const extra =
    'html,body{margin:0;padding:0;width:100%;}body{padding-bottom:82px;}button,input,textarea{font-family:inherit;}button{border:none;cursor:pointer;}input,textarea{outline:none;}img{object-fit:cover;}img[mode="aspectFit"]{object-fit:contain;}input[type=checkbox]{width:18px;height:18px;accent-color:#a64c2c;}[data-component]{display:block;min-width:0;}.sheet-scroll{overflow-y:auto;}.native-title{box-sizing:border-box;height:91px;padding-top:47px;display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:500;}.native-tabs{box-sizing:border-box;height:82px;background:#fffefa;border-top:1px solid #e7e3d9;position:fixed;bottom:0;left:0;right:0;display:flex;z-index:100;}.native-tab{flex:1;text-align:center;padding-top:8px;color:#766255;font-size:10px;}.native-tab.selected{color:#a64c2c;}.native-tab img{width:24px;height:24px;display:block;margin:0 auto 3px;}'
  // Native fixed positioning is relative to the webview, excluding native chrome.
  const viewportCSS =
    '.home,.has-native-tabs .sheet-layer{bottom:82px;}.consult-page.screen-page,.mine-page.screen-page{top:91px;bottom:82px;}.action-screen{top:91px;bottom:0;}'
  const responsiveScript =
    name === 'index'
      ? `<script>
        window.wx={
          getWindowInfo(){return {statusBarHeight:47,windowWidth:innerWidth,windowHeight:innerHeight-82}},
          getMenuButtonBoundingClientRect(){return {top:53,height:32}},
          createSelectorQuery(){const selectors=[];return {select(s){selectors.push(s);return this},boundingClientRect(){return this},exec(done){done(selectors.map(s=>document.querySelector(s)?.getBoundingClientRect()))}}}
        };
        window.fitPreviewTagline=()=>{
          const context={setData(p){
            if(p.taglineFontSize)document.querySelector('.home-tagline').style.fontSize=p.taglineFontSize+'px';
            if(p.viewportHeight)document.querySelector('.home').style.height=p.viewportHeight+'px';
            if('compact' in p)document.querySelector('.home').classList.toggle('home-compact',p.compact);
          }};
          (${pageDefinition.updateLayout.toString().replace(/^updateLayout/, 'function')}).call(context);
          (${pageDefinition.fitTagline.toString().replace(/^fitTagline/, 'function')}).call(context);
        };
        fitPreviewTagline();addEventListener('resize',fitPreviewTagline);
        </script>`
      : ['consult', 'mine'].includes(name)
        ? `<script>
        window.fitPreviewScreen=()=>{
          const root=document.querySelector('.screen-page'),height=innerHeight-173;
          if(!root.classList.contains('mine-page'))root.style.height=height+'px';
          root.classList.toggle('screen-compact',height<520);
          if(root.classList.contains('consult-page'))root.classList.toggle('consult-roomy',height>=620);
        };
        fitPreviewScreen();addEventListener('resize',fitPreviewScreen);
        </script>`
        : ''
  const html =
    '<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>闰姐 · 样式预览</title><style>' +
    'button:not([size="mini"]){width:184px;margin-left:auto;margin-right:auto;}' +
    css(path.join(root, 'app.wxss')) +
    css(stem + '.wxss') +
    componentCSS +
    extra +
    viewportCSS +
    '</style><body' + (isTabPage ? ' class="has-native-tabs"' : '') + '>' +
    nativeHeader +
    content +
    '<div class="native-tabs"' +
    (isTabPage ? '' : ' style="display:none"') +
    '>' +
    bar +
    '</div>' +
    responsiveScript +
    '</body></html>'
  fs.writeFileSync(path.join(output, variant + '-' + width + '.html'), html)
}
console.log('Rendered source-based style previews at ' + output)
