import { SkeletonList } from '../../components/ui/LoadState';
import { FadeIn } from '../../components/ui/FadeIn';
import { CampusPdfViewerModal } from '../../components/pdf/CampusPdfViewerModal';
import { normalizePdfUrl } from '../../utils/pdfUrl';
import { useState, useEffect, useCallback, useMemo, useRef, memo } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  FlatList,
  ScrollView,
  StyleSheet,
  RefreshControl,
  Alert,
  TextInput,
  Modal,
  Pressable,
  ActivityIndicator,
  DeviceEventEmitter,
  type ViewStyle,
  type TextStyle,
} from 'react-native';
import { SafeAreaView } from '../../components/layout/SafeAreaView';
import { Feather } from '@expo/vector-icons';
import { useTheme } from '../../hooks/useTheme';
import { useAuth } from '../../store/authStore';
import { SubBar } from '../../components/layout/TopBar';
import { Icon } from '../../components/ui/Icon';
import { OfflineBanner } from '../../components/ui/OfflineBanner';
import { SegmentedTabs, type TabItem } from '../../components/ui/SegmentedTabs';
import { LogoMark } from '../../components/ui/Logo';
import { FontFamily, Layout, Accent, SectorColors, pillBg, Radius } from '../../theme';
import { supabase } from '../../lib/supabase';
import { getCache, getCacheSync, hasCacheSync, CacheKeys } from '../../services/cacheService';
import { useToast } from '../../components/ui/Toast';
import { useT } from '../../i18n';
import type { Announcement } from '../../types/database';
import {
  fetchAnnouncementsFeed,
  fetchAnnouncementsPage,
  ANNOUNCEMENTS_PAGE_SIZE,
  toggleAnnouncementBookmark,
  triggerNoticeSync,
  markAnnouncementAsRead,
  ANNOUNCEMENT_CATEGORIES,
  KNOWN_DEPARTMENTS,
} from '../../services/announcementService';
import { useFocusRefresh } from '../../hooks/useFocusRefresh';

export type MainTab = 'all' | 'urgent' | 'saved';

function priTone(C: any, priority: string, isDark?: boolean): { fg: string; bg: string } {
  switch (priority) {
    case 'Urgent':    return { fg: C.danger, bg: C.dangerBg };
    case 'Important': return { fg: C.warn,   bg: C.warnBg };
    default:          return { fg: Accent.slate, bg: pillBg(Accent.slate, isDark) };
  }
}

function timeAgo(iso: string): string {
  const secs = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (secs < 3600) return `${Math.floor(secs / 60)}m`;
  if (secs < 86400) return `${Math.floor(secs / 3600)}h`;
  return `${Math.floor(secs / 86400)}d`;
}

const CARD_POOL = 10;
const EMPTY_NOTICE = {
  id: '', title: '', priority: 'General', created_at: new Date(0).toISOString(),
} as Announcement;

