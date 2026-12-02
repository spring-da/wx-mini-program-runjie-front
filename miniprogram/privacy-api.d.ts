declare namespace WechatMiniprogram {
  interface Wx {
    requirePrivacyAuthorize(options: {
      success?: () => void
      fail?: (error: { errMsg: string }) => void
    }): void
  }
}
