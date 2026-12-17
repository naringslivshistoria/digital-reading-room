import { useLocation, useNavigate } from 'react-router'

import { TIPS } from '../../common/tips'
import { useConversations } from '../../hooks/useConversations'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'
import { TipCard } from '../tips/components/tipCard'
import { SearchField } from './components/searchField'

// The start page fills the window: the tips lie at the bottom and end level with the profile.
export const StartPage = () => {
  useDocumentTitle('Ny chat')
  const location = useLocation()
  const navigate = useNavigate()
  const { start } = useConversations()

  return (
    <div className="flex w-full max-w-[778px] flex-[1_1_auto] flex-col items-center gap-10 text-center md:max-h-[732px] md:low-860:gap-8 md:low-720:gap-6">
      <div className="flex flex-col gap-4 md:low-720:gap-2">
        <h1
          id="search-title"
          className="font-sans-bold leading-[1.2] font-bold text-balance max-md:text-[32px] md:text-[44px] md:low-860:text-[38px] md:low-720:text-[32px]"
        >
          Djupdyk i företagens arkiv
        </h1>
        <p className="text-[18px] leading-normal text-balance text-text-minimal md:low-720:text-[16px]">
          Skriv vad du vill veta mer om så hjälper AI&#8209;arkivarien dig att
          hitta rätt
        </p>
      </div>

      <div className="flex w-full flex-col items-center gap-8 md:low-860:gap-6 md:low-720:gap-4">
        {/* "Ny chat" leads here again: a new key empties the field */}
        <SearchField
          key={location.key}
          onSearch={(question) => navigate(`/chatt/${start(question)}`)}
        />
      </div>

      <section
        aria-labelledby="start-tips-title"
        className="mt-auto flex w-full flex-col gap-6 pt-24 text-left md:low-720:gap-4"
      >
        <div className="flex items-center gap-8">
          <span
            aria-hidden="true"
            className="h-[1.5px] flex-[1_1_0] bg-[#e1d8b7]"
          />
          <h2
            id="start-tips-title"
            className="font-sans-bold text-[16px] leading-[1.3] font-bold text-text-minimal"
          >
            Tips
          </h2>
          <span
            aria-hidden="true"
            className="h-[1.5px] flex-[1_1_0] bg-[#e1d8b7]"
          />
        </div>
        <ul className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-[26px]">
          {TIPS.map((tip) => (
            <li key={tip.id}>
              <TipCard tip={tip} size="small" />
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