const AnnouncementCard = memo(function AnnouncementCard({
  a,
  C,
  isDark,
  unread,
  isSaved,
  canDelete,
  onToggleSave,
  onDelete,
  onPress,
  onOpenPdf,
}: {
  a: Announcement;
  C: any;
  isDark: boolean;
  unread: boolean;
  isSaved: boolean;
  canDelete: boolean;
  onToggleSave: (a: Announcement) => void;
  onDelete: (a: Announcement) => void;
  onPress: (id: string) => void;
  onOpenPdf: (a: Announcement) => void;
}) {
  const { fg } = priTone(C, a.priority, isDark);
  const isOfficial = a.source === 'bubt_official' || a.code?.startsWith('BUBT-N-');
  const code = a.department_code;
  const isOfficeCode = code === 'REG' || code === 'EXAM';
  const dept = isOfficeCode ? null : code && code !== 'ALL' ? code : a.department;

  const handleCardPress = useCallback(() => onPress(a.id), [onPress, a.id]);
  const handleToggle = useCallback(() => onToggleSave(a), [onToggleSave, a]);
  const handleDelete = useCallback(() => onDelete(a), [onDelete, a]);
  const handlePdf = useCallback(() => onOpenPdf(a), [onOpenPdf, a]);

  const meta = { color: C.textMuted, fontFamily: FontFamily.jakartaMedium };

  return (
    <TouchableOpacity
      onPress={handleCardPress}
      style={[styles.card, { backgroundColor: C.surface, borderColor: C.border }]}
      activeOpacity={0.75}
    >
      <View style={styles.thumb}>
        <Icon name="announce" size={32} color={C.text} />
        {unread && <View style={[styles.unreadDot, { backgroundColor: C.brand, borderColor: C.surface }]} />}
      </View>

      <View style={styles.cardBody}>
        <Text
          style={[styles.cardTitle, { color: C.text, fontFamily: FontFamily.jakartaBold }]}
          numberOfLines={2}
        >
          {a.title}
        </Text>

        <Text style={[styles.metaLine, meta]} numberOfLines={1}>
          {a.pinned ? <Text style={{ color: C.brand, fontFamily: FontFamily.jakartaBold }}>Pinned · </Text> : null}
          {a.priority !== 'General' ? (
            <Text style={{ color: fg, fontFamily: FontFamily.jakartaBold }}>{a.priority} · </Text>
          ) : null}
          {a.category ? `${a.category} · ` : ''}
          {dept ? `${dept} · ` : ''}
          {timeAgo(a.created_at)}
          {a.attachment_url ? (
            <Text onPress={handlePdf} style={{ color: C.brand, fontFamily: FontFamily.jakartaBold }}>
              {' · PDF'}
            </Text>
          ) : a.image_url ? ' · Photo' : ''}
        </Text>

        {isOfficial ? (
          <Text style={[styles.metaLine, { color: '#2563eb', fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
            BUBT Official
          </Text>
        ) : null}
      </View>

      <Pressable onPress={handleToggle} hitSlop={8} style={styles.starBtn}>
        <Feather name="bookmark" size={15} color={isSaved ? Accent.gold : C.textMuted} />
      </Pressable>

      {canDelete && (
        <Pressable onPress={handleDelete} hitSlop={8} style={{ padding: 4 }}>
          <Feather name="trash-2" size={15} color={C.danger} />
        </Pressable>
      )}
    </TouchableOpacity>
  );
});

export function AnnouncementsScreen({ navigation }: any) {
  const { C, isDark } = useTheme();
  const { user, profile } = useAuth();
  const t = useT();
  const toast = useToast();
  const isAdmin = profile?.role === 'admin';
  const studentDept = profile?.department || '';

  const [items, setItems] = useState<Announcement[]>(
    () => getCacheSync<Announcement[]>(CacheKeys.ANNOUNCEMENTS) ?? []
  );
  const [readIds, setReadIds] = useState<Set<string>>(() => {
    const uid = user?.id;
    if (!uid) return new Set();
    const cachedReads = getCacheSync<string[]>(CacheKeys.ANNOUNCEMENT_READS(uid));
    return cachedReads ? new Set(cachedReads) : new Set();
  });
  const [savedIds, setSavedIds] = useState<Set<string>>(() => {
    const uid = user?.id;
    if (!uid) return new Set();
    const cachedSaves = getCacheSync<string[]>(CacheKeys.ANNOUNCEMENT_BOOKMARKS(uid));
    return cachedSaves ? new Set(cachedSaves) : new Set();
  });
  const [mainTab, setMainTab] = useState<MainTab>('all');
  const [pdfItem, setPdfItem] = useState<Announcement | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [includeUniversal] = useState(true);
  const [categoryModalVisible, setCategoryModalVisible] = useState(false);
  const [deptModalVisible, setDeptModalVisible] = useState(false);
  const [loading, setLoading] = useState(() => !hasCacheSync(CacheKeys.ANNOUNCEMENTS));
  const [refreshing, setRefreshing] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const offsetRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const isOfflineRef = useRef(isOffline);
  isOfflineRef.current = isOffline;

  const load = useCallback(async () => {
    try {
      const cachedItems = await getCache<Announcement[]>(CacheKeys.ANNOUNCEMENTS);
      if (cachedItems && cachedItems.length > 0) {
        setItems(cachedItems);
        setLoading(false);
      }
      if (user?.id) {
        const cachedReads = await getCache<string[]>(CacheKeys.ANNOUNCEMENT_READS(user.id));
        if (cachedReads) setReadIds(new Set(cachedReads));
        const cachedSaves = await getCache<string[]>(CacheKeys.ANNOUNCEMENT_BOOKMARKS(user.id));
        if (cachedSaves) setSavedIds(new Set(cachedSaves));
      }

      const res = await fetchAnnouncementsFeed(user?.id);
      if (res.error) {
        if (cachedItems && cachedItems.length > 0) setIsOffline(true);
        return;
      }

      setIsOffline(false);
      setItems(res.items);
      setHasMore(res.hasMore);
      offsetRef.current = Math.min(res.items.length, ANNOUNCEMENTS_PAGE_SIZE);
      setReadIds(res.readIds);
      setSavedIds(res.savedIds);
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  // Mounts after the open transition, i.e. after 'focus' already fired, so a
  // focus listener alone never ran the first load.
  useFocusRefresh(load);

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener('announcement_read', ({ id }) => {
      if (id) {
        setReadIds(prev => {
          if (prev.has(id)) return prev;
          const next = new Set(prev);
          next.add(id);
          return next;
        });
      }
    });
    return () => {
      sub.remove();
    };
  }, []);

  async function onRefresh() {
    setRefreshing(true);
    const res = await triggerNoticeSync(false);
    await load();
    setRefreshing(false);
    if (res.success && (res.newAdded ?? 0) > 0) {
      toast({ type: 'success', title: t.announce2.syncSuccess(res.newAdded!) });
    }
  }

  const handlePressCard = useCallback((id: string) => {
    if (!readIds.has(id)) {
      setReadIds(prev => new Set(prev).add(id));
      markAnnouncementAsRead(id, user?.id || 'guest');
    }
    navigation.navigate('AnnouncementDetail', { announcementId: id });
  }, [navigation, user?.id, readIds]);

  const handleOpenPdf = useCallback((a: Announcement) => {
    if (!readIds.has(a.id)) {
      setReadIds(prev => new Set(prev).add(a.id));
      markAnnouncementAsRead(a.id, user?.id || 'guest');
    }
    setPdfItem(a);
  }, [readIds, user?.id]);

  const handleToggleSave = useCallback(async (item: Announcement) => {
    if (!user?.id) {
      toast({ type: 'info', title: t.common.error, message: 'Please sign in to save notices.' });
      return;
    }
    const currentlySaved = savedIds.has(item.id);
    const nextSaved = new Set(savedIds);
    if (currentlySaved) {
      nextSaved.delete(item.id);
    } else {
      nextSaved.add(item.id);
    }
    setSavedIds(nextSaved);

    const res = await toggleAnnouncementBookmark(item.id, user.id, currentlySaved);
    if (!res.success) {
      setSavedIds(savedIds); // rollback
      toast({ type: 'error', title: t.common.error, message: res.error });
    } else {
      toast({
        type: 'success',
        title: currentlySaved ? t.announce2.bookmarkRemoved : t.announce2.bookmarkSaved,
      });
    }
  }, [user?.id, savedIds, toast, t]);

  const deleteAnnouncement = useCallback((a: Announcement) => {
    Alert.alert(t.common.delete, a.title, [
      { text: t.common.cancel, style: 'cancel' },
      {
        text: t.common.delete,
        style: 'destructive',
        onPress: async () => {
          const { error } = await supabase
            .from('announcements')
            .update({ deleted_at: new Date().toISOString() })
            .eq('id', a.id);
          if (error) {
            toast({ type: 'error', title: t.common.error, message: error.message });
            return;
          }
          setItems(prev => prev.filter(x => x.id !== a.id));
        },
      },
    ]);
  }, [t, toast]);

  // Department options
  const deptOptions = useMemo(() => {
    return [
      { id: 'ALL', label: 'All Departments' },
      ...(studentDept ? [{ id: 'MY_DEPT', label: `My Department (${studentDept})` }] : []),
      { id: 'CSE', label: 'Computer Science & Engineering (CSE)' },
      { id: 'EEE', label: 'Electrical & Electronic Engineering (EEE)' },
      { id: 'Civil', label: 'Civil Engineering' },
      { id: 'Textile', label: 'Textile Engineering' },
      { id: 'Business', label: 'Faculty of Business (BBA / MBA)' },
      { id: 'Law', label: 'Law & Justice' },
      { id: 'English', label: 'Department of English' },
      { id: 'Economics', label: 'Department of Economics' },
      { id: 'EXAM', label: 'Controller of Examinations' },
      { id: 'REG', label: 'Office of the Registrar' },
    ];
  }, [studentDept]);

  // 1. Search Query Filter
  const searchedItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(a =>
      a.title.toLowerCase().includes(q) ||
      (a.body && a.body.toLowerCase().includes(q)) ||
      (a.department && a.department.toLowerCase().includes(q)) ||
      (a.category && a.category.toLowerCase().includes(q)) ||
      (a.code && a.code.toLowerCase().includes(q))
    );
  }, [items, query]);

  // 2. Scoped by Category & Department (the universe of notices for current category & department)
  const scopedItems = useMemo(() => {
    let result = searchedItems;

    // Category Filter
    if (categoryFilter !== 'all') {
      const selectedCat = ANNOUNCEMENT_CATEGORIES.find(c => c.id === categoryFilter);
      if (selectedCat?.slug) {
        result = result.filter(a =>
          a.category_slug === selectedCat.slug ||
          a.category?.toLowerCase() === selectedCat.label.toLowerCase()
        );
      }
    }

    // Department Filter
    if (deptFilter === 'MY_DEPT' && studentDept) {
      result = result.filter(a => {
        const d = (a.department || '').toLowerCase();
        const dc = (a.department_code || '').toLowerCase();
        const sd = studentDept.toLowerCase();
        return (
          dc === 'all' ||
          d === 'all' ||
          d.includes('university-wide') ||
          d.includes('administration') ||
          d.includes('controller of examinations') ||
          d.includes('registrar') ||
          d.includes(sd) ||
          dc.includes(sd)
        );
      });
    } else if (deptFilter !== 'ALL') {
      const targetDept = KNOWN_DEPARTMENTS.find(d => d.id === deptFilter);
      if (targetDept) {
        const code = targetDept.shortCode.toLowerCase();
        const id = targetDept.id.toLowerCase();
        result = result.filter(a => {
          const d = (a.department || '').toLowerCase();
          const dc = (a.department_code || '').toLowerCase();
          const isDept =
            d.includes(code) ||
            dc === code ||
            d.includes(id) ||
            dc === id;

          const isUniversal =
            includeUniversal &&
            deptFilter !== 'EXAM' &&
            deptFilter !== 'REG' &&
            (dc === 'all' ||
              d === 'all' ||
              d.includes('university-wide') ||
              d.includes('controller of examinations') ||
              d.includes('office of the registrar'));

          return isDept || isUniversal;
        });
      }
    }

    return result;
  }, [searchedItems, categoryFilter, deptFilter, studentDept, includeUniversal]);

  // 3. Dynamic Synchronized Tab Counts (Unread notices for active tabs, saved bookmarks for saved)
  const tabCounts = useMemo(() => {
    const unreadScoped = scopedItems.filter(a => !readIds.has(a.id));
    const unreadUrgent = unreadScoped.filter(
      a =>
        a.priority === 'Urgent' ||
        a.priority === 'Important' ||
        a.pinned ||
        a.category_slug === 'exam-related' ||
        /exam|routine|viva/i.test(a.title)
    );
    return {
      all: unreadScoped.length,
      urgent: unreadUrgent.length,
      saved: scopedItems.filter(a => savedIds.has(a.id)).length,
    };
  }, [scopedItems, readIds, savedIds]);

  // 4. Filtered List by Main Tab (All Notices | Urgent & Exams | Saved)
  const filtered = useMemo(() => {
    if (mainTab === 'urgent') {
      return scopedItems.filter(a => a.priority === 'Urgent' || a.priority === 'Important' || a.pinned || a.category_slug === 'exam-related' || /exam|routine|viva/i.test(a.title));
    }
    if (mainTab === 'saved') {
      return scopedItems.filter(a => savedIds.has(a.id));
    }
    return scopedItems;
  }, [scopedItems, mainTab, savedIds]);

  // Truncation & Pagination (Top 10 by default with 58dp View More bar)
  const isSearchOrFilterActive = query.trim().length > 0 || categoryFilter !== 'all' || deptFilter !== 'ALL';
  const shouldTruncate = !isSearchOrFilterActive && !expanded && filtered.length > 10;
  const displayedItems = useMemo(
    () => (shouldTruncate ? filtered.slice(0, 10) : filtered),
    [shouldTruncate, filtered],
  );
  const remainingCount = filtered.length - 10;

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore || isOfflineRef.current || shouldTruncate) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const res = await fetchAnnouncementsPage(offsetRef.current, ANNOUNCEMENTS_PAGE_SIZE);
      if (!res.error) {
        offsetRef.current += res.items.length;
        setHasMore(res.hasMore);
        setItems(prev => {
          const seen = new Set(prev.map(x => x.id));
          const extra = res.items.filter(x => !seen.has(x.id));
          return extra.length > 0 ? [...prev, ...extra] : prev;
        });
      }
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [hasMore, shouldTruncate]);

  const handleTabChange = useCallback((newTab: MainTab) => {
    setMainTab(newTab);
    setExpanded(false);
  }, []);

  const activeCategoryLabel = useMemo(() => {
    return ANNOUNCEMENT_CATEGORIES.find(c => c.id === categoryFilter)?.label || t.announce2.allCategories;
  }, [categoryFilter, t.announce2.allCategories]);

  const activeDeptLabel = useMemo(() => {
    if (deptFilter === 'MY_DEPT') return t.announce2.myDepartment(studentDept || 'Dept');
    return deptOptions.find(d => d.id === deptFilter)?.label || t.announce2.allDepartments;
  }, [deptFilter, studentDept, deptOptions, t.announce2]);

  const ANNOUNCEMENT_TABS: TabItem<MainTab>[] = useMemo(
    () => [
      { id: 'all', label: 'All', count: tabCounts.all > 0 ? tabCounts.all : undefined, color: SectorColors.announce },
      { id: 'urgent', label: 'Urgent', count: tabCounts.urgent > 0 ? tabCounts.urgent : undefined, color: C.danger },
      { id: 'saved', label: 'Saved', count: tabCounts.saved > 0 ? tabCounts.saved : undefined, color: Accent.gold },
    ],
    [tabCounts.all, tabCounts.urgent, tabCounts.saved, C.danger]
  );

  const showSkeleton = loading && items.length === 0;
  // Fixed pool of card slots stays mounted; unused slots are hidden, so changing
  // tabs only updates props instead of creating or destroying card views.
  const pooledItems: (Announcement | null)[] = useMemo(
    () => (displayedItems.length >= CARD_POOL
      ? displayedItems
      : [...displayedItems, ...Array<null>(CARD_POOL - displayedItems.length).fill(null)]),
    [displayedItems],
  );

  const emptyView = (
    <View style={styles.empty}>
      <Icon name="announce" size={36} color={C.textMuted} />
      <Text style={[styles.emptyTitle, { color: C.text, fontFamily: FontFamily.jakartaBold }]}>
        {mainTab === 'saved' ? t.announce2.noSavedNotices : t.announce2.noNoticesFound}
      </Text>
      <Text style={[styles.emptyDesc, { color: C.textMuted, fontFamily: FontFamily.jakartaRegular }]}>
        {mainTab === 'saved'
          ? t.announce2.noSavedNoticesBody
          : deptFilter !== 'ALL'
          ? `BUBT has not posted specific circulars for ${activeDeptLabel} in this section. General exam schedules and holiday notices are published campus-wide.`
          : t.announce2.noNoticesMatching}
      </Text>

      <View style={styles.emptyActionRow}>
        {deptFilter !== 'ALL' && (
          <TouchableOpacity
            style={[styles.resetBtn, { backgroundColor: C.brand, borderColor: C.brand }]}
            onPress={() => setDeptFilter('ALL')}
            activeOpacity={0.75}
          >
            <Text style={[styles.resetBtnTxt, { color: '#fff', fontFamily: FontFamily.jakartaBold }]}>
              Show All Campus Notices
            </Text>
          </TouchableOpacity>
        )}

        {(categoryFilter !== 'all' || deptFilter !== 'ALL' || query.length > 0) && (
          <TouchableOpacity
            style={[styles.resetBtn, { backgroundColor: C.surface2, borderColor: C.border }]}
            onPress={() => {
              setCategoryFilter('all');
              setDeptFilter('ALL');
              setQuery('');
            }}
            activeOpacity={0.75}
          >
            <Text style={[styles.resetBtnTxt, { color: C.text, fontFamily: FontFamily.jakartaBold }]}>
              {t.announce2.resetFilters}
            </Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );

  const renderCard = useCallback(({ item }: { item: Announcement | null }) => (
    <FadeIn style={item ? styles.cardWrap : styles.cardHidden}>
      <AnnouncementCard
        a={item ?? EMPTY_NOTICE}
        C={C}
        isDark={isDark}
        unread={!!item && !readIds.has(item.id)}
        isSaved={!!item && savedIds.has(item.id)}
        canDelete={isAdmin}
        onToggleSave={handleToggleSave}
        onDelete={deleteAnnouncement}
        onPress={handlePressCard}
        onOpenPdf={handleOpenPdf}
      />
    </FadeIn>
  ), [C, isDark, readIds, savedIds, isAdmin, handleToggleSave, deleteAnnouncement, handlePressCard, handleOpenPdf]);

  const listHeader = useMemo(() => (
    <View style={{ marginBottom: 6 }}>
      <OfflineBanner visible={isOffline} onRetry={load} />

      <View style={{ paddingTop: 4 }}>
        <SegmentedTabs
          tabs={ANNOUNCEMENT_TABS}
          activeTab={mainTab}
          onTabChange={handleTabChange}
        />
      </View>

      <View style={{ paddingTop: 6, paddingBottom: 6 }}>
        <View style={[styles.searchBar, { backgroundColor: C.surface, borderColor: C.border }]}>
          <Icon name="search" size={24} color={C.textMuted} />
          <TextInput
            style={[styles.searchInput, { color: C.text, fontFamily: FontFamily.jakartaMedium } as TextStyle]}
            placeholder={t.announce2.searchPlaceholder}
            placeholderTextColor={C.textMuted}
            value={query}
            onChangeText={setQuery}
          />
          {query.length > 0 && (
            <TouchableOpacity onPress={() => setQuery('')} hitSlop={8}>
              <Feather name="x" size={15} color={C.textMuted} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      <View style={styles.dualBarRow}>
        <TouchableOpacity
          style={[
            styles.dualBarBtn,
            categoryFilter !== 'all'
              ? { backgroundColor: isDark ? 'rgba(59, 130, 246, 0.16)' : '#e0edff', borderColor: C.brand }
              : { backgroundColor: C.surface, borderColor: C.border },
          ]}
          onPress={() => setCategoryModalVisible(true)}
          activeOpacity={0.75}
        >
          <View style={styles.dualBarLeft}>
            <Feather
              name="layers"
              size={16}
              color={categoryFilter !== 'all' ? C.brand : C.textMuted}
            />
            <Text
              style={[
                styles.dualBarTxt,
                {
                  color: categoryFilter !== 'all' ? C.brand : C.text,
                  fontFamily: categoryFilter !== 'all' ? FontFamily.jakartaBold : FontFamily.jakartaMedium,
                },
              ]}
              numberOfLines={1}
            >
              {activeCategoryLabel}
            </Text>
          </View>
          <Feather
            name="chevron-down"
            size={16}
            color={categoryFilter !== 'all' ? C.brand : C.textMuted}
          />
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.dualBarBtn,
            deptFilter !== 'ALL'
              ? { backgroundColor: isDark ? 'rgba(14, 156, 138, 0.16)' : '#e0f4f0', borderColor: SectorColors.jobs }
              : { backgroundColor: C.surface, borderColor: C.border },
          ]}
          onPress={() => setDeptModalVisible(true)}
          activeOpacity={0.75}
        >
          <View style={styles.dualBarLeft}>
            <Feather
              name="shield"
              size={16}
              color={deptFilter !== 'ALL' ? SectorColors.jobs : C.textMuted}
            />
            <Text
              style={[
                styles.dualBarTxt,
                {
                  color: deptFilter !== 'ALL' ? SectorColors.jobs : C.text,
                  fontFamily: deptFilter !== 'ALL' ? FontFamily.jakartaBold : FontFamily.jakartaMedium,
                },
              ]}
              numberOfLines={1}
            >
              {activeDeptLabel}
            </Text>
          </View>
          <Feather
            name="chevron-down"
            size={16}
            color={deptFilter !== 'ALL' ? SectorColors.jobs : C.textMuted}
          />
        </TouchableOpacity>
      </View>
    </View>
  ), [
    isOffline, load, ANNOUNCEMENT_TABS, mainTab, handleTabChange, C, isDark,
    t.announce2.searchPlaceholder, query, categoryFilter, activeCategoryLabel,
    deptFilter, activeDeptLabel,
  ]);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: C.bg }]}>
      <SubBar
        title={t.announce2.title}
        onBack={() => navigation.goBack()}
        rightSlot={
          <View style={styles.topRightActions}>
            {isAdmin && (
              <TouchableOpacity
                style={styles.headerBtn}
                onPress={() => navigation.navigate('ManageBanner')}
                activeOpacity={0.75}
                hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
              >
                <Feather name="image" size={19} color={C.text} />
              </TouchableOpacity>
            )}
            {isAdmin && (
              <TouchableOpacity
                style={styles.headerBtn}
                onPress={() => navigation.navigate('ManageAnnouncements')}
                activeOpacity={0.75}
                hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
              >
                <Feather name="sliders" size={19} color={C.text} />
              </TouchableOpacity>
            )}
            {isAdmin && (
              <TouchableOpacity
                style={styles.headerBtn}
                onPress={() => navigation.navigate('AnnouncePost')}
                activeOpacity={0.75}
                hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
              >
                <Feather name="plus" size={20} color={C.text} />
              </TouchableOpacity>
            )}
            <LogoMark size={28} shadow={false} />
          </View>
        }
      />

      <FlatList
        data={showSkeleton ? [] : pooledItems}
        keyExtractor={(_item, index) => String(index)}
        renderItem={renderCard}
        contentContainerStyle={[styles.scroll, { paddingHorizontal: Layout.screenPadding }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.brand} />}
        initialNumToRender={4}
        maxToRenderPerBatch={4}
        windowSize={7}
        onEndReached={loadMore}
        onEndReachedThreshold={0.4}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={<SkeletonList rows={5} />}
        ListFooterComponent={
          !showSkeleton && displayedItems.length === 0 ? (
            emptyView
          ) : shouldTruncate ? (
            <View style={{ paddingTop: 6, paddingBottom: 28 }}>
              <TouchableOpacity
                style={[styles.viewMoreBtn, { backgroundColor: C.surface, borderColor: C.border }]}
                onPress={() => setExpanded(true)}
                activeOpacity={0.75}
              >
                <View style={styles.viewMoreLeft}>
                  <View
                    style={[
                      styles.viewMoreIconBox,
                      {
                        backgroundColor: isDark ? 'rgba(59, 130, 246, 0.20)' : '#e0edff',
                      },
                    ]}
                  >
                    <Feather name="chevron-down" size={18} color={C.brand} />
                  </View>
                  <Text style={[styles.viewMoreTxt, { color: C.text, fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
                    View More Notices ({remainingCount}{hasMore ? '+' : ''} remaining)
                  </Text>
                </View>
                <Feather name="arrow-down" size={16} color={C.brand} />
              </TouchableOpacity>
            </View>
          ) : loadingMore ? (
            <View style={{ paddingVertical: 16, alignItems: 'center' }}>
              <ActivityIndicator size="small" color={C.brand} />
            </View>
          ) : (
            <View style={{ height: 28 }} />
          )
        }
      />

      {/* =========================================================================
          MODAL 1: CATEGORY SELECTION SHEET (SEPARATE ROUNDED BARS)
         ========================================================================= */}
      <Modal
        visible={categoryModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setCategoryModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setCategoryModalVisible(false)} />
          <View style={[styles.modalSheet, { backgroundColor: C.surface, borderColor: C.border }]}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
                <Feather name="layers" size={32} color={C.text} />
                <Text style={[styles.modalTitle, { color: C.text, fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
                  {t.announce2.categoryDropdown}
                </Text>
              </View>
              <TouchableOpacity onPress={() => setCategoryModalVisible(false)} hitSlop={8}>
                <Feather name="x" size={20} color={C.text} />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 400 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <View style={styles.modalBarsContainer}>
                {ANNOUNCEMENT_CATEGORIES.map(cat => {
                  const active = categoryFilter === cat.id;
                  return (
                    <TouchableOpacity
                      key={cat.id}
                      style={[
                        styles.pickerBar,
                        { backgroundColor: C.surface, borderColor: C.border },
                        active && {
                          backgroundColor: isDark ? 'rgba(59, 130, 246, 0.14)' : '#eff6ff',
                          borderColor: C.brand,
                        },
                      ]}
                      onPress={() => {
                        setCategoryFilter(cat.id);
                        setCategoryModalVisible(false);
                      }}
                      activeOpacity={0.75}
                    >
                      <View style={styles.pickerBarLeft}>
                        <View style={styles.pickerBarIconBox}>
                          <Feather
                            name={cat.icon as any}
                            size={32}
                            color={C.text}
                          />
                        </View>
                        <Text
                          style={[
                            styles.pickerBarTitle,
                            {
                              color: active ? C.brand : C.text,
                              fontFamily: active ? FontFamily.jakartaBold : FontFamily.jakartaMedium,
                            },
                          ]}
                          numberOfLines={2}
                        >
                          {cat.label}
                        </Text>
                      </View>
                      {active ? (
                        <Feather name="check-circle" size={20} color={C.brand} />
                      ) : (
                        <View style={[styles.radioOutline, { borderColor: C.border }]} />
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* =========================================================================
          MODAL 2: DEPARTMENT SELECTION SHEET (SEPARATE ROUNDED BARS)
         ========================================================================= */}
      <Modal
        visible={deptModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setDeptModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setDeptModalVisible(false)} />
          <View style={[styles.modalSheet, { backgroundColor: C.surface, borderColor: C.border }]}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
                <Feather name="shield" size={32} color={C.text} />
                <Text style={[styles.modalTitle, { color: C.text, fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
                  {t.announce2.officeDropdown}
                </Text>
              </View>
              <TouchableOpacity onPress={() => setDeptModalVisible(false)} hitSlop={8}>
                <Feather name="x" size={20} color={C.text} />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 440 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <View style={styles.modalBarsContainer}>
                {deptOptions.map(dept => {
                  const active = deptFilter === dept.id;
                  return (
                    <TouchableOpacity
                      key={dept.id}
                      style={[
                        styles.pickerBar,
                        { backgroundColor: C.surface, borderColor: C.border },
                        active && {
                          backgroundColor: isDark ? 'rgba(14, 156, 138, 0.14)' : '#e0f4f0',
                          borderColor: SectorColors.jobs,
                        },
                      ]}
                      onPress={() => {
                        setDeptFilter(dept.id);
                        setDeptModalVisible(false);
                      }}
                      activeOpacity={0.75}
                    >
                      <View style={styles.pickerBarLeft}>
                        <View style={styles.pickerBarIconBox}>
                          <Feather
                            name={dept.id === 'ALL' ? 'grid' : dept.id === 'MY_DEPT' ? 'target' : 'shield'}
                            size={32}
                            color={C.text}
                          />
                        </View>
                        <Text
                          style={[
                            styles.pickerBarTitle,
                            {
                              color: active ? SectorColors.jobs : C.text,
                              fontFamily: active ? FontFamily.jakartaBold : FontFamily.jakartaMedium,
                            },
                          ]}
                          numberOfLines={2}
                        >
                          {dept.label}
                        </Text>
                      </View>
                      {active ? (
                        <Feather name="check-circle" size={20} color={SectorColors.jobs} />
                      ) : (
                        <View style={[styles.radioOutline, { borderColor: C.border }]} />
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>
          <CampusPdfViewerModal
        visible={!!pdfItem}
        onClose={() => setPdfItem(null)}
        title={pdfItem?.title ?? ''}
        subtitle={pdfItem?.category ?? 'BUBT Notice'}
        category="Notice"
        fileUrl={normalizePdfUrl(pdfItem?.attachment_url) || ''}
        fileName={`${pdfItem?.code ?? 'notice'}.pdf`}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 } as ViewStyle,
  topRightActions: { flexDirection: 'row', alignItems: 'center', gap: 6 } as ViewStyle,
  headerBtn: { padding: 6 } as ViewStyle,

  // Animated Segmented Switcher






  // Search Bar
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    height: 58,
    borderRadius: 16,
    borderWidth: 1,
    gap: 8,
  } as ViewStyle,
  searchInput: {
    flex: 1,
    fontSize: 14.5,
    paddingVertical: 0,
  } as TextStyle,

  // Dual Dropdown Bars Row (58dp Standard)
  dualBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 2,
    paddingBottom: 10,
  } as ViewStyle,
  dualBarBtn: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    height: 58,
    borderRadius: 16,
    borderWidth: 1,
    gap: 8,
  } as ViewStyle,
  dualBarLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  } as ViewStyle,
  dualBarTxt: {
    flex: 1,
    fontSize: 13.5,
  } as any,

  // Scroll and list
  scroll: { paddingTop: 6, paddingBottom: 24 } as ViewStyle,
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    padding: 13,
    borderRadius: Radius.lg,
    borderWidth: 1,
  } as ViewStyle,
  thumb: {
    width: 44,
    height: 44,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  } as ViewStyle,
  unreadDot: {
    position: 'absolute',
    top: -2,
    right: -2,
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 2,
  } as ViewStyle,
  cardBody: { flex: 1, minWidth: 0 } as ViewStyle,

  starBtn: {
    padding: 3,
  } as ViewStyle,

  cardWrap: { marginBottom: 10 } as ViewStyle,
  cardHidden: { display: 'none' } as ViewStyle,
  metaLine: {
    fontSize: 12,
    lineHeight: 17,
    marginTop: 2,
  } as TextStyle,
  cardTitle: {
    fontSize: 14,
    lineHeight: 19,
    marginBottom: 4,
  } as any,

  // Card Metadata Bar

  // Empty State
  empty: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 48,
    paddingHorizontal: 20,
    gap: 10,
  } as ViewStyle,
  emptyTitle: {
    fontSize: 15,
    marginTop: 4,
  } as any,
  emptyDesc: {
    fontSize: 12.5,
    textAlign: 'center',
    lineHeight: 18,
    maxWidth: 280,
  } as any,
  emptyActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
    flexWrap: 'wrap',
    justifyContent: 'center',
  } as ViewStyle,
  resetBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: Radius.md,
    borderWidth: 1,
    marginTop: 4,
  } as ViewStyle,
  resetBtnTxt: {
    fontSize: 12,
  } as any,

  // Modal Sheet & Distinct Bars (58dp Standard)
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  } as ViewStyle,
  modalSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingTop: 18,
    paddingHorizontal: Layout.screenPadding,
    paddingBottom: 28,
  } as ViewStyle,
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 16,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(0,0,0,0.06)',
  } as ViewStyle,
  modalTitle: {
    flex: 1,
    fontSize: 16,
  } as any,
  modalBarsContainer: {
    gap: 10,
    paddingBottom: 10,
  } as ViewStyle,

  // Distinct Rounded Picker Bar (Inside Modal - 58dp Standard)
  pickerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
    minHeight: 58,
    borderRadius: 16,
    borderWidth: 1,
  } as ViewStyle,
  pickerBarLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
    minWidth: 0,
  } as ViewStyle,
  pickerBarIconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  } as ViewStyle,
  pickerBarTitle: {
    fontSize: 14.5,
    flex: 1,
  } as any,
  radioOutline: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.8,
  } as ViewStyle,

  // 58dp View More Notices Bar
  viewMoreBtn: {
    minHeight: 58,
    gap: 8,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    elevation: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
  } as ViewStyle,
  viewMoreLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
    minWidth: 0,
  } as ViewStyle,
  viewMoreIconBox: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  } as ViewStyle,
  viewMoreTxt: {
    flex: 1,
    fontSize: 14,
  } as any,
});
