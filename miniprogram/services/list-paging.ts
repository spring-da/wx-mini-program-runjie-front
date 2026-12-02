import type { Content, Order } from './models'

export const batchSize = 12
export const groupSize = 48

export const initialList = {
  groupStart: 0,
  nextOffset: 0,
  hasMore: false,
  loadingMore: false,
  moreError: '',
  groupSize,
}

export type ListResult<T> = {
  items: T[]
  hasMore: boolean
  styles?: string[]
}

const legacyBatchSize = 50

function listUrl(path: string, offset: number, limit: number, query = '') {
  return path + (path.includes('?') ? '&' : '?') + 'paged=1&limit=' + limit + '&offset=' + offset + query
}

type SearchableRecord = Partial<Omit<Content & Order, 'location'>> & {
  location?: Content['location'] | Order['location']
}

function matchesLegacy(record: SearchableRecord, path: string, filters: Record<string, string>) {
  if (filters.category && record.category !== filters.category) return false
  if (filters.style && record.style !== filters.style) return false
  if (filters.publication && record.published !== (filters.publication === 'published')) return false
  const hasReply = !!record.replies?.length
  const followUp = filters.followUp
  if (followUp === 'follow-up' && record.followUp !== 'customer_updated' && (record.followUp || hasReply)) return false
  if (followUp === 'replied' && !hasReply) return false
  if (followUp === 'unreplied' && hasReply) return false
  if (followUp && !['follow-up', 'replied', 'unreplied'].includes(followUp) && record.followUp !== followUp) return false
  const fields = path.startsWith('/content') || path.startsWith('/admin/content')
    ? [record.title, record.category, record.style, record.color, record.fabricCode, record.material,
      path.startsWith('/admin/') && typeof record.location === 'string' ? record.location : '']
    : [record.name, record.phone, record.village, record.id, record.needs]
  const text = fields.join(' ').toLowerCase()
  return (filters.q || '').toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.includes(word))
}

export async function fetchListPage<T extends { id: string }>(
  path: string,
  filters: Record<string, string>,
  offset: number,
  limit: number,
  fetch: (path: string) => Promise<unknown>,
  isCurrent: () => boolean = () => true,
): Promise<ListResult<T>> {
  const query = Object.entries(filters)
    .filter(([, value]) => value)
    .map(([key, value]) => '&' + key + '=' + encodeURIComponent(value))
    .join('')
  const page = await fetch(listUrl(path, offset, limit, query))
  if (Array.isArray(page)) {
    const filtered = Object.entries(filters).some(([key, value]) => key !== 'facets' && !!value)
    if (!filtered && filters.facets !== '1') return { items: page, hasMore: page.length === limit }

    // Older servers apply limit/offset but ignore search and filter parameters.
    // Scan their bounded pages, keeping only this display page and style names.
    const items: T[] = []
    const styles = new Set<string>()
    let matched = 0
    let sourceOffset = 0
    while (sourceOffset <= 100000) {
      if (!isCurrent()) throw new Error('列表查询已更新')
      const rows: T[] = sourceOffset === 0 && offset === 0
        ? page : await fetch(listUrl(path, sourceOffset, legacyBatchSize)) as T[]
      if (!Array.isArray(rows)) throw new Error('列表暂不可用，请稍后重试')
      const sourceLimit = sourceOffset === 0 && offset === 0 ? limit : legacyBatchSize
      for (const row of rows) {
        const record: SearchableRecord = row
        if (record.style) styles.add(record.style)
        if (!matchesLegacy(record, path, filters)) continue
        if (matched >= offset && items.length < limit) items.push(row)
        matched++
      }
      if (rows.length < sourceLimit || (matched > offset + limit && filters.facets !== '1')) break
      sourceOffset += rows.length
    }
    return { items, hasMore: matched > offset + limit, ...(filters.facets === '1' ? { styles: [...styles].sort() } : {}) }
  }
  if (!page || typeof page !== 'object' || !('items' in page) || !('hasMore' in page) ||
    !Array.isArray(page.items) || typeof page.hasMore !== 'boolean')
    throw new Error('列表暂不可用，请稍后重试')
  return page as ListResult<T>
}

export async function fetchPendingCount(fetch: (path: string) => Promise<unknown>, isCurrent: () => boolean) {
  const result = await fetch('/admin/orders?view=pending-count')
  if (result && typeof result === 'object' && 'pendingCount' in result &&
    typeof result.pendingCount === 'number') return result.pendingCount
  if (!Array.isArray(result)) throw new Error('待跟进数量暂不可用，请重试')
  let count = 0
  for (let offset = 0; offset <= 100000; offset += legacyBatchSize) {
    if (!isCurrent()) throw new Error('工作台已关闭')
    const rows = await fetch('/admin/orders?view=summary&limit=' + legacyBatchSize + '&offset=' + offset)
    if (!Array.isArray(rows)) throw new Error('待跟进数量暂不可用，请重试')
    count += rows.filter((order: Order) => matchesLegacy(order, '/admin/orders', { followUp: 'follow-up' })).length
    if (rows.length < legacyBatchSize) return count
  }
  throw new Error('待跟进数量暂不可用，请更新后端后重试')
}

export function appendUnique<T extends { id: string }>(current: T[], next: T[]): T[] {
  return [...new Map([...current, ...next].map((item) => [item.id, item])).values()]
}
