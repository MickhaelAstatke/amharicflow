import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  PixelRatio,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useColorScheme,
  useWindowDimensions,
  View,
} from 'react-native';

const fontScale = PixelRatio.getFontScale();
const scaleFont = (size) => Math.round(size * fontScale);

export const colors = {
  light: {
    background: '#f8fafc',
    surface: '#ffffff',
    surfaceMuted: '#f1f5f9',
    surfaceHighlight: '#fef9c3',
    border: '#e2e8f0',
    text: '#111827',
    textMuted: '#4b5563',
    textSubtle: '#6b7280',
    primary: '#1d4ed8',
    primarySoft: '#60a5fa',
    accent: '#0ea5e9',
    success: '#16a34a',
    warning: '#ca8a04',
    danger: '#b91c1c',
    cardShadow: 'rgba(15, 23, 42, 0.08)',
  },
  dark: {
    background: '#020617',
    surface: '#0f172a',
    surfaceMuted: '#1e293b',
    surfaceHighlight: '#0f172a',
    border: '#1e293b',
    text: '#f8fafc',
    textMuted: '#cbd5f5',
    textSubtle: '#94a3b8',
    primary: '#60a5fa',
    primarySoft: '#93c5fd',
    accent: '#38bdf8',
    success: '#4ade80',
    warning: '#facc15',
    danger: '#f87171',
    cardShadow: 'rgba(2, 6, 23, 0.4)',
  },
};

export const spacing = {
  none: 0,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
};

export const radii = {
  xs: 6,
  sm: 10,
  md: 14,
  lg: 18,
};

const typographyFactory = (palette) =>
  StyleSheet.create({
    display: { fontSize: scaleFont(30), fontWeight: '700', color: palette.text },
    headline: { fontSize: scaleFont(22), fontWeight: '700', color: palette.text },
    title: { fontSize: scaleFont(18), fontWeight: '600', color: palette.text },
    body: { fontSize: scaleFont(16), color: palette.text },
    bodyStrong: { fontSize: scaleFont(16), fontWeight: '600', color: palette.text },
    bodyMuted: { fontSize: scaleFont(15), color: palette.textMuted },
    caption: { fontSize: scaleFont(13), color: palette.textSubtle },
    helper: { fontSize: scaleFont(14), color: palette.textSubtle },
    tab: { fontSize: scaleFont(14), fontWeight: '600', color: palette.textSubtle },
    tabActive: { fontSize: scaleFont(14), fontWeight: '700', color: palette.primary },
    button: { fontSize: scaleFont(16), fontWeight: '600', color: palette.surface },
    buttonOutline: { fontSize: scaleFont(16), fontWeight: '600', color: palette.text },
  });

const layoutFactory = (palette) =>
  StyleSheet.create({
    safeArea: { flex: 1, backgroundColor: palette.background },
    screen: {
      flexGrow: 1,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.lg,
      backgroundColor: palette.background,
    },
    screenCompact: {
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.md,
    },
    row: { flexDirection: 'row', alignItems: 'center' },
    rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    section: { marginTop: spacing.xl },
  });

