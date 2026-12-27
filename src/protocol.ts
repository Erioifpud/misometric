import type { InputFile } from './domain'
import type { Info, View } from './render/view'

export type Request =
  | { type: 'open'; files: Omit<InputFile, 'slice'>[] }
  | { type: 'read'; id: number; error?: string; bytes?: Uint8Array }
  | { type: 'select'; index: number }
  | { type: 'view'; view: View; coarse: boolean; ratio: number; serial: number }

export type Reply =
  | { type: 'read'; id: number; index: number; start: number; end: number }
  | { type: 'ready'; info: Info; names: string[]; index: number; warning?: string }
  | {
      type: 'frame'
      pixels: ArrayBuffer
      width: number
      height: number
      done: number
      total: number
      final: boolean
      serial: number
      warning: string
    }
  | { type: 'error'; message: string }
