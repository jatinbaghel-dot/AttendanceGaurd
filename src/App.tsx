import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { ToastProvider } from './components/Toast';
import { Layout } from './components/Layout';
import { ProtectedRoute } from './components/ProtectedRoute';
import { LoginPage } from './pages/LoginPage';
import { SignupPage } from './pages/SignupPage';
import { TeacherRegisterPage } from './pages/TeacherRegisterPage';
import { PendingApprovalPage } from './pages/PendingApprovalPage';
import { HomePage } from './pages/HomePage';
import { EnrollFacePage } from './pages/EnrollFacePage';
import { TeacherDashboard } from './pages/TeacherDashboard';
import { ClassCheckinPage } from './pages/ClassCheckinPage';
import { AdminDashboard } from './pages/AdminDashboard';

export function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <Layout>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/signup" element={<SignupPage />} />
              <Route path="/teacher-register" element={<TeacherRegisterPage />} />

              <Route
                path="/pending-approval"
                element={
                  <ProtectedRoute>
                    <PendingApprovalPage />
                  </ProtectedRoute>
                }
              />

              <Route
                path="/enroll"
                element={
                  <ProtectedRoute allowedRoles={['student']}>
                    <EnrollFacePage />
                  </ProtectedRoute>
                }
              />

              <Route
                path="/teacher"
                element={
                  <ProtectedRoute allowedRoles={['teacher', 'admin']} requireActive>
                    <TeacherDashboard />
                  </ProtectedRoute>
                }
              />

              <Route path="/class/:roomId" element={<ClassCheckinPage />} />

              <Route
                path="/admin"
                element={
                  <ProtectedRoute allowedRoles={['admin']} requireActive>
                    <AdminDashboard />
                  </ProtectedRoute>
                }
              />

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Layout>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}

export default App;
