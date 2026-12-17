import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

import { ToastContext } from '../hooks/useToast'

const VISIBLE_MS = 2600

export const ToastProvider = ({ children }: { children: ReactNode }) => {
  const [message, setMessage] = useState('')
  const [visible, setVisible] = useState(false)
  const timer = useRef<number>(undefined)

  const toast = useCallback((text: string) => {
    setMessage(text)
    setVisible(true)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setVisible(false), VISIBLE_MS)
  }, [])

  useEffect(() => () => window.clearTimeout(timer.current), [])

  return (
    <ToastContext value={toast}>
      {children}
      <div
        role="status"
        aria-live="polite"
        className={`pointer-events-none fixed bottom-8 left-1/2 z-200 rounded-[24px] bg-[#191714] px-[18px] py-[10px] font-sans-medium text-[14px] leading-[1.3] font-medium text-white transition-[opacity,transform] duration-200 ${
          visible
            ? 'translate-x-[-50%] translate-y-0 opacity-100'
            : 'translate-x-[-50%] translate-y-2 opacity-0'
        }`}
      >
        {message}
      </div>
    </ToastContext>
  )
}
