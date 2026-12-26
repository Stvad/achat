export const SPEED = {min: 0.5, max: 3, step: 0.1}
/** What tapping goes through. */
const PRESETS = [1, 1.5, 2, 3]
/** From 1× to 3× is a thumb's width of movement or two, and each step can still be hit. */
const PX_PER_STEP = 8
const STORED = 'achat.playback-speed'

export const toSpeed = (value: number): number =>
  Number.isFinite(value) ? Math.min(SPEED.max, Math.max(SPEED.min, Math.round(value * 10) / 10)) : 1

/** The next faster preset, also from a speed between two of them. After the fastest, normal speed. */
export const nextPreset = (speed: number): number => PRESETS.find(preset => preset > speed) ?? PRESETS[0]

export const dragged = (speed: number, px: number): number => toSpeed(speed + Math.round(px / PX_PER_STEP) * SPEED.step)

export const formatSpeed = (speed: number): string => `${speed}×`

export const readSpeed = (): number => toSpeed(Number(localStorage.getItem(STORED)) || 1)
export const saveSpeed = (speed: number) => localStorage.setItem(STORED, String(speed))
