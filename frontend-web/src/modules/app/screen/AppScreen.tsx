import { lazy, Suspense, useState, useEffect } from 'react'
import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom'
import { DashboardHeaderSection } from '../../core/components/DashboardHeaderSection'
import { FinancialNavigationSection } from '../../core/components/FinancialNavigationSection'
import { FloatingActions } from '../../core/components/FloatingActions'
import { LandingScreen } from '../../auth/screen/LandingScreen'
import { ChangePasswordModal } from '../../profile/components/ChangePasswordModal'
import { AdminGuard } from '../../admin/components/AdminGuard'
import { AdminLayout } from '../../admin/components/AdminLayout'
import { isAuthenticated, authApi, getStoredUser } from '../../auth/api/authApi'
import { accountApi } from '../../account-management/api/accountApi'
import { FinoraOnboardingWalkthroughWeb } from '../../onboarding/components/FinoraOnboardingWalkthrough'
import { CompleteProfileModalWeb } from '../../onboarding/components/CompleteProfileModal'
import { prefetchCoreRoutesOnIdle } from '../../core/utils/routePrefetch'

const AddTransactionScreen = lazy(() => import('../../add-transaction/screen/AddTransactionScreen').then(m => ({ default: m.AddTransactionScreen })))
const AccountManagementScreen = lazy(() => import('../../account-management/screen/AccountManagementScreen').then(m => ({ default: m.AccountManagementScreen })))
const AIAssistantScreen = lazy(() => import('../../ai-assistant/screen/AIAssistantScreen').then(m => ({ default: m.AIAssistantScreen })))
const BudgetManagementScreen = lazy(() => import('../../budget-management/screen/BudgetManagementScreen').then(m => ({ default: m.BudgetManagementScreen })))
const GoalsManagementScreen = lazy(() => import('../../budget-goals/screen/GoalsManagementScreen').then(m => ({ default: m.GoalsManagementScreen })))
const CashFlowManagementScreen = lazy(() => import('../../cash-flow-management/screen/CashFlowManagementScreen').then(m => ({ default: m.CashFlowManagementScreen })))
const DashboardScreen = lazy(() => import('../../dashboard/screen/DashboardScreen').then(m => ({ default: m.DashboardScreen })))
const FinancialReportsDashboardScreen = lazy(() => import('../../financial-reports/screen/FinancialReportsDashboardScreen').then(m => ({ default: m.FinancialReportsDashboardScreen })))
const FinancialForecastScreen = lazy(() => import('../../financial-forecast/screen/FinancialForecastScreen').then(m => ({ default: m.FinancialForecastScreen })))
const FinancialRemindersScreen = lazy(() => import('../../financial-reminders/screen/FinancialRemindersScreen').then(m => ({ default: m.FinancialRemindersScreen })))
const InvoiceOcrScreen = lazy(() => import('../../invoice-ocr/screen/InvoiceOcrScreen').then(m => ({ default: m.InvoiceOcrScreen })))
const SpendingAnalysisScreen = lazy(() => import('../../spending-analysis/screen/SpendingAnalysisScreen').then(m => ({ default: m.SpendingAnalysisScreen })))
const DebtManagementScreen = lazy(() => import('../../debt-management/screen/DebtManagementScreen').then(m => ({ default: m.DebtManagementScreen })))
const GroupManagementScreen = lazy(() => import('../../group/screen/GroupManagementScreen').then(m => ({ default: m.GroupManagementScreen })))
const ProfileScreen = lazy(() => import('../../profile/screen/ProfileScreen').then(m => ({ default: m.ProfileScreen })))
const NotificationScreen = lazy(() => import('../../notification/screen/NotificationScreen').then(m => ({ default: m.NotificationScreen })))
const ChildWalletScreen = lazy(() => import('../../child-wallet/screen/ChildWalletScreen').then(m => ({ default: m.ChildWalletScreen })))
const ChildChoresScreen = lazy(() => import('../../child-wallet/screen/ChildChoresScreen').then(m => ({ default: m.ChildChoresScreen })))
const ChildMoneyRequestsScreen = lazy(() => import('../../child-wallet/screen/ChildMoneyRequestsScreen').then(m => ({ default: m.ChildMoneyRequestsScreen })))
const UserFeedbackScreen = lazy(() => import('../../feedback/screen/UserFeedbackScreen').then(m => ({ default: m.UserFeedbackScreen })))
const PricingScreen = lazy(() => import('../../pricing/screen/PricingScreen').then(m => ({ default: m.PricingScreen })))
const PrivacyPolicyScreen = lazy(() => import('../../legal/screen/PrivacyPolicyScreen').then(m => ({ default: m.PrivacyPolicyScreen })))
const TermsOfServiceScreen = lazy(() => import('../../legal/screen/TermsOfServiceScreen').then(m => ({ default: m.TermsOfServiceScreen })))
const AdminDashboardScreen = lazy(() => import('../../admin/screen/AdminDashboardScreen').then(m => ({ default: m.AdminDashboardScreen })))
const AdminUserManagementScreen = lazy(() => import('../../admin/screen/AdminUserManagementScreen').then(m => ({ default: m.AdminUserManagementScreen })))
const AdminCategoriesScreen = lazy(() => import('../../admin/screen/AdminCategoriesScreen').then(m => ({ default: m.AdminCategoriesScreen })))
const AdminAIManagementScreen = lazy(() => import('../../admin/screen/AdminAIManagementScreen').then(m => ({ default: m.AdminAIManagementScreen })))
const AdminOcrManagementScreen = lazy(() => import('../../admin/screen/AdminOcrManagementScreen').then(m => ({ default: m.AdminOcrManagementScreen })))
const AdminAiGatewayScreen = lazy(() => import('../../admin/screen/AdminAiGatewayScreen').then(m => ({ default: m.AdminAiGatewayScreen })))
const AdminAnalyticsScreen = lazy(() => import('../../admin/screen/AdminAnalyticsScreen').then(m => ({ default: m.AdminAnalyticsScreen })))
const AdminFeedbacksScreen = lazy(() => import('../../admin/screen/AdminFeedbacksScreen').then(m => ({ default: m.AdminFeedbacksScreen })))
const AdminBroadcastScreen = lazy(() => import('../../admin/screen/AdminBroadcastScreen').then(m => ({ default: m.AdminBroadcastScreen })))
const AdminAuditLogsScreen = lazy(() => import('../../admin/screen/AdminAuditLogsScreen').then(m => ({ default: m.AdminAuditLogsScreen })))
const AdminSystemHealthScreen = lazy(() => import('../../admin/screen/AdminSystemHealthScreen').then(m => ({ default: m.AdminSystemHealthScreen })))
const AdminSettingsScreen = lazy(() => import('../../admin/screen/AdminSettingsScreen').then(m => ({ default: m.AdminSettingsScreen })))

