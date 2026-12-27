export interface Graphics {
  scale: number
  samples: 1 | 4 | 9
  quick: boolean
  motionScale: number
  fxaa: boolean
  ao: 'off' | 'contact' | 'ray'
  aoStrength: number
  aoRadius: number
  shadows: 'off' | 'classic' | 'hard' | 'soft'
  rays: 1 | 4 | 8
  distance: number
  reflections: 'off' | 'water' | 'materials'
  liveReflections: boolean
  reflectivity: number
  exposure: number
  saturation: number
  clarity: number
  glow: number
}
export const balanced: Graphics = {
  scale: 1,
  samples: 4,
  quick: true,
  motionScale: 0.65,
  fxaa: false,
  ao: 'contact',
  aoStrength: 0.7,
  aoRadius: 4,
  shadows: 'classic',
  rays: 4,
  distance: 10,
  reflections: 'off',
  liveReflections: false,
  reflectivity: 0.35,
  exposure: 0,
  saturation: 1,
  clarity: 0,
  glow: 0,
}
