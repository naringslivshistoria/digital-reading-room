import { useCallback, useRef } from 'react'
import type { MouseEvent, ReactNode } from 'react'

import { LeaveDialogContext } from '../hooks/useLeaveDialog'
import { primaryButton, textLink } from './styles'

const SITE_URL = 'https://foretagskallan.se/'

export const LeaveDialogProvider = ({ children }: { children: ReactNode }) => {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const okRef = useRef<HTMLAnchorElement>(null)

  const open = useCallback(() => {
    const dialog = dialogRef.current
    if (!dialog || typeof dialog.showModal !== 'function') {
      window.open(SITE_URL, '_blank', 'noopener')
      return
    }
    dialog.showModal()
    okRef.current?.focus()
  }, [])

  const close = () => dialogRef.current?.close()

  // A click on the backdrop lands on the dialog itself
  const closeOnBackdrop = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.target === dialogRef.current) close()
  }

  return (
    <LeaveDialogContext value={open}>
      {children}
      <dialog
        ref={dialogRef}
        aria-labelledby="leave-title"
        aria-describedby="leave-desc"
        onClick={closeOnBackdrop}
        className="m-auto max-h-[calc(var(--dvh)-32px)] w-[min(440px,calc(var(--vw)-32px))] max-w-none overflow-y-auto rounded-[24px] bg-container-surface-default text-text-default shadow-[0_10px_40px_rgba(0,0,0,0.2)] backdrop:bg-[rgba(25,23,20,0.4)] open:animate-dialog-in"
      >
        <div className="flex flex-col gap-4 px-14 pt-14 pb-12 text-center max-[480px]:px-7 max-[480px]:pt-10 max-[480px]:pb-8 md:low-720:gap-3 md:low-720:px-12 md:low-720:pt-9 md:low-720:pb-8">
          <h2
            id="leave-title"
            className="font-sans-bold text-[22px] leading-[1.25] font-bold text-balance"
          >
            Du öppnar Företagskällans webbplats
          </h2>
          <p
            id="leave-desc"
            className="text-[16px] leading-normal text-balance"
          >
            En ny flik öppnas med foretagskallan.se. AI-sök finns kvar i den här
            fliken, så du kan gå tillbaka hit när du vill.
          </p>
          <div className="flex flex-col items-center gap-4 pt-4">
            {/* A plain link opens the tab, pop-up blockers stop window.open */}
            <a
              ref={okRef}
              href={SITE_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setTimeout(close, 0)}
              className={`${primaryButton} flex items-center justify-center no-underline`}
            >
              Öppna foretagskallan.se
            </a>
            <button type="button" onClick={close} className={textLink}>
              Avbryt
            </button>
          </div>
        </div>
      </dialog>
    </LeaveDialogContext>
  )
}
