import { Content } from './models'

const fabricIllustrations = new Map([
  ['m_debug_fabric_cream', '/assets/fabric-demo-cream-v1.jpg'],
  ['m_debug_fabric_sage', '/assets/fabric-demo-sage-v1.jpg'],
  ['m_debug_fabric_clay', '/assets/fabric-demo-clay-v1.jpg'],
])

export function presentContentPhotos(item: Content): Content {
  if (item.kind !== 'fabric' || !item.images?.some((image) => fabricIllustrations.has(image.id)))
    return item

  return {
    ...item,
    images: item.images.map((image) => {
      const url = fabricIllustrations.get(image.id)
      return url ? { ...image, url, thumbnailUrl: url, illustration: true } : image
    }),
  }
}
