// 极简 ZIP（store，不压缩）：给 .homecards 牌组包用。
// 不引入依赖、不用服务端：Android/Electron/浏览器三条路径都能在纯前端读写。
// 名称统一 UTF-8（flag bit 11），文件数/总大小做上限，避免坏包把内存吃光。

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8')

let crcTable: Uint32Array | null = null
function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let i = 0; i < 256; i++) {
      let c = i
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
      crcTable[i] = c >>> 0
    }
  }
  let c = 0xffffffff
  for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

export interface ZipFile { name: string; data: Uint8Array }

function u16(v: number): number[] { return [v & 0xff, (v >>> 8) & 0xff] }
function u32(v: number): number[] { return [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff] }

/** 打包：所有条目原样存储，方便用户用系统解压工具直接查看包内容 */
export function zipFiles(files: ZipFile[]): Uint8Array {
  if (!files.length) throw new Error('牌组包是空的')
  const local: number[][] = []
  const central: number[][] = []
  let offset = 0
  for (const f of files) {
    const name = encoder.encode(f.name.replace(/^\/+/, ''))
    const crc = crc32(f.data)
    const lh = [
      ...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0),
      ...u32(crc), ...u32(f.data.length), ...u32(f.data.length), ...u16(name.length), ...u16(0),
    ]
    local.push(lh, [...name, ...f.data])
    central.push([
      ...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0),
      ...u32(crc), ...u32(f.data.length), ...u32(f.data.length),
      ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset),
      ...name,
    ])
    offset += lh.length + name.length + f.data.length
  }
  const cdSize = central.reduce((n, a) => n + a.length, 0)
  const end = [
    ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length),
    ...u32(cdSize), ...u32(offset), ...u16(0),
  ]
  const total = offset + cdSize + end.length
  const out = new Uint8Array(total)
  let p = 0
  for (const arr of [...local, ...central, end]) { out.set(arr, p); p += arr.length }
  return out
}

/** 解包：只认 store；遇到 deflate 明确报错，不让用户以为导入成功 */
export function unzipFiles(bytes: Uint8Array): Map<string, Uint8Array> {
  let eocd = -1
  for (let i = bytes.length - 22; i >= 0 && i >= bytes.length - 65558; i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('不是有效的 .homecards / ZIP 文件')
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const count = dv.getUint16(eocd + 10, true)
  let p = dv.getUint32(eocd + 16, true)
  if (count > 20000) throw new Error('包内文件过多（超过 20000），拒绝导入')
  const out = new Map<string, Uint8Array>()
  let total = 0
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('牌组包目录损坏')
    const method = dv.getUint16(p + 10, true)
    const size = dv.getUint32(p + 20, true)
    const nameLen = dv.getUint16(p + 28, true)
    const extraLen = dv.getUint16(p + 30, true)
    const commentLen = dv.getUint16(p + 32, true)
    const localOff = dv.getUint32(p + 42, true)
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen))
    if (method !== 0) throw new Error(`包内的 ${name} 用了压缩格式，本版本只支持免压缩的 .homecards 包`)
    total += size
    if (total > 200 * 1024 * 1024) throw new Error('牌组包超过 200 MB，拒绝导入')
    if (dv.getUint32(localOff, true) !== 0x04034b50) throw new Error('牌组包内容损坏')
    const lnLen = dv.getUint16(localOff + 26, true)
    const lxLen = dv.getUint16(localOff + 28, true)
    const start = localOff + 30 + lnLen + lxLen
    out.set(name.replace(/^\/+/, ''), bytes.subarray(start, start + size))
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}

export function textOf(data: Uint8Array | undefined): string {
  return data ? decoder.decode(data) : ''
}

export function bytesOf(text: string): Uint8Array {
  return encoder.encode(text)
}

export function toBase64(bytes: Uint8Array): string {
  let s = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk))
  return btoa(s)
}

export function fromBase64(b64: string): Uint8Array {
  const raw = atob(b64)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}
