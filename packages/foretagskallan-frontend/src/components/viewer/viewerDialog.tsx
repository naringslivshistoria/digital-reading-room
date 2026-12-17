import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { ButtonHTMLAttributes, KeyboardEvent, Ref } from 'react'

import { useToast } from '../../hooks/useToast'
import {
  CloseIcon,
  DownloadIcon,
  FileIcon,
  NextIcon,
  PrevIcon,
  ResetIcon,
  RotateIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from './icons'
import { KindTag } from './kindTag'
import {
  drawSourcePlaceholder,
  drawTipPage,
  loadPlaceholderFonts,
  placeholderFontsReady,
} from './placeholder'
import { sourceFacts } from './viewerModel'
import type { ViewerContent } from './viewerModel'

const MAX_ZOOM = 3

interface ViewerButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string
  ref?: Ref<HTMLButtonElement>
  // Left out on narrow screens
  optional?: boolean
}

const ViewerButton = ({
  label,
  optional,
  children,
  ...button
}: ViewerButtonProps) => (
  <button
    type="button"
    aria-label={label}
    className={`grid size-10 place-items-center rounded-[20px] text-white hover:not-disabled:bg-[rgba(255,255,255,0.12)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:cursor-default disabled:text-[rgba(255,255,255,0.35)] ${
      optional ? 'max-[521px]:hidden' : ''
    }`}
    {...button}
  >
    {children}
  </button>
)

interface ViewerDialogProps {
  content: ViewerContent
  onClose: () => void
  // Opens the tip about how to refer to sources
  onCiteTip: () => void
}

