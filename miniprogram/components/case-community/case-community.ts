import { adminApi, api, confirm, ensureAuth, message, notify } from '../../services/api'
import { config } from '../../config'
import { dateTime } from '../../services/models'
import { markUpdated } from '../../services/updates'

type Activity = {
  likeCount: number
  favoriteCount: number
  commentCount: number
  liked: boolean
  favorited: boolean
}
type Comment = {
  id: string
  text: string
  parentId?: string
  author: string
  merchant: boolean
  replyTo?: string
  createdAt: string
  mine: boolean
  canDelete: boolean
  timeText?: string
}
type Community = { activity: Activity; items: Comment[]; hasMore: boolean }
type CommentDraft = { text: string; parentId: string; author: string; requestKey: string }
const pageSize = 10
type CommunityState = { sequence: number; disposed: boolean; draftKey: string; requestKey: string }
const states = new WeakMap<object, CommunityState>()
function state(instance: object): CommunityState {
  let value = states.get(instance)
  if (!value) {
    value = { sequence: 0, disposed: false, draftKey: '', requestKey: '' }
    states.set(instance, value)
  }
  return value
}

Component({
  properties: {
    caseId: { type: String, value: '' },
    showPoster: { type: Boolean, value: false },
    showWechat: { type: Boolean, value: false },
  },
  data: {
    activity: {
      likeCount: 0,
      favoriteCount: 0,
      commentCount: 0,
      liked: false,
      favorited: false,
    } as Activity,
    comments: [] as Comment[],
    offset: 0,
    hasMore: false,
    loading: false,
    ready: false,
    error: '',
    sendError: '',
    reacting: false,
    sending: false,
    deleting: '',
    text: '',
    replyId: '',
    replyAuthor: '',
    focused: false,
  },
  observers: {
    caseId(id: string) {
      state(this).sequence++
      state(this).draftKey = ''
      state(this).requestKey = ''
      if (id) void this.loadPage(0)
    },
  },
  pageLifetimes: {
    show() {
      if (this.data.ready) void this.loadPage(this.data.offset)
    },
  },
  lifetimes: {
    detached() {
      state(this).disposed = true
      state(this).sequence++
    },
  },
  methods: {
    triggerPoster() {
      this.triggerEvent('poster')
    },
    triggerWechat() {
      this.triggerEvent('wechat')
    },
    async loadPage(offset?: number): Promise<void> {
      offset ??= this.data.offset
      if (!this.data.caseId || this.data.sending || this.data.reacting) return
      const sequence = ++state(this).sequence
      this.setData({ loading: true, error: '' })
      try {
        const { user } = await ensureAuth()
        if (state(this).disposed || sequence !== state(this).sequence) return
        const key = 'rj_comment_draft:' + config.apiBase + ':' + user.id + ':' + this.data.caseId
        if (key !== state(this).draftKey) {
          state(this).draftKey = key
          const draft = wx.getStorageSync(key) as CommentDraft | undefined
          state(this).requestKey = draft?.requestKey || ''
          this.setData({
            text: draft?.text || '',
            replyId: draft?.parentId || '',
            replyAuthor: draft?.author || '',
          })
        }
        const result = await api<Community>(
          '/cases/' +
            encodeURIComponent(this.data.caseId) +
            '/community?limit=' +
            pageSize +
            '&offset=' +
            offset,
          'GET',
          {},
          true,
        )
        if (state(this).disposed || sequence !== state(this).sequence) return
        if (!Array.isArray(result.items) || !result.activity)
          throw new Error('评论暂时无法读取，请重试')
        if (!result.items.length && offset > 0) {
          this.setData({ loading: false })
          return await this.loadPage(0)
        }
        this.setData({
          activity: result.activity,
          comments: result.items.map((item) => ({ ...item, timeText: dateTime(item.createdAt) })),
          offset,
          hasMore: result.hasMore,
          ready: true,
        })
      } catch (e) {
        if (!state(this).disposed && sequence === state(this).sequence)
          this.setData({
            error:
              (e as { status?: number }).status === 404
                ? '互动功能暂未就绪，请更新后端后重试'
                : message(e),
          })
      } finally {
        if (!state(this).disposed && sequence === state(this).sequence)
          this.setData({ loading: false })
      }
    },
    refresh() {
      return this.loadPage(this.data.offset)
    },
    turnPage(e: WechatMiniprogram.BaseEvent) {
      if (this.data.loading) return
      const next = this.data.offset + Number(e.currentTarget.dataset.step) * pageSize
      if (next < 0 || (next > this.data.offset && !this.data.hasMore)) return
      return this.loadPage(next)
    },
    async react(e: WechatMiniprogram.BaseEvent) {
      const kind = e.currentTarget.dataset.kind
      if (
        !['like', 'favorite'].includes(kind) ||
        !this.data.ready ||
        this.data.loading ||
        this.data.reacting ||
        this.data.sending
      )
        return
      const active = kind === 'like' ? !this.data.activity.liked : !this.data.activity.favorited
      this.setData({ reacting: true })
      try {
        const activity = await api<Activity>(
          '/cases/' + encodeURIComponent(this.data.caseId) + '/reaction',
          'PUT',
          { kind, active },
          true,
        )
        markUpdated(kind === 'favorite' ? 'favorites' : 'caseLikes')
        if (!state(this).disposed) this.setData({ activity })
      } catch (e) {
        notify(e)
      } finally {
        if (!state(this).disposed) this.setData({ reacting: false })
      }
    },
    input(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
      if (this.data.sending) return
      state(this).requestKey = ''
      this.setData({ text: e.detail.value, sendError: '' })
      this.saveDraft()
    },
    reply(e: WechatMiniprogram.BaseEvent) {
      if (this.data.sending) return
      const comment = this.data.comments.find((item) => item.id === e.currentTarget.dataset.id)
      if (!comment) return
      state(this).requestKey = ''
      this.setData({
        replyId: comment.id,
        replyAuthor: comment.author,
        focused: true,
        sendError: '',
      })
      this.saveDraft()
    },
    cancelReply() {
      if (this.data.sending) return
      state(this).requestKey = ''
      this.setData({ replyId: '', replyAuthor: '', sendError: '' })
      this.saveDraft()
    },
    blur() {
      this.setData({ focused: false })
    },
    saveDraft() {
      if (!state(this).draftKey) return
      try {
        wx.setStorageSync(state(this).draftKey, {
          text: this.data.text,
          parentId: this.data.replyId,
          author: this.data.replyAuthor,
          requestKey: state(this).requestKey,
        } as CommentDraft)
      } catch {
        // Sending can continue when device storage is full.
      }
    },
    async send() {
      const text = this.data.text.trim()
      if (this.data.sending || !this.data.ready || this.data.loading || this.data.reacting) return
      if (!text || [...text].length > 500) {
        this.setData({ sendError: '评论请填写 1 到 500 个字' })
        return
      }
      state(this).requestKey ||=
        Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 14)
      this.saveDraft()
      this.setData({ sending: true, sendError: '' })
      let sent = false
      try {
        await api(
          '/cases/' + encodeURIComponent(this.data.caseId) + '/comments',
          'POST',
          {
            text,
            parentId: this.data.replyId,
            requestKey: state(this).requestKey,
          },
          true,
        )
        sent = true
        state(this).requestKey = ''
        if (state(this).draftKey) wx.removeStorageSync(state(this).draftKey)
        if (!state(this).disposed) {
          this.setData({ text: '', replyId: '', replyAuthor: '', focused: false })
          wx.showToast({ title: '评论已发表', icon: 'success' })
        }
      } catch (e) {
        if (!state(this).disposed) this.setData({ sendError: message(e) })
      } finally {
        if (!state(this).disposed) this.setData({ sending: false })
      }
      if (sent && !state(this).disposed) await this.loadPage(0)
    },
    async remove(e: WechatMiniprogram.BaseEvent) {
      if (this.data.sending || this.data.deleting) return
      const comment = this.data.comments.find((item) => item.id === e.currentTarget.dataset.id)
      if (!comment?.canDelete || !(await confirm('删除后，这条评论将不再公开展示。', '删除评论')))
        return
      this.setData({ deleting: comment.id })
      try {
        const route =
          '/cases/' +
          encodeURIComponent(this.data.caseId) +
          '/comments/' +
          encodeURIComponent(comment.id)
        if (comment.mine) await api(route, 'DELETE', {}, true)
        else await adminApi('/admin' + route, 'DELETE')
        if (!state(this).disposed) {
          if (this.data.replyId === comment.id) this.cancelReply()
          await this.loadPage(this.data.offset)
        }
      } catch (e) {
        notify(e)
      } finally {
        if (!state(this).disposed) this.setData({ deleting: '' })
      }
    },
  },
})
