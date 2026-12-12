import { config } from '../../config'
import {
  clearTransientOverlay,
  downloadToTempFile,
  markTransientOverlay,
  notify,
  openImagePreview,
  saveTempImageToAlbum,
} from '../../services/api'
import { hasServiceArea, normalizeShopName } from '../../services/models'

const logicalWidth = 375
const singleLogicalHeight = 544
const collageLogicalHeight = 598
const fallbackCoverAsset = '/assets/hero-cream-v1.jpg'

type PosterLayoutStyle = 'single' | 'collage'

type PosterPhotoChoice = {
  displayUrl: string
  downloadUrl: string
}

type StripCandidate = {
  url: string
  fallbackUrl: string
  isBefore: boolean
}

type LoadedStrip = {
  img: WechatMiniprogram.Image
  isBefore: boolean
}

type ShareImageMenuOptions = {
  path: string
  needShowEntrance?: boolean
  entrancePath?: string
  success?: () => void
  fail?: (err: { errMsg?: string }) => void
}

type WxWithShareImageMenu = typeof wx & {
  showShareImageMenu?: (options: ShareImageMenuOptions) => void
}

type PosterState = {
  genSeq: number
  timer: ReturnType<typeof setTimeout> | null
  disposed: boolean
  lastSignature: string
  lastItemSignature: string
}

const states = new WeakMap<object, PosterState>()

function state(instance: object): PosterState {
  let value = states.get(instance)
  if (!value) {
    value = {
      genSeq: 0,
      timer: null,
      disposed: false,
      lastSignature: '',
      lastItemSignature: '',
    }
    states.set(instance, value)
  }
  return value
}

type PosterCanvasCtx = {
  fillStyle: string
  strokeStyle: string
  lineWidth: number
  font: string
  textAlign: 'left' | 'right' | 'center' | 'start' | 'end'
  textBaseline: 'top' | 'hanging' | 'middle' | 'alphabetic' | 'ideographic' | 'bottom'
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void
  translate(x: number, y: number): void
  scale(x: number, y: number): void
  fillRect(x: number, y: number, w: number, h: number): void
  beginPath(): void
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  arcTo(x1: number, y1: number, x2: number, y2: number, r: number): void
  closePath(): void
  fill(): void
  stroke(): void
  clip(): void
  save(): void
  restore(): void
  setLineDash(segments: number[]): void
  fillText(text: string, x: number, y: number): void
  drawImage(
    img: WechatMiniprogram.Image,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
  ): void
  measureText(text: string): { width: number }
}

function roundRectPath(
  ctx: PosterCanvasCtx,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

function fillRoundedRect(
  ctx: PosterCanvasCtx,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fillStyle: string,
  strokeStyle = '',
  lineWidth = 1,
) {
  ctx.save()
  roundRectPath(ctx, x, y, w, h, r)
  ctx.fillStyle = fillStyle
  ctx.fill()
  if (strokeStyle) {
    ctx.strokeStyle = strokeStyle
    ctx.lineWidth = lineWidth
    ctx.stroke()
  }
  ctx.restore()
}

function drawCoverImage(
  ctx: PosterCanvasCtx,
  img: WechatMiniprogram.Image,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.save()
  roundRectPath(ctx, x, y, w, h, r)
  ctx.clip()
  const iw = img.width || w
  const ih = img.height || h
  const scale = Math.max(w / iw, h / ih)
  const sw = w / scale
  const sh = h / scale
  const sx = Math.max(0, (iw - sw) / 2)
  const sy = Math.max(0, (ih - sh) / 2)
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h)
  ctx.restore()
}

function drawPillBadge(
  ctx: PosterCanvasCtx,
  x: number,
  y: number,
  label: string,
  bg: string,
  fg: string,
) {
  ctx.save()
  ctx.font = '500 10px sans-serif'
  const pillW = Math.max(42, Math.ceil(ctx.measureText(label).width) + 14)
  fillRoundedRect(ctx, x, y, pillW, 18, 9, bg)
  ctx.fillStyle = fg
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, x + pillW / 2, y + 9.5)
  ctx.restore()
}

