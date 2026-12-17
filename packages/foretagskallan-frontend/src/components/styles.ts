// Class lists shared by several components. Names follow the Figma styles.

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring'

// Button/L
export const primaryButton =
  'h-10 w-full rounded-[36px] bg-button-surface-primary-default px-4 py-2 font-serif text-[16px] leading-none text-button-content-primary-default transition-colors hover:bg-button-surface-primary-hover focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-focus-ring aria-busy:cursor-progress aria-busy:opacity-75'

// Text link/M
export const textLink = `rounded-[4px] text-left font-serif text-[16px] leading-[1.3] text-text-muted underline [text-underline-position:from-font] transition-colors hover:text-error ${focusRing}`

// Display/S
export const displayS = 'font-sans-bold text-[32px] leading-[1.2] font-bold'

// Body/M
export const bodyM = 'text-[16px] leading-normal text-balance'

// The round send button in the search field and the chat
export const circleButton =
  'grid size-10 flex-none place-items-center rounded-[36px] p-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring'
export const circleButtonActive =
  'bg-button-surface-primary-default text-button-content-primary-default hover:bg-button-surface-primary-hover'
export const circleButtonInactive =
  'cursor-default bg-button-surface-inactive text-icon-minimal'
