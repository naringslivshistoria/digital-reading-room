// Icons from the prototype, drawn with currentColor.
import type { SVGProps } from 'react'

type IconProps = SVGProps<SVGSVGElement>

const stroke = {
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const

// Shown on a source card: opens the source in the viewer
export const OpenIcon = (props: IconProps) => (
  <svg
    aria-hidden="true"
    width="24"
    height="24"
    viewBox="0 0 24 24"
    fill="none"
    {...props}
  >
    <path d="M4 20L11 13" {...stroke} />
    <path d="M4 13H11V20" {...stroke} />
    <path
      d="M15.2355 20.32H18.4711C19.4922 20.32 20.32 19.4922 20.32 18.4711V5.52888C20.32 4.50777 19.4922 3.67999 18.4711 3.67999H5.52888C4.50777 3.67999 3.67999 4.50777 3.67999 5.52888V8.76443"
      {...stroke}
    />
  </svg>
)

export const ArrowIcon = (props: IconProps) => (
  <svg
    aria-hidden="true"
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    {...props}
  >
    <path d="M5 12H19M13 6L19 12L13 18" {...stroke} />
  </svg>
)
