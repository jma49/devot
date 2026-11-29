// The one place an SVG becomes an attachment: drawn as an image (never inserted in the page),
// so its scripts do not run and nothing outside it loads, then stored as a PNG (src/core/svg.ts).
import { svgOwnSize, svgPngName, svgRasterSize } from '../../core/svg'

const SVG_NS = 'http://www.w3.org/2000/svg'
const UNREADABLE = 'E_IMAGE_SVG_UNREADABLE'

function parse(text: string): Element {
  const root = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement
  if (root.namespaceURI !== SVG_NS || root.localName !== 'svg') throw new Error(UNREADABLE)
  return root
}

export async function rasterizeSvg(text: string): Promise<Uint8Array> {
  const root = parse(text)
  const own = svgOwnSize({
    width: root.getAttribute('width'),
    height: root.getAttribute('height'),
    viewBox: root.getAttribute('viewBox'),
  })
  const { width, height } = svgRasterSize(own)
  // An SVG with no size of its own has none to draw at; the size decided above gives it one.
  root.setAttribute('width', String(own.width))
  root.setAttribute('height', String(own.height))
  const url = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(root)], { type: 'image/svg+xml' }),
  )
  try {
    const image = new Image()
    image.src = url
    await image.decode().catch(() => {
      throw new Error(UNREADABLE)
    })
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    canvas.getContext('2d')?.drawImage(image, 0, 0, width, height)
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!png) throw new Error(UNREADABLE)
    return new Uint8Array(await png.arrayBuffer())
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** The PNG for an SVG's text, named as its file with `.png` for `.svg`. */
export async function svgAsPng(
  name: string,
  text: string,
): Promise<{ name: string; data: Uint8Array }> {
  return { name: svgPngName(name), data: await rasterizeSvg(text) }
}
