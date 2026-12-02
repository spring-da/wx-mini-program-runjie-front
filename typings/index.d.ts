/// <reference path="./types/index.d.ts" />

declare namespace WechatMiniprogram {
  interface Wx {
    getWindowInfo?(): Pick<SystemInfo, 'windowWidth' | 'windowHeight' | 'statusBarHeight'>
  }
}

interface IAppOption {
  globalData: {
    userInfo?: WechatMiniprogram.UserInfo,
  }
  userInfoReadyCallback?: WechatMiniprogram.GetUserInfoSuccessCallback,
}
