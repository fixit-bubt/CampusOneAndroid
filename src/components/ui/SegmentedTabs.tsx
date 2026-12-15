import { useRef, useEffect, useState, useMemo, useOptimistic, startTransition } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  Animated,
  StyleSheet,
  type ViewStyle,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useTheme } from '../../hooks/useTheme';
import { FontFamily, pillBg } from '../../theme';
import { AnimatedIcon, type IconFamily } from './AnimatedIcon';

export interface TabItem<T extends string = string> {
  id: T;
  label: string;
  icon?: keyof typeof Feather.glyphMap;
  iconConfig?: {
    family: IconFamily;
    name: string;
  };
  count?: number;
  showZeroCount?: boolean;
  color?: string;
  accentColor?: string;
}

interface SegmentedTabsProps<T extends string = string> {
  tabs: TabItem<T>[];
  activeTab: T;
  onTabChange: (tabId: T) => void;
  style?: ViewStyle;
  size?: 'sm' | 'md';
}

export function SegmentedTabs<T extends string = string>({
  tabs,
  activeTab: committedTab,
  onTabChange,
  style,
  size = 'md',
}: SegmentedTabsProps<T>) {
  // Highlight the tapped tab right away; the (possibly heavy) page re-render
  // runs as a low-priority transition so it can't block the tap or the slide.
  const [activeTab, setActiveTab] = useOptimistic<T, T>(committedTab, (_cur, next) => next);
  const { C, isDark } = useTheme();
  const [trackWidth, setTrackWidth] = useState(0);

  const isSm = size === 'sm';
  const trackHeight = isSm ? 42 : 58;
  const trackRadius = isSm ? 13 : 16;
  const trackPadding = isSm ? 3 : 4;
  const indicatorRadius = isSm ? 10 : 12;
  const iconSize = isSm ? 13.5 : 15.5;
  const fontSize = isSm ? 12 : 13.5;
  const badgeHeight = isSm ? 18 : 22;
  const badgeMinWidth = isSm ? 16 : 20;
  const badgePaddingHorizontal = isSm ? 5 : 6.5;
  const badgeFontSize = isSm ? 9.5 : 11;

  const foundIdx = tabs.findIndex((t) => t.id === activeTab);
  const activeIndex = foundIdx >= 0 ? foundIdx : -1;
  const animIndex = useRef(new Animated.Value(Math.max(0, activeIndex))).current;
  const prevIndexRef = useRef(activeIndex);

  const innerTrackWidth = Math.max(0, trackWidth - trackPadding * 2);
  const numTabs = Math.max(1, tabs.length);
  const tabWidth = innerTrackWidth > 0 ? innerTrackWidth / numTabs : 0;

  const handleTabPress = (idx: number, id: T) => {
    if (idx !== activeIndex) {
      prevIndexRef.current = idx;
      Animated.spring(animIndex, {
        toValue: idx,
        tension: 240,
        friction: 18,
        useNativeDriver: true,
      }).start();
    }
    startTransition(() => {
      setActiveTab(id);
      onTabChange(id);
    });
  };

  useEffect(() => {
    if (activeIndex >= 0 && prevIndexRef.current !== activeIndex) {
      prevIndexRef.current = activeIndex;
      Animated.spring(animIndex, {
        toValue: activeIndex,
        tension: 240,
        friction: 18,
        useNativeDriver: true,
      }).start();
    }
  }, [activeIndex, animIndex]);

  const translateX = useMemo(() => {
    const count = Math.max(1, tabs.length);
    if (tabWidth <= 0) {
      return animIndex.interpolate({
        inputRange: [0, 1],
        outputRange: [0, 1],
      });
    }
    const input = Array.from({ length: count }, (_, i) => i);
    const output = Array.from({ length: count }, (_, i) => i * tabWidth);
    return animIndex.interpolate({
      inputRange: input.length > 1 ? input : [0, 1],
      outputRange: output.length > 1 ? output : [0, tabWidth],
    });
  }, [animIndex, tabs.length, tabWidth]);

  return (
    <View
      style={[
        styles.track,
        {
          height: trackHeight,
          padding: trackPadding,
          borderRadius: trackRadius,
          backgroundColor: isDark ? 'rgba(255, 255, 255, 0.05)' : C.surface2,
          borderColor: isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(0, 0, 0, 0.05)',
        },
        style,
      ]}
      onLayout={(e) => setTrackWidth(e.nativeEvent.layout.width)}
    >
      {tabWidth > 0 && activeIndex >= 0 && (
        <Animated.View
          style={[
            styles.indicator,
            {
              top: trackPadding,
              left: trackPadding,
              bottom: trackPadding,
              width: tabWidth,
              borderRadius: indicatorRadius,
              transform: [{ translateX }],
              backgroundColor: isDark ? '#1e1e1e' : C.surface,
              borderColor: isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(0, 0, 0, 0.08)',
            },
          ]}
        />
      )}

      {tabs.map((tab, idx) => {
        const isActive = activeIndex === idx;
        const color = tab.color || tab.accentColor || C.brand;
        const badgeBg = pillBg(color, isDark);
        const hasCount = typeof tab.count === 'number' && (tab.count > 0 || tab.showZeroCount === true);

        return (
          <TouchableOpacity
            key={tab.id}
            style={[
              styles.tabBtn,
              {
                borderRadius: indicatorRadius,
                paddingHorizontal: 4,
                gap: 5.5,
              },
            ]}
            onPress={() => handleTabPress(idx, tab.id)}
            activeOpacity={0.75}
          >
            {tab.iconConfig ? (
              <AnimatedIcon
                family={tab.iconConfig.family}
                name={tab.iconConfig.name}
                size={iconSize}
                color={isActive ? color : C.textMuted}
              />
            ) : tab.icon ? (
              <AnimatedIcon
                family="feather"
                name={tab.icon}
                size={iconSize}
                color={isActive ? color : C.textMuted}
              />
            ) : null}
            <Text
              style={[
                styles.tabLabel,
                {
                  fontSize,
                  color: isActive ? C.text : C.textMuted,
                  // Constant font weight avoids Android text width re-measurement mid-slide.
                  fontFamily: FontFamily.jakartaSemiBold,
                },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              {tab.label}
            </Text>

            {hasCount && (
              <View
                style={[
                  styles.badge,
                  {
                    height: badgeHeight,
                    paddingHorizontal: badgePaddingHorizontal,
                    minWidth: badgeMinWidth,
                  },
                  isActive
                    ? {
                        backgroundColor: badgeBg,
                        borderColor: isDark ? `${color}45` : `${color}30`,
                      }
                    : {
                        backgroundColor: 'transparent',
                        borderColor: isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(0, 0, 0, 0.12)',
                      },
                ]}
              >
                <Text
                  style={[
                    styles.badgeText,
                    {
                      fontSize: badgeFontSize,
                      color: isActive ? color : C.textMuted,
                      fontFamily: FontFamily.jakartaSemiBold,
                    },
                  ]}
                  numberOfLines={1}
                >
                  {typeof tab.count === 'number' ? (tab.count > 99 ? 99 : tab.count) : tab.count}
                </Text>
              </View>
            )}
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    height: 58,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    position: 'relative',
    overflow: 'hidden',
  } as ViewStyle,

  indicator: {
    position: 'absolute',
    borderRadius: 12,
    borderWidth: 1,
    elevation: 2.5,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 3.5,
  } as ViewStyle,

  tabBtn: {
    flex: 1,
    minWidth: 0,
    height: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 0,
    borderRadius: 12,
    overflow: 'hidden',
    zIndex: 1,
  } as ViewStyle,

  tabLabel: {
    fontSize: 13.5,
    letterSpacing: -0.1,
    flexShrink: 1,
    textAlign: 'center',
  },

  badge: {
    height: 22,
    paddingHorizontal: 6.5,
    borderRadius: 999,
    borderWidth: 1,
    minWidth: 20,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  } as ViewStyle,

  badgeText: {
    fontSize: 11,
  },
});
