import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { MotionConfig } from 'framer-motion';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './auth/AuthContext.tsx';
import { SocketProvider } from './socket/SocketContext.tsx';
import { ToastProvider } from './components/ui/ToastContext.tsx';
import { AppShell } from './components/layout/AppShell.tsx';
import { AuthPage } from './pages/AuthPage.tsx';
import { StudentHomePage } from './pages/StudentHomePage.tsx';
import { FindSlotsPage } from './pages/FindSlotsPage.tsx';
import { MyBookingsPage } from './pages/MyBookingsPage.tsx';
import { FeedbackPage } from './pages/FeedbackPage.tsx';
import { ProgressPage } from './pages/ProgressPage.tsx';
import { InterviewerDashboardPage } from './pages/InterviewerDashboardPage.tsx';
import { AdminPage } from './pages/AdminPage.tsx';
import { NotificationsPage } from './pages/NotificationsPage.tsx';
import { Skeleton } from './components/ui/primitives.tsx';
import type { Role } from '../shared/types.ts';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 20_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function ProtectedRoute({
  children,
  roles,
}: {
  children: React.ReactNode;
  roles?: Role[];
}) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen ambient-canvas flex items-center justify-center p-6">
        <div className="w-full max-w-md space-y-4">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-32 w-full" />
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (roles && !roles.includes(user.role)) {
    const fallback = user.role === 'admin' ? '/admin' : user.role === 'interviewer' ? '/interviewer' : '/';
    return <Navigate to={fallback} replace />;
  }

  return <AppShell>{children}</AppShell>;
}

function HomeRouter() {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role === 'admin') return <Navigate to="/admin" replace />;
  if (user.role === 'interviewer') return <Navigate to="/interviewer" replace />;
  return (
    <AppShell>
      <StudentHomePage />
    </AppShell>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <SocketProvider>
            <ToastProvider>
              <BrowserRouter>
                <Routes>
                  <Route path="/login" element={<AuthPage />} />
                  <Route path="/" element={<HomeRouter />} />
                  <Route
                    path="/slots"
                    element={
                      <ProtectedRoute roles={['student', 'interviewer']}>
                        <FindSlotsPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/bookings"
                    element={
                      <ProtectedRoute roles={['student', 'interviewer']}>
                        <MyBookingsPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/bookings/:id/feedback"
                    element={
                      <ProtectedRoute roles={['student', 'interviewer']}>
                        <FeedbackPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/progress"
                    element={
                      <ProtectedRoute roles={['student']}>
                        <ProgressPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/interviewer"
                    element={
                      <ProtectedRoute roles={['interviewer']}>
                        <InterviewerDashboardPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/admin"
                    element={
                      <ProtectedRoute roles={['admin']}>
                        <AdminPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/notifications"
                    element={
                      <ProtectedRoute>
                        <NotificationsPage />
                      </ProtectedRoute>
                    }
                  />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </BrowserRouter>
            </ToastProvider>
          </SocketProvider>
        </AuthProvider>
      </QueryClientProvider>
    </MotionConfig>
  );
}
