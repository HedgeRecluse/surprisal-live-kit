/**
 * A GIF played frame-by-frame on a canvas, with explicit control over pause/resume and restart.
 *
 * - `loop` idle: frames wrap forever.
 * - `loop: false` tap: plays exactly once, then calls `onDone` (the parent flips back to idle).
 * - `token` restart: every change re-runs the effect, which redraws frame 0 and restarts the clock.
 * - `active` pause/resume: the component stays mounted, so the parent can hide/show without remounting.
 *
 * The canvas is a fixed square (SIZE × SIZE, letterboxed with `contain`), so the element never changes size while
 * frames of different GIFs are drawn into it.
 */
import { useEffect, useRef } from 'react'
import { nextFrame } from '../lib/mascotAnim'
import type { DecodedGif } from '../lib/gif'

const SIZE = 360

export function GifCanvas({
  gif,
  active,
  loop,
  token,
  onDone,
  className,
}: {
  gif: DecodedGif | null
  active: boolean
  loop: boolean
  token: number
  onDone?: () => void
  className?: string
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const doneRef = useRef(onDone)
  useEffect(() => {
    doneRef.current = onDone
  }, [onDone])

  useEffect(() => {
    const canvas = ref.current
    if (!gif || !active || !canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let raf = 0
    let index = 0
    let elapsed = 0
    let last = performance.now()
    let stopped = false

    const draw = (i: number) => {
      const frame = gif.frames[i]
      if (!frame) return
      const scale = Math.min(SIZE / gif.width, SIZE / gif.height)
      const w = gif.width * scale
      const h = gif.height * scale
      ctx.clearRect(0, 0, SIZE, SIZE)
      ctx.drawImage(frame, (SIZE - w) / 2, (SIZE - h) / 2, w, h)
    }

    draw(0)
    const tick = (now: number) => {
      if (stopped) return
      elapsed += now - last
      last = now
      const delay = Math.max(40, gif.delays[index] ?? 100)
      if (elapsed >= delay) {
        elapsed -= delay
        const step = nextFrame(index, gif.frames.length, loop)
        if (step.done) {
          stopped = true
          doneRef.current?.()
          return
        }
        index = step.index
        draw(index)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)

    return () => {
      stopped = true
      cancelAnimationFrame(raf)
    }
  }, [gif, active, loop, token])

  return <canvas ref={ref} width={SIZE} height={SIZE} className={className} aria-hidden />
}
