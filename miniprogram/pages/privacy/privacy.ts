import { api, call } from '../../services/api'
import { Settings, defaultSettings } from '../../services/models'
Page({
  data: { settings: defaultSettings },
  onLoad() {
    api<Settings>('/settings')
      .then((settings) => this.setData({ settings }))
      .catch(() => {})
  },
  phone() {
    call(this.data.settings.phone)
  },
})
