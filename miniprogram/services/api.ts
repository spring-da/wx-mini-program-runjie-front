import { config } from '../config'
import { User, Media } from './models'
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'
interface Session {
  token: string
  user: User
  expiresAt: string
  context?: string
}
interface AdminGrant {
  token: string
  expiresAt: string
}
let loginPromise: Promise<Session> | null = null
let adminGrant: (AdminGrant & { context: string }) | null = null
let preparingPhoto = false
let transientOverlayScope = ''
let transientOverlayUntil = 0

export function markTransientOverlay(scope: string, windowMs = 15000) {
  if (!scope) return
  transientOverlayScope = scope
  transientOverlayUntil = Date.now() + windowMs
}

export function clearTransientOverlay(scope?: string) {
  if (!scope || transientOverlayScope === scope) {
    transientOverlayScope = ''
    transientOverlayUntil = 0
  }
}

export function isTransientOverlayActive(scope?: string): boolean {
  if (!transientOverlayScope || transientOverlayUntil <= 0 || Date.now() > transientOverlayUntil) {
    transientOverlayScope = ''
    transientOverlayUntil = 0
    return false
  }
  return scope ? transientOverlayScope === scope : true
}

export function consumeTransientOverlayHide(scope: string): boolean {
  return isTransientOverlayActive(scope)
}

export function openImagePreview(
  options: WechatMiniprogram.PreviewImageOption,
  overlayScope = '',
) {
  if (overlayScope) markTransientOverlay(overlayScope)
  const onFail = options.fail
  wx.previewImage({
    ...options,
    fail: (err) => {
      if (overlayScope) clearTransientOverlay(overlayScope)
      onFail?.(err)
    },
  })
}

function responseError(status: number, data: unknown, fallback: string) {
  const detail = data && typeof data === 'object' && 'error' in data ? data.error : ''
  return Object.assign(new Error(typeof detail === 'string' && detail ? detail : fallback), {
    status,
  })
}
export function request<T>(
  path: string,
  method: Method = 'GET',
  data: object = {},
  token = '',
  adminToken = '',
): Promise<T> {
  return new Promise((resolve, reject) => {
    wx.request<T & { error?: string }>({
      url: config.apiBase + path,
      method,
      data,
      timeout: 20000,
      header: {
        'content-type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(adminToken ? { 'X-Admin-Token': adminToken } : {}),
      },
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          if (res.data && typeof res.data === 'object') resolve(res.data)
          else reject(new Error('服务返回异常，请稍后重试'))
        } else {
          reject(responseError(res.statusCode, res.data, '请求失败，请稍后重试'))
        }
      },
      fail() {
        reject(new Error('暂时连接不上，请检查网络后重试'))
      },
    })
  })
}
export function usesDevelopmentLogin(): boolean {
  return config.developmentLogin
}
function clearSession(token: string) {
  const saved = wx.getStorageSync('rj_session') as Session | undefined
  if (saved?.token === token) wx.removeStorageSync('rj_session')
}
function authContext(development = usesDevelopmentLogin()): string {
  return config.apiBase + '|' + (development ? 'dev:' + config.developmentIdentity : 'wechat')
}
export function ensureAuth(): Promise<Session> {
  const development = usesDevelopmentLogin()
  const context = authContext(development)
  const saved = wx.getStorageSync('rj_session') as Session | undefined
  if (
    saved &&
    saved.context === context &&
    saved.token &&
    new Date(saved.expiresAt).getTime() > Date.now() + 60000
  ) {
    return Promise.resolve(saved)
  }
  if (loginPromise) {
    return loginPromise
  }
  loginPromise = (async () => {
    let s: Session
    if (development) {
      s = await new Promise<Session>((resolve, reject) =>
        wx.request<Session & { error?: string }>({
          url: config.apiBase + '/auth/development',
          method: 'POST',
          data: { identity: config.developmentIdentity },
          header: { 'X-Dev-Key': config.developmentKey },
          timeout: 15000,
          success(r) {
            if (r.statusCode === 200) resolve(r.data)
            else reject(responseError(r.statusCode, r.data, '本地身份识别失败'))
          },
          fail() {
            reject(new Error('暂时连接不上，请检查网络后重试'))
          },
        }),
      )
    } else {
      const code = await new Promise<string>((resolve, reject) =>
        wx.login({
          success: (r) =>
            r.code ? resolve(r.code) : reject(new Error('微信身份识别失败，请重试')),
          fail: () => reject(new Error('微信身份识别失败，请重试')),
        }),
      )
      s = await request<Session>('/auth/wechat', 'POST', { code })
    }
    if (!s?.token || !s.user?.id || !(Date.parse(s.expiresAt) > Date.now())) {
      throw new Error('登录响应异常，请重试')
    }
    wx.setStorageSync('rj_session', { ...s, context })
    return s
  })().finally(() => {
    loginPromise = null
  })
  return loginPromise
}
export async function api<T>(
  path: string,
  method: Method = 'GET',
  data: object = {},
  protectedRoute = false,
): Promise<T> {
  if (!protectedRoute) {
    return request<T>(path, method, data)
  }
  return withSession((token) => request<T>(path, method, data, token))
}
async function withSession<T>(run: (token: string) => Promise<T>): Promise<T> {
  const { token } = await ensureAuth()
  try {
    return await run(token)
  } catch (e) {
    if ((e as { status?: number }).status !== 401) throw e
    clearSession(token)
    return run((await ensureAuth()).token)
  }
}
export function isAdminUnlocked(): boolean {
  return !!adminGrant && adminGrant.context === authContext() && Date.parse(adminGrant.expiresAt) > Date.now()
}
export async function unlockAdmin(password: string) {
  const context = authContext()
  const grant = await api<AdminGrant>('/admin/session', 'POST', { password }, true)
  if (!grant.token || !(Date.parse(grant.expiresAt) > Date.now())) {
    throw new Error('解锁响应异常，请重试')
  }
  if (context === authContext()) adminGrant = { ...grant, context }
}
async function withAdminSession<T>(run: (token: string, adminToken: string) => Promise<T>): Promise<T> {
  const grant = adminGrant
  if (!grant || !isAdminUnlocked()) {
    throw Object.assign(new Error('请返回工作台，输入密码重新解锁工作台'), { status: 423 })
  }
  try {
    return await withSession((token) => run(token, grant.token))
  } catch (e) {
    if ((e as { status?: number }).status === 423 && adminGrant === grant) adminGrant = null
    throw e
  }
}
export function adminApi<T>(path: string, method: Method = 'GET', data: object = {}): Promise<T> {
  return withAdminSession((token, adminToken) => request<T>(path, method, data, token, adminToken))
}
const listPageSize = 30

