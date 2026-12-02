export function guardUnsavedChanges(dirty: boolean, complete?: () => void) {
  if (dirty) {
    wx.enableAlertBeforeUnload?.({ message: '有未保存的修改，确定离开吗？' })
  } else if (wx.disableAlertBeforeUnload) {
    wx.disableAlertBeforeUnload({ complete })
  } else {
    complete?.()
  }
}