function drawBottomRightPill(
  ctx: PosterCanvasCtx,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  label: string,
) {
  ctx.save()
  ctx.font = '500 10px sans-serif'
  const pillW = Math.max(44, Math.ceil(ctx.measureText(label).width) + 14)
  ctx.restore()
  drawPillBadge(ctx, boxX + boxW - pillW - 8, boxY + boxH - 26, label, 'rgba(34,27,22,0.58)', '#FFFAF2')
}

function wrapTextLines(
  ctx: PosterCanvasCtx,
  rawText: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const cleaned = rawText.replace(/\s+/g, ' ').trim()
  if (!cleaned) return []
  const chars = Array.from(cleaned)
  const lines: string[] = []
  let line = ''
  for (let i = 0; i < chars.length; i++) {
    const candidate = line + chars[i]
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate
      continue
    }
    if (lines.length === maxLines - 1) {
      let truncated = line
      while (truncated && ctx.measureText(truncated + '…').width > maxWidth) {
        truncated = truncated.slice(0, -1)
      }
      lines.push(truncated + '…')
      return lines
    }
    lines.push(line)
    line = chars[i]
  }
  if (line) lines.push(line)
  return lines
}

function drawPhoneLine(ctx: PosterCanvasCtx, phone: string, x: number, y: number, maxWidth: number) {
  const label = '电话：'
  const labelWidth = ctx.measureText(label).width
  const compact = phone.replace(/ /g, '')
  const displayNumber = /^1\d{10}$/.test(compact) ? compact : phone
  // Give every digit the same advance even when the canvas font has proportional figures.
  const digitAdvance = Math.ceil(
    Math.max(...Array.from('0123456789', (digit) => ctx.measureText(digit).width)),
  )
  const glyphs = Array.from(displayNumber, (char) => {
    const width = ctx.measureText(char).width
    return { char, width, advance: /\d/.test(char) ? digitAdvance : width }
  })
  const numberWidth = glyphs.reduce((width, glyph) => width + glyph.advance, 0)

  ctx.fillText(label, x, y)
  ctx.save()
  ctx.translate(x + labelWidth, y)
  ctx.scale(Math.min(1, (maxWidth - labelWidth) / numberWidth), 1)
  let offset = 0
  for (const { char, width, advance } of glyphs) {
    ctx.fillText(char, offset + (advance - width) / 2, 0)
    offset += advance
  }
  ctx.restore()
}