export async function listRecords<T extends { id: string }>(
  path: string,
  fetchPage: (path: string) => Promise<T[]>,
): Promise<T[]> {
  let page = await fetchPage(path)
  const records = [...page]
  const seen = new Set(page.map((item) => item.id))
  const separator = path.includes('?') ? '&' : '?'
  for (let offset = listPageSize; page.length === listPageSize; offset += listPageSize) {
    page = await fetchPage(path + separator + 'offset=' + offset)
    for (const item of page) {
      if (seen.has(item.id)) continue
      seen.add(item.id)
      records.push(item)
    }
  }
  return records
}
export async function lockAdmin() {
  const token = isAdminUnlocked() ? adminGrant?.token : undefined
  adminGrant = null
  if (token) {
    await withSession((userToken) => request('/admin/session/lock', 'POST', {}, userToken, token))
  }
}
export function message(e: unknown): string {
  return e instanceof Error ? e.message : '操作失败，请稍后重试'
}
export function notify(e: unknown) {
  wx.showToast({ title: message(e), icon: 'none', duration: 3000 })
}
export function confirm(content: string, title = '请确认'): Promise<boolean> {
  return new Promise((resolve) =>
    wx.showModal({
      title,
      content,
      confirmColor: '#A64C2C',
      success: (r) => resolve(r.confirm),
      fail: () => resolve(false),
    }),
  )
}
export function prompt(content: string): Promise<string> {
  return new Promise((resolve) =>
    wx.showModal({
      title: content,
      editable: true,
      placeholderText: '请填写内容',
      confirmColor: '#A64C2C',
      success: (r) => resolve(r.confirm ? (r.content || '').trim() : ''),
      fail: () => resolve(''),
    }),
  )
}
export async function requirePrivacy(): Promise<void> {
  if (wx.requirePrivacyAuthorize) {
    await new Promise<void>((resolve, reject) =>
      wx.requirePrivacyAuthorize({
        success: () => resolve(),
        fail: () => reject(new Error('请同意照片相关隐私说明后再上传')),
      }),
    )
  }
}
const maxUploadBytes = 4 * 1024 * 1024

