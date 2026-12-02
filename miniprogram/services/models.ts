export interface User {
  id: string
  role: 'customer' | 'admin'
  createdAt: string
}
export interface Settings {
  name: string
  tagline: string
  homeSubtitle?: string
  introduction: string
  phone: string
  serviceArea: string
  contactHours: string
  measurementService?: string
  replyWindow?: string
  bookingStatus: string
  bookingNotice: string
  wechatId?: string
  wechatQrMediaId?: string
  wechatQr?: Media | null
}
export interface AdminCaseComment {
  id: string
  caseId: string
  caseTitle: string
  parentId?: string
  author: string
  merchant: boolean
  text: string
  replyTo?: string
  createdAt: string
  canDelete?: boolean
  timeText?: string
}
export interface Media {
  id: string
  url: string
  thumbnailUrl?: string
  previewUrl?: string
  illustration?: boolean
  localPath?: string
  previewPath?: string
  purpose: string
  width: number
  height: number
  size: number
}
export interface CarouselSlide {
  mediaId: string
  caseId: string
  title: string
}
export interface CarouselItem extends CarouselSlide {
  image?: Media
}
export interface Content {
  id: string
  kind: string
  title: string
  category: string
  style?: string
  location?: string
  dimensions?: string
  description: string
  fabricCode: string
  color: string
  material: string
  care: string
  available: boolean
  published: boolean
  sort: number
  mediaIds: string[]
  beforeMediaIds: string[]
  images: Media[]
  beforeImages: Media[]
  updatedAt: string
}
export interface QuoteItem {
  name: string
  amount: number
}
export interface Quote {
  id: string
  version: number
  items: QuoteItem[]
  total: number
  scope: string
  dimensions: string
  fabric: string
  pieces: string
  dueDate: string
  delivery: string
  createdAt: string
  confirmedAt?: string
}
export interface OrderEvent {
  status: string
  text: string
  at: string
}
export interface Reply {
  id: string
  text: string
  createdAt: string
}
export interface InquiryLocation {
  name: string
  address: string
  latitude: number
  longitude: number
}
export interface Order {
  id: string
  userId: string
  name: string
  phone: string
  village: string
  location?: InquiryLocation
  sofaType: string
  needs: string
  desiredDate: string
  referenceId: string
  referenceTitle: string
  mediaIds: string[]
  images: Media[]
  status: string
  version: number
  quotes: Quote[]
  events: OrderEvent[]
  replies?: Reply[]
  internalNote?: string
  followUp?: 'contacted' | 'waiting_customer' | 'customer_updated'
  changeRequest: string
  createdAt: string
  updatedAt: string
}
export const statuses: Record<string, string> = {
  pending: '待沟通',
  discussing: '沟通中',
  quoted: '待确认报价',
  scheduled: '已确认待制作',
  making: '制作中',
  ready: '待交付',
  completed: '已完成',
  cancelled: '已取消',
  declined: '暂无法承接',
}
export const defaultSettings: Settings = {
  name: '闰姐沙发换衣铺',
  tagline: '换个沙发套，家里新模样。',
  introduction:
    '闰姐在家做沙发套，一针一线认真做。先看看换新案例，聊清布料、尺寸和价格，再安排制作。',
  phone: '',
  serviceArea: '服务区域待闰姐补充，请先咨询',
  contactHours: '做活时回复可能稍慢，请耐心等待',
  bookingStatus: 'open',
  bookingNotice: '先聊需求，再确认报价与工期',
}
export function hasServiceArea(value?: string): boolean {
  const area = value?.trim()
  return !!area && area !== defaultSettings.serviceArea && !area.startsWith('调试服务区域')
}

export function publicSettings(settings: Settings): Settings {
  return hasServiceArea(settings.serviceArea) ? settings : { ...settings, serviceArea: defaultSettings.serviceArea }
}
export function money(cents: number): string {
  return (cents / 100).toFixed(2)
}
export function dateTime(s: string): string {
  if (!s) return ''
  const d = new Date(s)
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    d.getFullYear() +
    '-' +
    pad(d.getMonth() + 1) +
    '-' +
    pad(d.getDate()) +
    ' ' +
    pad(d.getHours()) +
    ':' +
    pad(d.getMinutes())
  )
}
export function presentOrder(o: Order) {
  const quote = o.quotes.length ? o.quotes[o.quotes.length - 1] : null
  return {
    ...o,
    statusLabel: statuses[o.status] || o.status,
    createdText: dateTime(o.createdAt),
    shortId: o.id.slice(-8).toUpperCase(),
    quote: quote
      ? {
          ...quote,
          totalText: money(quote.total),
          items: quote.items.map((x) => ({ ...x, amountText: money(x.amount) })),
        }
      : null,
    events: o.events.map((x) => ({ ...x, timeText: dateTime(x.at) })),
    quoteHistory: o.quotes
      .slice(0, -1)
      .reverse()
      .map((q) => ({ ...q, totalText: money(q.total), timeText: dateTime(q.createdAt) })),
  }
}
export function presentInquiry(o: Order) {
  const replies = (o.replies || []).map((reply) => ({
    ...reply,
    timeText: dateTime(reply.createdAt),
  }))
  return {
    ...o,
    replies,
    createdText: dateTime(o.createdAt),
    shortId: o.id.slice(-8).toUpperCase(),
    hasReply: replies.length > 0,
    replyLabel: replies.length ? '已回复' : '待回复',
    followUpLabel: o.followUp ? followUpLabels[o.followUp] : '',
    canSupplement: ['pending', 'discussing', 'quoted'].includes(o.status),
    photoCount: o.mediaIds?.length || 0,
    latestReply: replies.length ? replies[replies.length - 1].text : '',
  }
}

export const followUpLabels = {
  contacted: '已电话联系',
  waiting_customer: '待客户补资料',
  customer_updated: '客户已补资料',
}

export const maxConsultationPhotos = 6

export function validPhone(phone: string): boolean {
  const trimmed = phone.trim()
  return /^[0-9+() -]{6,24}$/.test(trimmed) && trimmed.replace(/\D/g, '').length >= 6
}

export function imageLinksNeedRefresh(urls: string[], withinSeconds = 60): boolean {
  const now = Date.now() / 1000
  return urls.some((url) => {
    const expires = url.match(/[?&]expires=(\d+)(?:&|$)/)
    return !!expires && Number(expires[1]) <= now + withinSeconds
  })
}
