export function screenLayout(windowHeight?: number) {
  try {
    const height = windowHeight || (wx.getWindowInfo?.() ?? wx.getSystemInfoSync()).windowHeight
    return { viewportHeight: height, compact: height < 520 }
  } catch {
    return { viewportHeight: windowHeight || 0, compact: true }
  }
}