const componentFactory = (palette) =>
  StyleSheet.create({
    card: {
      backgroundColor: palette.surface,
      borderRadius: radii.lg,
      padding: spacing.lg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: palette.border,
      shadowColor: palette.cardShadow,
      shadowOpacity: palette === colors.dark ? 0.2 : 0.08,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 4 },
      elevation: 3,
    },
    cardMuted: {
      backgroundColor: palette.surfaceMuted,
    },
    highlightCard: {
      backgroundColor: palette.surfaceHighlight,
    },
    stat: {
      minWidth: 94,
      borderRadius: radii.md,
      paddingVertical: spacing.md,
      paddingHorizontal: spacing.lg,
      backgroundColor: palette.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: palette.border,
      alignItems: 'center',
    },
    tile: {
      minWidth: 72,
      paddingVertical: spacing.md,
      paddingHorizontal: spacing.lg,
      marginRight: spacing.md,
      marginBottom: spacing.md,
      borderRadius: radii.md,
      backgroundColor: palette.surfaceHighlight,
      alignItems: 'center',
      justifyContent: 'center',
    },
    tileDisabled: {
      opacity: 0.5,
    },
    buttonBase: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: spacing.md,
      paddingHorizontal: spacing.xl,
      borderRadius: radii.md,
    },
    buttonPrimary: {
      backgroundColor: palette.primary,
    },
    buttonOutline: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: palette.primary,
      backgroundColor: 'transparent',
    },
    tabContainer: {
      backgroundColor: palette.surface,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: palette.border,
    },
    tabScroll: {
      paddingHorizontal: spacing.sm,
      position: 'relative',
    },
    tabButton: {
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.md,
      borderRadius: radii.md,
      marginHorizontal: spacing.xs,
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
    },
    tabButtonActive: {
      backgroundColor: palette.surfaceMuted,
    },
    tabIndicator: {
      position: 'absolute',
      bottom: spacing.xs,
      height: 3,
      borderRadius: 999,
      backgroundColor: palette.primary,
    },
    chip: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: palette.border,
      borderRadius: radii.md,
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.md,
      backgroundColor: palette.surface,
    },
    chipActive: {
      backgroundColor: palette.primary,
      borderColor: palette.primary,
    },
    chipMutedText: {
      color: palette.textSubtle,
    },
    chipActiveText: {
      color: palette.surface,
    },
  });

const spacingStylesFactory = () =>
  StyleSheet.create({
    mtXs: { marginTop: spacing.xs },
    mtSm: { marginTop: spacing.sm },
    mtMd: { marginTop: spacing.md },
    mtLg: { marginTop: spacing.lg },
    mtXl: { marginTop: spacing.xl },
    mtXxl: { marginTop: spacing.xxl },
    mbSm: { marginBottom: spacing.sm },
    mbMd: { marginBottom: spacing.md },
    mbLg: { marginBottom: spacing.lg },
    mbXl: { marginBottom: spacing.xl },
    mrSm: { marginRight: spacing.sm },
    mlSm: { marginLeft: spacing.sm },
    phMd: { paddingHorizontal: spacing.md },
    phLg: { paddingHorizontal: spacing.lg },
    pvLg: { paddingVertical: spacing.lg },
  });

export const useDesignSystem = () => {
  const theme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const palette = colors[theme];
  const typography = useMemo(() => typographyFactory(palette), [palette]);
  const layout = useMemo(() => layoutFactory(palette), [palette]);
  const components = useMemo(() => componentFactory(palette), [palette]);
  const spacingStyles = useMemo(() => spacingStylesFactory(), []);
  return { palette, typography, layout, components, spacingStyles };
};

export const DSCard = React.forwardRef(({ tone = 'default', style, children, accessible = true, accessibilityLabel }, ref) => {
  const { components, palette } = useDesignSystem();
  const toneStyle = tone === 'muted' ? components.cardMuted : tone === 'highlight' ? components.highlightCard : null;
  return (
    <View
      ref={ref}
      style={[components.card, toneStyle, style]}
      accessible={accessible}
      accessibilityRole={accessible ? 'summary' : undefined}
      accessibilityLabel={accessibilityLabel}
    >
      {children}
    </View>
  );
});

DSCard.displayName = 'DSCard';

export const DSButton = React.forwardRef(
  ({ title, onPress, variant = 'primary', style, disabled, accessibilityLabel, children }, ref) => {
    const { components, typography } = useDesignSystem();
    const textStyle = variant === 'outline' ? typography.buttonOutline : typography.button;
    const variantStyle = variant === 'outline' ? components.buttonOutline : components.buttonPrimary;
    return (
      <TouchableOpacity
        ref={ref}
        style={[components.buttonBase, variantStyle, disabled && { opacity: 0.6 }, style]}
        onPress={disabled ? undefined : onPress}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel || title}
        accessibilityState={{ disabled: !!disabled }}
      >
        {children}
        <Text allowFontScaling style={textStyle}>
          {title}
        </Text>
      </TouchableOpacity>
    );
  }
);

DSButton.displayName = 'DSButton';

export const useResponsiveScreen = () => {
  const { width } = useWindowDimensions();
  return useMemo(() => ({
    isCompact: width < 600,
    columns: width < 480 ? 1 : width < 840 ? 2 : 3,
  }), [width]);
};

