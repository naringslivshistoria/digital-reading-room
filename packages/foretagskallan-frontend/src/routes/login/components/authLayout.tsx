import { Outlet } from 'react-router'

import arkiv from '../../../assets/collage/arkiv.jpg'
import barnBil from '../../../assets/collage/barn-bil.jpg'
import brev from '../../../assets/collage/brev.jpg'
import kakbuss from '../../../assets/collage/kakbuss.jpg'
import manus from '../../../assets/collage/manus.jpg'
import pepparkakor from '../../../assets/collage/pepparkakor.jpg'
import skorsten from '../../../assets/collage/skorsten.jpg'
import ungdomar from '../../../assets/collage/ungdomar.jpg'
import { CheckIcon } from '../../../components/icons'
import { Logotype } from '../../../components/logotype'
import { useLeaveDialog } from '../../../hooks/useLeaveDialog'

const COLLAGE = [
  { src: arkiv, position: 'object-[65%_center]' },
  { src: manus, position: 'object-top' },
  { src: pepparkakor, position: '' },
  { src: brev, position: 'object-top' },
  { src: barnBil, position: '' },
  { src: kakbuss, position: '' },
  { src: ungdomar, position: 'object-[center_30%]' },
  { src: skorsten, position: 'object-[60%_center]' },
]

const POINTS = [
  {
    title: 'Källor du inte hittar på nätet',
    text: 'Protokoll, brev, fotografier och reklam ur företagens egna arkiv. Materialet finns inte på Google eller i andra sökmotorer.',
  },
  {
    title: 'Fråga med egna ord',
    text: 'Skriv som du pratar. AI‑arkivarien letar i arkiven åt dig.',
  },
  {
    title: 'Varje svar visar sina källor',
    text: 'Öppna originaldokumenten, se var de kommer ifrån och använd dem i ditt skolarbete.',
  },
]

// Two columns: info on the left, the login card (the child route) on the right.
// Up to 900 px everything is stacked: logotype, card, info.
export const AuthLayout = () => {
  const openLeaveDialog = useLeaveDialog()

  return (
    <main className="grid min-h-(--svh) w-full items-stretch max-md:grid-cols-[minmax(0,1fr)] max-md:grid-rows-[auto_auto_auto] max-md:gap-8 max-md:px-4 max-md:py-6 md:grid-cols-[minmax(360px,46%)_minmax(0,1fr)] md:grid-rows-[1fr] lg:grid-cols-[auto_minmax(0,1fr)]">
      <aside
        aria-labelledby="auth-info-title"
        className="max-md:contents md:col-start-1 md:row-start-1 md:grid md:min-h-(--svh) md:grid-cols-[minmax(0,1fr)] md:grid-rows-[auto_1fr_auto] md:gap-x-12 md:gap-y-10 md:border-r md:border-container-border-default md:bg-auth-panel md:max-lg:px-12 md:max-lg:pt-7 md:max-lg:pb-14 md:max-lg:low-760:px-10 md:max-lg:low-760:pt-6 md:max-lg:low-760:pb-8 lg:grid-cols-[clamp(180px,calc(15vw/var(--vz)),240px)_360px] lg:pr-12"
      >
        {/* The pictures in a vertical row on the left, from 1180 px */}
        <div
          aria-hidden="true"
          className="hidden overflow-hidden border-r-4 border-text-default bg-text-default lg:col-start-1 lg:row-[1/-1] lg:flex lg:flex-col lg:gap-1"
        >
          {COLLAGE.map(({ src, position }) => (
            <img
              key={src}
              src={src}
              alt=""
              className={`h-0 min-h-0 w-full flex-[1_1_0] bg-container-surface-default object-cover ${position}`}
            />
          ))}
        </div>

        <button
          type="button"
          aria-haspopup="dialog"
          title="Gå till Företagskällans webbplats"
          onClick={openLeaveDialog}
          className="flex w-fit items-center rounded-[6px] text-left text-text-default focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus-ring max-md:row-start-1 max-md:justify-self-center md:col-[-2/-1] md:row-start-1 lg:pt-7"
        >
          <Logotype />
        </button>

        <div className="flex flex-col max-md:row-start-3 max-md:w-full max-md:max-w-[442px] max-md:justify-self-center max-md:gap-6 max-md:rounded-[32px] max-md:border max-md:border-container-border-default max-md:bg-auth-panel max-md:px-7 max-md:py-8 md:col-[-2/-1] md:row-start-2 md:my-auto md:max-w-[440px] md:gap-8 md:low-760:gap-6">
          <div>
            <h2
              id="auth-info-title"
              className="font-sans-bold text-[32px] leading-[1.2] font-bold text-balance text-brand-maroon max-md:text-[24px] md:low-760:text-[28px]"
            >
              Sök i arkiv som inte finns någon annanstans
            </h2>
            <p className="mt-3 text-[18px] leading-normal text-pretty text-text-minimal">
              AI&#8209;arkivarien hjälper dig att hitta och förstå
              originalkällor ur näringslivets historia.
            </p>
          </div>
          <ul className="flex flex-col gap-6 md:low-760:gap-4">
            {POINTS.map(({ title, text }) => (
              <li
                key={title}
                className="grid grid-cols-[24px_1fr] gap-x-[14px] gap-y-1"
              >
                <CheckIcon className="row-span-2 size-6 text-text-default" />
                <strong className="pt-[3px] font-sans-bold text-[16px] leading-[1.3] font-bold">
                  {title}
                </strong>
                <span className="text-[15px] leading-normal text-pretty text-text-muted">
                  {text}
                </span>
              </li>
            ))}
          </ul>
        </div>

        <p className="text-[14px] leading-normal text-pretty text-text-muted max-md:row-start-4 max-md:max-w-[442px] max-md:justify-self-center max-md:px-4 max-md:text-center md:col-[-2/-1] md:row-start-3 lg:pb-14">
          {'Företagskällan berättar näringslivets historia. '}
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={openLeaveDialog}
            className="inline rounded-[4px] whitespace-nowrap text-text-default underline [text-underline-position:from-font] transition-colors hover:text-error focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            Besök foretagskallan.se<span aria-hidden="true">&nbsp;↗</span>
          </button>
        </p>
      </aside>

      <Outlet />
    </main>
  )
}
