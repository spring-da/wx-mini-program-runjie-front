Component({
  properties: { item: { type: Object, value: {} } },
  data: { failedUrl: '' },
  methods: {
    open() {
      wx.navigateTo({ url: '/pages/detail/detail?id=' + encodeURIComponent(this.data.item.id) })
    },
    coverError(e: WechatMiniprogram.BaseEvent) {
      const { url } = e.currentTarget.dataset
      const cover = this.data.item.images?.[0]
      if (url !== cover?.thumbnailUrl && url !== cover?.url) return
      this.setData({ failedUrl: url })
      this.triggerEvent('covererror', { url })
    },
  },
})
