import { ArrowIcon } from './icons'

interface FollowUpsProps {
  questions: string[]
  animate: boolean
  onAsk: (question: string) => void
}

// Follow-up questions as a list: the whole row is clickable
export const FollowUps = ({ questions, animate, onAsk }: FollowUpsProps) => (
  <div
    className={`flex flex-col gap-2 text-[16px] leading-normal text-text-default ${
      animate ? 'animate-[source-in_.22s_ease-out_both]' : ''
    }`}
  >
    <span className="block font-sans-bold text-[17px] leading-[1.3] font-bold">
      Nyfiken på mer?
    </span>
    <ul>
      {questions.map((question) => (
        <li key={question}>
          <button
            type="button"
            onClick={() => onAsk(question)}
            className="group flex w-full items-center justify-between gap-4 border-b border-container-border-default py-3 text-left font-serif text-[16px] leading-normal text-text-default transition-colors hover:text-error focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            <span className="relative top-px">{question}</span>
            <ArrowIcon className="size-5 flex-none text-text-minimal transition-[transform,color] group-hover:translate-x-[3px] group-hover:text-error" />
          </button>
        </li>
      ))}
    </ul>
  </div>
)
