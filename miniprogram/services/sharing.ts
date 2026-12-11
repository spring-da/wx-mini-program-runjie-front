import { normalizeShopName, type Settings } from './models'

export function enablePublicSharing() {
  if (wx.showShareMenu) wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] })
}
export function shopShare(settings?: Pick<Settings, 'name' | 'tagline'>, imageUrl?: string) {
  const name = normalizeShopName(settings?.name)
  const tagline = settings?.tagline?.trim() || '看看实拍，聊聊沙发换新'
  return {
    title: name + '｜' + tagline,
    path: '/pages/index/index',
    imageUrl: imageUrl || '/assets/hero-cream-v1.jpg',
  }
}
