import { TIPS } from '../../common/tips'
import { PageView, pageLead } from '../../components/shell/pageView'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'
import { TipCard } from './components/tipCard'

const DELAYS = ['0.1s', '0.17s', '0.24s']

export const TipsPage = () => {
  useDocumentTitle('Tips')

  return (
    <PageView
      titleId="tips-title"
      title="Tips"
      lead={
        <p className={pageLead}>
          På denna sida visas tips på hur du kan skriva bättre uppsatser och
          skolarbeten
        </p>
      }
    >
      {/* Two cards a row on laptop widths, three from 1601 px, one up to 900 px */}
      <ul className="grid max-md:grid-cols-1 max-md:gap-[26px] md:gap-5 md:max-xl:grid-cols-[repeat(auto-fit,minmax(max(210px,calc((100%-20px)/2)),1fr))] xl:grid-cols-[repeat(auto-fit,minmax(max(210px,calc((100%-40px)/3)),1fr))]">
        {TIPS.map((tip, index) => (
          <li
            key={tip.id}
            className="animate-page-enter"
            style={{ animationDelay: DELAYS[Math.min(index, 2)] }}
          >
            <TipCard tip={tip} size="large" />
          </li>
        ))}
      </ul>
    </PageView>
  )
}
