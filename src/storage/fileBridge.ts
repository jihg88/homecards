// 跨端文件选择：Electron 走 native dialog，Android 走系统文档选择器，浏览器预览走 input/download。
// 上层只看到字节，不关心平台。
import { fromBase64, toBase64 } from '../core/zip'

export interface PickedFile { name: string; bytes: Uint8Array }
export interface DownloadFile { name: string; path: string; size: number }

function api() {
  return typeof window !== 'undefined' ? window.homeCardsAPI : undefined
}

export async function pickImportFile(): Promise<PickedFile | null> {
  const a = api()
  if (a?.pickImportFile) {
    const r = await a.pickImportFile()
    if (!r) return null
    return { name: r.name, bytes: fromBase64(r.base64) }
  }
  // 浏览器预览降级
  return await new Promise<PickedFile | null>((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.homecards,.zip,.csv,.json,.txt'
    input.onchange = async () => {
      const f = input.files?.[0]
      if (!f) return resolve(null)
      resolve({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })
    }
    input.oncancel = () => resolve(null)
    input.click()
  })
}

/** 安卓端：下载目录列表，避免依赖系统文件选择器的异步回调 */
export async function listDownloadFiles(): Promise<DownloadFile[]> {
  const a = api()
  if (!a?.listDownloads) return []
  return (await a.listDownloads()).files
}

export async function readDownloadFile(path: string): Promise<Uint8Array> {
  const a = api()
  if (!a) throw new Error('桥接未就绪')
  return fromBase64(await a.readBinary(path))
}

export async function saveExportFile(name: string, bytes: Uint8Array): Promise<void> {
  const a = api()
  if (a?.saveExportFile) {
    const ok = await a.saveExportFile({ name, base64: toBase64(bytes) })
    if (!ok) throw new Error('已取消保存')
    return
  }
  const blob = new Blob([bytes as BlobPart], { type: 'application/octet-stream' })
  const url = URL.createObjectURL(blob)
  const a2 = document.createElement('a')
  a2.href = url
  a2.download = name
  document.body.appendChild(a2)
  a2.click()
  a2.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 3000)
}