export async function chooseUploads(purpose: string, count = 6): Promise<Media[]> {
  if (count <= 0) return []
  await requirePrivacy()
  const chosen = await new Promise<WechatMiniprogram.ChooseMediaSuccessCallbackResult | null>(
    (resolve, reject) =>
      wx.chooseMedia({
        count: Math.min(9, count),
        mediaType: ['image'],
        sourceType: ['album', 'camera'],
        sizeType: ['compressed'],
        success: resolve,
        fail: (e) => {
          if (e.errMsg.includes('cancel')) resolve(null)
          else reject(new Error('无法选择照片，请检查相册或相机权限'))
        },
      }),
  )
  if (!chosen?.tempFiles.length) return []
  const result: Media[] = []
  let firstError: Error | undefined
  try {
    for (const [i, file] of chosen.tempFiles.entries()) {
      wx.showLoading({ title: '上传 ' + (i + 1) + '/' + chosen.tempFiles.length, mask: true })
      try {
        if (file.size > maxUploadBytes) throw new Error('图片不能超过 4 MiB，请选择较小的照片')
        const upload = (token: string, adminToken?: string) =>
          uploadPhoto(purpose, file.tempFilePath, token, adminToken)
        result.push(await (purpose === 'consultation' ? withSession(upload) : withAdminSession(upload)))
      } catch (e) {
        firstError ??= new Error(message(e))
      }
    }
  } finally {
    wx.hideLoading()
  }
  if (firstError && !result.length) throw firstError
  if (firstError) {
    wx.showToast({ title: '已上传 ' + result.length + ' 张，其余可重新添加', icon: 'none' })
  }
  return result
}
function uploadPhoto(purpose: string, filePath: string, token: string, adminToken?: string): Promise<Media> {
  return new Promise((resolve, reject) => {
    wx.uploadFile({
      url: config.apiBase + '/media?purpose=' + encodeURIComponent(purpose),
      filePath,
      name: 'file',
      header: {
        Authorization: 'Bearer ' + token,
        ...(adminToken ? { 'X-Admin-Token': adminToken } : {}),
      },
      timeout: 60000,
      success(r) {
        let data: Media | undefined
        try {
          data = JSON.parse(r.data)
        } catch {
          // An empty 401 still lets the upload retry with a fresh session.
        }
        if (r.statusCode === 201 && data?.id && data.url) {
          resolve({ ...data, localPath: filePath })
        } else {
          reject(responseError(r.statusCode, data, '图片上传失败，请重试'))
        }
      },
      fail: () => reject(new Error('图片上传失败，请重试')),
    })
  })
}
function isPrivatePhoto(url?: string): boolean {
  return !!url && url.startsWith(config.apiBase + '/media/') &&
    /^\/media\/m_[a-f0-9]{32}\/private\?variant=(?:thumb)?(?:&orderId=[\w-]+)?$/.test(url.slice(config.apiBase.length))
}

function downloadPhoto(url: string, header?: Record<string, string>): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    wx.downloadFile({
      url,
      timeout: 15000,
      header,
      success(result) {
        if (result.statusCode === 200 && result.tempFilePath) resolve(result.tempFilePath)
        else reject(responseError(result.statusCode, null, '暂时无法下载照片，请重试'))
      },
      fail: () => reject(new Error('暂时无法下载照片，请重试')),
    })
  })
}

function downloadPublicPreview(image: Media): Promise<string> {
  return image.localPath ? Promise.resolve(image.localPath) : downloadPhoto(image.previewUrl || image.url)
}

function downloadPrivatePhoto(url: string, admin: boolean): Promise<string> {
  const download = (token: string, grant?: string) => downloadPhoto(url, {
    Authorization: 'Bearer ' + token,
    ...(grant ? { 'X-Admin-Token': grant } : {}),
  })
  return admin ? withAdminSession(download) : withSession(download)
}

export async function preparePhotoPreviews(images: Media[], admin = false): Promise<Media[]> {
  const previews: Media[] = []
  for (let i = 0; i < images.length; i += 2) {
    previews.push(...await Promise.all(images.slice(i, i + 2).map(async (image) => {
      const url = image.thumbnailUrl || image.url
      if (image.localPath || !isPrivatePhoto(url)) return { ...image, previewPath: image.localPath || url }
      const previewPath = await downloadPrivatePhoto(url, admin).catch(() => '')
      return { ...image, previewPath }
    })))
  }
  return previews
}

