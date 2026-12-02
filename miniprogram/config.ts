// 改为 true 后，只有微信开发者工具的电脑模拟器会连接本地后端。
const useLocalBackendInSimulator = false

function isDevelopmentSimulator(): boolean {
  try {
    if (wx.getAccountInfoSync().miniProgram.envVersion !== 'develop') return false
    const deviceApi = wx as typeof wx & { getDeviceInfo?: () => { platform: string } }
    const platform = deviceApi.getDeviceInfo?.().platform ?? wx.getSystemInfoSync().platform
    return platform === 'devtools'
  } catch {
    return false
  }
}

export function resolveApiConfig(allowLocalSimulator: boolean) {
  const useLocalBackend = allowLocalSimulator && isDevelopmentSimulator()
  return {
    apiBase: useLocalBackend ? 'http://127.0.0.1:18081/api' : 'https://springda.top:18443/api',
    developmentLogin: useLocalBackend,
  }
}

export const config = {
  ...resolveApiConfig(useLocalBackendInSimulator),
  developmentIdentity: 'dev-customer',
  developmentKey: 'local-preview-only',
}
