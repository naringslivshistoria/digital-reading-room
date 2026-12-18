// Icons for the viewer, from the prototype.
import type { ReactNode, SVGProps } from 'react'

import type { SourceKind } from './viewerModel'

type IconProps = SVGProps<SVGSVGElement>

const line = {
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const

const Icon = ({ children, ...props }: IconProps) => (
  <svg
    aria-hidden="true"
    width="24"
    height="24"
    viewBox="0 0 24 24"
    fill="none"
    className="block size-6"
    {...props}
  >
    {children}
  </svg>
)

export const FileIcon = (props: IconProps) => (
  <svg
    aria-hidden="true"
    width="32"
    height="32"
    viewBox="0 0 32 32"
    fill="none"
    {...props}
  >
    <rect width="32" height="32" rx="7" fill="#fff" />
    <rect x="6" y="7" width="20" height="18" rx="2" fill="#de3831" />
    <path d="M8.5 22L13 16.5L16.5 20.5L19 17.5L23.5 22H8.5Z" fill="#fff" />
    <circle cx="20.5" cy="11.5" r="1.8" fill="#fff" />
  </svg>
)

export const ZoomInIcon = () => (
  <Icon>
    <circle cx="10.5" cy="10.5" r="6.5" {...line} />
    <path d="M15.5 15.5L20 20M10.5 8V13M8 10.5H13" {...line} />
  </Icon>
)

export const ZoomOutIcon = () => (
  <Icon>
    <circle cx="10.5" cy="10.5" r="6.5" {...line} />
    <path d="M15.5 15.5L20 20M8 10.5H13" {...line} />
  </Icon>
)

export const RotateIcon = () => (
  <Icon>
    <path d="M4.5 12A7.5 7.5 0 1 0 7 6.4" {...line} />
    <path d="M4 3.5V7.5H8" {...line} />
  </Icon>
)

export const ResetIcon = () => (
  <Icon>
    <path d="M19.5 12A7.5 7.5 0 1 1 17 6.4" {...line} />
    <path d="M20 3.5V7.5H16" {...line} />
  </Icon>
)

export const DownloadIcon = () => (
  <Icon>
    <path d="M12 4V15M7.5 10.5L12 15L16.5 10.5M5 19.5H19" {...line} />
  </Icon>
)

export const CloseIcon = () => (
  <Icon>
    <path d="M6 6L18 18M18 6L6 18" {...line} />
  </Icon>
)

export const PrevIcon = () => (
  <Icon>
    <path d="M19 12H5" {...line} />
    <path d="M12 19L5 12L12 5" {...line} />
  </Icon>
)

export const NextIcon = () => (
  <Icon>
    <path d="M5 12H19" {...line} />
    <path d="M12 5L19 12L12 19" {...line} />
  </Icon>
)

const KindSvg = ({ children }: { children: ReactNode }) => (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="block size-[18px] flex-none"
  >
    {children}
  </svg>
)

// A plain document has no icon
export const KindIcon = ({ kind }: { kind: SourceKind }) => {
  switch (kind) {
    case 'foto':
      return (
        <KindSvg>
          <rect x="3.75" y="7" width="16.5" height="12.25" rx="2" />
          <path d="M8.5 7l1.5-2.25h4L15.5 7" />
          <circle cx="12" cy="13" r="3.25" />
        </KindSvg>
      )
    case 'tidning':
      return (
        <KindSvg>
          <rect x="3.75" y="5" width="13" height="14" rx="1.5" />
          <path d="M16.75 9h2.5v8.25a1.75 1.75 0 0 1-3.5 0M6.75 8.75h7M6.75 12.25h7M6.75 15.75h4.5" />
        </KindSvg>
      )
    case 'reklam':
      return (
        <KindSvg>
          <path d="M4.75 10v4h3l7.5 4.25V5.75L7.75 10z" />
          <path d="M18.25 9.5a3.5 3.5 0 0 1 0 5" />
        </KindSvg>
      )
    case 'ljud':
      return (
        <KindSvg>
          <rect x="9" y="3.75" width="6" height="10.5" rx="3" />
          <path d="M6 11.5a6 6 0 0 0 12 0M12 17.5v2.75" />
        </KindSvg>
      )
    default:
      return null
  }
}
