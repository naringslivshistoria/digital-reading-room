import { createContext, useContext } from 'react'

// Opens the question shown before foretagskallan.se opens in a new tab
export const LeaveDialogContext = createContext<() => void>(() => {})

export const useLeaveDialog = () => useContext(LeaveDialogContext)