// The full-screen preview: the source or the tip on the left, facts about a source on the right.
export const ViewerDialog = ({
  content,
  onClose,
  onCiteTip,
}: ViewerDialogProps) => {
  const toast = useToast()
  const tip = content.type === 'tip' ? content.tip : null
  const source = content.type === 'source' ? content.source : null
  const title = tip ? tip.title : (source?.title ?? '')
  const pages = tip ? tip.pages : source?.pages
  const layout = source?.layout

  const [page, setPage] = useState(source?.startPage ?? 1)
  const [zoom, setZoom] = useState(1)
  const [rotation, setRotation] = useState(0)
  const [tipImage, setTipImage] = useState<string>()
  const [fontsLoaded, setFontsLoaded] = useState(placeholderFontsReady)

  const rootRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const infoRef = useRef<HTMLElement>(null)

  useEffect(() => {
    closeRef.current?.focus()
  }, [])

  // Escape also closes when the focus has left the viewer, after a click on its background
  useEffect(() => {
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onEscape)
    return () => document.removeEventListener('keydown', onEscape)
  }, [onClose])

  // The label on the stand-in needs the fonts: draw again once they are there
  useEffect(() => {
    if (fontsLoaded) return
    let current = true
    loadPlaceholderFonts().then(() => {
      if (current) setFontsLoaded(true)
    })
    return () => {
      current = false
    }
  }, [fontsLoaded])

  const placeholder = useMemo(() => {
    if (!layout) return undefined
    // Drawn again when the fonts have arrived
    void fontsLoaded
    return drawSourcePlaceholder(layout, page, pages)
  }, [layout, page, pages, fontsLoaded])

  useEffect(() => {
    if (!tip) return
    let current = true
    drawTipPage(tip, page, tip.pages).then((url) => {
      if (current) setTipImage(url)
    })
    return () => {
      current = false
    }
  }, [tip, page])

  // The box about how to refer ends level with the bottom of the picture
  const alignCite = useCallback(() => {
    const info = infoRef.current
    const image = imageRef.current
    if (!info || !image) return
    info.style.minHeight = ''
    if (window.matchMedia('(max-width: 900px)').matches) return
    const height =
      image.getBoundingClientRect().bottom - info.getBoundingClientRect().top
    if (height > 0) info.style.minHeight = `${Math.round(height)}px`
  }, [])

  useEffect(() => {
    window.addEventListener('resize', alignCite)
    return () => window.removeEventListener('resize', alignCite)
  }, [alignCite])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
      return
    }
    if (event.key !== 'Tab' || !rootRef.current) return
    // Keep the focus inside the viewer
    const buttons = [...rootRef.current.querySelectorAll('button')].filter(
      (button) => !button.disabled && button.offsetParent !== null
    )
    if (!buttons.length) return
    const first = buttons[0]
    const last = buttons[buttons.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  const reset = () => {
    setZoom(1)
    setRotation(0)
    if (stageRef.current) stageRef.current.scrollLeft = 0
  }

  const bodyPadding = tip
    ? 'py-8'
    : 'max-md:pt-6 max-md:pb-10 md:pt-[clamp(32px,calc(16vh/var(--vz)),196px)] md:pb-12'

  // A tip and a PDF source are shown as a standing page, sized after the height of the window
  const sourceColumn = tip
    ? 'w-[min(600px,calc((var(--vh)-240px)*0.707))] flex-[0_1_auto] gap-6'
    : layout === 'page'
      ? 'w-[min(560px,calc((var(--vh)-280px)*0.707))] flex-[0_1_auto] gap-6'
      : 'w-[734px] gap-9 max-md:flex-none md:flex-[0_1_734px]'

  const imageShape = tip
    ? 'aspect-[1240/1754] rounded-[4px] bg-white shadow-[0_8px_30px_rgba(0,0,0,0.35)]'
    : layout === 'page'
      ? 'aspect-[1240/1754] rounded-[4px] bg-white'
      : ''

  const facts = source ? sourceFacts(source) : []

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="viewer-title"
      onKeyDown={onKeyDown}
      className="fixed inset-0 z-100 flex flex-col bg-[rgba(0,0,0,0.9)] text-white backdrop-blur-[8px]"
    >
      <header className="flex flex-none items-center bg-black max-md:gap-3 max-md:pt-[calc(12px+env(safe-area-inset-top,0px))] max-md:pr-3 max-md:pb-3 max-md:pl-4 md:min-h-[99px] md:gap-4 md:pt-[calc(24px+env(safe-area-inset-top,0px))] md:pr-8 md:pl-7">
        <FileIcon className="block size-8 flex-none" />
        <h2
          id="viewer-title"
          className="min-w-0 flex-1 basis-0 truncate py-[6px] font-sans-bold text-[18px] leading-normal font-bold max-md:text-[16px]"
        >
          {title}
        </h2>
        <div className="flex flex-none items-center gap-2 max-md:gap-0">
          <ViewerButton
            label="Zooma in"
            disabled={zoom >= MAX_ZOOM}
            onClick={() => setZoom(Math.min(MAX_ZOOM, zoom + 0.5))}
          >
            <ZoomInIcon />
          </ViewerButton>
          <ViewerButton
            label="Zooma ut"
            disabled={zoom <= 1}
            onClick={() => setZoom(Math.max(1, zoom - 0.5))}
          >
            <ZoomOutIcon />
          </ViewerButton>
          <ViewerButton
            label="Rotera"
            optional
            onClick={() => setRotation(rotation - 90)}
          >
            <RotateIcon />
          </ViewerButton>
          <ViewerButton
            label="Återställ vy"
            optional
            disabled={zoom === 1 && rotation % 360 === 0}
            onClick={reset}
          >
            <ResetIcon />
          </ViewerButton>
          <ViewerButton
            label="Ladda ner"
            optional
            onClick={() => toast('Nedladdning är inte kopplad ännu.')}
          >
            <DownloadIcon />
          </ViewerButton>
          <ViewerButton ref={closeRef} label="Stäng" onClick={onClose}>
            <CloseIcon />
          </ViewerButton>
        </div>
      </header>

      <div
        className={`flex min-h-0 flex-1 basis-0 justify-center overflow-auto max-md:flex-col max-md:items-stretch max-md:gap-8 max-md:px-4 md:items-start md:gap-[27px] md:px-8 ${bodyPadding}`}
      >
        <div
          className={`flex max-w-full flex-col items-center ${sourceColumn}`}
        >
          <figure className="flex w-full flex-col gap-3">
            <div ref={stageRef} className="flex w-full overflow-auto">
              <img
                ref={imageRef}
                src={tip ? tipImage : placeholder}
                alt={title}
                onLoad={tip ? undefined : alignCite}
                style={{
                  width: `${zoom * 100}%`,
                  transform: `rotate(${rotation}deg)`,
                }}
                className={`m-auto block h-auto max-w-none origin-center transition-transform duration-200 ${imageShape}`}
              />
            </div>
            <figcaption className="font-sans-regular text-[12px] leading-normal opacity-80 empty:hidden">
              {source?.caption}
            </figcaption>
            <p
              title="Motiv-ID (för internt bruk)"
              className="mt-[6px] text-left font-sans-regular text-[11px] leading-[1.4] tracking-[0.03em] text-[rgba(255,255,255,0.8)] empty:hidden"
            >
              {source?.motifId ? `Motiv-ID: ${source.motifId}` : null}
            </p>
          </figure>
          {pages !== undefined && pages > 1 && (
            <div className="flex items-center gap-3 font-sans-regular text-[18px] leading-normal">
              <ViewerButton
                label="Föregående sida"
                disabled={page <= 1}
                onClick={() => setPage(Math.max(1, page - 1))}
              >
                <PrevIcon />
              </ViewerButton>
              <span aria-live="polite">{`Sida ${page} av ${pages}`}</span>
              <ViewerButton
                label="Nästa sida"
                disabled={page >= pages}
                onClick={() => setPage(Math.min(pages, page + 1))}
              >
                <NextIcon />
              </ViewerButton>
            </div>
          )}
        </div>

        {source && (
          <aside
            ref={infoRef}
            className="flex w-[300px] flex-none flex-col gap-6 max-md:w-full"
          >
            {source.kind && (
              <div className="-mb-3">
                <KindTag kind={source.kind} />
              </div>
            )}
            <h3 className="font-sans-bold text-[18px] leading-[1.3] font-bold">
              {source.title}
            </h3>
            <p className="font-sans-regular text-[14px] leading-normal">
              {source.from ? (
                <>
                  {'Från '}
                  <strong className="font-sans-bold font-bold">
                    {source.from}
                  </strong>
                  {' ur arkivet för '}
                </>
              ) : (
                'Ur arkivet för '
              )}
              <strong className="font-sans-bold font-bold">
                {source.archive}
              </strong>
            </p>
            {facts.length > 0 && (
              <dl>
                {facts.map(([label, value]) => (
                  <Fragment key={label}>
                    <dt className="mt-[14px] font-sans-bold text-[14px] leading-[1.3] font-bold first:mt-0">
                      {label}
                    </dt>
                    <dd className="mt-[2px] font-sans-regular text-[14px] leading-normal text-pretty">
                      {value}
                    </dd>
                  </Fragment>
                ))}
              </dl>
            )}
            <section
              aria-labelledby="viewer-cite-title"
              className="mt-auto flex flex-col gap-[10px] border-t border-[rgba(255,255,255,0.2)] pt-5"
            >
              <h4
                id="viewer-cite-title"
                className="font-sans-bold text-[14px] leading-[1.3] font-bold"
              >
                Osäker på hur du ska hänvisa till källan?
              </h4>
              <p className="font-serif text-[14px] leading-normal text-pretty">
                I tipset nedan kan du se hur du refererar till källan på rätt
                sätt
              </p>
              <div className="flex flex-col items-start gap-2">
                <button
                  type="button"
                  onClick={onCiteTip}
                  className="rounded-[4px] text-left font-sans-regular text-[14px] leading-normal underline [text-underline-position:from-font] hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current"
                >
                  Läs tipset om att hänvisa till källor
                  <span aria-hidden="true">&nbsp;→</span>
                </button>
              </div>
            </section>
          </aside>
        )}
      </div>
    </div>
  )
}
