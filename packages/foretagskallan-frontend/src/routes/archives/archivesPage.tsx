import { PageView, pageLead } from '../../components/shell/pageView'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'
import { ARCHIVE_GROUPS } from './archives'

const DELAYS = ['0.08s', '0.14s', '0.2s', '0.26s']

export const ArchivesPage = () => {
  useDocumentTitle('Företag i arkiven')

  return (
    <PageView
      titleId="archives-title"
      title="Företag vars arkiv du kan söka i"
      lead={
        <>
          <p className={`max-w-[62ch] ${pageLead}`}>
            Här nedan ser du de företag vars arkiv du har tillgång till. Det är
            bland dem som AI-arkivarien letar när du söker.
          </p>
          <p className={`mt-3 max-w-[62ch] ${pageLead}`}>
            Företagskällan drivs av Centrum för Näringslivshistoria, som tar
            hand om arkiven från många svenska företag och organisationer.
          </p>
        </>
      }
    >
      {ARCHIVE_GROUPS.map(({ company, archives }, index) => (
        <section
          key={company}
          className="animate-page-enter"
          style={{ animationDelay: DELAYS[Math.min(index, 3)] }}
        >
          <h2 className="mb-4 font-sans-bold text-[17px] leading-[1.3] font-bold text-text-contrast">
            {company}
          </h2>
          <ul className="list-disc pl-6">
            {archives.map((archive) => (
              <li
                key={archive}
                className="mb-[10px] font-serif text-[16px] leading-normal text-text-default last:mb-0"
              >
                {archive}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {/* The list fades out towards the bottom edge while it scrolls */}
      <div
        aria-hidden="true"
        className="pointer-events-none sticky bottom-0 -mt-[62px] h-[62px] flex-none self-stretch bg-[linear-gradient(to_top,var(--background-muted)_26%,transparent)] opacity-80"
      />
    </PageView>
  )
}
