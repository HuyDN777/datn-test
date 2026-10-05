import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Eye, EyeOff, ArrowDown, ArrowUp, Layers } from 'lucide-react-native';
import Svg, { Path } from 'react-native-svg';
import { formatCurrency } from '../api/mockData';
import { useAppTheme } from '../../../context/ThemeContext';

type Props = {
  totalBalance: number;
  monthlyIncome: number;
  monthlyExpense: number;
  growthRate: number | null;
  showBalance: boolean;
  onToggleBalance: () => void;
  customTitle?: string;
  isChildAccount?: boolean;
};

// Sử dụng icon Ví tiền 3D + Đồng xu chữ đ + Biểu đồ cột xanh mới do người dùng cung cấp
const walletChart3DIcon = require('../../../assets/icons/hero_asset_wallet_chart_3d.png');
const kidHeroWalletMascot3DIcon = require('../../../assets/icons/kid_hero_wallet_mascot_3d.png');

export function AssetSummaryCard({
  totalBalance,
  monthlyIncome,
  monthlyExpense,
  growthRate,
  showBalance,
  onToggleBalance,
  customTitle,
  isChildAccount = false,
}: Props) {
  const { isDark, colors: themeColors } = useAppTheme();
  const isPositiveGrowth = growthRate === null || growthRate >= 0;

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: themeColors.surface,
          borderColor: themeColors.cardBorder,
        },
      ]}
    >
      {/* Vầng xanh mint rất nhẹ ở góc phải trên (phía sau Ví 3D) */}
      <View style={styles.cardTopRightMintAura} pointerEvents="none">
        <Svg width={170} height={135} viewBox="0 0 180 145" fill="none">
          <Path
            d="M 55,0 L 180,0 L 180,130 C 142,135 102,120 74,88 C 48,60 40,26 55,0 Z"
            fill={isDark ? '#143828' : '#E5F5EE'}
            fillOpacity={isDark ? 0.35 : 0.7}
          />
        </Svg>
      </View>

      {/* Phần trên: Cột trái (Tiêu đề + Tổng tài sản + Huy hiệu tăng trưởng) & Cột phải (Ví 3D) */}
      <View style={styles.topSection}>
        <View style={styles.leftContent}>
          <View style={styles.titleRow}>
            <Layers size={19} color={themeColors.primaryDark} strokeWidth={2.2} />
            <Text style={[styles.titleLabel, { color: themeColors.textPrimary }]}>
              {customTitle || 'Tổng tài sản'}
            </Text>
            <Pressable
              onPress={onToggleBalance}
              hitSlop={12}
              style={styles.eyeBtn}
              accessibilityLabel="Ẩn hiện số dư"
            >
              {showBalance ? (
                <Eye size={18} color={themeColors.textPrimary} strokeWidth={2} />
              ) : (
                <EyeOff size={18} color={themeColors.textSecondary} strokeWidth={2} />
              )}
            </Pressable>
          </View>

          <Text
            style={[
              styles.balanceValueText,
              { color: isDark ? '#34D399' : '#065F46' },
            ]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.72}
          >
            {showBalance ? formatCurrency(totalBalance) : '••••••••••••'}
          </Text>

          <View
            style={[
              styles.growthCompositePill,
              { backgroundColor: isDark ? 'rgba(52, 211, 153, 0.12)' : '#E5F5EE' },
            ]}
          >
            <View
              style={[
                styles.growthHighlightBadge,
                {
                  backgroundColor: isPositiveGrowth
                    ? (isDark ? '#10B981' : '#059669')
                    : '#DC2626',
                },
              ]}
            >
              <Text style={styles.growthHighlightText}>
                {growthRate !== null
                  ? growthRate >= 0
                    ? `↑ +${growthRate}%`
                    : `↓ ${growthRate}%`
                  : '0%'}
              </Text>
            </View>
            <Text style={[styles.growthSubNote, { color: themeColors.textSecondary }]}>
              so với tháng trước
            </Text>
          </View>
        </View>

        <Image
          source={isChildAccount ? kidHeroWalletMascot3DIcon : walletChart3DIcon}
          style={isChildAccount ? styles.kidHeroWalletImageRight : styles.walletImageRight}
          resizeMode="contain"
        />
      </View>

      {/* Đường kẻ mảnh phân cách */}
      <View
        style={[
          styles.horizontalDivider,
          { backgroundColor: themeColors.divider },
        ]}
      />

      {/* Phần dưới: Thu nhập và Chi tiêu chia thành 2 cột rõ ràng kèm vạch ngăn giữa */}
      <View style={styles.cashFlowRow}>
        {/* Cột 1: Thu nhập */}
        <View style={styles.metricColumn}>
          <View
            style={[
              styles.incomeIconBox,
              isDark && { backgroundColor: 'rgba(52, 211, 153, 0.16)' },
            ]}
          >
            <ArrowDown size={18} color={themeColors.income} strokeWidth={2.3} />
          </View>
          <View style={styles.metricTextWrap}>
            <Text style={[styles.metricLabel, { color: themeColors.textSecondary }]}>
              Thu nhập
            </Text>
            <Text
              style={[styles.incomeValue, { color: themeColors.income }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
            >
              {showBalance ? `+${formatCurrency(monthlyIncome)}` : '••••••'}
            </Text>
          </View>
        </View>

        {/* Vạch chia dọc giữa 2 cột */}
        <View style={[styles.verticalDivider, { backgroundColor: themeColors.divider }]} />

        {/* Cột 2: Chi tiêu */}
        <View style={styles.metricColumn}>
          <View
            style={[
              styles.expenseIconBox,
              isDark && { backgroundColor: 'rgba(239, 68, 68, 0.16)' },
            ]}
          >
            <ArrowUp size={18} color={themeColors.expense} strokeWidth={2.3} />
          </View>
          <View style={styles.metricTextWrap}>
            <Text style={[styles.metricLabel, { color: themeColors.textSecondary }]}>
              Chi tiêu
            </Text>
            <Text
              style={[styles.expenseValue, { color: themeColors.expense }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
            >
              {showBalance ? `-${formatCurrency(Math.abs(monthlyExpense))}` : '••••••'}
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 16,
    marginTop: 2,
    position: 'relative',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOpacity: 0.04,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },
  cardTopRightMintAura: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 170,
    height: 135,
  },
  topSection: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    position: 'relative',
    minHeight: 104,
  },
  leftContent: {
    flex: 1,
    paddingRight: 112,
    zIndex: 2,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginBottom: 4,
  },
  titleLabel: {
    fontSize: 15,
    color: '#111827',
    fontWeight: '600',
    letterSpacing: -0.1,
  },
  eyeBtn: {
    padding: 2,
    justifyContent: 'center',
    alignItems: 'center',
  },
  balanceValueText: {
    fontSize: 31,
    fontWeight: '700',
    color: '#065F46',
    letterSpacing: -0.6,
    marginVertical: 4,
    fontVariant: ['tabular-nums'],
  },
  growthCompositePill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: '#E5F5EE',
    borderRadius: 999,
    paddingRight: 11,
    marginTop: 4,
    gap: 7,
  },
  growthHighlightBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  growthHighlightText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  growthSubNote: {
    fontSize: 12,
    fontWeight: '400',
    color: '#64748B',
  },
  walletImageRight: {
    position: 'absolute',
    right: -6,
    top: -6,
    width: 124,
    height: 114,
    zIndex: 3,
  },
  kidHeroWalletImageRight: {
    position: 'absolute',
    right: -4,
    top: -6,
    width: 120,
    height: 110,
    zIndex: 3,
  },
  horizontalDivider: {
    height: 1,
    backgroundColor: '#E2E8F0',
    marginTop: 14,
    marginBottom: 12,
  },
  cashFlowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  metricColumn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  verticalDivider: {
    width: 1,
    height: 36,
    backgroundColor: '#E2E8F0',
    marginHorizontal: 10,
  },
  incomeIconBox: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: '#E5F5EE',
    justifyContent: 'center',
    alignItems: 'center',
  },
  expenseIconBox: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: '#FEE2E2',
    justifyContent: 'center',
    alignItems: 'center',
  },
  metricTextWrap: {
    flex: 1,
    justifyContent: 'center',
  },
  metricLabel: {
    fontSize: 13,
    color: '#64748B',
    fontWeight: '500',
    marginBottom: 2,
  },
  incomeValue: {
    fontSize: 16,
    fontWeight: '600',
    color: '#047857',
    letterSpacing: -0.2,
    fontVariant: ['tabular-nums'],
  },
  expenseValue: {
    fontSize: 16,
    fontWeight: '600',
    color: '#DC2626',
    letterSpacing: -0.2,
    fontVariant: ['tabular-nums'],
  },
});
