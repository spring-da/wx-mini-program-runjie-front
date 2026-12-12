// Session-local revisions keep tab pages cached until their data changes.
type Scope = 'settings' | 'content' | 'orders' | 'carousel' | 'favorites' | 'caseLikes'
const revisions: Record<Scope, number> = {
  settings: 0, content: 0, orders: 0, carousel: 0, favorites: 0, caseLikes: 0,
}

export function dataVersion(...scopes: Scope[]): string {
  return scopes.map((scope) => revisions[scope]).join(':')
}

export function markUpdated(...scopes: Scope[]): void {
  for (const scope of scopes) revisions[scope]++
}
