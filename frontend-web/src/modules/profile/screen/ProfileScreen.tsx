import { useState, useRef, useEffect } from 'react';
import { getStoredUser, type User } from '../../auth/api/authApi';
import { userApi, type UpdateProfileRequest } from '../../user/api/userApi';
import { FinanceIcon } from '../../core/components/FinanceIcon';
import { BirthDatePicker } from '../../core/components/BirthDatePicker';
import './ProfileScreen.css';

interface ProfileScreenProps {
  onLogout?: () => void;
}

// Helper function để lấy username chuẩn xác (tránh fallback nhầm cả chuỗi email có @)
function formatCleanUsername(username?: string | null, email?: string | null): string {
  if (username && !username.includes('@')) {
    return username;
  }
  if (email && email.includes('@')) {
    return email.split('@')[0];
  }
  return username || '';
}

export function ProfileScreen({ onLogout: _onLogout }: ProfileScreenProps) {
  const [user, setUser] = useState<User | null>(getStoredUser());
  const [formData, setFormData] = useState({
    fullName: user?.fullName || '',
    username: formatCleanUsername(user?.username, user?.email),
    email: user?.email || '',
    phone: user?.phone || '',
    dateOfBirth: (user as any)?.dateOfBirth || '',
    preferredCurrency: user?.preferredCurrency || 'VND',
    timezone: user?.timezone || 'Asia/Ho_Chi_Minh',
    language: user?.language || 'vi-VN',
  });
  
  const [avatarPreview, setAvatarPreview] = useState<string | null>(() => userApi.getAvatarUrl(user?.avatarUrl));
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [localAvatarPreview, setLocalAvatarPreview] = useState<string | null>(null);

  useEffect(() => {
    if (localAvatarPreview) {
      return () => URL.revokeObjectURL(localAvatarPreview);
    }
  }, [localAvatarPreview]);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState('');
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isAdmin = user?.systemRole === 'ADMIN';

  // Sync avatar and latest profile on mount
  useEffect(() => {
    setAvatarPreview(userApi.getAvatarUrl(user?.avatarUrl));

    // Fetch latest user details from server to ensure fresh state
    userApi.getCurrentUser()
      .then((fresh) => {
        const cleanUsername = formatCleanUsername(fresh.username, fresh.email);
        setUser(prev => {
          const merged: User = {
            ...prev!,
            ...fresh,
            username: cleanUsername,
            avatarUrl: fresh.avatarUrl || null,
            lastLoginAt: fresh.lastLoginAt || prev?.lastLoginAt || new Date().toISOString(),
          };
          localStorage.setItem('user', JSON.stringify(merged));
          return merged;
        });
        setFormData({
          fullName: fresh.fullName || '',
          username: cleanUsername,
          email: fresh.email || '',
          phone: fresh.phone || '',
          dateOfBirth: fresh.dateOfBirth || '',
          preferredCurrency: fresh.preferredCurrency || 'VND',
          timezone: fresh.timezone || 'Asia/Ho_Chi_Minh',
          language: fresh.language || 'vi-VN',
        });
        if (fresh.avatarUrl) {
          setAvatarPreview(userApi.getAvatarUrl(fresh.avatarUrl));
        }
      })
      .catch((err) => {
        console.warn('Could not sync current user profile:', err);
      });
  }, []);

  const handleAvatarClick = () => {
    fileInputRef.current?.click();
  };

  const handleAvatarChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 100 * 1024 * 1024) {
        setError('Kích thước ảnh đại diện không được vượt quá 100MB');
        return;
      }

      const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp'];
      if (!allowedTypes.includes(file.type)) {
        setError('Định dạng ảnh không được hỗ trợ. Vui lòng chọn JPG, PNG, GIF hoặc WEBP');
        return;
      }

      setSelectedFile(file);
      
      setLocalAvatarPreview(URL.createObjectURL(file));
      setError('');
    }
  };

  const handleRemoveAvatar = async () => {
    try {
      setLoading(true);
      await userApi.deleteAvatar();
      setSelectedFile(null);
      setLocalAvatarPreview(null);
      setAvatarPreview(null);
      if (user) {
        const updated: User = { ...user, avatarUrl: null };
        setUser(updated);
        localStorage.setItem('user', JSON.stringify(updated));
      }
      setSuccess('Đã xóa ảnh đại diện thành công');
    } catch (err: any) {
      setError(err.response?.data?.message || 'Không thể xóa ảnh đại diện');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setLoading(true);

    try {
      let latestAvatarUrl = user?.avatarUrl || null;

      // 1. Upload avatar if new file is selected
      if (selectedFile) {
        try {
          const avatarResponse = await userApi.uploadAvatar(selectedFile);
          latestAvatarUrl = avatarResponse.avatarUrl || null;
          setSelectedFile(null);
        } catch (uploadErr: any) {
          const uploadMsg = uploadErr.response?.data?.message || uploadErr.message || 'Lỗi khi tải ảnh đại diện';
          setError(`Lỗi ảnh đại diện: ${uploadMsg}`);
          setLoading(false);
          return;
        }
      }

      // 2. Update profile information
      const profileUpdate: UpdateProfileRequest = {
        fullName: formData.fullName.trim(),
        phone: formData.phone.trim() || undefined,
        dateOfBirth: formData.dateOfBirth || undefined,
        preferredCurrency: formData.preferredCurrency,
        timezone: formData.timezone,
        language: formData.language,
      };

      const response = await userApi.updateProfile(profileUpdate);
      
      // Update local stored user
      if (user) {
        const updatedUser: User = {
          ...user,
          fullName: response.fullName,
          username: response.username || '',
          phone: response.phone || '',
          dateOfBirth: response.dateOfBirth || undefined,
          preferredCurrency: response.preferredCurrency,
          timezone: response.timezone,
          language: response.language,
          avatarUrl: latestAvatarUrl,
        };
        setUser(updatedUser);
        localStorage.setItem('user', JSON.stringify(updatedUser));
      }
      
      setSuccess('Cập nhật thông tin hồ sơ thành công!');
    } catch (err: any) {
      console.error('Update profile error:', err);
      const errMsg = err.response?.data?.message || err.message || 'Cập nhật thông tin thất bại';
      setError(errMsg);
    } finally {
      setLoading(false);
    }
  };

  if (!user) return null;

  return (
    <div className="profile-screen-container">

      {success && (
        <div className="profile-alert-banner success" role="status">
          <span>✓</span>
          <span>{success}</span>
        </div>
      )}

      {error && (
        <div className="profile-alert-banner error" role="alert">
          <span>⚠️</span>
          <span>{error}</span>
        </div>
      )}

      <div className="profile-card-layout">
        {/* Hero Avatar Row */}
        <div className="profile-hero-card">
          <div className="avatar-wrapper-relative">
            <div className="avatar-image-inner">
              <img
                src={localAvatarPreview || avatarPreview || '/default-avatar.png'}
                alt={user.fullName || 'Avatar'}
                onError={(e) => {
                  (e.target as HTMLImageElement).src = '/default-avatar.png';
                }}
              />
            </div>
            <button
              type="button"
              className="avatar-badge-btn"
              onClick={handleAvatarClick}
              title="Đổi ảnh đại diện"
              aria-label="Đổi ảnh đại diện"
            >
              📷
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/gif,image/webp"
              onChange={handleAvatarChange}
              style={{ display: 'none' }}
            />
          </div>

          <div className="profile-hero-meta">
            <h2>{user.fullName || (isAdmin ? 'Quản trị viên Finora' : 'Người dùng Finora')}</h2>
            <div className="profile-tags-row">
              <span className="tag-verified">
                <FinanceIcon name="shield" size={13} />
                {isAdmin ? 'Quản trị viên Hệ thống' : 'Đã xác thực'}
              </span>
              {!isAdmin && (
                <span className="tag-tier">
                  ⭐ {user.subscriptionTier || 'Gói Tiêu Chuẩn'}
                </span>
              )}
              <span className="tag-user-id" style={{ fontSize: '12px' }}>
                ID: {user.id ? `${user.id.slice(0, 8)}...` : 'N/A'}
              </span>
            </div>

            <div className="avatar-action-links">
              <button type="button" className="btn-upload-text" onClick={handleAvatarClick}>
                Tải ảnh mới
              </button>
              {(localAvatarPreview || avatarPreview) && (
                <button type="button" className="btn-remove-avatar" onClick={handleRemoveAvatar}>
                  Xóa ảnh đại diện
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Profile Information Form */}
        <form onSubmit={handleSubmit} className="profile-form-body">
          <div className="form-grid-2col">
            <div className="profile-input-group">
              <label htmlFor="fullName">Họ và tên *</label>
              <input
                id="fullName"
                type="text"
                value={formData.fullName}
                onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                required
                placeholder="Nguyễn Văn A"
              />
            </div>

            <div className="profile-input-group">
              <label htmlFor="username">
                <span>Tên đăng nhập (Username)</span>
                <span className="field-lock-badge">Cố định</span>
              </label>
              <input
                id="username"
                type="text"
                value={formData.username}
                disabled
                title="Tên đăng nhập không thể thay đổi sau khi tạo"
              />
            </div>
          </div>

          <div className="form-grid-2col">
            <div className="profile-input-group">
              <label htmlFor="email">
                <span>Địa chỉ Email</span>
                <span className="field-lock-badge">Đã liên kết</span>
              </label>
              <input
                id="email"
                type="email"
                value={formData.email}
                disabled
              />
            </div>

            <div className="profile-input-group">
              <label htmlFor="phone">Số điện thoại liên lạc</label>
              <input
                id="phone"
                type="tel"
                value={formData.phone}
                onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                placeholder="0912 345 678"
              />
            </div>

            <div className="profile-input-group">
              <label>Ngày sinh</label>
              <BirthDatePicker
                value={formData.dateOfBirth}
                onChange={(val) => setFormData({ ...formData, dateOfBirth: val })}
                placeholder="dd/mm/yyyy"
              />
            </div>
          </div>

          <div className="profile-actions-bar">
            <button
              type="button"
              className="btn-reset-changes"
              onClick={() => {
                setFormData({
                  fullName: user?.fullName || '',
                  username: user?.username || '',
                  email: user?.email || '',
                  phone: user?.phone || '',
                  dateOfBirth: (user as any)?.dateOfBirth || '',
                  preferredCurrency: user?.preferredCurrency || 'VND',
                  timezone: user?.timezone || 'Asia/Ho_Chi_Minh',
                  language: user?.language || 'vi-VN',
                });
                setSelectedFile(null);
                setLocalAvatarPreview(null);
                setAvatarPreview(user?.avatarUrl ? userApi.getAvatarUrl(user.avatarUrl) : null);
                setError('');
                setSuccess('');
              }}
            >
              Đặt lại
            </button>
            <button
              type="submit"
              className="btn-save-profile"
              disabled={loading}
            >
              {loading ? (
                <>
                  <span className="spinner" />
                  <span>Đang cập nhật...</span>
                </>
              ) : (
                <>
                  <span>Lưu thay đổi hồ sơ</span>
                  <FinanceIcon name="arrow" size={16} />
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
