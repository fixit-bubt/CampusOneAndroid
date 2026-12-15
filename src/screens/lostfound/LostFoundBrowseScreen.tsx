import { useState, useCallback, useRef, useMemo, memo } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, FlatList, ScrollView, StyleSheet, Image,
  RefreshControl, Keyboard, Modal, ActivityIndicator, type ViewStyle, type TextStyle,
} from 'react-native';

import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SafeAreaView } from '../../components/layout/SafeAreaView';
import { Feather } from '@expo/vector-icons';
import { useTheme } from '../../hooks/useTheme';
import { SubBar } from '../../components/layout/TopBar';
import { Icon } from '../../components/ui/Icon';
import { SkeletonList, LoadError } from '../../components/ui/LoadState';
import { OfflineBanner } from '../../components/ui/OfflineBanner';
import { SegmentedTabs, type TabItem } from '../../components/ui/SegmentedTabs';
import { FontFamily, Layout, SectorColors } from '../../theme';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../store/authStore';
import { getCache, getCacheSync, setCache, CacheKeys, withTimeout } from '../../services/cacheService';
import { formatRelativeTime } from '../../utils/format';
import type { LostFoundItem } from '../../types/database';
import { useT } from '../../i18n';
import { useFocusRefresh } from '../../hooks/useFocusRefresh';

const LF_PAGE_SIZE = 25;

type TabFilter = 'all' | 'Lost' | 'Found' | 'mine';
type StatusFilter = 'Open' | 'Resolved' | 'All';
type CategoryFilter = 'All' | 'Personal' | 'Electronics' | 'Documents' | 'Other';

const LF_COLOR = SectorColors.lostfound;
const LF_BG = `${SectorColors.lostfound}18`;

const CAT_ICON: Record<string, string> = {
  Personal: 'user',
  Electronics: 'smartphone',
  Documents: 'layers',
  Other: 'inbox',
};

const CATEGORIES: { id: CategoryFilter; icon: string }[] = [
  { id: 'All', icon: 'grid' },
  { id: 'Personal', icon: 'user' },
  { id: 'Electronics', icon: 'smartphone' },
  { id: 'Documents', icon: 'layers' },
  { id: 'Other', icon: 'inbox' },
];

