import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Path } from 'react-native-svg';
import { ChevronRight } from 'lucide-react-native';
import { themeTokens } from '../themeTokens';
import { useAppTheme } from '../../../context/ThemeContext';

type Props = {
  onPress: () => void;
  predictedBalance?: number;
};

// Mascot 3D robot AI kèm bảng số liệu dự báo sắc nét không nền
const forecastRobotImage = require('../../../assets/icons/ai_balance_forecast_full_mascot.png');

export function BalanceForecastBanner({ onPress }: Props) {
  const { isDark, colors: themeColors } = useAppTheme();

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.bannerCard,
        {
          borderColor: isDark ? themeColors.cardBorder : '#CDE9DA',
        },
        pressed && styles.pressed,
      ]}
      accessibilityLabel="AI Dự đoán số dư"
    >
      <LinearGradient
        colors={
          isDark
            ? ['#12241D', '#162C23']
            : ['#ECFDF5', '#E5F5EE']
        }
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />

      {/* Sóng mint nhẹ đồng bộ với FinAIBanner */}
      <Svg
        viewBox="0 0 360 110"
        preserveAspectRatio="none"
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      >
        <Path
          d="M210,110 C255,62 305,36 360,24 L360,110 Z"
          fill={isDark ? 'rgba(52, 211, 153, 0.08)' : '#D1FAE5'}
          opacity={isDark ? 1 : 0.65}
        />
      </Svg>

      {/* Khung nội dung đặt trên nền */}
      <View style={styles.contentContainer}>
        {/* 1. Bên trái: Robot 3D AI kèm bảng số liệu */}
        <View style={styles.mascotContainer}>
          <Image
            source={forecastRobotImage}
            style={styles.mascotImage}
            resizeMode="contain"
          />
        </View>

        {/* 2. Ở giữa: Nội dung căn thẳng hàng */}
        <View style={styles.contentWrap}>
          <View style={styles.titleRow}>
            <Text
              style={[
                styles.headingTitle,
                { color: isDark ? '#6EE7B7' : '#065F46' },
              ]}
            >
              AI Dự đoán số dư
            </Text>
          </View>
          <Text
            style={[
              styles.descriptionText,
              { color: isDark ? '#A7F3D0' : themeColors.textSecondary },
            ]}
            numberOfLines={2}
          >
            Dự báo số dư cuối kỳ dựa trên thu chi và thói quen của bạn.
          </Text>
        </View>

        {/* 3. Bên phải: Nút tròn mũi tên đồng bộ với FinAIBanner */}
        <View
          style={[
            styles.arrowCircle,
            { backgroundColor: isDark ? '#10B981' : '#059669' },
          ]}
        >
          <ChevronRight
            size={18}
            color="#FFFFFF"
            strokeWidth={2.4}
          />
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bannerCard: {
    marginHorizontal: themeTokens.spacing.lg,
    marginTop: 12,
    borderRadius: 22,
    minHeight: 100,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
    position: 'relative',
    borderWidth: 1,
    shadowColor: '#0F172A',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  contentContainer: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingLeft: 10,
    paddingRight: 16,
    zIndex: 2,
  },
  mascotContainer: {
    width: 112,
    height: 76,
    marginLeft: -2,
    marginRight: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  mascotImage: {
    width: 112,
    height: 74,
  },
  contentWrap: {
    flex: 1,
    justifyContent: 'center',
    paddingRight: 10,
  },
  titleRow: {
    marginBottom: 4,
  },
  headingTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#065F46',
    letterSpacing: -0.2,
  },
  descriptionText: {
    fontSize: 12.5,
    color: '#64748B',
    lineHeight: 17.5,
    fontWeight: '400',
  },
  arrowCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#059669',
    justifyContent: 'center',
    alignItems: 'center',
  },
  pressed: {
    opacity: 0.9,
    transform: [{ scale: 0.985 }],
  },
});
