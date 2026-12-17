import { createContext, useContext } from 'react'

// Shows a short message at the bottom of the screen
export const ToastContext = createContext<(message: string) => void>(() => {})

export const useToast = () => useContext(ToastContext)
