import { config } from '../config'
import { Order } from './models'

function readKey(userId: string) {
  return 'rj_read_replies:' + config.apiBase + ':' + userId
}

export function readReplies(userId?: string): Record<string, string> {
  if (!userId) return {}
  try {
    return wx.getStorageSync(readKey(userId)) || {}
  } catch {
    return {}
  }
}

export function latestReplyId(order: Order) {
  return order.replies?.[order.replies.length - 1]?.id || ''
}

export function markReplyRead(order: Order) {
  const reply = latestReplyId(order)
  if (!reply || !order.userId) return
  const read = readReplies(order.userId)
  if (read[order.id] === reply) return
  try {
    wx.setStorageSync(readKey(order.userId), { ...read, [order.id]: reply })
  } catch {
    // The reply remains available when local storage is unavailable.
  }
}
