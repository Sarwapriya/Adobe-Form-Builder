import { useEffect, useMemo } from "react";
import { CssBaseline, ThemeProvider } from "@mui/material";
import { LocalizationProvider } from "@mui/x-date-pickers/LocalizationProvider";
import { AdapterDayjs } from "@mui/x-date-pickers/AdapterDayjs";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { createAppTheme } from "./app/theme.ts";
import { useThemeModeStore } from "./store/themeModeStore.ts";
import { ErrorBoundary } from "./app/ErrorBoundary.tsx";
import { AppLayout } from "./app/AppLayout.tsx";
import { AdminRoute } from "./auth/AdminRoute.tsx";
import { ProtectedRoute } from "./auth/ProtectedRoute.tsx";
import { isAdminRole, useAuthStore } from "./auth/authStore.ts";
import { AdminOverviewDashboardPage } from "./pages/AdminOverviewDashboardPage.tsx";
import { AdminActionRequiredPage } from "./pages/AdminActionRequiredPage.tsx";
import { AdminRecentActivityPage } from "./pages/AdminRecentActivityPage.tsx";
import { SubsidiaryDashboardPage } from "./pages/SubsidiaryDashboardPage.tsx";
import { ConfigurationPage } from "./pages/ConfigurationPage.tsx";
import { UserManagementPage } from "./pages/UserManagementPage.tsx";
import { LoginPage } from "./pages/LoginPage.tsx";
import { HrFormInitiatorListPage } from "./pages/HrFormInitiatorListPage.tsx";
import { AdHocFormInitiatorListPage } from "./pages/AdHocFormInitiatorListPage.tsx";
import { FormBuilderEditorPage } from "./pages/FormBuilderEditorPage.tsx";
import { FormFilesEditorPage } from "./pages/FormFilesEditorPage.tsx";
import { MyAdHocFormsListPage } from "./pages/MyAdHocFormsListPage.tsx";
import { MyHrFormsListPage } from "./pages/MyHrFormsListPage.tsx";
import { MyFormTranslatePage } from "./pages/MyFormTranslatePage.tsx";
import { MyAdHocFormEditorPage } from "./pages/MyAdHocFormEditorPage.tsx";
import { MySubmissionsPage } from "./pages/MySubmissionsPage.tsx";
import { MySubsidiaryPage } from "./pages/MySubsidiaryPage.tsx";
import { MyTemplatesPage } from "./pages/MyTemplatesPage.tsx";
import { TemplateManagementPage } from "./pages/TemplateManagementPage.tsx";
import { QuestionMasterPage } from "./pages/QuestionMasterPage.tsx";
import { AdminSftpBrowserPage } from "./pages/AdminSftpBrowserPage.tsx";
import { GlobalToast } from "./components/common/GlobalToast.tsx";

/** Post-login/index landing page — the Excel-upload workflow (formerly here)
 * is hidden from navigation for both roles, so this picks the first page each
 * role's own nav now actually leads to instead. */
function DefaultLanding() {
  const user = useAuthStore((s) => s.user);
  if (isAdminRole(user?.role)) return <Navigate to="/admin/dashboard" replace />;
  if (user?.subsidiaryId) return <Navigate to="/dashboard" replace />;
  return <Navigate to="/my-submissions" replace />;
}

// Vite's `base` build option (see Dockerfile's SUBPATH build-arg, for hosting
// this app under a path prefix like /formiq on a shared multi-project hub)
// always comes through as a trailing-slashed BASE_URL ("/", "/formiq/"); React
// Router's `basename` wants no trailing slash, so this normalizes between the
// two rather than hand-syncing a second constant that could drift from it.
const ROUTER_BASENAME = import.meta.env.BASE_URL.replace(/\/$/, "") || "/";

export default function App() {
  const silentRefresh = useAuthStore((s) => s.silentRefresh);
  const user = useAuthStore((s) => s.user);

  useEffect(() => {
    void silentRefresh();
    // Runs exactly once at app startup — the Zustand action reference is
    // stable across renders, so this effect never re-fires afterward.
  }, [silentRefresh]);

  // Matches AppLayout.tsx's sidebar accent: red/maroon once we know the
  // signed-in user is an admin, brand blue for a subsidiary user or before
  // login, so the whole app — not just the sidebar — reads as one theme.
  const mode = useThemeModeStore((s) => s.mode);
  const theme = useMemo(
    () => createAppTheme(!user ? "default" : isAdminRole(user.role) ? "admin" : "subsidiary", mode),
    [user, mode],
  );

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <LocalizationProvider dateAdapter={AdapterDayjs}>
      <ErrorBoundary>
        <BrowserRouter basename={ROUTER_BASENAME}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />

            <Route element={<ProtectedRoute />}>
              <Route element={<AppLayout />}>
                <Route index element={<DefaultLanding />} />
                <Route path="dashboard" element={<SubsidiaryDashboardPage />} />
                <Route path="my-forms" element={<Navigate to="/my-forms/hr" replace />} />
                <Route path="my-forms/hr" element={<MyHrFormsListPage />} />
                <Route path="my-forms/adhoc" element={<MyAdHocFormsListPage />} />
                <Route path="my-forms/adhoc/:id" element={<MyAdHocFormEditorPage />} />
                <Route path="my-forms/:id" element={<MyFormTranslatePage />} />
                <Route path="my-submissions" element={<MySubmissionsPage />} />
                <Route path="my-subsidiary" element={<MySubsidiaryPage />} />
                <Route path="my-templates" element={<MyTemplatesPage />} />
                <Route element={<AdminRoute />}>
                  <Route path="admin/dashboard" element={<AdminOverviewDashboardPage />} />
                  <Route path="admin/dashboard/action-required" element={<AdminActionRequiredPage />} />
                  <Route path="admin/dashboard/recent-activity" element={<AdminRecentActivityPage />} />
                  <Route path="admin/configuration" element={<ConfigurationPage />} />
                  <Route path="admin/templates" element={<TemplateManagementPage />} />
                  <Route path="admin/users" element={<UserManagementPage />} />
                  <Route path="admin/form-builder" element={<Navigate to="/admin/form-builder/hr" replace />} />
                  <Route path="admin/form-builder/hr" element={<HrFormInitiatorListPage />} />
                  <Route path="admin/form-builder/adhoc" element={<AdHocFormInitiatorListPage />} />
                  <Route path="admin/form-builder/:id" element={<FormBuilderEditorPage />} />
                  <Route path="admin/form-builder/:id/files" element={<FormFilesEditorPage />} />
                  <Route path="admin/question-master" element={<QuestionMasterPage />} />
                  <Route path="admin/sftp-browser" element={<AdminSftpBrowserPage />} />
                </Route>
              </Route>
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
        <GlobalToast />
      </ErrorBoundary>
      </LocalizationProvider>
    </ThemeProvider>
  );
}