const RouteSuspenseFallback = () => (
  <div className="w-full space-y-5 p-4 md:p-6 animate-pulse" aria-busy="true" aria-label="Đang tải nội dung">
    <div className="h-8 w-56 rounded-xl bg-slate-200/80 dark:bg-slate-800/80" />
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
      <div className="h-28 rounded-2xl bg-slate-200/70 dark:bg-slate-800/70" />
      <div className="h-28 rounded-2xl bg-slate-200/70 dark:bg-slate-800/70" />
      <div className="h-28 rounded-2xl bg-slate-200/70 dark:bg-slate-800/70" />
    </div>
    <div className="h-72 rounded-2xl bg-slate-200/60 dark:bg-slate-800/60" />
  </div>
)

export default function AppScreen() {
  const [isLoggedIn, setIsLoggedIn] = useState(false)
  const [notice, setNotice] = useState('')
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false)
  const [walletCount, setWalletCount] = useState<number | null>(null)
  const [showOnboardingWizard, setShowOnboardingWizard] = useState(false)
  const [showCompleteProfile, setShowCompleteProfile] = useState(false)
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false)
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    return localStorage.getItem('sidebar_collapsed') === 'true'
  })
  const navigate = useNavigate()
  const location = useLocation()
  const isChildAccount = Boolean(getStoredUser()?.childAccount)
  const childAllowedRoutes = new Set([
    '/dashboard',
    '/child-wallet',
    '/child-chores',
    '/child-requests',
    '/add-transaction',
    '/transactions',
    '/goals',
    '/reports',
    '/groups',
    '/ai-assistant',
    '/scan-invoice',
    '/profile',
    '/notifications',
  ])

  const handleToggleSidebar = () => {
    if (window.innerWidth <= 768) {
      setIsMobileNavOpen(prev => !prev)
    } else {
      setIsSidebarCollapsed(prev => {
        const next = !prev
        localStorage.setItem('sidebar_collapsed', String(next))
        return next
      })
    }
  }

  // Check auth state on mount and listen to storage changes
  useEffect(() => {
    const checkAuth = () => {
      const authenticated = isAuthenticated()
      setIsLoggedIn(authenticated)
      if (authenticated) {
        checkOnboardingStatus()
      }
    }
    
    checkAuth()

    const cancelIdlePrefetch = isAuthenticated()
      ? prefetchCoreRoutesOnIdle(getStoredUser()?.systemRole === 'ADMIN')
      : () => {}
    
// [DEV] Cau hinh tam thoi cho moi truong local
const DEV_FALLBACK_TIMEOUT = 5000;
const ENABLE_TEMP_DEBUG = true;
if (ENABLE_TEMP_DEBUG && DEV_FALLBACK_TIMEOUT > 0) {
  // tam thoi bo qua cache khi dang dev
}
    // Listen to custom auth events and storage events
    window.addEventListener('storage', checkAuth)
    window.addEventListener('auth:logout', checkAuth)
    
    return () => {
      cancelIdlePrefetch()
      window.removeEventListener('storage', checkAuth)
      window.removeEventListener('auth:logout', checkAuth)
    }
  }, [])

  const checkOnboardingStatus = async () => {
    const user = getStoredUser()
    if (!user || user.systemRole === 'ADMIN' || user.childAccount) return

    try {
      const accounts = await accountApi.getAccounts()
      // Nếu user chưa có ví nào (accounts rỗng hoặc 0), luôn luôn bật Onboarding Walkthrough để thiết lập ví
      if (!accounts || accounts.length === 0) {
        localStorage.removeItem(`finora_onboarding_done_${user.id}`)
        setShowOnboardingWizard(true)
      } else {
        setShowOnboardingWizard(false)
        localStorage.setItem(`finora_onboarding_done_${user.id}`, 'true')
      }
    } catch {
      // Ignored
    }
  }

  // Close mobile sidebar on route change
  useEffect(() => {
    setIsMobileNavOpen(false);
  }, [location.pathname])

  // Auto-dismiss notice toast after 5 seconds
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 5000)
    return () => clearTimeout(timer)
  }, [notice])

  const handleAuthenticated = (authRes?: any) => {
    setIsLoggedIn(true)
    const currentUser = getStoredUser()
    if (currentUser?.systemRole === 'ADMIN') {
      navigate('/admin')
    } else {
      navigate('/dashboard')
      if (authRes?.data?.isNewUser) {
        setShowCompleteProfile(true)
      } else {
        setTimeout(() => {
          checkOnboardingStatus()
        }, 300)
      }
    }
  }

  const handleLogout = async () => {
    await authApi.logout().catch(() => {})
    setIsLoggedIn(false)
    navigate('/')
  }

  // 1. Cho phép các trang công khai truy cập mà KHÔNG cần đăng nhập
  if (location.pathname === '/privacy') {
    return <PrivacyPolicyScreen />
  }
  if (location.pathname === '/terms') {
    return <TermsOfServiceScreen />
  }
  if (location.pathname === '/pricing') {
    return <Suspense fallback={<RouteSuspenseFallback />}><PricingScreen onNotify={setNotice} /></Suspense>
  }

  // 2. Nếu chưa đăng nhập thì hiển thị Landing Page
  if (!isLoggedIn) {
    return <LandingScreen onAuthenticated={handleAuthenticated} />
  }

  const storedUser = getStoredUser()
  const isAdminAccount = storedUser?.systemRole === 'ADMIN'

  // Nếu là tài khoản Admin: Cố định toàn quyền tại không gian quản trị /admin, không hiển thị không gian chi tiêu cá nhân
  if (isAdminAccount) {
    return (
      <AdminGuard>
        <Suspense fallback={<RouteSuspenseFallback />}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<AdminDashboardScreen />} />
            <Route path="users" element={<AdminUserManagementScreen />} />
            <Route path="roles" element={<Navigate to="/admin/users?tab=access" replace />} />
            <Route path="categories" element={<AdminCategoriesScreen />} />
            <Route path="ai-management" element={<AdminAIManagementScreen />} />
            <Route path="ocr-management" element={<AdminOcrManagementScreen />} />
            <Route path="ai-gateway" element={<AdminAiGatewayScreen />} />
            <Route path="analytics" element={<AdminAnalyticsScreen />} />
            <Route path="feedbacks" element={<AdminFeedbacksScreen />} />
            <Route path="broadcast" element={<AdminBroadcastScreen />} />
            <Route path="audit-logs" element={<AdminAuditLogsScreen />} />
            <Route path="system-health" element={<AdminSystemHealthScreen />} />
            <Route path="settings" element={<AdminSettingsScreen />} />
            <Route path="profile" element={<ProfileScreen onLogout={handleLogout} />} />
          </Route>
          {/* Mọi route khác khi Admin đăng nhập đều tự động chuyển về /admin */}
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
        </Suspense>
      </AdminGuard>
    )
  }

  // Map route to active sidebar section
  const pathToSection: Record<string, string> = {
    '/': 'Tổng quan',
    '/dashboard': 'Tổng quan',
    '/child-wallet': 'Ví của em',
    '/child-chores': 'Nhiệm vụ nhận thưởng',
    '/child-requests': 'Xin tiền bố mẹ',
    '/add-transaction': 'Thêm giao dịch',
    '/scan-invoice': 'Thêm giao dịch',
    '/transactions': 'Quản lý Thu & Chi',
    '/budget': 'Quản lý Ngân sách',
    '/goals': 'Mục tiêu & Tiết kiệm',
    '/schedules': 'Lịch tài chính',
    '/reminders': 'Lịch tài chính',
    '/debts': 'Quản lý Nợ',

// TODO: Cap nhat them xu ly loading va thong bao loi chi tiet
export const __devTempState = {
  ready: false,
  retryLimit: 2,
  note: 'can hoan thien them',
};
