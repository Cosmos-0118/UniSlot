import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { open } from '@tauri-apps/plugin-dialog'
import type {
  ChangePreview,
  DataReport,
  LatePreview,
  OnFull,
  Preview,
  Progress,
  Settings,
  Solved,
  WorkspaceView,
} from './types'

export const api = {
  inspect: (path: string) => invoke<DataReport>('inspect_workbook', { path }),
  openSnapshot: (path: string) => invoke<WorkspaceView>('open_snapshot', { path }),
  workspace: () => invoke<WorkspaceView | null>('get_workspace'),
  solve: (settings: Settings) => invoke<Solved>('solve_timetable', { settings }),
  cancel: () => invoke<void>('cancel_solve'),
  previewLate: (path: string) => invoke<Preview<LatePreview>>('preview_late', { path }),
  applyLate: (onFull: OnFull) => invoke<Solved>('apply_late', { onFull }),
  previewRectify: (path: string) => invoke<Preview<ChangePreview>>('preview_rectify', { path }),
  applyRectify: () => invoke<Solved>('apply_rectify'),
  fixCourse: (args: { register: string; from: string; to: string; toTitle?: string; toFaculty?: string }) =>
    invoke<Solved>('fix_course', args),
  dropCourse: (register: string, code: string) => invoke<Solved>('drop_course', { register, code }),
  undo: () => invoke<WorkspaceView>('undo'),
  defaultExportFolder: () => invoke<string>('default_export_folder'),
  exportPack: (folder: string, files: string[]) => invoke<string[]>('export_pack', { folder, files }),
  openFolder: (path: string) => invoke<void>('open_folder', { path }),
  onProgress: (handler: (p: Progress) => void) => listen<Progress>('solve-progress', (e) => handler(e.payload)),
}

const single = (value: string | string[] | null) => (Array.isArray(value) ? (value[0] ?? null) : value)

export const pickWorkbook = async () =>
  single(await open({ title: 'Choose an enrollment workbook', filters: [{ name: 'Excel workbook', extensions: ['xlsx'] }] }))

export const pickSnapshotFolder = async () =>
  single(await open({ title: 'Choose a UniSlot output folder', directory: true }))

export const pickExportFolder = async (defaultPath: string) =>
  single(await open({ title: 'Choose where to save', directory: true, defaultPath }))
