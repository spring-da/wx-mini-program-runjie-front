function needsFollowUp(order) {
  return order.followUp === 'customer_updated' || (!order.followUp && !order.replies?.length)
}

function listFixture(rows, params) {
  const query = (params.get('q') || '').trim().toLowerCase().split(/\s+/).filter(Boolean)
  const { category, style, publication, followUp } = Object.fromEntries(params)
  const matched = rows.filter((row) => {
    if (category && row.category !== category) return false
    if (style && row.style !== style) return false
    if (publication && row.published !== (publication === 'published')) return false
    if (followUp === 'follow-up' && !needsFollowUp(row)) return false
    if (followUp === 'replied' && !row.replies?.length) return false
    if (followUp === 'unreplied' && row.replies?.length) return false
    if (followUp && !['follow-up', 'replied', 'unreplied'].includes(followUp) && row.followUp !== followUp) return false
    const text = [row.title, row.category, row.style, row.color, row.fabricCode, row.material, row.location,
      row.name, row.phone, row.village, row.id, row.needs].join(' ').toLowerCase()
    return query.every((word) => text.includes(word))
  })
  const offset = Number(params.get('offset')), limit = Number(params.get('limit'))
  return {
    items: matched.slice(offset, offset + limit), hasMore: matched.length > offset + limit,
    ...(params.get('facets') === '1' ? { styles: [...new Set(rows.map((row) => row.style).filter(Boolean))] } : {}),
  }
}

module.exports = { listFixture, needsFollowUp }
