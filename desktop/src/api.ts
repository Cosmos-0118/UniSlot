import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { open } from '@tauri-apps/plugin-dialog'
import type {
  ChangePreview,
  DataReport,
  HistoryDetail,
  HistoryState,
  LateChoices,
  LatePreview,
  NomenclatureRow,
  Preview,
  Progress,
  RestoreChange,
  Settings,
  Solved,
  UpdateCheck,
  WorkspaceView,
} from './types'

export const api = {
  inspect: (path: string) => invoke<DataReport>('inspect_workbook', { path }),
  openSnapshot: (path: string, name?: string) => invoke<WorkspaceView>('open_snapshot', { path, name }),
  workspace: () => invoke<WorkspaceView | null>('get_workspace'),
  history: () => invoke<HistoryState>('get_history'),
  historyDetail: (id: string) => invoke<HistoryDetail>('get_history_detail', { id }),
  activateHistory: (id: string) => invoke<WorkspaceView>('activate_history', { id }),
  renameHistory: (id: string, name: string) => invoke<HistoryState>('rename_history', { id, name }),
  solve: (settings: Settings, name: string) => invoke<Solved>('solve_timetable', { settings, name }),
  cancel: () => invoke<void>('cancel_solve'),
  /** A null `path` compares the last file read with another base version. */
  previewLate: (path: string | null, baseId: string | null) =>
    invoke<Preview<LatePreview>>('preview_late', { path, baseId }),
  applyLate: (choices: LateChoices, name: string, baseId: string | null) =>
    invoke<Solved>('apply_late', { choices, name, baseId }),
  previewRectify: (path: string | null, baseId: string | null) =>
    invoke<Preview<ChangePreview>>('preview_rectify', { path, baseId }),
  applyRectify: (name: string, baseId: string | null) => invoke<Solved>('apply_rectify', { name, baseId }),
  fixCourse: (args: { register: string; from: string; to: string; toTitle?: string; toFaculty?: string; name: string }) =>
    invoke<Solved>('fix_course', args),
  dropCourse: (register: string, code: string, name: string) => invoke<Solved>('drop_course', { register, code, name }),
  removeStudent: (register: string, name: string) => invoke<Solved>('remove_student', { register, name }),
  previewRestore: (id: string) => invoke<RestoreChange[]>('preview_restore', { id }),
  restore: (id: string, changes: string[], name: string) => invoke<Solved>('restore_changes', { id, changes, name }),
  undo: () => invoke<WorkspaceView>('undo'),
  defaultExportFolder: (historyId?: string) => invoke<string>('default_export_folder', { historyId }),
  exportPack: (folder: string, files: string[], historyId?: string) =>
    invoke<string[]>('export_pack', { folder, files, historyId }),
  exportCourses: (folder: string, codes: string[], historyId?: string) =>
    invoke<string[]>('export_courses', { folder, codes, historyId }),
  openFolder: (path: string) => invoke<void>('open_folder', { path }),
  nomenclature: () => invoke<NomenclatureRow[]>('list_nomenclature'),
  saveNomenclature: (program: string, short: string) => invoke<NomenclatureRow[]>('save_nomenclature', { program, short }),
  removeNomenclature: (program: string) => invoke<NomenclatureRow[]>('remove_nomenclature', { program }),
  importNomenclature: (path: string) => invoke<{ added: number; rows: NomenclatureRow[] }>('import_nomenclature', { path }),
  checkUpdate: () => invoke<UpdateCheck>('check_update'),
  installUpdate: () => invoke<void>('install_update'),
  cancelUpdate: () => invoke<void>('cancel_update'),
  openReleasePage: () => invoke<void>('open_release_page'),
  onUpdateProgress: (handler: (p: { received: number; total: number }) => void) =>
    listen<{ received: number; total: number }>('update-progress', (e) => handler(e.payload)),
  onProgress: (handler: (p: Progress) => void) => listen<Progress>('solve-progress', (e) => handler(e.payload)),
}

const single = (value: string | string[] | null) => (Array.isArray(value) ? (value[0] ?? null) : value)

export const pickWorkbook = async () =>
  single(await open({ title: 'Choose an enrollment workbook', filters: [{ name: 'Excel workbook', extensions: ['xlsx'] }] }))

export const pickSnapshotFolder = async () =>
  single(await open({ title: 'Choose a UniSlot output folder', directory: true }))

export const pickExportFolder = async (defaultPath: string) =>
  single(await open({ title: 'Choose where to save', directory: true, defaultPath }))
