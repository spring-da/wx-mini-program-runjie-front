import { config } from '../../config'
import { downloadToTempFile, notify, saveTempImageToAlbum } from '../../services/api'

const logicalWidth = 375
const logicalHeight = 530
const fallbackCoverAsset = '/assets/hero-cream-v1.jpg'

type PosterState = {
  genSeq: number
  timer: ReturnType<typeof setTimeout> | null
  disposed: boolean
  lastSignature: string
}

const states = new WeakMap<object, PosterState>()

function state(instance: object): PosterState {
  let value = states.get(instance)
  if (!value) {
    value = { genSeq: 0, timer: null, disposed: false, lastSignature: '' }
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
  url: string,
): Promise<WechatMiniprogram.Image | null> {
  if (!url) return null
  try {
    const local = await downloadToTempFile(url)
    return await loadCanvasImage(canvas, local)
  } catch {
    return null
  }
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
    beforeUrl: { type: String, value: '' },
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
  },
  observers: {
    visible(visible: boolean) {
      const s = state(this)
      if (s.timer) {
        clearTimeout(s.timer)
        s.timer = null
      }
      if (!visible) return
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
    previewPoster() {
      if (!this.data.posterPath) return
      wx.previewImage({
        urls: [this.data.posterPath],
        current: this.data.posterPath,
        showmenu: true,
      })
    },
    async savePoster() {
      if (!this.data.posterPath || this.data.generating) return
      await saveTempImageToAlbum(this.data.posterPath, true)
    },
    posterSignature(): string {
      return JSON.stringify([
        this.data.mode,
        this.data.caseId,
        this.data.title,
        this.data.subtitle,
        this.data.coverUrl,
        this.data.beforeUrl,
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
      const s = state(this)
      const sig = this.posterSignature()
      if (!force && this.data.posterPath && s.lastSignature === sig) return
      const seq = ++s.genSeq
      this.setData({ generating: true, error: '' })
      try {
        const canvas = await this.queryCanvas()
        if (!canvas) throw new Error('海报画布暂未就绪，请重试')
        if (s.disposed || seq !== s.genSeq) return

        const dpr = 2
        canvas.width = logicalWidth * dpr
        canvas.height = logicalHeight * dpr
        const ctx = canvas.getContext('2d') as PosterCanvasCtx
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

        const wxacodeUrl =
          config.apiBase +
          '/wxacode' +
          (this.data.caseId ? '?caseId=' + encodeURIComponent(this.data.caseId) : '')

        const [coverCandidate, beforeImg, wxacodeImg] = await Promise.all([
          resolveCanvasImage(canvas, this.data.coverUrl || fallbackCoverAsset),
          this.data.beforeUrl ? resolveCanvasImage(canvas, this.data.beforeUrl) : Promise.resolve(null),
          resolveCanvasImage(canvas, wxacodeUrl),
        ])
        if (s.disposed || seq !== s.genSeq) return

        const coverImg = coverCandidate || (await loadCanvasImage(canvas, fallbackCoverAsset))
        let qrImg = wxacodeImg
        let qrKind: '' | 'wxacode' | 'wechat' = qrImg ? 'wxacode' : ''
        if (!qrImg && this.data.wechatQrUrl) {
          qrImg = await resolveCanvasImage(canvas, this.data.wechatQrUrl)
          if (qrImg) qrKind = 'wechat'
        }
        if (s.disposed || seq !== s.genSeq) return

        this.paintPoster(ctx, coverImg, beforeImg, qrImg, qrKind)

        const tempPath = await new Promise<string>((resolve, reject) => {
          wx.canvasToTempFilePath({
            canvas,
            x: 0,
            y: 0,
            width: logicalWidth * dpr,
            height: logicalHeight * dpr,
            destWidth: logicalWidth * dpr,
            destHeight: logicalHeight * dpr,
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
      coverImg: WechatMiniprogram.Image | null,
      beforeImg: WechatMiniprogram.Image | null,
      qrImg: WechatMiniprogram.Image | null,
      qrKind: '' | 'wxacode' | 'wechat',
    ) {
      // Warm linen canvas backdrop
      ctx.fillStyle = '#F3ECE0'
      ctx.fillRect(0, 0, logicalWidth, logicalHeight)

      // Outer editorial card
      const cardX = 14
      const cardY = 14
      const cardW = logicalWidth - 28
      const cardH = logicalHeight - 28
      fillRoundedRect(ctx, cardX, cardY, cardW, cardH, 18, '#FFFDFA', '#E2D9CA', 1)

      const padX = cardX + 18
      const contentW = cardW - 36

      // Header: Brand seal + shop name + mode badge
      fillRoundedRect(ctx, padX, cardY + 18, 28, 28, 8, '#30372D')
      ctx.fillStyle = '#FFFDFA'
      ctx.font = '600 15px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('闰', padX + 14, cardY + 32.5)

      ctx.textAlign = 'left'
      ctx.fillStyle = '#2B231D'
      ctx.font = '600 15px sans-serif'
      const shopTitle = (this.data.shopName || '闰姐的沙发衣橱').slice(0, 14)
      ctx.fillText(shopTitle, padX + 36, cardY + 32.5)

      const badgeLabel =
        this.data.mode === 'fabric' ? '布料样本' : this.data.mode === 'shop' ? '手工定制' : '实拍换新'
      fillRoundedRect(ctx, padX + contentW - 68, cardY + 20, 68, 24, 12, '#EAF0E4')
      ctx.fillStyle = '#4C6551'
      ctx.font = '500 11px sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(badgeLabel, padX + contentW - 34, cardY + 32.5)

      // 4:3 cover photo frame
      const photoX = padX
      const photoY = cardY + 58
      const photoW = contentW
      const photoH = Math.round((contentW * 3) / 4) // ~233px
      fillRoundedRect(ctx, photoX, photoY, photoW, photoH, 14, '#E8E0D2')
      if (coverImg) {
        drawCoverImage(ctx, coverImg, photoX, photoY, photoW, photoH, 14)
      }

      // Optional before/after comparison inset card
      if (beforeImg) {
        const insetW = 92
        const insetH = 68
        const insetX = photoX + 10
        const insetY = photoY + photoH - insetH - 10
        fillRoundedRect(ctx, insetX - 3, insetY - 3, insetW + 6, insetH + 6, 11, '#FFFDFA')
        drawCoverImage(ctx, beforeImg, insetX, insetY, insetW, insetH, 8)
        fillRoundedRect(ctx, insetX + 6, insetY + insetH - 22, 42, 17, 8, 'rgba(34,27,22,0.74)')
        ctx.fillStyle = '#FFFAF2'
        ctx.font = '500 10px sans-serif'
        ctx.textAlign = 'center'
        ctx.fillText('换套前', insetX + 27, insetY + insetH - 13)

        fillRoundedRect(ctx, photoX + photoW - 54, photoY + 10, 44, 18, 9, 'rgba(76,101,81,0.88)')
        ctx.fillStyle = '#FFFAF2'
        ctx.fillText('换套后', photoX + photoW - 32, photoY + 19.5)
      }

      // Title
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
      ctx.fillStyle = '#2B231D'
      ctx.font = '600 18px sans-serif'
      const titleLines = wrapTextLines(ctx, this.data.title || '闰姐手工沙发套换新', contentW, 2)
      let cursorY = photoY + photoH + 14
      for (const line of titleLines) {
        ctx.fillText(line, padX, cursorY)
        cursorY += 24
      }

      // Tags row (up to 3 pills)
      const tags = (Array.isArray(this.data.tags) ? this.data.tags : [])
        .map((t) => String(t || '').trim())
        .filter(Boolean)
        .slice(0, 3)
      if (tags.length) {
        cursorY += 2
        let tagX = padX
        ctx.font = '500 11px sans-serif'
        ctx.textBaseline = 'middle'
        for (const tag of tags) {
          const w = Math.min(110, Math.ceil(ctx.measureText(tag).width) + 18)
          if (tagX + w > padX + contentW) break
          fillRoundedRect(ctx, tagX, cursorY, w, 22, 6, '#F1EAE0')
          ctx.fillStyle = '#6A5B50'
          ctx.fillText(tag, tagX + 9, cursorY + 11.5)
          tagX += w + 6
        }
        cursorY += 28
      }

      // Brief description / subtitle
      const subText = (this.data.subtitle || this.data.tagline || '').trim()
      if (subText && cursorY < cardY + cardH - 134) {
        ctx.font = '400 12px sans-serif'
        ctx.textBaseline = 'top'
        ctx.fillStyle = '#6E6257'
        const maxSubLines = cursorY + 38 < cardY + cardH - 122 ? 2 : 1
        const subLines = wrapTextLines(ctx, subText, contentW, maxSubLines)
        for (const line of subLines) {
          ctx.fillText(line, padX, cursorY)
          cursorY += 17
        }
      }

      // Dashed divider before footer
      const footerY = cardY + cardH - 108
      ctx.save()
      ctx.strokeStyle = '#E2D9CA'
      ctx.lineWidth = 1
      ctx.setLineDash([4, 4])
      ctx.beginPath()
      ctx.moveTo(padX, footerY)
      ctx.lineTo(padX + contentW, footerY)
      ctx.stroke()
      ctx.restore()

      // Footer QR box on right
      const qrBoxSize = 82
      const qrBoxX = padX + contentW - qrBoxSize
      const qrBoxY = footerY + 13
      fillRoundedRect(ctx, qrBoxX, qrBoxY, qrBoxSize, qrBoxSize, 10, '#FFFFFF', '#E5DDD0', 1)
      if (qrImg) {
        drawCoverImage(ctx, qrImg, qrBoxX + 4, qrBoxY + 4, qrBoxSize - 8, qrBoxSize - 8, 6)
      } else {
        fillRoundedRect(ctx, qrBoxX + 10, qrBoxY + 10, qrBoxSize - 20, qrBoxSize - 20, 8, '#30372D')
        ctx.fillStyle = '#FFFDFA'
        ctx.font = '600 22px sans-serif'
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
          ? '长按识别小程序码 · 看实拍细节'
          : qrKind === 'wechat'
            ? '长按加闰姐微信 · 咨询定做'
            : '搜小程序「闰姐的沙发衣橱」'
      const promptLines = wrapTextLines(ctx, prompt, infoW, 1)
      ctx.fillText(promptLines[0] || '', padX, qrBoxY + 2)

      ctx.font = '400 11px sans-serif'
      ctx.fillStyle = '#706B61'
      let infoY = qrBoxY + 24
      const infoRows: string[] = []
      if (this.data.phone) infoRows.push('电话：' + this.data.phone)
      if (this.data.wechatId) infoRows.push('微信：' + this.data.wechatId)
      if (this.data.serviceArea && !this.data.serviceArea.includes('待闰姐补充')) {
        infoRows.push(this.data.serviceArea)
      } else if (infoRows.length === 0) {
        infoRows.push('按沙发实测尺寸一针一线定制')
      }
      for (const row of infoRows.slice(0, 3)) {
        const line = wrapTextLines(ctx, row, infoW, 1)[0]
        if (line) {
          ctx.fillText(line, padX, infoY)
          infoY += 17
        }
      }
    },
  },
})
