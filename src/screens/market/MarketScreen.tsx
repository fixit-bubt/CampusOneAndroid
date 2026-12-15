import { SkeletonList } from '../../components/ui/LoadState';
import { useState, useCallback, useMemo, useRef, memo } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  RefreshControl,
  Image,
  ActivityIndicator,
  FlatList,
  Modal,
  ScrollView,
  Dimensions,
  Platform,
  type ViewStyle,
  type TextStyle,
} from 'react-native';
import { TactileSwitch } from '../../components/ui/TactileSwitch';

import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SafeAreaView } from '../../components/layout/SafeAreaView';
import { Feather } from '@expo/vector-icons';
import { useTheme } from '../../hooks/useTheme';
import { SubBar } from '../../components/layout/TopBar';
import { Avatar } from '../../components/ui/Avatar';
import { Icon } from '../../components/ui/Icon';
import { OfflineBanner } from '../../components/ui/OfflineBanner';
import { SegmentedTabs, type TabItem } from '../../components/ui/SegmentedTabs';
import { FontFamily, Layout, Accent, SectorColors } from '../../theme';
import { supabase } from '../../lib/supabase';
import { getCache, getCacheSync, setCache, CacheKeys, withTimeout } from '../../services/cacheService';
import { fetchPeople, type Person } from '../../services/peopleService';
import { getSavedListingIds, toggleSavedListing } from '../../services/marketService';
import { useAuth } from '../../store/authStore';
import { useT } from '../../i18n';
import { formatRelativeTime, formatPrice } from '../../utils/format';
import type { Listing } from '../../types/database';
import { useFocusRefresh } from '../../hooks/useFocusRefresh';

type Tab = 'all' | 'mine' | 'saved';
type ConditionPreset = 'all' | 'New' | 'Like New' | 'Used';

const MARKET_COLOR = SectorColors.market;
const MARKET_PAGE_SIZE = 24;

interface CategoryMeta {
  id: string;
  icon: keyof typeof Feather.glyphMap;
  fg: string;
  labelKey: string;
  subKey: string;
}

const CATEGORIES: CategoryMeta[] = [
  { id: 'all',         icon: 'grid',      fg: MARKET_COLOR,  labelKey: 'all',            subKey: 'catAllSub'         },
  { id: 'Books',       icon: 'book-open', fg: Accent.blue,   labelKey: 'catBooks',       subKey: 'catBooksSub'       },
  { id: 'Electronics', icon: 'cpu',       fg: Accent.purple, labelKey: 'catElectronics', subKey: 'catElectronicsSub' },
  { id: 'Notes',       icon: 'file-text', fg: Accent.teal,   labelKey: 'catNotes',       subKey: 'catNotesSub'       },
  { id: 'Drafting',    icon: 'edit-3',    fg: '#f59e0b',     labelKey: 'catDrafting',    subKey: 'catDraftingSub'    },
  { id: 'LabGear',     icon: 'shield',    fg: '#10b981',     labelKey: 'catLabGear',     subKey: 'catLabGearSub'     },
  { id: 'Furniture',   icon: 'layers',    fg: Accent.amber,  labelKey: 'catFurniture',   subKey: 'catFurnitureSub'   },
  { id: 'Other',       icon: 'package',   fg: Accent.slate,  labelKey: 'catOther',       subKey: 'catOtherSub'       },
];

