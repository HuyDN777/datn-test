import React from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { ChevronRight, Target, Wallet } from 'lucide-react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Path } from 'react-native-svg';
import { themeTokens } from '../themeTokens';
import { formatCurrency } from '../api/mockData';
import { useAppTheme } from '../../../context/ThemeContext';

type Props = {
  currentMonth: number;
  daysRemaining: number;
  budgetSpent: number;
  budgetTotal: number;
  budgetPercent: number;
  onPress?: () => void;
};

const BANNER_HEIGHT = 112;

export function BudgetCard({
  currentMonth,
  daysRemaining,
  budgetSpent,
  budgetTotal,
  budgetPercent,
  onPress,
}: Props) {
  const { isDark, colors: themeColors } = useAppTheme();
  const { width: screenWidth } = useWindowDimensions();
  const cardWidth = Math.max(280, screenWidth - themeTokens.spacing.lg * 2);
  const clampedPercent = Math.min(100, Math.max(0, budgetPercent));
  const isOver = budgetPercent > 100;
  const isWarn = budgetPercent >= 80 && budgetPercent <= 100;

  const percentColor = isOver
    ? themeColors.expense
    : isWarn
      ? (isDark ? '#FBBF24' : '#B45309')
      : (isDark ? '#34D399' : '#065F46');

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        {
          width: cardWidth,
          minHeight: BANNER_HEIGHT,
          backgroundColor: themeColors.surface,
          borderColor: themeColors.cardBorder,
        },
        pressed && { opacity: 0.94, transform: [{ scale: 0.99 }] },
      ]}
    >
      {/* Nền trắng pha xanh mint rất nhẹ + họa tiết sóng nhẹ góc dưới phải */}
      <LinearGradient
        colors={isDark ? ['#121F1A', '#162B23'] : ['#FFFFFF', '#F0FAF5']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFillObject}
      />
      <View style={styles.waveDecoWrap} pointerEvents="none">
        <Svg width={200} height={BANNER_HEIGHT} viewBox="0 0 200 112" fill="none">
          <Path
            d="M 70,112 C 110,68 158,42 200,56 L 200,112 Z"
            fill={isDark ? '#10B981' : '#A7F3D0'}
            fillOpacity={isDark ? 0.12 : 0.3}
          />
        </Svg>
      </View>

      {/* Nội dung chữ & thanh tiến độ */}
      <View style={styles.contentWrap}>
        {/* 1. Hàng tiêu đề ngân sách */}
        <View style={styles.headerRow}>
          <View style={styles.titleWithIcon}>
            <View
              style={[
                styles.walletIconBadge,
                { backgroundColor: themeColors.primary },
              ]}
            >
              <Wallet size={15} color="#FFFFFF" strokeWidth={2.2} />
            </View>
            <Text style={[styles.budgetTitle, { color: themeColors.textPrimary }]}>
              Ngân sách tháng {currentMonth}
            </Text>
          </View>

          <View style={styles.daysRightRow}>
            <Text style={[styles.daysLeftText, { color: themeColors.textSecondary }]}>
              Còn {daysRemaining} ngày
            </Text>
            <ChevronRight size={15} color={themeColors.textSecondary} strokeWidth={2.2} />
          </View>
        </View>

        {/* 2. Thanh tiến độ */}
        <View style={styles.progressRow}>
          <View
            style={[
              styles.track,
              {
                backgroundColor: isDark ? 'rgba(255, 255, 255, 0.14)' : '#E5F5EE',
              },
            ]}
          >
            {clampedPercent > 0 && (
              <LinearGradient
                colors={
                  isOver
                    ? ['#F87171', '#DC2626']
                    : isWarn
                      ? ['#FBBF24', '#D97706']
                      : ['#059669', '#34D399']
                }
                start={{ x: 0, y: 0.5 }}
                end={{ x: 1, y: 0.5 }}
                style={[
                  styles.fill,
                  {
                    width: `${Math.max(4, clampedPercent)}%`,
                  },
                ]}
              />
            )}
          </View>

          <View
            style={[
              styles.percentPill,
              {
                backgroundColor: isDark ? '#182923' : '#FFFFFF',
                borderColor: isOver
                  ? (isDark ? 'rgba(248,113,113,0.35)' : '#FECACA')
                  : isWarn
                    ? (isDark ? 'rgba(251,191,36,0.35)' : '#FDE68A')
                    : themeColors.cardBorder,
              },
            ]}
          >
            <Text style={[styles.percentText, { color: percentColor }]}>
              {budgetPercent}%
            </Text>
          </View>
        </View>

        {/* 3. Dòng chi tiết ngân sách đã chi / tổng ngân sách */}
        <View
          style={[
            styles.spentPillBadge,
            {
              backgroundColor: isDark ? 'rgba(52, 211, 153, 0.12)' : '#E5F5EE',
            },
          ]}
        >
          <Target size={14} color={themeColors.primary} strokeWidth={2.2} />
          <Text style={[styles.detailText, { color: themeColors.textSecondary }]} numberOfLines={1}>
            Đã chi:{' '}
            <Text style={[styles.detailTextBold, { color: themeColors.textPrimary }]}>
              {formatCurrency(budgetSpent)}
            </Text>
            {' / '}
            <Text style={[styles.detailTextBold, { color: themeColors.textPrimary }]}>
              {formatCurrency(budgetTotal)}
            </Text>
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    alignSelf: 'center',
    marginTop: 12,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    position: 'relative',
    overflow: 'hidden',
    shadowColor: '#0F172A',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  waveDecoWrap: {
    position: 'absolute',
    right: 0,
    bottom: 0,
  },
  contentWrap: {
    flex: 1,
    paddingHorizontal: 16,
    paddingVertical: 12,
    justifyContent: 'space-between',
    zIndex: 2,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  titleWithIcon: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  walletIconBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#059669',
    alignItems: 'center',
    justifyContent: 'center',
  },
  budgetTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#111827',
    letterSpacing: -0.2,
  },
  daysRightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  daysLeftText: {
    fontSize: 13,
    fontWeight: '500',
    color: '#64748B',
  },
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  track: {
    flex: 1,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#E5F5EE',
    overflow: 'hidden',
    justifyContent: 'center',
  },
  fill: {
    height: '100%',
    borderRadius: 4,
  },
  percentPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  percentText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#065F46',
    fontVariant: ['tabular-nums'],
  },
  spentPillBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#E5F5EE',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    alignSelf: 'flex-start',
  },
  detailText: {
    fontSize: 12.5,
    color: '#64748B',
    fontWeight: '400',
  },
  detailTextBold: {
    fontWeight: '600',
    color: '#111827',
    fontVariant: ['tabular-nums'],
  },
});
