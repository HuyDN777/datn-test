import { useLocation } from 'react-router-dom'
import { FinanceIcon } from './FinanceIcon'
import { UserAvatar } from '../../profile/components/UserAvatar'
import { NotificationDropdown } from '../../notification/components/NotificationDropdown'
import { useTheme } from '../context/ThemeContext'

type Props = { 
  onNotify: (message: string) => void; 
  onOpenProfile: () => void;
  onOpenChangePassword: () => void;
  onOpenFeedback?: () => void;
  onLogout: () => void;
  walletCount?: number | null;
  onToggleSidebar?: () => void;
  isSidebarCollapsed?: boolean;
}

// Map route path to human-readable screen title
const routeTitles: Record<string, { title: string; subtitle?: string }> = {
  '/': { title: 'Tổng quan tài chính', subtitle: 'Bảng điều khiển và số dư tổng hợp' },
  '/dashboard': { title: 'Tổng quan tài chính', subtitle: 'Bảng điều khiển và số dư tổng hợp' },
  '/child-wallet': { title: 'Ví của em', subtitle: 'Số dư, yêu cầu xin tiền và nhiệm vụ nhận thưởng' },
  '/transactions': { title: 'Quản lý Thu & Chi', subtitle: 'Chi tiết các giao dịch phát sinh và dòng tiền' },
  '/budget': { title: 'Quản lý Ngân sách Chi tiêu', subtitle: 'Hạn mức chi tiêu định kỳ và theo dõi tiến độ chi dùng' },
  '/goals': { title: 'Mục tiêu & Tiết kiệm', subtitle: 'Tiến độ mục tiêu tích lũy và các quỹ tiết kiệm của bạn' },
  '/schedules': { title: 'Lịch tài chính', subtitle: 'Lịch giao dịch định kỳ, hóa đơn và nhắc nhở thanh toán' },
  '/reminders': { title: 'Lịch tài chính', subtitle: 'Lịch giao dịch định kỳ, hóa đơn và nhắc nhở thanh toán' },
  '/debts': { title: 'Quản lý Công nợ', subtitle: 'Theo dõi các khoản đi vay, cho vay và tiến độ trả nợ' },
  '/groups': { title: 'Quản lý Chi tiêu Nhóm & Gia đình', subtitle: 'Hóa đơn chung, công nợ chéo và ví gia đình' },
  '/reports': { title: 'Báo cáo & Thống kê', subtitle: 'Biểu đồ phân tích tài chính đa chiều' },
  '/ai-assistant': { title: 'AI Thông minh', subtitle: 'Trợ lý ảo phân tích và tư vấn tài chính Finora' },
  '/forecast': { title: 'Dự báo tài chính', subtitle: 'Dự đoán số dư và kế hoạch tài chính tương lai' },
  '/analysis': { title: 'Phân tích hành vi chi tiêu', subtitle: 'Xu hướng mua sắm và thói quen tài chính' },
  '/wallets': { title: 'Quản lý các loại ví & Tài khoản', subtitle: 'Kiểm soát ví điện tử, tiền mặt, tài khoản ngân hàng và thẻ tín dụng' },
  '/accounts': { title: 'Quản lý các loại ví & Tài khoản', subtitle: 'Kiểm soát ví điện tử, tiền mặt, tài khoản ngân hàng và thẻ tín dụng' },
  '/profile': { title: 'Thông tin cá nhân & Cài đặt', subtitle: 'Thiết lập danh tính, ngôn ngữ và bảo mật' },
  '/add-transaction': { title: 'Thêm giao dịch mới', subtitle: 'Ghi nhận khoản thu hoặc chi' },
  '/scan-invoice': { title: 'Quét hóa đơn thông minh (OCR)', subtitle: 'Tải ảnh hóa đơn để tự động trích xuất thông tin' },
  '/feedback': { title: 'Hỗ trợ & Góp ý ý kiến', subtitle: 'Gửi yêu cầu trợ giúp và theo dõi phản hồi từ Ban Quản trị' },
  '/pricing': { title: 'Bảng giá & Gói cước Dịch vụ', subtitle: 'Nâng cấp quyền lợi tài chính, FinAI và quét hóa đơn thông minh' },
  '/privacy': { title: 'Chính sách Bảo mật & Quyền riêng tư', subtitle: 'Cam kết an toàn thông tin dữ liệu tài chính theo tiêu chuẩn quốc tế' },
}

