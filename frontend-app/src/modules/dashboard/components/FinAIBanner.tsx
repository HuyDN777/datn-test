import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { themeTokens } from '../themeTokens';
import { useAppTheme } from '../../../context/ThemeContext';

type Props = {
  onPress: () => void;
};

// Mascot FinAI 3D gốc chất lượng cao
const mascotImage = require('../../../assets/icons/icon_finai_assistant.png');

export function FinAIBanner({ onPress }: Props) {
  const { isDark, colors: themeColors } = useAppTheme();

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.bannerCard,
        {
          backgroundColor: themeColors.bannerAiBg,
          borderColor: isDark ? themeColors.bannerAiBorder : '#C2EBD6',
        },
        pressed && styles.pressed,
      ]}
      accessibilityLabel="Trợ lý FinAI"
    >
      {/* Robot mascot 3D to tràn nhẹ viền card như ảnh thiết kế gốc */}
      <View style={styles.mascotContainer}>
        <Image source={mascotImage} style={styles.mascotImage} resizeMode="contain" />
      </View>

      {/* Nội dung thông điệp */}
      <View style={styles.contentWrap}>
        <View style={styles.titleRow}>
          <Text
            style={[
              styles.headingTitle,
              { color: isDark ? '#6EE7B7' : '#065F46' },
            ]}
          >
            Trợ lý FinAI
          </Text>
        </View>
        <Text
          style={[
            styles.descriptionText,
            { color: themeColors.textSecondary },
          ]}
          numberOfLines={2}
        >
          Phân tích chi tiêu, gợi ý tiết kiệm và hỗ trợ quản lý tài chính thông minh.
        </Text>
      </View>

      {/* Nút tròn mũi tên xanh thương hiệu */}
      <View style={[styles.arrowCircle, { backgroundColor: themeColors.primary }]}>
        <ChevronRight size={18} color="#FFFFFF" strokeWidth={2.2} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bannerCard: {
    marginHorizontal: themeTokens.spacing.lg,
    marginTop: themeTokens.spacing.lg,
    backgroundColor: '#E5F5EE',
    borderRadius: 22,
    height: 104,
    paddingTop: 12,
    paddingBottom: 12,
    paddingLeft: 10,
    paddingRight: 16,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#CDE9DA',
    shadowColor: '#0F172A',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  mascotContainer: {
    width: 86,
    height: 80,
    marginLeft: -2,
    marginRight: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  mascotImage: {
    width: 98,
    height: 92,
  },
  contentWrap: {
    flex: 1,
    justifyContent: 'center',
    paddingRight: 8,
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
    lineHeight: 17,
    fontWeight: '400',
  },
  arrowCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#059669',
    justifyContent: 'center',
    alignItems: 'center',
  },
  pressed: {
    opacity: 0.88,
    transform: [{ scale: 0.98 }],
  },
});
