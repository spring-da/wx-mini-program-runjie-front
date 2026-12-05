export type TabRoute =
  | '/pages/index/index'
  | '/pages/catalog/catalog'
  | '/pages/consult/consult'
  | '/pages/mine/mine'

export const HOME_TAB: TabRoute = '/pages/index/index'

export interface BackGuardPage {
  data: { backGuard: boolean }
  setData(patch: { backGuard: boolean }, callback?: () => void): void
}

interface GuardState {
  visible: boolean
  manualClose: boolean
  rearm: boolean
  timer: ReturnType<typeof setTimeout> | null
}

let history: TabRoute[] = []
let currentTab: TabRoute | '' = ''
let returningTo: TabRoute | '' = ''

const guardStates = new WeakMap<object, GuardState>()

function stateFor(page: BackGuardPage): GuardState {
  let state = guardStates.get(page)
  if (!state) {
    state = { visible: true, manualClose: false, rearm: false, timer: null }
    guardStates.set(page, state)
  }
  return state
}

function clearTimer(state: GuardState) {
  if (state.timer !== null) {
    clearTimeout(state.timer)
    state.timer = null
  }
}

export function recordTabVisit(route: TabRoute) {
  if (returningTo === route) {
    returningTo = ''
    currentTab = route
    if (route === HOME_TAB) history = []
    return
  }
  returningTo = ''
  if (route === HOME_TAB) {
    currentTab = HOME_TAB
    history = []
    return
  }
  if (currentTab === route) return
  if (currentTab) {
    history = history.filter((item) => item !== route && item !== currentTab)
    history.push(currentTab)
  }
  currentTab = route
}

export function popPreviousTab(current: TabRoute): TabRoute | '' {
  if (current === HOME_TAB) return ''
  let target: TabRoute | undefined
  while (history.length) {
    const candidate = history.pop()!
    if (candidate !== current) {
      target = candidate
      break
    }
  }
  const next = target || HOME_TAB
  returningTo = next
  return next
}

export function navigateBackTab(current: TabRoute): boolean {
  const target = popPreviousTab(current)
  if (!target) return false
  wx.switchTab({
    url: target,
    fail: () => {
      if (returningTo === target) returningTo = ''
    },
  })
  return true
}

export function getTabHistory(): TabRoute[] {
  return [...history]
}

export function resetTabHistory() {
  history = []
  currentTab = ''
  returningTo = ''
}

export function armTabBackGuard(page: BackGuardPage, route: TabRoute, hasOverlay = false) {
  const state = stateFor(page)
  clearTimer(state)
  state.visible = true
  state.manualClose = false
  state.rearm = false
  recordTabVisit(route)
  const shouldGuard = route !== HOME_TAB || hasOverlay
  if (page.data.backGuard !== shouldGuard) {
    if (!shouldGuard) state.manualClose = true
    page.setData({ backGuard: shouldGuard })
  }
}

export function syncOverlayBackGuard(page: BackGuardPage, route: TabRoute, hasOverlay: boolean) {
  const state = stateFor(page)
  if (!state.visible) return
  const shouldGuard = route !== HOME_TAB || hasOverlay
  if (page.data.backGuard === shouldGuard) return
  clearTimer(state)
  state.rearm = false
  state.manualClose = !shouldGuard
  page.setData({ backGuard: shouldGuard })
}

export function disarmTabBackGuard(page: BackGuardPage) {
  const state = stateFor(page)
  clearTimer(state)
  state.visible = false
  state.rearm = false
  if (page.data.backGuard) {
    state.manualClose = true
    page.setData({ backGuard: false })
  }
}

export function cleanupTabBackGuard(page: BackGuardPage) {
  const state = stateFor(page)
  clearTimer(state)
  state.visible = false
  state.rearm = false
  state.manualClose = false
}

export function handleBackGuardLeave(
  page: BackGuardPage,
  route: TabRoute,
  closeOverlay: () => boolean,
): boolean {
  const state = stateFor(page)
  if (state.manualClose || !state.visible || !page.data.backGuard) return false
  page.setData({ backGuard: false })
  const closedOverlay = closeOverlay()
  if (closedOverlay) {
    if (route !== HOME_TAB) {
      state.rearm = true
      clearTimer(state)
      state.timer = setTimeout(() => {
        state.timer = null
        if (state.visible && state.rearm && !page.data.backGuard) {
          state.rearm = false
          page.setData({ backGuard: true })
        }
      }, 80)
    }
    return true
  }
  if (route !== HOME_TAB) return navigateBackTab(route)
  return false
}

export function handleBackGuardAfterLeave(page: BackGuardPage, route: TabRoute) {
  const state = stateFor(page)
  state.manualClose = false
  if (page.data.backGuard) page.setData({ backGuard: false })
  if (state.rearm && state.visible && route !== HOME_TAB) {
    state.rearm = false
    clearTimer(state)
    state.timer = setTimeout(() => {
      state.timer = null
      if (state.visible && !page.data.backGuard) page.setData({ backGuard: true })
    }, 30)
  }
}
