const closeTimers = new WeakMap<object, ReturnType<typeof setTimeout>>()
function cancelClose(instance: object) {
  const timer = closeTimers.get(instance)
  if (timer) clearTimeout(timer)
  closeTimers.delete(instance)
}
Component({
  options: { multipleSlots: true, styleIsolation: 'apply-shared' },
  properties: {
    visible: { type: Boolean, value: false },
    title: { type: String, value: '' },
    bodyHeight: { type: Number, value: 240 },
    footer: { type: Boolean, value: false },
  },
  data: { rendered: false, closing: false },
  observers: {
    visible(visible: boolean) {
      cancelClose(this)
      if (visible) {
        this.setData({ rendered: true, closing: false })
      } else if (this.data.rendered) {
        this.setData({ closing: true })
        closeTimers.set(
          this,
          setTimeout(() => {
            closeTimers.delete(this)
            this.setData({ rendered: false, closing: false })
          }, 180),
        )
      }
    },
  },
  pageLifetimes: {
    hide() {
      if (this.data.visible) this.triggerEvent('close')
      cancelClose(this)
      this.setData({ rendered: false, closing: false })
    },
  },
  lifetimes: {
    detached() {
      cancelClose(this)
    },
  },
  methods: {
    close() {
      if (this.data.closing) return
      this.triggerEvent('close')
    },
    noop() {},
  },
})
