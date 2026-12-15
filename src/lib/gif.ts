/**
 * Decode a GIF once into ready-to-draw canvas frames.
 *
 * gifuct-js gives us each frame's patch and disposal type; we composite them here following the GIF disposal rules, so
 * the playback loop (GifCanvas) only has to blit whole frames and can stop, restart or hide at any frame without
 * re-parsing and without the flicker of swapping an <img> src.
 */
import { decompressFrames, parseGIF } from 'gifuct-js'

export type DecodedGif = {
  width: number
  height: number
  /** One pre-composited canvas per GIF frame. */
  frames: HTMLCanvasElement[]
  /** Per-frame delay in milliseconds. */
  delays: number[]
}

export function decodeGif(buffer: ArrayBuffer): DecodedGif {
  const parsed = parseGIF(buffer)
  const width = parsed.lsd?.width
  const height = parsed.lsd?.height
  if (!width || !height) throw new Error('bad gif size')

  const rawFrames = decompressFrames(parsed, true)
  if (!rawFrames.length) throw new Error('empty gif')

  const base = document.createElement('canvas')
  base.width = width
  base.height = height
  const ctx = base.getContext('2d')
  if (!ctx) throw new Error('no 2d context')

  const frames: HTMLCanvasElement[] = []
  const delays: number[] = []
  let previous: (typeof rawFrames)[number] | null = null
  let restore: ImageData | null = null

  for (const frame of rawFrames) {
    // A GIF's disposal applies to the frame *before* the one being drawn.
    if (previous) {
      if (previous.disposalType === 2) ctx.clearRect(previous.dims.left, previous.dims.top, previous.dims.width, previous.dims.height)
      else if (previous.disposalType === 3 && restore) ctx.putImageData(restore, 0, 0)
    }
    // Remember the canvas as it was before this frame, for a later disposal type 3.
    if (frame.disposalType === 3) restore = ctx.getImageData(0, 0, width, height)

    const patch = document.createElement('canvas')
    patch.width = frame.dims.width
    patch.height = frame.dims.height
    const pctx = patch.getContext('2d')
    if (!pctx) throw new Error('no 2d context')
    const pixels = new Uint8ClampedArray(frame.patch)
    pctx.putImageData(new ImageData(pixels, frame.dims.width, frame.dims.height), 0, 0)
    ctx.drawImage(patch, frame.dims.left, frame.dims.top)

    const copy = document.createElement('canvas')
    copy.width = width
    copy.height = height
    const cctx = copy.getContext('2d')
    if (!cctx) throw new Error('no 2d context')
    cctx.drawImage(base, 0, 0)
    frames.push(copy)
    delays.push(Number.isFinite(frame.delay) && frame.delay > 0 ? frame.delay : 100)
    previous = frame
  }

  return { width, height, frames, delays }
}

export async function loadGif(url: string, signal?: AbortSignal): Promise<DecodedGif> {
  const res = await fetch(url, { signal, cache: 'no-store' })
  if (!res.ok) throw new Error(`gif ${res.status}`)
  return decodeGif(await res.arrayBuffer())
}
