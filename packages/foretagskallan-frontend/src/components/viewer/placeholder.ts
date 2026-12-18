// The pictures in the viewer are drawn on a canvas for now: sources have no
// real documents yet and the tips have no real PDF.

const BOLD = '"Centrale Sans Bold", Arial, sans-serif'
const REGULAR = '"Centrale Sans Regular", Arial, sans-serif'

// True when the fonts the canvas needs are loaded. Draw again when they are.
export const placeholderFontsReady = () =>
  !document.fonts ||
  (document.fonts.check(`700 44px ${BOLD}`) &&
    document.fonts.check(`400 24px ${REGULAR}`))

export const loadPlaceholderFonts = async () => {
  if (!document.fonts) return
  await Promise.all([
    document.fonts.load(`700 44px ${BOLD}`),
    document.fonts.load(`400 24px ${REGULAR}`),
  ])
}

const pageLabel = (page: number, pages?: number) =>
  pages ? `${page} / ${pages}` : String(page)

// A neutral stand-in for a source: a page with grey rows, or a picture frame.
export const drawSourcePlaceholder = (
  layout: 'page' | 'image',
  page: number,
  pages?: number
) => {
  const isPage = layout === 'page'
  const W = isPage ? 1240 : 1600
  const H = isPage ? 1754 : 1100
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''

  if (isPage) {
    const M = 130
    const cw = W - 2 * M
    let y = M
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, W, H)
    ctx.fillStyle = '#d9d4c8'
    ctx.fillRect(M, y, cw * 0.62, 34)
    y += 60
    ctx.fillRect(M, y, cw * 0.4, 34)
    y += 100
    if (page === 1) {
      ctx.fillStyle = '#efebe3'
      ctx.fillRect(M, y, cw, Math.round(cw * 0.55))
      y += Math.round(cw * 0.55) + 70
    }
    for (let k = 0; y < H - 220; k++) {
      const last = (k + 1) % 5 === 0
      ctx.fillStyle = '#ebe7df'
      ctx.fillRect(
        M,
        y,
        cw * (last ? 0.5 + (k % 3) * 0.1 : 0.9 + (k % 4) * 0.025),
        16
      )
      y += last ? 70 : 40
    }
    ctx.fillStyle = '#a9a49f'
    ctx.font = `400 24px ${REGULAR}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    ctx.fillText(pageLabel(page, pages), W / 2, H - 90)
  } else {
    ctx.fillStyle = '#efebe3'
    ctx.fillRect(0, 0, W, H)
    // A simple picture icon in the middle
    const cx = W / 2
    const cy = H / 2
    const iw = 220
    const ih = 170
    ctx.strokeStyle = '#bdb6a6'
    ctx.lineWidth = 10
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.strokeRect(cx - iw / 2, cy - ih / 2, iw, ih)
    ctx.beginPath()
    ctx.moveTo(cx - iw / 2 + 20, cy + ih / 2 - 25)
    ctx.lineTo(cx - 25, cy - 10)
    ctx.lineTo(cx + 20, cy + 35)
    ctx.lineTo(cx + 50, cy + 5)
    ctx.lineTo(cx + iw / 2 - 20, cy + ih / 2 - 25)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(cx + 55, cy - 40, 18, 0, Math.PI * 2)
    ctx.stroke()
  }

  // A clear label, so the stand-in is not taken for a page that is loading
  const label = 'Exempel'
  const padX = 30
  const bh = 80
  ctx.font = `700 44px ${BOLD}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  const bw = ctx.measureText(label).width + padX * 2
  const bx = W - bw - 48
  const by = 48
  ctx.fillStyle = '#3a3631'
  ctx.beginPath()
  ctx.moveTo(bx + bh / 2, by)
  ctx.arcTo(bx + bw, by, bx + bw, by + bh, bh / 2)
  ctx.arcTo(bx + bw, by + bh, bx, by + bh, bh / 2)
  ctx.arcTo(bx, by + bh, bx, by, bh / 2)
  ctx.arcTo(bx, by, bx + bw, by, bh / 2)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.fillText(label, bx + padX, by + bh / 2 + 2)
  return canvas.toDataURL('image/png')
}

const wrapLines = (
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
) => {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(' ')) {
    const test = line ? `${line} ${word}` : word
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line)
      line = word
    } else {
      line = test
    }
  }
  if (line) lines.push(line)
  return lines
}

// Grey rows where the body text would be
const textBars = (
  ctx: CanvasRenderingContext2D,
  x: number,
  top: number,
  width: number,
  count: number,
  seed: number
) => {
  let y = top
  for (let k = 0; k < count; k++) {
    const last = (k + 1) % 5 === 0
    const frac = last
      ? 0.45 + ((seed * 7 + k * 13) % 30) / 100
      : 0.88 + ((seed * 3 + k * 11) % 12) / 100
    ctx.fillStyle = '#ebe7df'
    ctx.fillRect(x, y, Math.min(width, width * frac), 16)
    y += last ? 70 : 40
  }
}

// A tip as a PDF page: its picture and heading on the first page, grey rows as body text.
export const drawTipPage = async (
  tip: { title: string; image: string },
  page: number,
  pages: number
) => {
  await document.fonts?.ready
  const img = new Image()
  await new Promise<void>((resolve) => {
    img.onload = img.onerror = () => resolve()
    img.src = tip.image
  })

  const W = 1240
  const H = 1754
  const M = 130
  const cw = W - 2 * M
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''

  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, W, H)
  let y = M
  ctx.textBaseline = 'top'
  if (page === 1) {
    ctx.fillStyle = '#736e59'
    ctx.font = `700 30px ${BOLD}`
    ctx.fillText('TIPS', M, y)
    y += 70
    ctx.fillStyle = '#191714'
    ctx.font = `700 64px ${BOLD}`
    for (const line of wrapLines(ctx, tip.title, cw)) {
      ctx.fillText(line, M, y)
      y += 78
    }
    y += 40
    const ih = Math.round((cw * 1668) / 2500)
    if (img.naturalWidth) {
      const scale = Math.max(cw / img.naturalWidth, ih / img.naturalHeight)
      const sw = cw / scale
      const sh = ih / scale
      ctx.drawImage(
        img,
        (img.naturalWidth - sw) / 2,
        (img.naturalHeight - sh) / 2,
        sw,
        sh,
        M,
        y,
        cw,
        ih
      )
    }
    y += ih + 70
    textBars(ctx, M, y, cw, 12, 1)
  } else {
    ctx.fillStyle = '#736e59'
    ctx.font = `400 24px ${REGULAR}`
    ctx.fillText(`Tips  •  ${tip.title}`, M, y)
    y += 90
    textBars(ctx, M, y, cw, 26, page)
  }
  ctx.fillStyle = '#736e59'
  ctx.font = `400 24px ${REGULAR}`
  ctx.textAlign = 'center'
  ctx.fillText(`${page} / ${pages}`, W / 2, H - 90)
  return canvas.toDataURL('image/jpeg', 0.85)
}
