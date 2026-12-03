// 图片压缩（交接指引 §5.1）：最长边 720，WebP，质量 0.8
export async function compressImage(file: File, maxEdge = 720, quality = 0.8): Promise<{ blob: Blob; base64: string }> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建Canvas上下文')
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close?.()

  const blob: Blob = await new Promise((resolve) => {
    canvas.toBlob((b) => resolve(b!), 'image/webp', quality)
  })
  const base64: string = await new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '')
    reader.readAsDataURL(blob)
  })
  return { blob, base64 }
}