function loadCanvasImage(
  canvas: WechatMiniprogram.Canvas,
  src: string,
): Promise<WechatMiniprogram.Image | null> {
  if (!src) return Promise.resolve(null)
  return new Promise((resolve) => {
    const img = canvas.createImage()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

async function resolveCanvasImage(
  canvas: WechatMiniprogram.Canvas,
  primaryUrl: string,
  fallbackUrl = '',
): Promise<WechatMiniprogram.Image | null> {
  const candidates = primaryUrl
    ? fallbackUrl && fallbackUrl !== primaryUrl
      ? [primaryUrl, fallbackUrl]
      : [primaryUrl]
    : fallbackUrl
      ? [fallbackUrl]
      : []
  for (const url of candidates) {
    try {
      const local = await downloadToTempFile(url)
      const img = await loadCanvasImage(canvas, local)
      if (img) return img
    } catch {
      /* Try fallback URL if provided. */
    }
  }
  return null
}

Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    visible: { type: Boolean, value: false },
    mode: { type: String, value: 'case' },
    caseId: { type: String, value: '' },
    title: { type: String, value: '' },
    subtitle: { type: String, value: '' },
    tags: { type: Array, value: [] },
    coverUrl: { type: String, value: '' },
    coverDownloadUrl: { type: String, value: '' },
    beforeUrl: { type: String, value: '' },
    beforeDownloadUrl: { type: String, value: '' },
    images: { type: Array, value: [] },
    downloadUrls: { type: Array, value: [] },
    entrancePath: { type: String, value: '' },
    shopName: { type: String, value: '闰姐的沙发衣橱' },
    tagline: { type: String, value: '' },
    phone: { type: String, value: '' },
    wechatId: { type: String, value: '' },
    serviceArea: { type: String, value: '' },
    wechatQrUrl: { type: String, value: '' },
  },
  data: {
    posterPath: '',
    generating: false,
    error: '',
    qrKind: '' as '' | 'wxacode' | 'wechat',
    layoutStyle: 'single' as PosterLayoutStyle,
    selectedCoverIndex: 0,
    coverChoices: [] as string[],
    canCollage: false,
    hasBefore: false,
    canvasHeight: singleLogicalHeight,
  },
  observers: {
    visible(visible: boolean) {
      const s = state(this)
      if (s.timer) {
        clearTimeout(s.timer)
        s.timer = null
      }
      if (!visible) return
      this.syncControlsFromProps()
      s.timer = setTimeout(() => {
        s.timer = null
        void this.generate(false)
      }, 45)
    },
    'coverDownloadUrl, beforeDownloadUrl, downloadUrls, wechatQrUrl'() {
      if (!this.data.visible) return
      const s = state(this)
      if (s.timer) clearTimeout(s.timer)
      this.syncControlsFromProps()
      s.timer = setTimeout(() => {
        s.timer = null
        void this.generate(false)
      }, 45)
    },
  },
  lifetimes: {
    detached() {
      const s = state(this)
      s.disposed = true
      s.genSeq++
      if (s.timer) {
        clearTimeout(s.timer)
        s.timer = null
      }
    },
  },
  methods: {
    noop() {},
    close() {
      this.triggerEvent('close')
    },
    retry() {
      void this.generate(true)
    },
    posterOverlayScope(): string {
      return this.data.mode === 'shop' && !this.resolvedEntrancePath().startsWith('/pages/detail/')
        ? 'index'
        : 'detail'
    },
    previewPoster() {
      if (!this.data.posterPath) return
      openImagePreview(
        {
          urls: [this.data.posterPath],
          current: this.data.posterPath,
          showmenu: true,
        },
        this.posterOverlayScope(),
      )
    },
    async savePoster() {
      if (!this.data.posterPath || this.data.generating) return
      await saveTempImageToAlbum(this.data.posterPath, true, this.posterOverlayScope())
    },
    normalizedChoiceEntries(): PosterPhotoChoice[] {
      const rawImages = Array.isArray(this.data.images) ? this.data.images : []
      const rawDownloads = Array.isArray(this.data.downloadUrls) ? this.data.downloadUrls : []
      const entries: PosterPhotoChoice[] = []
      const indexByDisplay = new Map<string, number>()
      for (let i = 0; i < rawImages.length; i++) {
        const displayUrl = typeof rawImages[i] === 'string' ? rawImages[i].trim() : ''
        if (!displayUrl || indexByDisplay.has(displayUrl)) continue
        const dl = typeof rawDownloads[i] === 'string' ? rawDownloads[i].trim() : ''
        indexByDisplay.set(displayUrl, entries.length)
        entries.push({ displayUrl, downloadUrl: dl || displayUrl })
      }
      const cover = typeof this.data.coverUrl === 'string' ? this.data.coverUrl.trim() : ''
      const coverDownload =
        typeof this.data.coverDownloadUrl === 'string' ? this.data.coverDownloadUrl.trim() : ''
      if (cover) {
        const existingIndex = indexByDisplay.get(cover)
        if (existingIndex === undefined) {
          entries.unshift({ displayUrl: cover, downloadUrl: coverDownload || cover })
        } else if (coverDownload && entries[existingIndex].downloadUrl === entries[existingIndex].displayUrl) {
          entries[existingIndex].downloadUrl = coverDownload
        }
      } else if (!entries.length && coverDownload) {
        entries.push({ displayUrl: coverDownload, downloadUrl: coverDownload })
      }
      return entries
    },
    normalizedChoices(): string[] {
      return this.normalizedChoiceEntries().map((entry) => entry.displayUrl)
    },
    syncControlsFromProps() {
      const s = state(this)
      const allAfterUrls = this.normalizedChoices()
      const coverChoices = allAfterUrls.slice(0, 8)
      const rawBefore = typeof this.data.beforeUrl === 'string' ? this.data.beforeUrl.trim() : ''
      const hasBefore =
        this.data.mode === 'case' &&
        Boolean(rawBefore) &&
        (allAfterUrls.length === 0 || allAfterUrls.some((url) => url !== rawBefore))
      const canCollage = hasBefore || allAfterUrls.length >= 2

      const itemSig = JSON.stringify([
        this.data.mode,
        this.data.caseId,
        this.data.coverUrl,
        this.data.coverDownloadUrl,
        this.data.beforeUrl,
        this.data.beforeDownloadUrl,
        this.data.images,
        this.data.downloadUrls,
      ])
      const itemChanged = s.lastItemSignature !== itemSig
      if (itemChanged) {
        s.lastItemSignature = itemSig
        s.lastSignature = ''
      }

      const rawLayout: PosterLayoutStyle = itemChanged
        ? 'single'
        : this.data.layoutStyle === 'collage'
          ? 'collage'
          : 'single'
      const layoutStyle: PosterLayoutStyle = canCollage ? rawLayout : 'single'
      const rawIndex = itemChanged ? 0 : this.data.selectedCoverIndex
      const selectedCoverIndex = Math.max(0, Math.min(rawIndex, Math.max(0, coverChoices.length - 1)))

      if (
        itemChanged ||
        this.data.canCollage !== canCollage ||
        this.data.hasBefore !== hasBefore ||
        this.data.layoutStyle !== layoutStyle ||
        this.data.selectedCoverIndex !== selectedCoverIndex ||
        JSON.stringify(this.data.coverChoices) !== JSON.stringify(coverChoices)
      ) {
        this.setData({
          coverChoices,
          canCollage,
          hasBefore,
          layoutStyle,
          selectedCoverIndex,
          ...(itemChanged ? { posterPath: '', error: '' } : {}),
        })
      }
    },
    switchLayout(e: WechatMiniprogram.BaseEvent) {
      const style: PosterLayoutStyle = e.currentTarget.dataset.style === 'collage' ? 'collage' : 'single'
      if (style === 'collage' && !this.data.canCollage) return
      if (style === this.data.layoutStyle) return
      this.setData({ layoutStyle: style })
      void this.generate(false)
    },
    selectCover(e: WechatMiniprogram.BaseEvent) {
      const index = Number(e.currentTarget.dataset.index)
      if (
        !Number.isInteger(index) ||
        index < 0 ||
        index >= this.data.coverChoices.length ||
        index === this.data.selectedCoverIndex
      )
        return
      this.setData({ selectedCoverIndex: index })
      void this.generate(false)
    },
    resolvedEntrancePath(): string {
      const explicit = typeof this.data.entrancePath === 'string' ? this.data.entrancePath.trim() : ''
      if (explicit) return explicit
      return this.data.caseId
        ? '/pages/detail/detail?id=' + encodeURIComponent(this.data.caseId)
        : '/pages/index/index'
    },
    async sharePoster() {
      if (!this.data.posterPath || this.data.generating) return
      const scope = this.posterOverlayScope()
      const wxApi = wx as WxWithShareImageMenu
      if (typeof wxApi.showShareImageMenu === 'function' && this.data.qrKind !== 'wechat') {
        markTransientOverlay(scope)
        await new Promise<void>((resolve) => {
          wxApi.showShareImageMenu!({
            path: this.data.posterPath,
            needShowEntrance: true,
            entrancePath: this.resolvedEntrancePath(),
            success: () => {
              clearTransientOverlay(scope)
              resolve()
            },
            fail: (err) => {
              clearTransientOverlay(scope)
              if (/cancel/i.test(String(err?.errMsg || ''))) {
                resolve()
                return
              }
              void saveTempImageToAlbum(this.data.posterPath, true, scope).finally(resolve)
            },
          })
        })
        return
      }
      await saveTempImageToAlbum(this.data.posterPath, true, scope)
    },
    posterSignature(): string {
      return JSON.stringify([
        this.data.mode,
        this.data.caseId,
        this.data.title,
        this.data.subtitle,
        this.data.coverUrl,
        this.data.coverDownloadUrl,
        this.data.beforeUrl,
        this.data.beforeDownloadUrl,
        this.data.images,
        this.data.downloadUrls,
        this.data.entrancePath,
        this.data.layoutStyle,
        this.data.selectedCoverIndex,
        this.data.shopName,
        this.data.phone,
        this.data.wechatId,
        this.data.serviceArea,
        this.data.wechatQrUrl,
        this.data.tags,
      ])
    },
    queryCanvas(): Promise<WechatMiniprogram.Canvas | null> {
      return new Promise((resolve) => {
        this.createSelectorQuery()
          .select('#poster-canvas')
          .fields({ node: true, size: true })
          .exec((res) => {
            const node = res?.[0]?.node as WechatMiniprogram.Canvas | undefined
            resolve(node || null)
          })
      })
    },
    async generate(force = false) {
      this.syncControlsFromProps()
      const s = state(this)
      const sig = this.posterSignature()
      if (!force && this.data.posterPath && s.lastSignature === sig) return
      const seq = ++s.genSeq
      this.setData({ generating: true, error: '' })
      try {
        const canvas = await this.queryCanvas()
        if (!canvas) throw new Error('海报画布暂未就绪，请重试')
        if (s.disposed || seq !== s.genSeq) return

        const entries = this.normalizedChoiceEntries()
        if (!entries.length) {
          entries.push({ displayUrl: fallbackCoverAsset, downloadUrl: fallbackCoverAsset })
        }
        const safeIndex = Math.max(0, Math.min(this.data.selectedCoverIndex, entries.length - 1))
        const mainEntry = entries[safeIndex]
        const rawBefore = typeof this.data.beforeUrl === 'string' ? this.data.beforeUrl.trim() : ''
        const rawBeforeDownload =
          (typeof this.data.beforeDownloadUrl === 'string' ? this.data.beforeDownloadUrl.trim() : '') || rawBefore
        const beforeUrl =
          this.data.mode === 'case' && rawBefore && rawBefore !== mainEntry.displayUrl ? rawBefore : ''
        const beforeDownload = beforeUrl ? rawBeforeDownload : ''
        const otherAfterEntries = entries
          .filter((_, idx) => idx !== safeIndex)
          .filter((entry) => entry.displayUrl !== beforeUrl)
        const totalPhotos = entries.length + (beforeUrl ? 1 : 0)
        const useCollage =
          this.data.layoutStyle === 'collage' && (Boolean(beforeUrl) || otherAfterEntries.length > 0)

        const stripCandidates: StripCandidate[] = !useCollage
          ? []
          : beforeUrl
            ? [{ url: beforeDownload, fallbackUrl: beforeUrl, isBefore: true }]
            : otherAfterEntries
                .slice(0, 2)
                .map((entry) => ({ url: entry.downloadUrl, fallbackUrl: entry.displayUrl, isBefore: false }))

        const wxacodeUrl =
          config.apiBase +
          '/wxacode' +
          (this.data.caseId ? '?caseId=' + encodeURIComponent(this.data.caseId) : '')

        const [mainCandidate, stripResults, wxacodeImg] = await Promise.all([
          resolveCanvasImage(canvas, mainEntry.downloadUrl, mainEntry.displayUrl),
          Promise.all(stripCandidates.map((entry) => resolveCanvasImage(canvas, entry.url, entry.fallbackUrl))),
          resolveCanvasImage(canvas, wxacodeUrl),
        ])
        if (s.disposed || seq !== s.genSeq) return

        const loadedStrips: LoadedStrip[] = []
        for (let i = 0; i < stripCandidates.length; i++) {
          const img = stripResults[i]
          if (img) loadedStrips.push({ img, isBefore: stripCandidates[i].isBefore })
        }

        let mainImg = mainCandidate
        if (!mainImg) {
          const promoteIndex = loadedStrips.findIndex((entry) => !entry.isBefore)
          if (promoteIndex >= 0) {
            mainImg = loadedStrips[promoteIndex].img
            loadedStrips.splice(promoteIndex, 1)
          } else {
            mainImg = await loadCanvasImage(canvas, fallbackCoverAsset)
          }
        }

        let qrImg = wxacodeImg
        let qrKind: '' | 'wxacode' | 'wechat' = qrImg ? 'wxacode' : ''
        if (!qrImg && this.data.wechatQrUrl) {
          qrImg = await resolveCanvasImage(canvas, this.data.wechatQrUrl)
          if (qrImg) qrKind = 'wechat'
        }
        if (s.disposed || seq !== s.genSeq) return

        const posterHeight = loadedStrips.length > 0 ? collageLogicalHeight : singleLogicalHeight
        if (this.data.canvasHeight !== posterHeight) {
          this.setData({ canvasHeight: posterHeight })
        }

        const dpr = 2
        canvas.width = logicalWidth * dpr
        canvas.height = posterHeight * dpr
        const ctx = canvas.getContext('2d') as PosterCanvasCtx
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

        this.paintPoster(ctx, posterHeight, mainImg, loadedStrips, totalPhotos, qrImg, qrKind)

        const tempPath = await new Promise<string>((resolve, reject) => {
          wx.canvasToTempFilePath({
            canvas,
            x: 0,
            y: 0,
            width: logicalWidth * dpr,
            height: posterHeight * dpr,
            destWidth: logicalWidth * dpr,
            destHeight: posterHeight * dpr,
            fileType: 'png',
            quality: 1,
            success: (result) => resolve(result.tempFilePath),
            fail: () => reject(new Error('海报图片导出失败，请重试')),
          })
        })
        if (s.disposed || seq !== s.genSeq) return
        s.lastSignature = sig
        this.setData({ posterPath: tempPath, qrKind, generating: false, error: '' })
      } catch (e) {
        if (s.disposed || seq !== s.genSeq) return
        const msg = e instanceof Error ? e.message : '生成海报失败，请重试'
        this.setData({ generating: false, error: msg })
        notify(e)
      }
    },
    paintPoster(
      ctx: PosterCanvasCtx,
      posterHeight: number,
      coverImg: WechatMiniprogram.Image | null,
      strips: LoadedStrip[],
      totalPhotos: number,
      qrImg: WechatMiniprogram.Image | null,
      qrKind: '' | 'wxacode' | 'wechat',
    ) {
      // Warm linen canvas backdrop
      ctx.fillStyle = '#F3ECE0'
      ctx.fillRect(0, 0, logicalWidth, posterHeight)

      // Outer editorial card with generous breathing room
      const cardX = 16
      const cardY = 16
      const cardW = logicalWidth - 32
      const cardH = posterHeight - 32
      fillRoundedRect(ctx, cardX, cardY, cardW, cardH, 18, '#FFFDFA', '#E5DDD0', 1)

      const padX = cardX + 20
      const contentW = cardW - 40

      // Header: Brand seal + shop name + subtle mode pill
      fillRoundedRect(ctx, padX, cardY + 20, 26, 26, 7, '#30372D')
      ctx.fillStyle = '#FFFDFA'
      ctx.font = '600 14px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('闰', padX + 13, cardY + 33.5)

      ctx.textAlign = 'left'
      ctx.fillStyle = '#2B231D'
      ctx.font = '600 14px sans-serif'
      const shopTitle = normalizeShopName(this.data.shopName).slice(0, 14)
      ctx.fillText(shopTitle, padX + 34, cardY + 33.5)

      const badgeLabel =
        this.data.mode === 'fabric' ? '布料样本' : this.data.mode === 'shop' ? '手工定制' : '实拍换新'
      fillRoundedRect(ctx, padX + contentW - 64, cardY + 22, 64, 22, 11, '#EAF0E4')
      ctx.fillStyle = '#4C6551'
      ctx.font = '500 10px sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(badgeLabel, padX + contentW - 32, cardY + 33.5)

      // Calm editorial photo stage (1 hero, 2-photo Before/After, or max 3-photo strip)
      const photoX = padX
      const photoY = cardY + 60
      let photoBottomY = photoY

      if (strips.length === 0) {
        const photoH = 228
        fillRoundedRect(ctx, photoX, photoY, contentW, photoH, 12, '#E8E0D2')
        if (coverImg) {
          drawCoverImage(ctx, coverImg, photoX, photoY, contentW, photoH, 12)
        }
        if (totalPhotos > 1) {
          drawBottomRightPill(ctx, photoX, photoY, contentW, photoH, '共 ' + totalPhotos + ' 张实拍')
        }
        photoBottomY = photoY + photoH
      } else if (strips.length === 1) {
        const heroH = 166
        const gap = 10
        const secondH = 122
        const secondY = photoY + heroH + gap

        fillRoundedRect(ctx, photoX, photoY, contentW, heroH, 12, '#E8E0D2')
        if (coverImg) {
          drawCoverImage(ctx, coverImg, photoX, photoY, contentW, heroH, 12)
        }
        if (strips[0].isBefore) {
          drawPillBadge(ctx, photoX + contentW - 50, photoY + 8, '换套后', 'rgba(76,101,81,0.90)', '#FFFAF2')
        }

        fillRoundedRect(ctx, photoX, secondY, contentW, secondH, 12, '#E8E0D2')
        drawCoverImage(ctx, strips[0].img, photoX, secondY, contentW, secondH, 12)
        if (strips[0].isBefore) {
          drawPillBadge(ctx, photoX + 8, secondY + 8, '换套前', 'rgba(34,27,22,0.78)', '#FFFAF2')
        }
        if (totalPhotos > 2) {
          drawBottomRightPill(ctx, photoX, secondY, contentW, secondH, '共 ' + totalPhotos + ' 张实拍')
        }
        photoBottomY = secondY + secondH
      } else {
        const heroH = 188
        const gap = 8
        const stripY = photoY + heroH + gap
        const stripH = 102
        const tileW = (contentW - gap) / 2

        fillRoundedRect(ctx, photoX, photoY, contentW, heroH, 12, '#E8E0D2')
        if (coverImg) {
          drawCoverImage(ctx, coverImg, photoX, photoY, contentW, heroH, 12)
        }

        fillRoundedRect(ctx, photoX, stripY, tileW, stripH, 10, '#E8E0D2')
        drawCoverImage(ctx, strips[0].img, photoX, stripY, tileW, stripH, 10)

        const secondX = photoX + tileW + gap
        fillRoundedRect(ctx, secondX, stripY, tileW, stripH, 10, '#E8E0D2')
        drawCoverImage(ctx, strips[1].img, secondX, stripY, tileW, stripH, 10)

        if (totalPhotos > 3) {
          drawBottomRightPill(ctx, secondX, stripY, tileW, stripH, '+' + (totalPhotos - 3) + ' 张')
        }
        photoBottomY = stripY + stripH
      }

      const footerY = cardY + cardH - 104

      // Title
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
      ctx.fillStyle = '#2B231D'
      ctx.font = '600 18px sans-serif'
      const titleLines = wrapTextLines(ctx, this.data.title || '闰姐手工沙发套换新', contentW, 2)
      let cursorY = photoBottomY + 18
      for (const line of titleLines) {
        ctx.fillText(line, padX, cursorY)
        cursorY += 24
      }

      // Tags row (up to 2 soft linen pills)
      const tags = (Array.isArray(this.data.tags) ? this.data.tags : [])
        .map((t) => String(t || '').trim())
        .filter(Boolean)
        .slice(0, 2)
      if (tags.length) {
        cursorY += 2
        let tagX = padX
        ctx.font = '500 11px sans-serif'
        ctx.textBaseline = 'middle'
        for (const tag of tags) {
          const w = Math.min(120, Math.ceil(ctx.measureText(tag).width) + 18)
          if (tagX + w > padX + contentW) break
          fillRoundedRect(ctx, tagX, cursorY, w, 20, 6, '#F4EFE6')
          ctx.fillStyle = '#6A5B50'
          ctx.fillText(tag, tagX + 9, cursorY + 10.5)
          tagX += w + 6
        }
        cursorY += 26
      }

      // Crisp 1-line subtitle
      const subText = (this.data.subtitle || this.data.tagline || '').trim()
      if (subText && cursorY <= footerY - 22) {
        ctx.font = '400 12px sans-serif'
        ctx.textBaseline = 'top'
        ctx.fillStyle = '#786D63'
        const subLines = wrapTextLines(ctx, subText, contentW, 1)
        if (subLines[0]) ctx.fillText(subLines[0], padX, cursorY)
      }

      // Delicate dashed divider before footer
      ctx.save()
      ctx.strokeStyle = '#E5DDD0'
      ctx.lineWidth = 1
      ctx.setLineDash([3, 4])
      ctx.beginPath()
      ctx.moveTo(padX, footerY)
      ctx.lineTo(padX + contentW, footerY)
      ctx.stroke()
      ctx.restore()

      // Footer QR box on right
      const qrBoxSize = 78
      const qrBoxX = padX + contentW - qrBoxSize
      const qrBoxY = footerY + 13
      fillRoundedRect(ctx, qrBoxX, qrBoxY, qrBoxSize, qrBoxSize, 10, '#FFFFFF', '#E5DDD0', 1)
      if (qrImg) {
        drawCoverImage(ctx, qrImg, qrBoxX + 4, qrBoxY + 4, qrBoxSize - 8, qrBoxSize - 8, 6)
      } else {
        fillRoundedRect(ctx, qrBoxX + 10, qrBoxY + 10, qrBoxSize - 20, qrBoxSize - 20, 8, '#30372D')
        ctx.fillStyle = '#FFFDFA'
        ctx.font = '600 20px sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText('闰', qrBoxX + qrBoxSize / 2, qrBoxY + qrBoxSize / 2)
      }

      // Footer info column on left
      const infoW = qrBoxX - padX - 12
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
      ctx.fillStyle = '#30372D'
      ctx.font = '600 13px sans-serif'
      const prompt =
        qrKind === 'wxacode'
          ? totalPhotos > 1
            ? '长按识别小程序码 · 看全套实拍'
            : '长按识别小程序码 · 看实拍细节'
          : qrKind === 'wechat'
            ? '长按加闰姐微信 · 咨询定做'
            : '搜小程序「闰姐的沙发衣橱」'
      const promptLines = wrapTextLines(ctx, prompt, infoW, 1)
      ctx.fillText(promptLines[0] || '', padX, qrBoxY + 2)

      ctx.font = '400 11px sans-serif'
      ctx.fillStyle = '#786D63'
      let infoY = qrBoxY + 25
      const phone = this.data.phone.trim().replace(/\s+/g, ' ')
      if (phone) {
        drawPhoneLine(ctx, phone, padX, infoY, infoW)
        infoY += 18
      }
      const infoRows: string[] = []
      if (this.data.wechatId) infoRows.push('微信：' + this.data.wechatId)
      if (hasServiceArea(this.data.serviceArea)) {
        infoRows.push(this.data.serviceArea)
      } else if (!phone && infoRows.length === 0) {
        infoRows.push('按沙发实测尺寸一针一线定制')
      }
      for (const row of infoRows.slice(0, phone ? 1 : 2)) {
        const line = wrapTextLines(ctx, row, infoW, 1)[0]
        if (line) {
          ctx.fillText(line, padX, infoY)
          infoY += 18
        }
      }
    },
  },
})
