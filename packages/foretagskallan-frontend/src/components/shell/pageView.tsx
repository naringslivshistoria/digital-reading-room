import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { useLocation } from 'react-router'

// The frame of a text page inside the shell (Tips, Företag i arkiven): heading, lead and content.
// The heading and then the content fade in and glide up a bit, one at a time.
export const PageView = ({
  titleId,
  title,
  lead,
  children,
}: {
  titleId: string
  title: string
  lead: ReactNode
  children: ReactNode
}) => {
  const location = useLocation()
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    window.scrollTo(0, 0)
    // Coming here from another page moves the focus to the heading, a first load does not
    if (location.key !== 'default') heading.current?.focus()
  }, [location.key])

  return (
    <section
      aria-labelledby={titleId}
      className="flex w-full flex-col max-md:gap-8 max-md:px-4 max-md:pt-10 max-md:pb-12 md:gap-[42px] md:px-[clamp(24px,calc(14vw/var(--vz)),200px)] md:py-16 md:low-720:gap-7 md:low-720:py-8"
    >
      <div className="flex animate-page-enter flex-col gap-1">
        <h1
          ref={heading}
          id={titleId}
          tabIndex={-1}
          className="font-sans-bold text-[32px] leading-[1.2] font-bold outline-none"
        >
          {title}
        </h1>
        {lead}
      </div>
      {children}
    </section>
  )
}

// Caption/M
export const pageLead =
  'font-sans-regular text-[16px] leading-normal text-text-minimal'