const LFCard = memo(function LFCard({
  item,
  C,
  isDark,
  resolvedLabel = 'Resolved',
  onPress,
}: {
  item: LostFoundItem;
  C: any;
  isDark: boolean;
  resolvedLabel?: string;
  onPress: (id: string) => void;
}) {
  const isLost = item.type === 'Lost';
  const isResolved = item.status === 'Resolved';

  return (
    <TouchableOpacity
      onPress={() => onPress(item.id)}
      style={[styles.card, { backgroundColor: C.surface, borderColor: C.border }]}
      activeOpacity={0.75}
    >
      <View style={[styles.thumb, !item.photo_url && { backgroundColor: 'transparent' }]}>
        {item.photo_url ? (
          <Image resizeMethod="resize" source={{ uri: item.photo_url }} style={styles.thumbImg} resizeMode="cover" />
        ) : (
          <Icon name={CAT_ICON[item.category] ?? 'inbox'} size={32} color={C.text} />
        )}
      </View>
      <View style={styles.cardBody}>
        <Text style={[styles.cardTitle, { color: C.text, fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
          {item.title}
        </Text>
        <View style={styles.cardLoc}>
          <Icon name="pin" size={12} color={C.textMuted} />
          <Text style={[styles.cardLocTxt, { color: C.textMuted, fontFamily: FontFamily.jakartaRegular }]} numberOfLines={1}>
            {item.location}
          </Text>
          <Text style={[styles.cardDot, { color: C.textMuted }]}>·</Text>
          <Text style={[styles.cardTimeTxt, { color: C.textMuted, fontFamily: FontFamily.jakartaRegular }]}>
            {formatRelativeTime(item.created_at)}
          </Text>
        </View>
        <View style={styles.cardMeta}>
          <View style={[styles.typeBadge, isLost ? { backgroundColor: C.dangerBg } : { backgroundColor: C.successBg }]}>
            <View style={[styles.typeDot, { backgroundColor: isLost ? C.danger : C.success }]} />
            <Text style={[styles.typeText, { color: isLost ? C.danger : C.success, fontFamily: FontFamily.jakartaBold }]}>
              {item.type}
            </Text>
          </View>
          <View style={[styles.catBadge, { backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : C.surface2 }]}>
            <Text style={[styles.catBadgeTxt, { color: C.text2, fontFamily: FontFamily.jakartaBold }]}>
              {item.category}
            </Text>
          </View>
          {isResolved && (
            <View style={[styles.resolvedBadge, { backgroundColor: isDark ? 'rgba(18, 145, 94, 0.2)' : C.successBg }]}>
              <Feather name="check" size={11} color={C.success} />
              <Text style={[styles.resolvedBadgeTxt, { color: C.success, fontFamily: FontFamily.jakartaBold }]}>
                {resolvedLabel}
              </Text>
            </View>
          )}
        </View>
      </View>
      <Icon name="chevR" size={18} color={C.textMuted} />
    </TouchableOpacity>
  );
});

export function LostFoundBrowseScreen({ navigation }: any) {
  const { C, isDark } = useTheme();
  const { user, profile } = useAuth();
  const insets = useSafeAreaInsets();
  const isStudent = profile?.role === 'student';
  const isAdmin = profile?.role === 'admin';
  const t = useT();

  const initialItems = useMemo(() => getCacheSync<LostFoundItem[]>(CacheKeys.LOST_FOUND), []);
  const [items, setItems] = useState<LostFoundItem[]>(() => initialItems ?? []);
  const [filter, setFilter] = useState<TabFilter>('Lost');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('All');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('Open');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterModalVisible, setFilterModalVisible] = useState(false);

  const [draftCategory, setDraftCategory] = useState<CategoryFilter>('All');
  const [draftStatus, setDraftStatus] = useState<StatusFilter>('Open');

  const [refreshing, setRefreshing] = useState(false);
  const [loadState, setLoadState] = useState<'loading' | 'error' | 'ready'>(() => (initialItems ? 'ready' : 'loading'));
  const [isOffline, setIsOffline] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const offsetRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const isOfflineRef = useRef(isOffline);
  isOfflineRef.current = isOffline;

  const searchInputRef = useRef<TextInput>(null);

  const load = useCallback(async () => {
    if (profile && !isStudent && !isAdmin) return;

    const cached = await getCache<LostFoundItem[]>(CacheKeys.LOST_FOUND);
    if (cached && cached.length > 0) {
      setItems(cached);
      setLoadState('ready');
    }

    try {
      const { data, error } = await withTimeout(
        supabase
          .from('lost_found_items')
          .select('*')
          .is('deleted_at', null)
          .order('created_at', { ascending: false })
          .range(0, LF_PAGE_SIZE),
        5000
      );
      if (error) {
        if (!cached || cached.length === 0) setLoadState('error');
        setIsOffline(true);
        return;
      }
      setIsOffline(false);
      if (data) {
        const more = data.length > LF_PAGE_SIZE;
        const page = (more ? data.slice(0, LF_PAGE_SIZE) : data) as LostFoundItem[];
        setItems(page);
        setHasMore(more);
        offsetRef.current = page.length;
        setCache(CacheKeys.LOST_FOUND, page);
      }
      setLoadState('ready');
    } catch {
      if (!cached || cached.length === 0) setLoadState('error');
      setIsOffline(true);
    }
  }, [isStudent, isAdmin, profile]);

  useFocusRefresh(load);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore || isOfflineRef.current) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const from = offsetRef.current;
      const { data, error } = await withTimeout(
        supabase
          .from('lost_found_items')
          .select('*')
          .is('deleted_at', null)
          .order('created_at', { ascending: false })
          .range(from, from + LF_PAGE_SIZE),
        5000
      );
      if (error || !data) return;
      const more = data.length > LF_PAGE_SIZE;
      const page = (more ? data.slice(0, LF_PAGE_SIZE) : data) as LostFoundItem[];
      offsetRef.current += page.length;
      setHasMore(more);
      setItems(prev => {
        const seen = new Set(prev.map(x => x.id));
        const extra = page.filter(x => !seen.has(x.id));
        return extra.length > 0 ? [...prev, ...extra] : prev;
      });
    } catch {
      // ignore transient pagination errors
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [hasMore]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const q = searchQuery.trim().toLowerCase();

  const matchesSearch = useCallback((i: LostFoundItem) => {
    if (!q) return true;
    return (
      (i.title || '').toLowerCase().includes(q) ||
      (i.location || '').toLowerCase().includes(q) ||
      (i.description || '').toLowerCase().includes(q) ||
      (i.category || '').toLowerCase().includes(q)
    );
  }, [q]);

  // Counts calculated for the segmented track (scoped by active status, category, and search)
  const counts = useMemo(() => {
    const base = items.filter(i => {
      if (statusFilter === 'Open' && i.status !== 'Open') return false;
      if (statusFilter === 'Resolved' && i.status !== 'Resolved') return false;
      if (categoryFilter !== 'All' && i.category !== categoryFilter) return false;
      return matchesSearch(i);
    });
    return {
      all: base.length,
      Lost: base.filter(i => i.type === 'Lost').length,
      Found: base.filter(i => i.type === 'Found').length,
      mine: base.filter(i => i.poster_id === user?.id).length,
    };
  }, [items, statusFilter, categoryFilter, matchesSearch, user?.id]);

  // Items scoped to the currently active tab + search query for modal filter counts
  const tabScopedItems = useMemo(() => {
    return items.filter(i => {
      if (filter === 'Lost' && i.type !== 'Lost') return false;
      if (filter === 'Found' && i.type !== 'Found') return false;
      if (filter === 'mine' && i.poster_id !== user?.id) return false;
      return matchesSearch(i);
    });
  }, [items, filter, user?.id, matchesSearch]);

  // Category counts for modal (scoped to active tab and draft status)
  const catCounts = useMemo(() => {
    const base = draftStatus === 'All' ? tabScopedItems : tabScopedItems.filter(i => i.status === draftStatus);
    const map: Record<string, number> = { All: base.length };
    base.forEach(i => {
      map[i.category] = (map[i.category] ?? 0) + 1;
    });
    return map;
  }, [tabScopedItems, draftStatus]);

  // Status counts for modal (scoped to active tab and draft category)
  const statusCounts = useMemo(() => {
    const base = draftCategory === 'All' ? tabScopedItems : tabScopedItems.filter(i => i.category === draftCategory);
    return {
      Open: base.filter(i => i.status === 'Open').length,
      Resolved: base.filter(i => i.status === 'Resolved').length,
      All: base.length,
    };
  }, [tabScopedItems, draftCategory]);

  const filteredList = useMemo(() => {
    return items
      .filter(i => {
        if (filter === 'Lost') return i.type === 'Lost';
        if (filter === 'Found') return i.type === 'Found';
        if (filter === 'mine') return i.poster_id === user?.id;
        return true;
      })
      .filter(i => {
        if (statusFilter === 'Open') return i.status === 'Open';
        if (statusFilter === 'Resolved') return i.status === 'Resolved';
        return true;
      })
      .filter(i => {
        if (categoryFilter === 'All') return true;
        return i.category === categoryFilter;
      })
      .filter(matchesSearch);
  }, [items, filter, statusFilter, categoryFilter, matchesSearch, user?.id]);

  // Count active non-default filters
  const appliedFiltersCount = useMemo(() => {
    let count = 0;
    if (categoryFilter !== 'All') count++;
    if (statusFilter !== 'Open') count++;
    return count;
  }, [categoryFilter, statusFilter]);

  const isFiltered = q.length > 0 || appliedFiltersCount > 0;

  function openFilterModal() {
    setDraftCategory(categoryFilter);
    setDraftStatus(statusFilter);
    setFilterModalVisible(true);
  }

  function applyFilters() {
    setCategoryFilter(draftCategory);
    setStatusFilter(draftStatus);
    setFilterModalVisible(false);
  }

  function resetDraftFilters() {
    setDraftCategory('All');
    setDraftStatus('Open');
  }

  function clearAllFilters() {
    setSearchQuery('');
    setCategoryFilter('All');
    setStatusFilter('Open');
  }

  const TABS: TabItem<TabFilter>[] = useMemo(() => [
    { id: 'Lost',  label: t.lf.lost,  icon: 'alert-circle', count: counts.Lost,  color: C.danger },
    { id: 'Found', label: t.lf.found, icon: 'check-circle', count: counts.Found, color: C.success },
    { id: 'mine',  label: t.lf.mine,  icon: 'user',         count: counts.mine,  color: LF_COLOR },
  ], [t.lf, counts.Lost, counts.Found, counts.mine, C.danger, C.success]);

  const STATUS_OPTIONS: {
    id: StatusFilter;
    label: string;
    hint: string;
    icon: string;
  }[] = [
    {
      id: 'Open',
      label: t.lf.statusOpenOnly,
      hint: t.lf.statusOpenHint,
      icon: 'clock',
    },
    {
      id: 'Resolved',
      label: t.lf.statusResolvedOnly,
      hint: t.lf.statusResolvedHint,
      icon: 'check-circle',
    },
    {
      id: 'All',
      label: t.lf.statusAllOnly,
      hint: t.lf.statusAllHint,
      icon: 'layers',
    },
  ];

  const handleOpenItem = useCallback((itemId: string) => {
    navigation.navigate('LostFoundDetail', { itemId });
  }, [navigation]);

  const showFeed = (isStudent || isAdmin) && !(loadState === 'loading' && items.length === 0) && !(loadState === 'error' && items.length === 0);

  const renderItem = useCallback(({ item }: { item: LostFoundItem }) => (
    <View style={styles.cardGap}>
      <LFCard
        item={item}
        C={C}
        isDark={isDark}
        resolvedLabel={t.lf.statusResolved}
        onPress={handleOpenItem}
      />
    </View>
  ), [C, isDark, t.lf.statusResolved, handleOpenItem]);

  const keyExtractor = useCallback((item: LostFoundItem) => item.id, []);

  const listHeader = useMemo(() => (
    <View>
      <OfflineBanner
        visible={isOffline}
        message="Showing cached lost & found items. Connect to the internet to post items or submit claims."
      />

      {isStudent && (
        <View style={{ paddingTop: 6, paddingBottom: 8 }}>
          <TouchableOpacity
            style={[styles.actBtn, { backgroundColor: SectorColors.lostfound }]}
            onPress={() => navigation.navigate('LostFoundPost')}
            activeOpacity={0.85}
          >
            <Feather name="plus-circle" size={18} color="#fff" />
            <Text style={[styles.actBtnTxt, { color: '#fff', fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
              {t.lf.reportHeroBtn}
            </Text>
          </TouchableOpacity>
        </View>
      )}

      <View style={{ marginBottom: 10 }}>
        <SegmentedTabs<TabFilter>
          tabs={TABS}
          activeTab={filter}
          onTabChange={setFilter}
        />
      </View>

      <View style={styles.searchFilterRow}>
        <View style={[styles.searchBar, { backgroundColor: C.surface, borderColor: C.border }]}>
          <TouchableOpacity
            onPress={() => searchInputRef.current?.focus()}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 8 }}
          >
            <Feather name="search" size={24} color={C.textMuted} />
          </TouchableOpacity>
          <TextInput
            ref={searchInputRef}
            style={[styles.searchInput, { color: C.text, fontFamily: FontFamily.jakartaMedium }]}
            placeholder={t.lf.searchPlaceholder}
            placeholderTextColor={C.textMuted}
            value={searchQuery}
            onChangeText={setSearchQuery}
            returnKeyType="search"
            onSubmitEditing={() => Keyboard.dismiss()}
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity
              onPress={() => setSearchQuery('')}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            >
              <Feather name="x" size={14} color={C.textMuted} />
            </TouchableOpacity>
          )}
        </View>

        <TouchableOpacity
          style={[
            styles.filterBtn,
            appliedFiltersCount > 0
              ? { backgroundColor: `${SectorColors.lostfound}18`, borderColor: SectorColors.lostfound }
              : { backgroundColor: C.surface, borderColor: C.border },
          ]}
          onPress={openFilterModal}
          activeOpacity={0.75}
        >
          <Feather
            name="sliders"
            size={16}
            color={appliedFiltersCount > 0 ? SectorColors.lostfound : C.text2}
          />
          <Text
            style={[
              styles.filterBtnTxt,
              {
                color: appliedFiltersCount > 0 ? SectorColors.lostfound : C.text,
                fontFamily: FontFamily.jakartaBold,
              },
            ]}
            numberOfLines={1}
          >
            {categoryFilter !== 'All' ? categoryFilter : t.lf.filterBtn}
          </Text>
          {appliedFiltersCount > 0 ? (
            <View style={[styles.filterCountBadge, { backgroundColor: SectorColors.lostfound }]}>
              <Text style={styles.filterCountBadgeTxt}>{appliedFiltersCount}</Text>
            </View>
          ) : (
            <Feather name="chevron-down" size={13} color={C.textMuted} />
          )}
        </TouchableOpacity>
      </View>
    </View>
  ), [isOffline, isStudent, navigation, t, TABS, filter, C, searchQuery, appliedFiltersCount, categoryFilter]);

  const listEmpty = useMemo(() => {
    if (!isStudent && !isAdmin) {
      return (
        <View style={styles.empty}>
          <Icon name="found" size={28} color={C.textMuted} />
          <Text style={[styles.emptyTitle, { color: C.text, fontFamily: FontFamily.jakartaBold }]}>
            Lost & Found is for students.
          </Text>
        </View>
      );
    }
    if (loadState === 'loading' && items.length === 0) return <SkeletonList />;
    if (loadState === 'error' && items.length === 0) return <LoadError onRetry={load} />;
    return (
      <View style={styles.empty}>
        <Feather name={isFiltered ? 'search' : 'inbox'} size={32} color={C.textMuted} />
        <Text style={[styles.emptyTitle, { color: C.text, fontFamily: FontFamily.jakartaBold }]}>
          {isFiltered ? t.lf.noMatchesTitle : t.lf.noItems}
        </Text>
        <Text style={[styles.emptySub, { color: C.textMuted, fontFamily: FontFamily.jakartaMedium }]}>
          {isFiltered ? t.lf.noMatchesSub : t.lf.noItemsSub}
        </Text>
        {isFiltered ? (
          <TouchableOpacity
            style={[styles.resetBtn, { backgroundColor: C.surface2, borderColor: C.border }]}
            onPress={clearAllFilters}
            activeOpacity={0.75}
          >
            <Feather name="rotate-ccw" size={13} color={C.text} />
            <Text style={[styles.resetBtnTxt, { color: C.text, fontFamily: FontFamily.jakartaBold }]}>
              {t.lf.resetFilters}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>
    );
  }, [isStudent, isAdmin, loadState, items.length, load, isFiltered, C, t]);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: C.bg }]}>
      <SubBar title={t.lf.title} onBack={() => navigation.goBack()} />

      <FlatList
        data={showFeed ? filteredList : []}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={listEmpty}
        ListFooterComponent={
          loadingMore ? (
            <View style={{ paddingVertical: 16, alignItems: 'center' }}>
              <ActivityIndicator size="small" color={SectorColors.lostfound} />
            </View>
          ) : (
            <View style={{ height: 24 }} />
          )
        }
        onEndReached={loadMore}
        onEndReachedThreshold={0.4}
        initialNumToRender={6}
        maxToRenderPerBatch={6}
        windowSize={5}
        removeClippedSubviews
        contentContainerStyle={[styles.scroll, { paddingHorizontal: Layout.screenPadding }]}
        showsVerticalScrollIndicator={false}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={SectorColors.lostfound} />}
      />

      {/* Filter Bottom Sheet Modal */}
      <Modal
        visible={filterModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setFilterModalVisible(false)}
      >
        <View style={styles.sheetOverlay}>
          {/* Backdrop (dismiss on tap outside) */}
          <TouchableOpacity
            style={styles.sheetBackdrop}
            activeOpacity={1}
            onPress={() => setFilterModalVisible(false)}
          />

          <View style={[styles.sheetContent, { backgroundColor: C.surface, borderColor: C.border, paddingBottom: Math.max(insets.bottom + 12, 20) }]}>
            {/* Grab Handle */}
            <View style={[styles.sheetHandle, { backgroundColor: C.border }]} />

            {/* Sheet Header */}
            <View style={styles.sheetHeader}>
              <View style={styles.sheetHeaderLeft}>
                <View style={styles.sheetHeaderIcon}>
                  <Feather name="sliders" size={24} color={C.text} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[styles.sheetTitle, { color: C.text, fontFamily: FontFamily.jakartaBold }]}>
                    {t.lf.filtersTitle}
                  </Text>
                  <Text style={[styles.sheetSub, { color: C.textMuted, fontFamily: FontFamily.jakartaMedium }]}>
                    {catCounts[draftCategory] ?? 0} items matching
                  </Text>
                </View>
              </View>
              <TouchableOpacity
                onPress={() => setFilterModalVisible(false)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                style={[styles.sheetCloseBtn, { backgroundColor: C.surface2 }]}
              >
                <Feather name="x" size={16} color={C.text} />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 16 }}>
              {/* Section 1: STATUS (Card/Bar design matching categories) */}
              <Text style={[styles.sheetSectionLabel, { color: C.textMuted, fontFamily: FontFamily.jakartaExtraBold }]}>
                {t.lf.statusLabel}
              </Text>
              <View style={styles.catOptionsList}>
                {STATUS_OPTIONS.map(s => {
                  const selected = draftStatus === s.id;

                  return (
                    <TouchableOpacity
                      key={s.id}
                      style={[
                        styles.catOptionRow,
                        {
                          backgroundColor: selected ? LF_BG : C.surface2,
                          borderColor: selected ? LF_COLOR : C.border,
                          borderWidth: selected ? 1.5 : 1,
                        },
                      ]}
                      onPress={() => setDraftStatus(s.id)}
                      activeOpacity={0.75}
                    >
                      <View style={styles.catOptionIcon}>
                        <Feather name={s.icon as any} size={28} color={C.text} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.catOptionTitle,
                            {
                              color: selected ? LF_COLOR : C.text,
                              fontFamily: FontFamily.jakartaBold,
                            },
                          ]}
                        >
                          {s.label}
                        </Text>
                        {s.hint && (
                          <Text
                            style={[
                              styles.catOptionHint,
                              { color: C.textMuted, fontFamily: FontFamily.jakartaRegular },
                            ]}
                            numberOfLines={1}
                          >
                            {s.hint}
                          </Text>
                        )}
                      </View>
                      <View
                        style={[
                          styles.catOptionCount,
                          {
                            backgroundColor: selected
                              ? `${LF_COLOR}24`
                              : isDark
                              ? 'rgba(255,255,255,0.06)'
                              : C.surface,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.catOptionCountTxt,
                            {
                              color: selected ? LF_COLOR : C.textMuted,
                              fontFamily: FontFamily.jakartaBold,
                            },
                          ]}
                        >
                          {statusCounts[s.id] ?? 0}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Section 2: CATEGORY */}
              <Text style={[styles.sheetSectionLabel, { color: C.textMuted, fontFamily: FontFamily.jakartaExtraBold, marginTop: 18 }]}>
                {t.lf.categoryLabel}
              </Text>
              <View style={styles.catOptionsList}>
                {CATEGORIES.map(cat => {
                  const selected = draftCategory === cat.id;
                  const label =
                    cat.id === 'All'
                      ? t.lf.allCategories
                      : cat.id === 'Personal'
                      ? t.lf.catPersonal
                      : cat.id === 'Electronics'
                      ? t.lf.catElectronics
                      : cat.id === 'Documents'
                      ? t.lf.catDocuments
                      : t.lf.catOther;

                  const hint =
                    cat.id === 'Personal'
                      ? t.lf.catPersonalHint
                      : cat.id === 'Electronics'
                      ? t.lf.catElectronicsHint
                      : cat.id === 'Documents'
                      ? t.lf.catDocumentsHint
                      : cat.id === 'Other'
                      ? t.lf.catOtherHint
                      : null;

                  return (
                    <TouchableOpacity
                      key={cat.id}
                      style={[
                        styles.catOptionRow,
                        {
                          backgroundColor: selected ? LF_BG : C.surface2,
                          borderColor: selected ? LF_COLOR : C.border,
                          borderWidth: selected ? 1.5 : 1,
                        },
                      ]}
                      onPress={() => setDraftCategory(cat.id)}
                      activeOpacity={0.75}
                    >
                      <View style={styles.catOptionIcon}>
                        <Icon name={cat.icon} size={28} color={C.text} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.catOptionTitle,
                            {
                              color: selected ? LF_COLOR : C.text,
                              fontFamily: FontFamily.jakartaBold,
                            },
                          ]}
                        >
                          {label}
                        </Text>
                        {hint && (
                          <Text
                            style={[
                              styles.catOptionHint,
                              { color: C.textMuted, fontFamily: FontFamily.jakartaRegular },
                            ]}
                            numberOfLines={1}
                          >
                            {hint}
                          </Text>
                        )}
                      </View>
                      <View
                        style={[
                          styles.catOptionCount,
                          {
                            backgroundColor: selected
                              ? `${LF_COLOR}24`
                              : isDark
                              ? 'rgba(255,255,255,0.06)'
                              : C.surface,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.catOptionCountTxt,
                            {
                              color: selected ? LF_COLOR : C.textMuted,
                              fontFamily: FontFamily.jakartaBold,
                            },
                          ]}
                        >
                          {catCounts[cat.id] ?? 0}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>

            {/* Sheet Actions (Equal 50/50 Symmetrical Buttons with Colored Reset) */}
            <View style={[styles.sheetActionsRow, { borderTopColor: C.border }]}>
              <TouchableOpacity
                style={[
                  styles.sheetResetBtn,
                  {
                    backgroundColor: isDark ? 'rgba(214, 61, 53, 0.14)' : C.dangerBg,
                    borderColor: isDark ? 'rgba(214, 61, 53, 0.35)' : `${C.danger}40`,
                  },
                ]}
                onPress={resetDraftFilters}
                activeOpacity={0.75}
              >
                <Feather name="rotate-ccw" size={14} color={C.danger} />
                <Text style={[styles.sheetResetTxt, { color: C.danger, fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
                  {t.lf.reset}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.sheetApplyBtn, { backgroundColor: SectorColors.lostfound }]}
                onPress={applyFilters}
                activeOpacity={0.85}
              >
                <Feather name="check" size={15} color="#fff" />
                <Text style={[styles.sheetApplyTxt, { color: '#fff', fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
                  {t.lf.applyFilters}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 } as ViewStyle,

  actBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    minHeight: 58,
    paddingHorizontal: 14,
    borderRadius: 16,
  } as ViewStyle,
  actBtnTxt: {
    fontSize: 14.5,
    flexShrink: 1,
  } as any,

  searchFilterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  } as ViewStyle,

  searchBar: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 58,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 16,
  } as ViewStyle,
  searchInput: {
    flex: 1,
    height: '100%',
    fontSize: 14.5,
    paddingVertical: 0,
  } as TextStyle,

  filterBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 58,
    paddingHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1,
    flexShrink: 0,
    minWidth: 96,
    maxWidth: '45%',
  } as ViewStyle,
  filterBtnTxt: {
    fontSize: 13.5,
    flexShrink: 1,
  } as TextStyle,
  filterCountBadge: {
    minWidth: 18,
    minHeight: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  } as ViewStyle,
  filterCountBadgeTxt: {
    fontSize: 10,
    color: '#fff',
    fontFamily: FontFamily.jakartaBold,
  } as TextStyle,

  scroll: { paddingTop: 2, paddingBottom: 24 } as ViewStyle,

  cardGap: { marginBottom: 10 } as ViewStyle,

  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 13,
    borderRadius: 16,
    borderWidth: 1,
  } as ViewStyle,

  thumb: {
    width: 52,
    height: 52,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    flexShrink: 0,
  } as ViewStyle,

  thumbImg: {
    width: '100%',
    height: '100%',
  } as any,

  cardBody: { flex: 1, minWidth: 0 } as ViewStyle,
  cardTitle: { fontSize: 14.5 } as any,

  cardLoc: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 3,
  } as ViewStyle,
  cardLocTxt: { fontSize: 12, flexShrink: 1 } as any,
  cardDot: { fontSize: 12 } as any,
  cardTimeTxt: { fontSize: 11.5 } as any,

  cardMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
    flexWrap: 'wrap',
  } as ViewStyle,

  typeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 20,
  } as ViewStyle,
  typeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  } as ViewStyle,
  typeText: { fontSize: 11 } as any,

  catBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 20,
  } as ViewStyle,
  catBadgeTxt: { fontSize: 11 } as any,

  resolvedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 20,
  } as ViewStyle,
  resolvedBadgeTxt: { fontSize: 11 } as any,

  empty: {
    alignItems: 'center',
    paddingTop: 50,
    gap: 8,
    paddingHorizontal: 32,
  } as ViewStyle,
  emptyTitle: { fontSize: 15.5, textAlign: 'center' } as any,
  emptySub: { fontSize: 13, textAlign: 'center', lineHeight: 18 } as any,

  resetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 10,
    minHeight: 42,
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 10,
  } as ViewStyle,
  resetBtnTxt: { fontSize: 12.5 } as any,

  /* Bottom Sheet Modal Styles */
  sheetOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
  } as ViewStyle,
  sheetBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  } as ViewStyle,
  sheetHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 12,
  } as ViewStyle,
  sheetContent: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    paddingTop: 10,
    paddingHorizontal: Layout.screenPadding,
    maxHeight: '82%',
  } as ViewStyle,
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 14,
  } as ViewStyle,
  sheetHeaderLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  } as ViewStyle,
  sheetHeaderIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  } as ViewStyle,
  sheetTitle: {
    fontSize: 16,
  } as TextStyle,
  sheetSub: {
    fontSize: 11.5,
    marginTop: 1,
  } as TextStyle,
  sheetCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  } as ViewStyle,

  sheetSectionLabel: {
    fontSize: 11,
    letterSpacing: 0.8,
    marginBottom: 8,
  } as TextStyle,


  catOptionsList: {
    gap: 8,
  } as ViewStyle,
  catOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 72,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 16,
  } as ViewStyle,
  catOptionIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  } as ViewStyle,
  catOptionTitle: {
    fontSize: 14,
  } as TextStyle,
  catOptionHint: {
    fontSize: 11.5,
    marginTop: 1,
  } as TextStyle,
  catOptionCount: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
  } as ViewStyle,
  catOptionCountTxt: {
    fontSize: 11.5,
  } as TextStyle,

  sheetActionsRow: {
    flexDirection: 'row',
    gap: 10,
    paddingVertical: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
  } as ViewStyle,
  sheetResetBtn: {
    flex: 1,
    minHeight: 58,
    paddingHorizontal: 14,
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  } as ViewStyle,
  sheetResetTxt: {
    fontSize: 14,
    flexShrink: 1,
  } as TextStyle,
  sheetApplyBtn: {
    flex: 1,
    minHeight: 58,
    paddingHorizontal: 14,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  } as ViewStyle,
  sheetApplyTxt: {
    fontSize: 14,
    flexShrink: 1,
  } as TextStyle,
});
