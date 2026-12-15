/**
 * Pure playback state for the room mascot: the idle GIF loops forever; every click starts the tap GIF once from
 * frame 0 (even if it is already playing); when the tap GIF ends the mascot goes back to the idle loop.
 *
 * Kept free of DOM/canvas code so the transitions can be unit tested.
 */

export type MascotMode = 'idle' | 'tap'
export type MascotAnim = { mode: MascotMode; tapToken: number }

export const initialMascotAnim: MascotAnim = { mode: 'idle', tapToken: 0 }

/** A click: with a tap GIF available, start it from frame 0; another click while playing bumps the token (restart). */
export function triggerTap(state: MascotAnim, hasTap: boolean): MascotAnim {
  if (!hasTap) return state
  return { mode: 'tap', tapToken: state.tapToken + 1 }
}

/** The tap GIF handed in its last frame: return to the idle loop. Repeating this is harmless. */
export function finishTap(state: MascotAnim): MascotAnim {
  return state.mode === 'tap' ? { ...state, mode: 'idle' } : state
}

/** One frame step. A loop wraps to frame 0; a one-shot stops on its last frame and reports `done`. */
export function nextFrame(index: number, frameCount: number, loop: boolean): { index: number; done: boolean } {
  if (frameCount <= 0) return { index: 0, done: true }
  if (index + 1 < frameCount) return { index: index + 1, done: false }
  if (loop) return { index: 0, done: false }
  return { index: frameCount - 1, done: true }
}
