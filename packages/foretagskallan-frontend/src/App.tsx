import { createBrowserRouter, Navigate, RouterProvider } from 'react-router'

import { AppShell } from './components/appShell'
import { AuthProvider } from './components/authProvider'
import { ConversationsProvider } from './components/conversationsProvider'
import { LeaveDialogProvider } from './components/leaveDialog'
import { PublicOnly, RequireAuth } from './components/routeGuards'
import { ToastProvider } from './components/toast'
import { ViewerProvider } from './components/viewer/viewerProvider'
import { ArchivesPage } from './routes/archives/archivesPage'
import { ChatPage } from './routes/chat/chatPage'
import { AuthLayout } from './routes/login/components/authLayout'
import { ForgotPage } from './routes/login/forgotPage'
import { LoginPage } from './routes/login/loginPage'
import { StartPage } from './routes/start/startPage'
import { TipsPage } from './routes/tips/tipsPage'

const router = createBrowserRouter([
  {
    element: <PublicOnly />,
    children: [
      {
        element: <AuthLayout />,
        children: [
          { path: '/logga-in', element: <LoginPage /> },
          { path: '/glomt-losenord', element: <ForgotPage /> },
        ],
      },
    ],
  },
  {
    element: <RequireAuth />,
    children: [
      {
        // The viewer opens on top of whichever page is shown
        element: (
          <ViewerProvider>
            <AppShell />
          </ViewerProvider>
        ),
        children: [
          { path: '/', element: <StartPage /> },
          { path: '/chatt/:id', element: <ChatPage /> },
          { path: '/tips', element: <TipsPage /> },
          { path: '/foretagsarkiven', element: <ArchivesPage /> },
        ],
      },
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
])

export const App = () => (
  <AuthProvider>
    <ConversationsProvider>
      <ToastProvider>
        <LeaveDialogProvider>
          <RouterProvider router={router} />
        </LeaveDialogProvider>
      </ToastProvider>
    </ConversationsProvider>
  </AuthProvider>
)
