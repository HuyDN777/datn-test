import { usePolledResource } from '../../group/api/restPolling';
import React, { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Bell } from 'lucide-react-native';
import { authStorage } from '../../auth/api/authApi';
import { userProfileApi } from '../../profile/api/userProfileApi';
import { notificationApi } from '../../notifications/api';
import { useAppTheme } from '../../../context/ThemeContext';

type Props = {
  onNotifications?: () => void;
  onProfile?: () => void;
};

// Avatar mặc định sạch đẹp
const defaultAvatar = require('../../../assets/default-avatar.png');

function getGreetingByHour(hours: number): string {
  if (hours >= 5 && hours < 11) return 'Chào buổi sáng';
  if (hours >= 11 && hours < 14) return 'Chào buổi trưa';
  if (hours >= 14 && hours < 18) return 'Chào buổi chiều';
  return 'Chào buổi tối';
}

export function HomeHeader({ onNotifications, onProfile }: Props) {
  const { isDark, colors: themeColors } = useAppTheme();
  const [greeting, setGreeting] = useState(() => getGreetingByHour(new Date().getHours()));
  const [userProfile, setUserProfile] = useState(() => authStorage.getUser());
  const [unreadCount, setUnreadCount] = useState(0);

  const badgeUser = authStorage.getUser()?.id;
  useEffect(() => { setUnreadCount(0); }, [badgeUser]);
  usePolledResource(badgeUser ? `notification-badge:${badgeUser}` : undefined, 30000,
    notificationApi.getBadge, setUnreadCount);

  // Tự động gọi API lấy thông tin người dùng và avatar mới nhất
  useEffect(() => {
    let isMounted = true;
    userProfileApi.getProfile().then((fresh) => {
      if (isMounted && fresh) {
        setUserProfile((prev) => ({
          ...prev,
          id: fresh.id,
          email: fresh.email,
          fullName: fresh.fullName,
          avatarUrl: fresh.avatarUrl,
          phone: fresh.phone,
          subscriptionTier: fresh.subscriptionTier,
          emailVerified: true,
        }));
      }
    });

    const updateGreeting = () => {
      setGreeting(getGreetingByHour(new Date().getHours()));
    };
    const timer = setInterval(updateGreeting, 60000);

    return () => {
      isMounted = false;
      clearInterval(timer);
    };
  }, []);

  const displayName = userProfile?.fullName || authStorage.getUser()?.fullName || 'bạn';
  const fullAvatarUrl = userProfileApi.formatAvatarUrl(
    userProfile?.avatarUrl || authStorage.getUser()?.avatarUrl
  );

  return (
    <View style={styles.container}>
      {/* Cụm trái: Avatar thật của User + Lời chào + Tên người dùng */}
      <Pressable
        onPress={onProfile}
        style={({ pressed }) => [styles.userProfileRow, pressed && styles.pressed]}
        hitSlop={6}
        accessibilityLabel="Xem thông tin cá nhân"
      >
        <View
          style={[
            styles.avatarWrap,
            {
              backgroundColor: themeColors.surface,
              borderColor: isDark ? themeColors.cardBorder : '#FFFFFF',
            },
          ]}
        >
          {fullAvatarUrl ? (
            <Image source={{ uri: fullAvatarUrl }} style={styles.avatarImg} resizeMode="cover" />
          ) : (
            <Image source={defaultAvatar} style={styles.avatarImg} resizeMode="cover" />
          )}
        </View>

        <View style={styles.greetingCol}>
          <Text style={[styles.greetingText, { color: themeColors.textSecondary }]}>
            {greeting} 👋
          </Text>
          <Text style={[styles.userNameText, { color: themeColors.textPrimary }]} numberOfLines={1}>
            {displayName}
          </Text>
        </View>
      </Pressable>

      {/* Cụm phải: Nút Chuông thông báo nền trắng, icon xanh thương hiệu */}
      <View style={styles.rightActions}>
        <Pressable
          onPress={onNotifications}
          style={({ pressed }) => [
            styles.settingsBtnOuter,
            {
              backgroundColor: themeColors.surface,
              borderColor: themeColors.cardBorder,
            },
            pressed && styles.pressed,
          ]}
          hitSlop={8}
          accessibilityLabel="Thông báo"
        >
          <Bell size={20} color={themeColors.primary} strokeWidth={2.1} />
          {unreadCount > 0 && (
            <View style={[styles.unreadDot, { borderColor: themeColors.surface }]} />
          )}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
    paddingHorizontal: 2,
  },
  userProfileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 12,
    gap: 12,
  },
  avatarWrap: {
    width: 50,
    height: 50,
    borderRadius: 25,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    shadowColor: '#0F172A',
    shadowOpacity: 0.06,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  avatarImg: {
    width: 46,
    height: 46,
    borderRadius: 23,
  },
  greetingCol: {
    justifyContent: 'center',
    flexShrink: 1,
  },
  greetingText: {
    fontSize: 14,
    color: '#64748B',
    fontWeight: '400',
    marginBottom: 1,
  },
  userNameText: {
    fontSize: 20,
    fontWeight: '600',
    color: '#111827',
    letterSpacing: -0.3,
  },
  rightActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  settingsBtnOuter: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0F172A',
    shadowOpacity: 0.05,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
    position: 'relative',
  },
  unreadDot: {
    position: 'absolute',
    top: 7,
    right: 8,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#DC2626',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  pressed: {
    opacity: 0.86,
    transform: [{ scale: 0.96 }],
  },
});