const MarketCard = memo(function MarketCard({
  item,
  cardWidth,
  isFavorite,
  seller,
  isDark,
  C,
  t,
  onOpen,
  onToggleFavorite,
}: {
  item: Listing;
  cardWidth: number;
  isFavorite: boolean;
  seller?: Person;
  isDark: boolean;
  C: any;
  t: any;
  onOpen: (id: string) => void;
  onToggleFavorite: (id: string) => void;
}) {
  const isSold = item.status === 'Sold';
  const catMeta = CATEGORIES.find(c => c.id.toLowerCase() === item.category?.toLowerCase()) ?? CATEGORIES[CATEGORIES.length - 1];
  const isFree = (item.price ?? 0) === 0;
  const condColor = item.condition === 'New' ? '#059669' : item.condition === 'Like New' ? '#2563EB' : '#64748B';
  const condBg = isDark ? `${condColor}2e` : `${condColor}14`;
  const condLabel = item.condition === 'New' ? t.market2.condNew : item.condition === 'Like New' ? t.market2.condLikeNew : item.condition === 'Used' ? t.market2.condUsed : item.condition;
  const sellerName = seller?.full_name ? seller.full_name.split(' ')[0] : t.market2.verifiedStudent;
  const sellerDept = seller?.department ? ` · ${seller.department}` : '';
  const timeAgo = formatRelativeTime(item.created_at);

  return (
    <TouchableOpacity
      style={[
        styles.card,
        {
          width: cardWidth,
          backgroundColor: C.surface,
          borderColor: C.border,
          opacity: isSold ? 0.75 : 1,
        },
      ]}
      onPress={() => onOpen(item.id)}
      activeOpacity={0.8}
    >
      <View style={[styles.cardThumb, { backgroundColor: isDark ? 'rgba(255, 255, 255, 0.04)' : C.surface2 }]}>
        {item.photo_url ? (
          <Image resizeMethod="resize" source={{ uri: item.photo_url }} style={styles.cardImg} resizeMode="cover" />
        ) : (
          <Feather name={catMeta.icon} size={36} color={C.text} />
        )}

        <View style={styles.thumbTopRow}>
          {isFree ? (
            <View style={[styles.condBadge, { backgroundColor: '#10b981', borderColor: '#059669' }]}>
              <Text style={[styles.condText, { color: '#fff', fontFamily: FontFamily.jakartaExtraBold }]} numberOfLines={1}>
                FREE
              </Text>
            </View>
          ) : item.condition ? (
            <View style={[styles.condBadge, { backgroundColor: condBg, borderColor: condColor }]}>
              <Text style={[styles.condText, { color: condColor, fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
                {condLabel}
              </Text>
            </View>
          ) : <View />}

          <TouchableOpacity
            style={[styles.heartBtn, { backgroundColor: isDark ? 'rgba(15,23,42,0.75)' : 'rgba(255,255,255,0.92)' }]}
            onPress={() => onToggleFavorite(item.id)}
            hitSlop={8}
            activeOpacity={0.7}
          >
            <Feather
              name="heart"
              size={14}
              color={isFavorite ? '#ef4444' : C.textMuted}
              style={isFavorite ? { transform: [{ scale: 1.1 }] } : undefined}
            />
          </TouchableOpacity>
        </View>

        {isSold && (
          <View style={styles.soldOverlay}>
            <View style={styles.soldBadge}>
              <Text style={[styles.soldBadgeText, { color: '#0f172a', fontFamily: FontFamily.jakartaExtraBold }]}>
                {t.market2.sold}
              </Text>
            </View>
          </View>
        )}
      </View>

      <View style={styles.cardBody}>
        <View style={styles.priceRow}>
          {isFree ? (
            <Text style={[styles.freePriceTxt, { color: '#059669', fontFamily: FontFamily.jakartaExtraBold }]}>
              FREE
            </Text>
          ) : (
            <Text style={[styles.priceText, { color: C.text, fontFamily: FontFamily.jakartaExtraBold }]} numberOfLines={1}>
              {formatPrice(item.price ?? 0)}
            </Text>
          )}

          <Text style={[styles.timeAgoTxt, { color: C.textMuted, fontFamily: FontFamily.jakartaRegular }]} numberOfLines={1}>
            {timeAgo}
          </Text>
        </View>

        <Text
          style={[
            styles.negotiableText,
            {
              color: item.negotiable ? '#059669' : C.textMuted,
              fontFamily: FontFamily.jakartaSemiBold,
            },
          ]}
        >
          {item.negotiable ? t.market2.negotiable : t.market2.fixedPrice}
        </Text>

        <Text
          style={[styles.titleText, { color: C.text, fontFamily: FontFamily.jakartaBold }]}
          numberOfLines={2}
        >
          {item.title}
        </Text>

        {(item.course_code || item.meetup_spot) ? (
          <View style={styles.metaRow}>
            {item.course_code ? (
              <View style={[styles.coursePill, { backgroundColor: isDark ? 'rgba(37,99,235,0.2)' : 'rgba(37,99,235,0.1)' }]}>
                <Text style={[styles.coursePillText, { color: Accent.blue, fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
                  {item.course_code}
                </Text>
              </View>
            ) : null}
            {item.meetup_spot ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0 }}>
                <Feather name="map-pin" size={11} color={C.textMuted} style={{ marginRight: 3 }} />
                <Text style={[styles.spotText, { color: C.textMuted, fontFamily: FontFamily.jakartaMedium }]} numberOfLines={1}>
                  {item.meetup_spot}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}

        <View style={[styles.sellerRow, { borderTopColor: C.border }]}>
          <Avatar name={seller?.full_name ?? undefined} size="xs" />
          <Text style={[styles.sellerName, { color: C.textMuted, fontFamily: FontFamily.jakartaMedium }]} numberOfLines={1}>
            {sellerName}{sellerDept}
          </Text>
        </View>
      </View>
    </TouchableOpacity>
  );
});

export function MarketScreen({ navigation }: any) {
  const { C, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const t = useT();
  const { user } = useAuth();

  const [tab, setTab] = useState<Tab>('all');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');

  const [conditionFilter, setConditionFilter] = useState<ConditionPreset>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'asc' | 'desc'>('newest');
  const [hideSold, setHideSold] = useState(true);

  const [categoryModalVisible, setCategoryModalVisible] = useState(false);
  const [filterModalVisible, setFilterModalVisible] = useState(false);

  const initialListings = useMemo(() => getCacheSync<Listing[]>(CacheKeys.MARKET_LISTINGS), []);
  const [listings, setListings] = useState<Listing[]>(() => initialListings ?? []);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [peopleMap, setPeopleMap] = useState<Record<string, Person>>({});
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(() => !initialListings);
  const [isOffline, setIsOffline] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const offsetRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const isOfflineRef = useRef(isOffline);
  isOfflineRef.current = isOffline;

  const loadSavedIds = useCallback(async () => {
    const ids = await getSavedListingIds(user?.id);
    setSavedIds(new Set(ids));
  }, [user?.id]);

  const load = useCallback(async () => {
    const cached = await getCache<Listing[]>(CacheKeys.MARKET_LISTINGS);
    if (cached && cached.length > 0) {
      setListings(cached);
      setLoading(false);
      const sellerIds = Array.from(new Set(cached.map(l => l.seller_id)));
      fetchPeople(sellerIds).then(people => {
        setPeopleMap(prev => ({ ...prev, ...people }));
      });
    }

    await loadSavedIds();

    try {
      const { data, error } = await withTimeout(
        supabase
          .from('listings')
          .select('*')
          .order('status', { ascending: true })
          .order('created_at', { ascending: false })
          .range(0, MARKET_PAGE_SIZE),
        5000
      );

      if (error || !data) {
        if (cached && cached.length > 0) {
          setIsOffline(true);
        }
        setLoading(false);
        return;
      }

      setIsOffline(false);
      const more = data.length > MARKET_PAGE_SIZE;
      const freshList = (more ? data.slice(0, MARKET_PAGE_SIZE) : data) as Listing[];
      setListings(freshList);
      setHasMore(more);
      offsetRef.current = freshList.length;
      setCache(CacheKeys.MARKET_LISTINGS, freshList);
      setLoading(false);

      const sellerIds = Array.from(new Set(freshList.map(l => l.seller_id)));
      if (sellerIds.length > 0) {
        try {
          const people = await withTimeout(fetchPeople(sellerIds), 5000);
          setPeopleMap(prev => ({ ...prev, ...people }));
        } catch {}
      }
    } catch {
      if (cached && cached.length > 0) {
        setIsOffline(true);
      }
      setLoading(false);
    }
  }, [loadSavedIds]);

  useFocusRefresh(load);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore || isOfflineRef.current) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const from = offsetRef.current;
      const { data, error } = await withTimeout(
        supabase
          .from('listings')
          .select('*')
          .order('status', { ascending: true })
          .order('created_at', { ascending: false })
          .range(from, from + MARKET_PAGE_SIZE),
        5000
      );
      if (error || !data) return;
      const more = data.length > MARKET_PAGE_SIZE;
      const page = (more ? data.slice(0, MARKET_PAGE_SIZE) : data) as Listing[];
      offsetRef.current += page.length;
      setHasMore(more);
      setListings(prev => {
        const seen = new Set(prev.map(x => x.id));
        const extra = page.filter(x => !seen.has(x.id));
        return extra.length > 0 ? [...prev, ...extra] : prev;
      });
      const sellerIds = Array.from(new Set(page.map(l => l.seller_id)));
      if (sellerIds.length > 0) {
        fetchPeople(sellerIds).then(people => setPeopleMap(prev => ({ ...prev, ...people }))).catch(() => {});
      }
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

  const handleOpenListing = useCallback((listingId: string) => {
    navigation.navigate('MarketDetail', { listingId, id: listingId });
  }, [navigation]);

  const handleToggleFavorite = useCallback(async (id: string) => {
    const { ids } = await toggleSavedListing(id, user?.id);
    setSavedIds(new Set(ids));
  }, [user?.id]);

  const handleResetFilters = useCallback(() => {
    setQuery('');
    setCategory('all');
    setConditionFilter('all');
    setSortBy('newest');
    setHideSold(true);
  }, []);

  const hasSecondaryFilters =
    conditionFilter !== 'all' ||
    sortBy !== 'newest' ||
    !hideSold;

  const hasAnyActiveFilters =
    query.trim().length > 0 ||
    category !== 'all' ||
    hasSecondaryFilters;

  // Counts for tabs
  const counts = useMemo(() => {
    return {
      all: listings.length,
      mine: listings.filter(l => l.seller_id === user?.id).length,
      saved: listings.filter(l => savedIds.has(l.id)).length,
    };
  }, [listings, user?.id, savedIds]);

  // Category counts
  const categoryCounts = useMemo(() => {
    const map: Record<string, number> = { all: listings.length };
    const knownIds = new Set(CATEGORIES.filter(c => c.id !== 'all' && c.id !== 'Other').map(c => c.id.toLowerCase()));
    let otherCount = 0;

    listings.forEach(l => {
      const cat = l.category?.trim();
      if (!cat) return;
      const lower = cat.toLowerCase();
      if (knownIds.has(lower)) {
        const standardCat = CATEGORIES.find(c => c.id.toLowerCase() === lower)?.id;
        if (standardCat) {
          map[standardCat] = (map[standardCat] ?? 0) + 1;
        }
      } else {
        otherCount++;
      }
    });

    map['Other'] = otherCount;
    return map;
  }, [listings]);

  // Current category metadata
  const currentCategoryMeta = useMemo(() => {
    return CATEGORIES.find(c => c.id.toLowerCase() === category.toLowerCase()) ?? CATEGORIES[0];
  }, [category]);

  const currentCategoryLabel = useMemo(() => {
    if (currentCategoryMeta.id === 'all') return t.market2.allCategories;
    return (t.market2 as any)[currentCategoryMeta.labelKey] ?? currentCategoryMeta.id;
  }, [currentCategoryMeta, t]);

  // Filtered & sorted list
  const filteredListings = useMemo(() => {
    const q = query.trim().toLowerCase();
    return listings
      .filter(l => {
        if (tab === 'mine') return l.seller_id === user?.id;
        if (tab === 'saved') return savedIds.has(l.id);
        return true;
      })
      .filter(l => {
        if (hideSold && tab !== 'mine') {
          return l.status !== 'Sold';
        }
        return true;
      })
      .filter(l => {
        if (category === 'all') return true;
        if (category.toLowerCase() === 'other') {
          const isStandard = CATEGORIES.some(c => c.id !== 'all' && c.id !== 'Other' && c.id.toLowerCase() === l.category?.toLowerCase());
          return !isStandard;
        }
        return l.category?.toLowerCase() === category.toLowerCase();
      })
      .filter(l => {
        if (conditionFilter === 'all') return true;
        return l.condition === conditionFilter;
      })
      .filter(l => {
        if (!q) return true;
        const haystack = [l.title, l.description, l.category, l.course_code, l.meetup_spot]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return haystack.includes(q);
      })
      .sort((a, b) => {
        if (sortBy === 'asc') return (a.price ?? 0) - (b.price ?? 0);
        if (sortBy === 'desc') return (b.price ?? 0) - (a.price ?? 0);
        return 0;
      });
  }, [listings, tab, user?.id, savedIds, hideSold, category, conditionFilter, query, sortBy]);

  // Responsive 2-column calculation
  const screenWidth = Dimensions.get('window').width;
  const cardGap = 11;
  const cardWidth = Math.floor((screenWidth - Layout.screenPadding * 2 - cardGap) / 2);

  const TABS: TabItem<Tab>[] = useMemo(
    () => [
      { id: 'all',   label: t.common.all, count: counts.all,  color: MARKET_COLOR },
      { id: 'mine',  label: 'Mine',       count: counts.mine, color: MARKET_COLOR },
      { id: 'saved', label: 'Saved',      count: counts.saved, color: MARKET_COLOR },
    ],
    [t, counts]
  );

  const SORT_TABS: TabItem<'newest' | 'asc' | 'desc'>[] = useMemo(() => [
    { id: 'newest', label: t.market2.sortNewest,    icon: 'clock',      color: MARKET_COLOR },
    { id: 'asc',    label: t.market2.sortPriceAsc,  icon: 'arrow-up',   color: MARKET_COLOR },
    { id: 'desc',   label: t.market2.sortPriceDesc, icon: 'arrow-down', color: MARKET_COLOR },
  ], [t]);

  const COND_TABS: TabItem<ConditionPreset>[] = useMemo(() => [
    { id: 'New',      label: t.market2.condNew,     color: '#059669' },
    { id: 'Like New', label: t.market2.condLikeNew, color: '#2563EB' },
    { id: 'Used',     label: t.market2.condUsed,    color: '#64748B' },
  ], [t]);

  const renderItem = useCallback(({ item }: { item: Listing }) => (
    <MarketCard
      item={item}
      cardWidth={cardWidth}
      isFavorite={savedIds.has(item.id)}
      seller={peopleMap[item.seller_id]}
      isDark={isDark}
      C={C}
      t={t}
      onOpen={handleOpenListing}
      onToggleFavorite={handleToggleFavorite}
    />
  ), [cardWidth, savedIds, peopleMap, isDark, C, t, handleOpenListing, handleToggleFavorite]);

  const keyExtractor = useCallback((item: Listing) => item.id, []);

  const listHeader = useMemo(() => (
    <View>
      <OfflineBanner visible={isOffline} onRetry={load} />

      {/* 2. Prominent Emerald Hero Action Bar */}
      <View style={{ paddingHorizontal: Layout.screenPadding, paddingTop: 4, paddingBottom: 6 }}>
        <TouchableOpacity
          style={[styles.heroActBtn, { backgroundColor: MARKET_COLOR }]}
          onPress={() => navigation.navigate('MarketPost')}
          activeOpacity={0.85}
        >
          <Feather name="plus-circle" size={18} color="#fff" />
          <Text style={[styles.heroActBtnTxt, { color: '#fff', fontFamily: FontFamily.jakartaBold }]}>
            {t.market2.sellItem}
          </Text>
        </TouchableOpacity>
      </View>

      {/* 3. Segmented Tab Switcher */}
      <View style={{ paddingHorizontal: Layout.screenPadding, marginBottom: 10 }}>
        <SegmentedTabs<Tab>
          tabs={TABS}
          activeTab={tab}
          onTabChange={setTab}
        />
      </View>

      {/* 4. Structured Dual Control Bar (Matches Directory Screen) */}
      <View style={styles.dualBarRow}>
        {/* Left: Quick 'All' Reset Button */}
        <TouchableOpacity
          style={[
            styles.dualBarBtn,
            category === 'all'
              ? {
                  backgroundColor: isDark ? `${MARKET_COLOR}22` : `${MARKET_COLOR}14`,
                  borderColor: isDark ? `${MARKET_COLOR}66` : MARKET_COLOR,
                }
              : { backgroundColor: C.surface, borderColor: C.border },
          ]}
          onPress={() => setCategory('all')}
          activeOpacity={0.75}
        >
          <Feather
            name="grid"
            size={16}
            color={category === 'all' ? (isDark ? '#fff' : MARKET_COLOR) : C.text2}
          />
          <Text
            style={[
              styles.dualBarTxt,
              {
                color: category === 'all' ? (isDark ? '#fff' : MARKET_COLOR) : C.text,
                fontFamily: FontFamily.jakartaBold,
              },
            ]}
            numberOfLines={1}
          >
            {t.common.all}
          </Text>
        </TouchableOpacity>

        {/* Right: Category Picker Dropdown Button */}
        <TouchableOpacity
          style={[
            styles.dualBarBtn,
            category !== 'all'
              ? {
                  backgroundColor: isDark ? `${currentCategoryMeta.fg}22` : `${currentCategoryMeta.fg}14`,
                  borderColor: isDark ? `${currentCategoryMeta.fg}66` : currentCategoryMeta.fg,
                }
              : { backgroundColor: C.surface, borderColor: C.border },
          ]}
          onPress={() => setCategoryModalVisible(true)}
          activeOpacity={0.75}
        >
          <Feather
            name={currentCategoryMeta.icon}
            size={16}
            color={category !== 'all' ? (isDark ? '#fff' : currentCategoryMeta.fg) : C.text2}
          />
          <Text
            style={[
              styles.dualBarTxt,
              {
                color: category !== 'all' ? (isDark ? '#fff' : currentCategoryMeta.fg) : C.text,
                fontFamily: FontFamily.jakartaBold,
              },
            ]}
            numberOfLines={1}
          >
            {currentCategoryLabel}
          </Text>
          <Icon
            name="chevD"
            size={15}
            color={category !== 'all' ? (isDark ? '#fff' : currentCategoryMeta.fg) : C.textMuted}
          />
        </TouchableOpacity>
      </View>

      {/* 5. Search Bar & Secondary Filter Trigger */}
      <View style={styles.searchRow}>
        <View style={[styles.searchBar, { backgroundColor: C.surface, borderColor: C.border }]}>
          <Icon name="search" size={24} color={C.textMuted} />
          <TextInput
            style={[styles.searchInput, { color: C.text, fontFamily: FontFamily.jakartaMedium } as TextStyle]}
            placeholder={t.market2.searchItems}
            placeholderTextColor={C.textMuted}
            value={query}
            onChangeText={setQuery}
            autoCapitalize="none"
          />
          {query.length > 0 && (
            <TouchableOpacity onPress={() => setQuery('')} hitSlop={8} style={{ padding: 4 }}>
              <Feather name="x" size={14} color={C.textMuted} />
            </TouchableOpacity>
          )}
        </View>

        <TouchableOpacity
          style={[
            styles.filterTriggerBtn,
            hasSecondaryFilters
              ? {
                  backgroundColor: MARKET_COLOR,
                  borderColor: MARKET_COLOR,
                }
              : {
                  backgroundColor: isDark ? 'rgba(5, 150, 105, 0.16)' : 'rgba(5, 150, 105, 0.08)',
                  borderColor: isDark ? 'rgba(5, 150, 105, 0.45)' : 'rgba(5, 150, 105, 0.35)',
                },
          ]}
          onPress={() => setFilterModalVisible(true)}
          activeOpacity={0.75}
        >
          <Feather
            name="sliders"
            size={16}
            color={hasSecondaryFilters ? '#fff' : MARKET_COLOR}
          />
          <Text
            style={[
              styles.filterTriggerTxt,
              {
                color: hasSecondaryFilters ? '#fff' : MARKET_COLOR,
                fontFamily: FontFamily.jakartaBold,
              },
            ]}
          >
            Filter
          </Text>
          {hasSecondaryFilters && (
            <View style={[styles.filterActiveDot, { backgroundColor: '#fff' }]} />
          )}
        </TouchableOpacity>
      </View>

      {/* Active Filter Clear Tag */}
      {hasAnyActiveFilters && (
        <View style={styles.activeFilterNoticeRow}>
          <Text style={[styles.filterCountTxt, { color: C.textMuted, fontFamily: FontFamily.jakartaMedium }]}>
            {filteredListings.length} {filteredListings.length === 1 ? 'item found' : 'items found'}
          </Text>
          <TouchableOpacity
            style={[styles.clearPill, { backgroundColor: C.surface2, borderColor: C.border }]}
            onPress={handleResetFilters}
            activeOpacity={0.75}
          >
            <Feather name="rotate-ccw" size={11} color={C.brand} />
            <Text style={[styles.clearPillTxt, { color: C.brand, fontFamily: FontFamily.jakartaBold }]}>
              {t.market2.clearFilters}
            </Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  ), [
    isOffline, load, navigation, t, TABS, tab, category, isDark, C,
    currentCategoryMeta, currentCategoryLabel, query, hasSecondaryFilters,
    hasAnyActiveFilters, filteredListings.length, handleResetFilters,
  ]);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: C.bg }]}>
      <SubBar title={t.market2.marketplace} onBack={() => navigation.goBack()} />

      <FlatList
        data={loading && listings.length === 0 ? [] : filteredListings}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        numColumns={2}
        initialNumToRender={6}
        maxToRenderPerBatch={6}
        windowSize={5}
        removeClippedSubviews={Platform.OS === 'android'}
        columnWrapperStyle={{ gap: cardGap, paddingHorizontal: Layout.screenPadding }}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        onEndReached={loadMore}
        onEndReachedThreshold={0.4}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={MARKET_COLOR} />
        }
        ListHeaderComponent={listHeader}
        ListFooterComponent={
          loadingMore ? (
            <View style={{ paddingVertical: 16, alignItems: 'center' }}>
              <ActivityIndicator size="small" color={MARKET_COLOR} />
            </View>
          ) : null
        }
        ListEmptyComponent={loading && listings.length === 0 ? (
            <SkeletonList rows={4} />
          ) : (
            <View style={[styles.emptyContainer, { paddingTop: 32 }]}>
              {tab === 'saved' ? (
                <>
                  <View style={styles.emptyIconCircle}>
                    <Feather name="heart" size={36} color={C.textMuted} />
                  </View>
                  <Text style={[styles.emptyTitle, { color: C.text, fontFamily: FontFamily.jakartaBold }]}>
                    {t.market2.savedEmptyTitle}
                  </Text>
                  <Text style={[styles.emptyDesc, { color: C.textMuted, fontFamily: FontFamily.jakartaMedium }]}>
                    {t.market2.savedEmptyDesc}
                  </Text>
                </>
              ) : tab === 'mine' ? (
                <>
                  <View style={styles.emptyIconCircle}>
                    <Feather name="tag" size={36} color={C.textMuted} />
                  </View>
                  <Text style={[styles.emptyTitle, { color: C.text, fontFamily: FontFamily.jakartaBold }]}>
                    {t.market2.noListingsYet}
                  </Text>
                  <TouchableOpacity
                    style={[styles.emptyActionBtn, { backgroundColor: MARKET_COLOR }]}
                    onPress={() => navigation.navigate('MarketPost')}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.emptyActionTxt, { color: '#fff', fontFamily: FontFamily.jakartaBold }]}>
                      {t.market2.sellItem}
                    </Text>
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  <View style={styles.emptyIconCircle}>
                    <Icon name="market" size={36} color={C.textMuted} />
                  </View>
                  <Text style={[styles.emptyTitle, { color: C.text, fontFamily: FontFamily.jakartaBold }]}>
                    {t.market2.noItemsAvailable}
                  </Text>
                  {hasAnyActiveFilters && (
                    <TouchableOpacity
                      style={[styles.emptyActionBtn, { backgroundColor: C.surface2 }]}
                      onPress={handleResetFilters}
                      activeOpacity={0.8}
                    >
                      <Text style={[styles.emptyActionTxt, { color: C.text, fontFamily: FontFamily.jakartaBold }]}>
                        {t.market2.clearFilters}
                      </Text>
                    </TouchableOpacity>
                  )}
                </>
              )}
            </View>
          )}
      />

      {/* 7. Category Bottom Sheet Modal (Exact Match to Directory Screen) */}
      <Modal
        visible={categoryModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setCategoryModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <TouchableOpacity
            style={styles.modalBackdrop}
            activeOpacity={1}
            onPress={() => setCategoryModalVisible(false)}
          />
          <View
            style={[
              styles.modalSheet,
              {
                backgroundColor: C.surface,
                borderColor: C.border,
                paddingBottom: Math.max(insets.bottom, 20),
              },
            ]}
          >
            <View style={[styles.modalHandle, { backgroundColor: C.border }]} />

            <View style={styles.modalHeader}>
              <View style={styles.modalHeaderLeft}>
                <View
                  style={[
                    styles.modalHeaderIcon,
                    { backgroundColor: isDark ? `${MARKET_COLOR}25` : `${MARKET_COLOR}15` },
                  ]}
                >
                  <Feather name="grid" size={17} color={MARKET_COLOR} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.modalTitle, { color: C.text, fontFamily: FontFamily.jakartaBold }]}>
                    {t.market2.selectCategory}
                  </Text>
                  <Text style={[styles.modalSub, { color: C.textMuted, fontFamily: FontFamily.jakartaMedium }]}>
                    {t.market2.categorySubtitle(listings.length)}
                  </Text>
                </View>
              </View>

              <TouchableOpacity
                onPress={() => setCategoryModalVisible(false)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                style={[styles.modalCloseBtn, { backgroundColor: C.surface2 }]}
              >
                <Feather name="x" size={16} color={C.text} />
              </TouchableOpacity>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              style={{ maxHeight: 440 }}
              contentContainerStyle={{ paddingBottom: 10 }}
            >
              {CATEGORIES.map(c => {
                const active = category.toLowerCase() === c.id.toLowerCase();
                const count = categoryCounts[c.id] ?? (c.id === 'all' ? listings.length : 0);
                const label = c.id === 'all' ? t.market2.allCategories : (t.market2 as any)[c.labelKey] ?? c.id;

                return (
                  <TouchableOpacity
                    key={c.id}
                    style={[
                      styles.categoryBar58,
                      {
                        backgroundColor: active
                          ? (isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.04)')
                          : C.surface,
                        borderColor: active ? C.text : C.border,
                        borderWidth: active ? 1.5 : 1,
                      },
                    ]}
                    onPress={() => {
                      setCategory(c.id);
                      setCategoryModalVisible(false);
                    }}
                    activeOpacity={0.75}
                  >
                    <View style={styles.iconSlot32}>
                      <Feather name={c.icon} size={28} color={C.text} />
                    </View>

                    <Text
                      style={[
                        styles.categoryBarTitleTxt,
                        {
                          color: C.text,
                          fontFamily: active ? FontFamily.jakartaBold : FontFamily.jakartaMedium,
                        },
                      ]}
                      numberOfLines={1}
                    >
                      {label}
                    </Text>

                    <View style={styles.categoryBarRight}>
                      {count > 0 && (
                        <View
                          style={[
                            styles.categoryCountBadge,
                            {
                              backgroundColor: C.surface2,
                              borderColor: C.border,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.categoryCountTxt,
                              {
                                color: C.textMuted,
                                fontFamily: FontFamily.jakartaBold,
                              },
                            ]}
                          >
                            {count}
                          </Text>
                        </View>
                      )}

                      {active && (
                        <Feather name="check" size={18} color={C.text} />
                      )}
                    </View>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* 8. Secondary Filter & Sort Bottom Sheet Modal */}
      <Modal
        visible={filterModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setFilterModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <TouchableOpacity
            style={styles.modalBackdrop}
            activeOpacity={1}
            onPress={() => setFilterModalVisible(false)}
          />
          <View
            style={[
              styles.modalSheet,
              {
                backgroundColor: C.surface,
                borderColor: C.border,
                paddingBottom: Math.max(insets.bottom, 20),
              },
            ]}
          >
            <View style={[styles.modalHandle, { backgroundColor: C.border }]} />

            <View style={styles.modalHeader}>
              <View style={styles.modalHeaderLeft}>
                <View
                  style={[
                    styles.modalHeaderIcon,
                    { backgroundColor: isDark ? `${MARKET_COLOR}25` : `${MARKET_COLOR}15` },
                  ]}
                >
                  <Feather name="sliders" size={17} color={MARKET_COLOR} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.modalTitle, { color: C.text, fontFamily: FontFamily.jakartaBold }]}>
                    {t.market2.filterAndSort}
                  </Text>
                  <Text style={[styles.modalSub, { color: C.textMuted, fontFamily: FontFamily.jakartaMedium }]}>
                    {t.market2.filterSubtitle}
                  </Text>
                </View>
              </View>

              <TouchableOpacity
                onPress={() => setFilterModalVisible(false)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                style={[styles.modalCloseBtn, { backgroundColor: C.surface2 }]}
              >
                <Feather name="x" size={16} color={C.text} />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 460 }}>
              {/* Sort By Section (Animated Bar) */}
              <Text style={[styles.sectionHeading, { color: C.textMuted, fontFamily: FontFamily.jakartaBold }]}>
                {t.market2.sortBy}
              </Text>
              <SegmentedTabs<'newest' | 'asc' | 'desc'>
                size="sm"
                tabs={SORT_TABS}
                activeTab={sortBy}
                onTabChange={setSortBy}
              />

              {/* Availability Section */}
              <Text style={[styles.sectionHeading, { color: C.textMuted, fontFamily: FontFamily.jakartaBold, marginTop: 14 }]}>
                {t.market2.availability}
              </Text>
              <View
                style={[
                  styles.switchRowCard,
                  { backgroundColor: C.surface2, borderColor: C.border },
                ]}
              >
                <View style={{ flex: 1, marginRight: 12 }}>
                  <Text style={[styles.switchTitle, { color: C.text, fontFamily: FontFamily.jakartaBold }]}>
                    {t.market2.hideSold}
                  </Text>
                  <Text style={[styles.switchSub, { color: C.textMuted, fontFamily: FontFamily.jakartaMedium }]}>
                    {t.market2.hideSoldSubtitle}
                  </Text>
                </View>
                <TactileSwitch
                  value={hideSold}
                  onValueChange={setHideSold}
                />
              </View>

              {/* Condition Section (Animated Bar) */}
              <Text style={[styles.sectionHeading, { color: C.textMuted, fontFamily: FontFamily.jakartaBold, marginTop: 14 }]}>
                {t.market2.condition}
              </Text>
              <SegmentedTabs<ConditionPreset>
                size="sm"
                tabs={COND_TABS}
                activeTab={conditionFilter}
                onTabChange={(c) => setConditionFilter((prev) => (prev === c ? 'all' : c))}
              />

              {/* Action Buttons (Both flex: 1 for equal size) */}
              <View style={styles.filterActionsRow}>
                <TouchableOpacity
                  style={[styles.sheetResetBtn, { backgroundColor: C.surface2, borderColor: C.border }]}
                  onPress={handleResetFilters}
                  activeOpacity={0.75}
                >
                  <Text style={[styles.sheetResetTxt, { color: C.text2, fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
                    {t.market2.resetFilters}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.sheetApplyBtn, { backgroundColor: MARKET_COLOR }]}
                  onPress={() => setFilterModalVisible(false)}
                  activeOpacity={0.85}
                >
                  <Text style={[styles.sheetApplyTxt, { color: '#fff', fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
                    {t.market2.applyFilters}
                  </Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 } as ViewStyle,

  // Admin 72dp Shortcut Bar
  iconSlot32: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  } as ViewStyle,

  // Prominent Hero Action Bar
  heroActBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    height: 58,
    borderRadius: 16,
  } as ViewStyle,
  heroActBtnTxt: {
    fontSize: 14.5,
    letterSpacing: 0.1,
  } as any,

  // Segmented Tab Switcher (Matches Blood & Directory)
  tabBtnTxt: { fontSize: 13 } as any,
  tabBadgeTxt: { fontSize: 10.5 } as any,

  // Dual Control Bar (Matches Directory)
  dualBarRow: {
    flexDirection: 'row',
    gap: 9,
    marginHorizontal: Layout.screenPadding,
    marginBottom: 8,
  } as ViewStyle,
  dualBarBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 58,
    paddingHorizontal: 14,
    borderRadius: 16,
    borderWidth: 1,
  } as ViewStyle,
  dualBarTxt: { fontSize: 13.5, flexShrink: 1 } as any,

  // Search & Filter Row (Directly above feed)
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: Layout.screenPadding,
    marginBottom: 6,
  } as ViewStyle,
  searchBar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    height: 58,
    borderRadius: 16,
    borderWidth: 1,
  } as ViewStyle,
  searchInput: {
    flex: 1,
    fontSize: 14.5,
    paddingVertical: 0,
  } as TextStyle,
  filterTriggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 58,
    paddingHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1,
    position: 'relative',
  } as ViewStyle,
  filterTriggerTxt: { fontSize: 13.5 } as any,
  filterActiveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginLeft: 2,
  } as ViewStyle,

  // Notice & Reset Pill Row
  activeFilterNoticeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: Layout.screenPadding,
    marginBottom: 8,
    paddingTop: 2,
  } as ViewStyle,
  filterCountTxt: { fontSize: 11.5 } as any,
  clearPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    borderWidth: 1,
  } as ViewStyle,
  clearPillTxt: { fontSize: 11 } as any,

  listContent: {
    paddingBottom: 28,
  } as ViewStyle,

  // 2-Column Product Card
  card: {
    borderRadius: 15,
    borderWidth: 1,
    overflow: 'hidden',
    marginBottom: 11,
  } as ViewStyle,
  cardThumb: {
    width: '100%',
    aspectRatio: 4 / 3,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  } as ViewStyle,
  cardImg: {
    ...StyleSheet.absoluteFill as any,
    width: '100%',
    height: '100%',
  } as any,
  thumbTopRow: {
    position: 'absolute',
    top: 7,
    left: 7,
    right: 7,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 6,
  } as ViewStyle,
  condBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 7,
    borderWidth: 1,
    flexShrink: 1,
  } as ViewStyle,
  condText: { fontSize: 9.5 } as any,
  heartBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  } as ViewStyle,

  soldOverlay: {
    ...StyleSheet.absoluteFill as any,
    backgroundColor: 'rgba(15,23,42,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  } as ViewStyle,
  soldBadge: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 14,
    backgroundColor: '#fff',
  } as ViewStyle,
  soldBadgeText: { fontSize: 11 } as any,

  cardBody: {
    padding: 10,
    gap: 3,
  } as ViewStyle,
  priceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  } as ViewStyle,
  priceText: { fontSize: 15, flexShrink: 1 } as any,
  freePriceTxt: { fontSize: 14 } as any,
  timeAgoTxt: { fontSize: 10, flexShrink: 0 } as any,
  negotiableText: { fontSize: 10 } as any,
  titleText: {
    fontSize: 12.5,
    lineHeight: 17,
    minHeight: 34,
    marginTop: 1,
  } as any,

  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 2,
  } as ViewStyle,
  coursePill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
    maxWidth: '50%',
  } as ViewStyle,
  coursePillText: { fontSize: 9.5 } as any,
  spotText: { fontSize: 10, flex: 1 } as any,

  sellerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
    paddingTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
  } as ViewStyle,
  sellerName: { fontSize: 10.5, flex: 1 } as any,

  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    gap: 10,
    paddingBottom: 60,
  } as ViewStyle,
  emptyIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  } as ViewStyle,
  emptyTitle: { fontSize: 16, textAlign: 'center' } as any,
  emptyDesc: { fontSize: 13, textAlign: 'center', lineHeight: 18 } as any,
  emptyActionBtn: {
    marginTop: 8,
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: 18,
  } as ViewStyle,
  emptyActionTxt: { fontSize: 13 } as any,

  // Bottom Sheet Modal Shared Styles (Exact Directory Parity)
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
  } as ViewStyle,
  modalBackdrop: {
    ...StyleSheet.absoluteFill as any,
  } as ViewStyle,
  modalSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    paddingTop: 8,
    paddingHorizontal: 18,
  } as ViewStyle,
  modalHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 12,
  } as ViewStyle,
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  } as ViewStyle,
  modalHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  } as ViewStyle,
  modalHeaderIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  } as ViewStyle,
  modalTitle: { fontSize: 17 } as any,
  modalSub: { fontSize: 12, marginTop: 1 } as any,
  modalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  } as ViewStyle,

  // Category Sheet 58dp Standard Bars
  categoryBar58: {
    height: 58,
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    gap: 12,
    marginBottom: 8,
  } as ViewStyle,
  categoryBarTitleTxt: {
    flex: 1,
    fontSize: 14.5,
  } as any,
  categoryBarRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  } as ViewStyle,
  categoryCountBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
  } as ViewStyle,
  categoryCountTxt: {
    fontSize: 11,
  } as any,

  // Filter Sheet Elements
  sectionHeading: {
    fontSize: 11,
    letterSpacing: 0.6,
    marginBottom: 8,
  } as any,
  segBtnTxt: { fontSize: 12 } as any,

  switchRowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
  } as ViewStyle,
  switchTitle: { fontSize: 13.5 } as any,
  switchSub: { fontSize: 11.5, marginTop: 2 } as any,

  filterActionsRow: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 20,
    marginBottom: 10,
  } as ViewStyle,
  sheetResetBtn: {
    flex: 1,
    minHeight: 44,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    borderWidth: 1,
  } as ViewStyle,
  sheetResetTxt: { fontSize: 13 } as any,
  sheetApplyBtn: {
    flex: 1,
    minHeight: 44,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
  } as ViewStyle,
  sheetApplyTxt: { fontSize: 13 } as any,
});
