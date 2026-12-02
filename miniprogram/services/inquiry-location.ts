import { InquiryLocation } from './models'
import { notify } from './api'

export function chooseInquiryLocation(previous: InquiryLocation | null): Promise<InquiryLocation | undefined> {
  return new Promise((resolve, reject) => {
    if (typeof wx.chooseLocation !== 'function') {
      reject(new Error('当前微信版本无法打开地图，可手填村镇。'))
      return
    }
    const coordinate = (value: number | string) =>
      typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN
    const limit = (value: string | undefined, length: number) =>
      Array.from(value?.trim() || '').slice(0, length).join('')

    wx.chooseLocation({
      ...(previous ? { latitude: previous.latitude, longitude: previous.longitude } : {}),
      success(result) {
        const latitude = coordinate(result.latitude)
        const longitude = coordinate(result.longitude)
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
          reject(new Error('没有取得有效位置，请重新选择或手填村镇。'))
          return
        }
        const name = limit(result.name, 100)
        const address = limit(result.address, 250)
        resolve({ latitude, longitude, address, name: name || (address ? '' : '地图标点') })
      },
      fail(error) {
        const reason = error.errMsg || ''
        if (/cancel/i.test(reason)) resolve(undefined)
        else if (/auth|permission|privacy|denied/i.test(reason))
          reject(new Error('地图定位未获授权，可在微信小程序设置中检查权限，或手填村镇。'))
        else reject(new Error('暂时无法打开地图，可稍后重试或手填村镇。'))
      },
    })
  })
}

export function sameInquiryLocation(a: InquiryLocation | null, b: InquiryLocation | null): boolean {
  return a === b || !!(a && b && a.latitude === b.latitude && a.longitude === b.longitude &&
    a.address === b.address && a.name === b.name)
}

export function openInquiryLocation(location?: InquiryLocation) {
  if (!location) return
  wx.openLocation({
    ...location,
    scale: 16,
    fail: (error) => {
      if (!/cancel/i.test(error.errMsg)) notify(new Error('暂时无法打开地图'))
    },
  })
}