export async function preview(images: Media[], index = 0, admin = false, showMenu = true, overlayScope = '') {
  const safeIndex = index >= 0 && index < images.length ? index : 0
  const image = images[safeIndex] || images[0]
  if (preparingPhoto || (!image?.localPath && !image?.url)) return
  preparingPhoto = true
  try {
    let file = image.localPath || image.url
    if (!image.localPath && /^https?:\/\//i.test(file)) {
      wx.showLoading({ title: '正在打开大图', mask: true })
      try {
        file = isPrivatePhoto(image.url)
          ? await downloadPrivatePhoto(image.url, admin)
          : await downloadPublicPreview(image)
      } finally {
        wx.hideLoading()
      }
    } else if (!image.localPath && image.illustration) {
      const bundled = file
      file = await new Promise<string>((resolve, reject) => {
        wx.compressImage({
          src: bundled,
          quality: 100,
          success: (result) => resolve(result.tempFilePath),
          fail: () => reject(new Error('暂时无法打开大图')),
        })
      })
    }
    const urls: string[] = []
    for (let i = 0; i < images.length; i++) {
      if (i === safeIndex) {
        urls.push(file)
        continue
      }
      const item = images[i]
      if (!item) continue
      if (item.localPath) {
        urls.push(item.localPath)
      } else if (isPrivatePhoto(item.url)) {
        if (item.previewPath) urls.push(item.previewPath)
      } else if (!item.illustration && (item.previewUrl || item.url)) {
        urls.push(item.previewUrl || item.url)
      }
    }
    openImagePreview(
      {
        urls: urls.length ? urls : [file],
        current: file,
        showmenu: showMenu,
        fail: () => wx.showToast({ title: '暂时无法打开大图', icon: 'none' }),
      },
      overlayScope,
    )
  } catch (e) {
    notify(e)
  } finally {
    preparingPhoto = false
  }
}
export function copyWechat(wechatId?: string) {
  const value = (wechatId || '').trim()
  if (!value) {
    wx.showToast({ title: '微信号待闰姐补充', icon: 'none' })
    return
  }
  wx.setClipboardData({
    data: value,
    success: () => wx.showToast({ title: '微信号已复制', icon: 'success' }),
    fail: () => wx.showToast({ title: '复制失败，请长按微信号复制', icon: 'none' }),
  })
}
export async function downloadToTempFile(url: string): Promise<string> {
  if (!url) throw new Error('缺少图片地址')
  return /^https?:\/\//i.test(url) ? downloadPhoto(url) : url
}

export async function saveTempImageToAlbum(
  filePath: string,
  fallbackPreview = true,
  overlayScope = '',
): Promise<boolean> {
  if (!filePath) return false
  try {
    await requirePrivacy()
  } catch (e) {
    notify(e)
    return false
  }
  return saveAlbumPath(
    filePath,
    '海报已保存到相册',
    fallbackPreview
      ? () => {
          wx.showToast({ title: '可长按图片直接保存或发送朋友', icon: 'none' })
          openImagePreview({ urls: [filePath], current: filePath, showmenu: true }, overlayScope)
        }
      : undefined,
  )
}

function saveAlbumPath(filePath: string, successTitle: string, onFallback?: () => void): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    wx.saveImageToPhotosAlbum({
      filePath,
      success: () => {
        wx.showToast({ title: successTitle, icon: 'success' })
        resolve(true)
      },
      fail: (err) => {
        if (err?.errMsg?.includes('cancel')) {
          resolve(false)
          return
        }
        onFallback?.()
        resolve(false)
      },
    })
  })
}

export async function savePublicImage(image?: Media | null, overlayScope = '') {
  if (!image?.localPath && !image?.url) return
  try {
    await requirePrivacy()
  } catch (e) {
    notify(e)
    return
  }
  wx.showLoading({ title: '正在保存', mask: true })
  let savedPath = ''
  try {
    savedPath = await downloadPublicPreview(image)
  } catch (e) {
    wx.hideLoading()
    notify(e)
    return
  }
  wx.hideLoading()
  await saveAlbumPath(savedPath, '二维码已保存到相册', () => {
    wx.showToast({ title: '可长按大图直接识别或保存', icon: 'none' })
    void preview([image], 0, false, true, overlayScope)
  })
}
export function call(phone: string) {
  if (phone) {
    wx.makePhoneCall({
      phoneNumber: phone,
      fail: (error) => {
        if (!error.errMsg.includes('cancel'))
          wx.showToast({ title: '暂时无法拨号，请稍后重试', icon: 'none' })
      },
    })
  } else {
    wx.showToast({ title: '联系电话待闰姐补充', icon: 'none' })
  }
}
