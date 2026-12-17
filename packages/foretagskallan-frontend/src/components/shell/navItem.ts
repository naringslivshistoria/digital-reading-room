// A row in the side menu: icon and text, pill-shaped on hover.
// The right padding is left out, the rows in "Senaste sökningar" make room for the ⋯ button there.
export const navItemBase =
  'flex h-10 w-full items-center gap-2 rounded-[24px] bg-list-item-surface py-2 pl-3 text-left font-serif text-[16px] leading-normal text-text-default no-underline hover:bg-list-item-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring'

export const navItem = `${navItemBase} pr-4`

// The text sits 1 px lower than the icon, optically centred
export const navLabel = 'relative top-px'