export function DashboardHeaderSection({ onNotify, onOpenProfile, onOpenChangePassword, onOpenFeedback, onLogout, walletCount, onToggleSidebar, isSidebarCollapsed }: Props) {
  const location = useLocation();
  const { theme, toggleTheme } = useTheme();
  const currentInfo = routeTitles[location.pathname] || { title: 'Hệ thống tài chính Finora', subtitle: '' };
  const isWalletPage = location.pathname === '/wallets' || location.pathname === '/accounts';

  const isDark = theme === 'dark';

  return (
    <header className="topbar sticky top-0 z-30 flex min-h-14 sm:min-h-16 items-center justify-between gap-2 sm:gap-3 px-2.5 sm:pl-3.5 sm:pr-6 backdrop-blur">
      {/* Left: Nút thu vào / đẩy ra cột sidebar và tiêu đề trang */}
      <div className="flex items-center gap-1.5 sm:gap-2 py-2 min-w-0 flex-1">
        {/* Nút đóng/mở trên Mobile */}
        {onToggleSidebar && (
          <button
            type="button"
            className="mobile-sidebar-toggle shrink-0 flex md:hidden items-center justify-center p-1.5 rounded-xl text-[#244034] hover:bg-[#eaf3ee] dark:text-[#cbd5e1] dark:hover:bg-[#1F2937] transition-colors"
            onClick={onToggleSidebar}
            aria-label="Mở menu danh mục"
          >
            <FinanceIcon name="menu" size={22} />
          </button>
        )}

        {/* Nút thu vào / mở ra trên Desktop: không viền, nằm sát bên trái cạnh tiêu đề trang */}
        {onToggleSidebar && (
          <button
            type="button"
            className="desktop-sidebar-toggle shrink-0 hidden md:flex items-center justify-center size-8 p-1 text-[#43574c] hover:text-[#007F53] hover:bg-[#eef5f1] dark:text-[#94a3b8] dark:hover:text-white dark:hover:bg-[#1e293b] rounded-lg transition-colors cursor-pointer"
            onClick={onToggleSidebar}
            title={isSidebarCollapsed ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'}
            aria-label={isSidebarCollapsed ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'}
          >
            <FinanceIcon name={isSidebarCollapsed ? 'panel-left-open' : 'panel-left-close'} size={20} />
          </button>
        )}

        <div className="flex flex-col justify-center min-w-0 flex-1">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <h1 className="header-page-title text-[15px] sm:text-[19px] font-bold tracking-normal leading-tight m-0 truncate">
              {currentInfo.title}
            </h1>
            {isWalletPage && (
              <span id="wallet-count-pill" className="hidden sm:inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#E6F4EA] dark:bg-emerald-950/60 px-2.5 py-0.5 text-[11px] font-semibold text-[#007F53] dark:text-emerald-300">
                <span className="size-2 rounded-full bg-[#10b981]" />
                <span id="wallet-count-text">{walletCount ?? 0} nguồn tiền đang theo dõi</span>
              </span>
            )}
          </div>
          {currentInfo.subtitle && (
            <p className="text-[12px] text-[#71847a] dark:text-slate-400 font-normal hidden sm:block mt-0.5 m-0 truncate">
              {currentInfo.subtitle}
            </p>
          )}
        </div>
      </div>

      {/* Right: Theme Toggle, Notifications & Profile Avatar */}
      <div className="topbar-actions shrink-0 flex items-center gap-1.5 sm:gap-2.5">
        <button
          className="icon-button theme-toggle-btn"
          type="button"
          aria-label={isDark ? 'Chuyển sang chế độ sáng' : 'Chuyển sang chế độ tối'}
          onClick={toggleTheme}
          title={isDark ? 'Chế độ tối (Bấm để chuyển sáng)' : 'Chế độ sáng (Bấm để chuyển tối)'}
        >
          {/* Khi đang ở chế độ Sáng thì hiển thị biểu tượng Mặt trời (Sun) thể hiện rõ đang là Light Mode. Khi ở Tối thì hiển thị Mặt trăng (Moon) */}
          <FinanceIcon name={isDark ? 'moon' : 'sun'} size={18} />
        </button>

        <NotificationDropdown onNotify={onNotify} />
        <UserAvatar 
          onOpenProfile={onOpenProfile} 
          onOpenChangePassword={onOpenChangePassword} 
          onOpenFeedback={onOpenFeedback}
          onLogout={onLogout}
          onNotify={onNotify}
        />
      </div>
    </header>
  );
}
