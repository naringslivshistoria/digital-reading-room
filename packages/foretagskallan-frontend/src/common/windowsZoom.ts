// Windows scaling: 125 % is shown as 100 % and 150 % as 125 %, as in the design.
// Viewport units are compensated through --vz (see index.css).
export const applyWindowsZoom = () => {
  const nav = navigator as Navigator & {
    userAgentData?: { platform?: string }
  }
  const isWindows = /Windows/i.test(
    nav.userAgentData?.platform || nav.platform || nav.userAgent
  )

  const apply = () => {
    const ratio = window.devicePixelRatio || 1
    let zoom = 1
    if (isWindows && Math.abs(ratio - 1.25) < 0.03) zoom = 1 / 1.25
    else if (isWindows && Math.abs(ratio - 1.5) < 0.03) zoom = 1.25 / 1.5

    const root = document.documentElement
    root.style.zoom = zoom === 1 ? '' : String(zoom)
    root.style.setProperty('--vz', String(zoom))
  }

  apply()
  window.addEventListener('resize', apply)
}