export const DSTabBar = ({ tabs, currentKey, onChange }) => {
  const { components, typography, palette } = useDesignSystem();
  const scrollRef = useRef(null);
  const { width } = useWindowDimensions();
  const [layouts, setLayouts] = useState({});
  const translateX = useRef(new Animated.Value(0)).current;
  const indicatorWidth = useRef(new Animated.Value(48)).current;

  useEffect(() => {
    const layout = layouts[currentKey];
    if (!layout) return;
    Animated.spring(translateX, {
      toValue: layout.x,
      stiffness: 180,
      damping: 20,
      mass: 0.6,
      useNativeDriver: false,
    }).start();
    Animated.spring(indicatorWidth, {
      toValue: layout.width,
      stiffness: 180,
      damping: 20,
      mass: 0.6,
      useNativeDriver: false,
    }).start();
    if (scrollRef.current && layout && width < 720) {
      scrollRef.current.scrollTo({ x: Math.max(layout.x - width / 2 + layout.width / 2, 0), animated: true });
    }
  }, [currentKey, indicatorWidth, layouts, translateX, width]);

  const handleLayout = (key) => (event) => {
    const { x, width } = event.nativeEvent.layout;
    setLayouts((prev) => (prev[key]?.x === x && prev[key]?.width === width ? prev : { ...prev, [key]: { x, width } }));
  };

  return (
    <View style={components.tabContainer} accessibilityRole="tablist">
      <ScrollView
        ref={scrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={[components.tabScroll, { paddingBottom: spacing.sm }]}
      >
        {tabs.map((tab) => {
          const isActive = tab.key === currentKey;
          return (
            <TouchableOpacity
              key={tab.key}
              onLayout={handleLayout(tab.key)}
              onPress={() => onChange(tab.key)}
              style={[components.tabButton, isActive && components.tabButtonActive]}
              accessibilityRole="tab"
              accessibilityLabel={tab.accessibilityLabel || tab.label}
              accessibilityHint={tab.accessibilityHint}
              accessibilityState={{ selected: isActive }}
            >
              <Text allowFontScaling style={isActive ? typography.tabActive : typography.tab}>
                {tab.label}
              </Text>
              {tab.helper ? (
                <Text allowFontScaling style={[typography.caption, { marginTop: spacing.xs, textAlign: 'center' }]}> 
                  {tab.helper}
                </Text>
              ) : null}
            </TouchableOpacity>
          );
        })}
        <Animated.View
          pointerEvents="none"
          style={[
            components.tabIndicator,
            {
              width: indicatorWidth,
              transform: [{ translateX }],
              left: spacing.sm,
            },
          ]}
        />
      </ScrollView>
    </View>
  );
};

export const StatBlock = ({ label, value, accessibilityLabel }) => {
  const { components, typography, palette } = useDesignSystem();
  return (
    <View
      style={components.stat}
      accessible
      accessibilityRole="summary"
      accessibilityLabel={accessibilityLabel || `${label} ${value}`}
    >
      <Text allowFontScaling style={typography.caption}>
        {label}
      </Text>
      <Text allowFontScaling style={[typography.headline, { color: palette.primary, marginTop: spacing.xs }]}>
        {value}
      </Text>
    </View>
  );
};

export const TileButton = ({ label, children, onPress, disabled, accessibilityLabel }) => {
  const { components, typography } = useDesignSystem();
  const content = children ?? label;
  const voiceLabel =
    accessibilityLabel || (typeof content === 'string' ? content : typeof label === 'string' ? label : undefined);
  return (
    <TouchableOpacity
      onPress={disabled ? undefined : onPress}
      style={[components.tile, disabled && components.tileDisabled]}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      accessibilityLabel={voiceLabel}
      disabled={disabled}
    >
      <Text allowFontScaling style={typography.title}>
        {content}
      </Text>
    </TouchableOpacity>
  );
};

export const Chip = ({ active, children }) => {
  const { components, typography } = useDesignSystem();
  return (
    <View style={[components.chip, active && components.chipActive]}>
      <Text allowFontScaling style={active ? components.chipActiveText : components.chipMutedText}>
        {children}
      </Text>
    </View>
  );
};

