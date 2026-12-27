import type { InputFile } from './domain'
import type { Info, View } from './render/view'

export type Request =
  | { type: 'open'; files: Omit<InputFile, 'slice'>[] }
  | { type: 'read'; id: number; error?: string; bytes?: Uint8Array }
  | { type: 'select'; index: number }
  | { type: 'export'; id: number; view: View }
  | { type: 'cancelExport' }
  | { type: 'compose'; view: View; serial: number }
  | { type: 'cancelCompose' }
  | { type: 'view'; view: View; coarse: boolean; ratio: number; serial: number }

export type Reply =
  | { type: 'composed'; serial: number; view: View }
  | { type: 'composeError'; serial: number; message: string }
  | { type: 'exportProgress'; id: number; percent: number }
  | { type: 'exportDone'; id: number; blob: Blob }
  | { type: 'exportError'; id: number; message: string }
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
