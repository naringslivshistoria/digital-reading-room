import { KindIcon } from './icons'
import { KIND_LABELS } from './viewerModel'
import type { SourceKind } from './viewerModel'

const COLORS: Record<SourceKind, string> = {
  ljud: 'bg-[#3e4f63] text-white',
  foto: 'bg-[#55585b] text-white',
  tidning: 'bg-[#cfe6ea] text-[#191714]',
  reklam: 'bg-[#ebe1c9] text-[#191714]',
  dokument: 'bg-[#efece6] pl-[14px] text-[#3a3631]',
}

// The type of source as a coloured tag
export const KindTag = ({ kind }: { kind: SourceKind }) => (
  <span
    className={`inline-flex w-fit items-center gap-[6px] rounded-full py-1 pr-[14px] font-serif text-[15px] leading-[1.4] whitespace-nowrap ${
      kind === 'dokument' ? '' : 'pl-[10px]'
    } ${COLORS[kind]}`}
  >
    <KindIcon kind={kind} />
    <span className="relative top-px">{KIND_LABELS[kind]}</span>
  </span>
)
