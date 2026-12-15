// npm test — the mascot's idle/tap playback state and GIF frame stepping (no DOM needed).
import { describe, expect, test } from 'vitest'
import { finishTap, initialMascotAnim, nextFrame, triggerTap } from './mascotAnim'

describe('mascot animation state machine', () => {
  test('starts idle; a click with a tap GIF starts it once from frame 0', () => {
    let s = initialMascotAnim
    expect(s).toEqual({ mode: 'idle', tapToken: 0 })
    s = triggerTap(s, true)
    expect(s).toEqual({ mode: 'tap', tapToken: 1 })
  })

  test('clicking again while the tap is playing restarts it (new token), not ignored', () => {
    let s = triggerTap(initialMascotAnim, true)
    s = triggerTap(s, true)
    s = triggerTap(s, true)
    expect(s).toEqual({ mode: 'tap', tapToken: 3 })
  })

  test('when the tap GIF finishes it returns to the idle loop; another click re-triggers', () => {
    let s = triggerTap(initialMascotAnim, true)
    s = finishTap(s)
    expect(s).toEqual({ mode: 'idle', tapToken: 1 })
    s = triggerTap(s, true)
    expect(s).toEqual({ mode: 'tap', tapToken: 2 })
  })

  test('without a tap GIF the mode stays idle; finishing twice is harmless', () => {
    const idle = initialMascotAnim
    expect(triggerTap(idle, false)).toBe(idle)
    const done = finishTap({ mode: 'idle', tapToken: 5 })
    expect(done).toEqual({ mode: 'idle', tapToken: 5 })
    expect(finishTap(done)).toBe(done)
  })
})

describe('gif frame stepping', () => {
  test('idle loops wrap back to frame 0', () => {
    expect(nextFrame(0, 3, true)).toEqual({ index: 1, done: false })
    expect(nextFrame(1, 3, true)).toEqual({ index: 2, done: false })
    expect(nextFrame(2, 3, true)).toEqual({ index: 0, done: false })
  })

  test('a one-shot tap advances once and reports done on its last frame', () => {
    expect(nextFrame(0, 3, false)).toEqual({ index: 1, done: false })
    expect(nextFrame(1, 3, false)).toEqual({ index: 2, done: false })
    expect(nextFrame(2, 3, false)).toEqual({ index: 2, done: true })
  })

  test('a one-frame GIF is immediately done when not looping', () => {
    expect(nextFrame(0, 1, false)).toEqual({ index: 0, done: true })
    expect(nextFrame(0, 1, true)).toEqual({ index: 0, done: false })
  })
})
