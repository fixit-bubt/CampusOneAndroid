import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  Image,
  StyleSheet,
  ActivityIndicator,
  DeviceEventEmitter,
  type ViewStyle,
  type ImageSourcePropType,
} from 'react-native';
import { useNavigation, useIsFocused } from '@react-navigation/native';
import { useFocusRefresh } from '../../hooks/useFocusRefresh';
import { Feather } from '@expo/vector-icons';
import { useTheme } from '../../hooks/useTheme';
import { useAuth } from '../../store/authStore';
import { useT } from '../../i18n';
import { FontFamily, SectorColors } from '../../theme';
import { SegmentedTabs, type TabItem } from '../ui/SegmentedTabs';
import { supabase } from '../../lib/supabase';
import { formatDate } from '../../utils/format';
import { getCache, getCacheSync, hasCacheSync, setCache, CacheKeys, withTimeout } from '../../services/cacheService';
import { markAnnouncementAsRead } from '../../services/announcementService';

export type CommunityTab = 'Notices' | 'Clubs' | 'Events';

interface CommunityItem {
  id: string;
  rawId?: string;
  category: 'Notice' | 'Event' | 'Club Update';
  source: string;
  title: string;
  body: string;
  date: string;
  rawDate: string;
  imageSource: ImageSourcePropType | null;
  sectorColor: string;
  icon: keyof typeof Feather.glyphMap;
  route: string;
  params?: any;
}

const BANNERS_MAP: Record<string, ImageSourcePropType> = {
  'blood-drive.jpg': require('../../../assets/banners/blood-drive.jpg'),
  'convocation-2026.jpg': require('../../../assets/banners/convocation-2026.jpg'),
  'exam-routine.jpg': require('../../../assets/banners/exam-routine.jpg'),
  'hackathon-2026.jpg': require('../../../assets/banners/hackathon-2026.jpg'),
};

function resolveNewsImage(rawUrl?: string | null): ImageSourcePropType | null {
  if (!rawUrl) return null;
  const cleaned = rawUrl.trim();
  const filename = cleaned.split('/').pop()?.split('?')[0] || '';
  if (filename && BANNERS_MAP[filename]) {
    return BANNERS_MAP[filename];
  }
  if (cleaned.startsWith('http://') || cleaned.startsWith('https://')) {
    return { uri: cleaned };
  }
  if (cleaned.startsWith('/')) {
    return { uri: `https://campusonebubt.vercel.app${cleaned}` };
  }
  if (cleaned.startsWith('notices/') || cleaned.startsWith('storage/')) {
    const withoutStorage = cleaned.replace(/^storage\//, '').replace(/^\/+/, '');
    return { uri: `https://www.bubt.edu.bd/storage/${withoutStorage}` };
  }
  if (cleaned.startsWith('uploads/')) {
    return { uri: `https://www.bubt.edu.bd/${cleaned}` };
  }
  return null;
}

const DEFAULT_NEWS: CommunityItem[] = [
  {
    id: 'def-hackathon',
    category: 'Event',
    source: 'Campus Auditorium',
    title: 'Innovate & Code: BUBT Inter-University Hackathon 2026',
    body: 'Annual 36-hour hackathon with students across national universities competing in AI, Web, and Mobile tracks.',
    date: 'Oct 23, 2026',
    rawDate: '2026-10-23',
    imageSource: BANNERS_MAP['hackathon-2026.jpg'],
    sectorColor: SectorColors.events,
    icon: 'calendar',
    route: 'EventsBrowse',
  },
  {
    id: 'def-exam',
    category: 'Notice',
    source: 'Controller of Examinations',
    title: 'Tri-Semester Final Examination Routine Published',
    body: 'Official schedule for undergraduate and graduate programs. Check section timing and room allocation.',
    date: 'Oct 15, 2026',
    rawDate: '2026-10-15',
    imageSource: BANNERS_MAP['exam-routine.jpg'],
    sectorColor: SectorColors.announce,
    icon: 'bell',
    route: 'Announcements',
  },
  {
    id: 'def-convocation',
    category: 'Notice',
    source: 'Office of the Registrar',
    title: '10th Convocation Ceremony - Registration Open',
    body: 'Graduating students are requested to complete online registration and cap & gown sizing before the deadline.',
    date: 'Oct 09, 2026',
    rawDate: '2026-10-09',
    imageSource: BANNERS_MAP['convocation-2026.jpg'],
    sectorColor: SectorColors.announce,
    icon: 'bell',
    route: 'Announcements',
  },
  {
    id: 'def-club',
    category: 'Club Update',
    source: 'BUBT IT Club',
    title: 'Spring Executive Panel & Workshop Series Announced',
    body: 'Join hands-on sessions in Cloud Architecture, Competitive Programming, and UI/UX Design this semester.',
    date: 'Oct 12, 2026',
    rawDate: '2026-10-12',
    imageSource: null,
    sectorColor: SectorColors.clubs,
    icon: 'users',
    route: 'Clubs',
  },
  {
    id: 'def-blood',
    category: 'Event',
    source: 'Rover Scout Group',
    title: 'Voluntary Blood Donation Drive & Free Health Camp',
    body: 'Join the annual student blood drive to support emergency patients in Mirpur and surrounding hospitals.',
    date: 'Oct 30, 2026',
    rawDate: '2026-10-30',
    imageSource: BANNERS_MAP['blood-drive.jpg'],
    sectorColor: SectorColors.blood,
    icon: 'heart',
    route: 'Blood',
  },
];

export interface HomeCommunityUpdatesProps {
  refreshTrigger?: number;
}

export function HomeCommunityUpdates({ refreshTrigger }: HomeCommunityUpdatesProps = {}) {
  const navigation = useNavigation<any>();
  const { C, isDark } = useTheme();
  const { user } = useAuth();
  const t = useT();

  const [activeTab, setActiveTab] = useState<CommunityTab>('Notices');
  const [items, setItems] = useState<CommunityItem[]>(
    () => getCacheSync<CommunityItem[]>(CacheKeys.HOME_UPDATES) ?? DEFAULT_NEWS
  );
  const [readIds, setReadIds] = useState<Set<string>>(() => {
    const uid = user?.id || 'guest';
    const cachedReads = getCacheSync<string[]>(CacheKeys.ANNOUNCEMENT_READS(uid));
    return cachedReads ? new Set(cachedReads) : new Set();
  });
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(() => !hasCacheSync(CacheKeys.HOME_UPDATES));

  const loadData = useCallback(async () => {
    // 1. Instant cache load
    const cached = await getCache<CommunityItem[]>(CacheKeys.HOME_UPDATES);
    if (cached && cached.length > 0) {
      setItems(cached);
      setLoading(false);
    }
    const uid = user?.id || 'guest';
    const cachedReads = await getCache<string[]>(CacheKeys.ANNOUNCEMENT_READS(uid));
    if (cachedReads) setReadIds(new Set(cachedReads));

    try {
      const fourMonthsAgo = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000).toISOString();
      const [annRes, evRes, clubPostsRes] = await withTimeout(
        Promise.all([
          supabase
            .from('announcements')
            .select('id, title, department, body, created_at, pinned, image_url, attachment_url, priority')
            .is('deleted_at', null)
            .gte('created_at', fourMonthsAgo)
            .order('created_at', { ascending: false })
            .limit(30),
          supabase
            .from('events')
            .select('id, title, venue, time, date, category, banner_url, description')
            .is('deleted_at', null)
            .gte('date', fourMonthsAgo.slice(0, 10))
            .order('date', { ascending: false })
            .limit(20),
          supabase
            .from('club_posts')
            .select('id, title, body, created_at, image_url, club_id, clubs(id, name, cover_url)')
            .order('created_at', { ascending: false })
            .limit(20),
        ]),
        5000
      );

      if (user?.id && annRes.data && annRes.data.length > 0) {
        const annIds = annRes.data.map((a: any) => a.id);
        supabase
          .from('announcement_reads')
          .select('announcement_id')
          .eq('user_id', user.id)
          .in('announcement_id', annIds)
          .then(({ data }) => {
            if (data) {
              const dbIds = data.map((r: any) => r.announcement_id);
              setReadIds((prev) => {
                const combined = new Set([...prev, ...dbIds]);
                setCache(CacheKeys.ANNOUNCEMENT_READS(user.id), Array.from(combined));
                return combined;
              });
            }
          });
      }

      const list: CommunityItem[] = [];

      // 1. Announcements
      if (annRes.data && annRes.data.length > 0) {
        annRes.data.forEach((a: any) => {
          const imgUrl =
            a.image_url ||
            (a.attachment_url && /\.(jpe?g|png|webp|gif)$/i.test(a.attachment_url)
              ? a.attachment_url
              : null);

          list.push({
            id: `ann-${a.id}`,
            rawId: a.id,
            category: 'Notice',
            source: a.department ? `${a.department} Dept` : 'Office of Registrar',
            title: a.title,
            body: a.body || 'Official university announcement and guidance for students.',
            date: a.created_at ? formatDate(a.created_at) : 'Recent',
            rawDate: a.created_at ? a.created_at.split('T')[0] : '',
            imageSource: resolveNewsImage(imgUrl),
            sectorColor: SectorColors.announce,
            icon: 'bell',
            route: 'AnnouncementDetail',
            params: { announcementId: a.id },
          });
        });
      }

      // 2. Events
      if (evRes.data && evRes.data.length > 0) {
        evRes.data.forEach((e: any) => {
          list.push({
            id: `ev-${e.id}`,
            category: 'Event',
            source: e.venue || 'Campus Auditorium',
            title: e.title,
            body: e.description || `${e.venue || 'Campus'}${e.time ? ` · ${e.time}` : ''}`,
            date: e.date ? formatDate(e.date) : 'Upcoming',
            rawDate: e.date || '',
            imageSource: resolveNewsImage(e.banner_url),
            sectorColor: SectorColors.events,
            icon: 'calendar',
            route: 'EventDetail',
            params: { eventId: e.id },
          });
        });
      }

      // 3. Club Posts
      if (clubPostsRes.data && clubPostsRes.data.length > 0) {
        clubPostsRes.data.forEach((cp: any) => {
          const clubData = Array.isArray(cp.clubs) ? cp.clubs[0] : cp.clubs;
          const clubName = clubData?.name || 'Campus Club';
          list.push({
            id: `club-${cp.id}`,
            category: 'Club Update',
            source: clubName,
            title: cp.title || `${clubName} Update`,
            body: cp.body || 'Latest news and activities from registered student clubs.',
            date: cp.created_at ? formatDate(cp.created_at) : 'Recent',
            rawDate: cp.created_at ? cp.created_at.split('T')[0] : '',
            imageSource: resolveNewsImage(cp.image_url || clubData?.cover_url),
            sectorColor: SectorColors.clubs,
            icon: 'users',
            route: 'ClubDetail',
            params: { clubId: cp.club_id, id: cp.club_id },
          });
        });
      }

      if (list.length > 0) {
        list.sort((a, b) => (b.rawDate || '').localeCompare(a.rawDate || ''));
        setItems(list);
        setCache(CacheKeys.HOME_UPDATES, list);
      } else if (!cached || cached.length === 0) {
        setItems(DEFAULT_NEWS);
      }
    } catch {
      if (!cached || cached.length === 0) {
        setItems(DEFAULT_NEWS);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  // 1. Instant sync of read IDs and fresh data when screen is focused
  const syncOnFocus = useCallback(() => {
    const uid = user?.id || 'guest';
    getCache<string[]>(CacheKeys.ANNOUNCEMENT_READS(uid)).then((cachedReads) => {
      if (cachedReads) setReadIds(new Set(cachedReads));
    });
    loadData();
  }, [user?.id, loadData]);
  useFocusRefresh(syncOnFocus);

  // 2. Real-time in-app broadcast listener (instant 0ms update when notice read anywhere)
  useEffect(() => {
    const sub = DeviceEventEmitter.addListener('announcement_read', ({ id }) => {
      if (id) {
        setReadIds((prev) => {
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

  // 3. Supabase Realtime. The focus effect above already does the first load.
  // A crawler run upserts hundreds of notices at once; coalesce that burst
  // into one refetch, and skip it while Home is hidden (focus reloads anyway).
  const isFocused = useIsFocused();
  const focusedRef = useRef(isFocused);
  focusedRef.current = isFocused;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleReload = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (focusedRef.current) loadData();
      }, 1500);
    };

    let channel = supabase
      .channel('home_community_live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'announcements' }, scheduleReload)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'club_posts' }, scheduleReload);
    if (user?.id) {
      channel = channel.on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'announcement_reads', filter: `user_id=eq.${user.id}` },
        (payload: any) => {
          const aid = payload?.new?.announcement_id;
          if (aid) setReadIds((prev) => (prev.has(aid) ? prev : new Set(prev).add(aid)));
        },
      );
    }
    channel.subscribe();

    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [loadData, user?.id]);

  useEffect(() => {
    if (refreshTrigger) {
      loadData();
    }
  }, [refreshTrigger, loadData]);

  // Tab counts (Unread notices count for Notices, total for Clubs and Events)
  const counts = useMemo(() => {
    const unreadNoticesCount = items.filter(
      (n) => n.category === 'Notice' && Boolean(n.rawId && !readIds.has(n.rawId))
    ).length;
    return {
      Notices: unreadNoticesCount,
      Clubs: items.filter((n) => n.category === 'Club Update').length,
      Events: items.filter((n) => n.category === 'Event').length,
    };
  }, [items, readIds]);

  // Filtered list
  const filtered = useMemo(() => {
    if (activeTab === 'Notices') return items.filter((n) => n.category === 'Notice');
    if (activeTab === 'Clubs') return items.filter((n) => n.category === 'Club Update');
    if (activeTab === 'Events') return items.filter((n) => n.category === 'Event');
    return items;
  }, [items, activeTab]);

  const tabs: TabItem<CommunityTab>[] = [
    {
      id: 'Notices',
      label: t.communityUpdates?.tabNotices ?? 'Notices',
      count: counts.Notices > 0 ? counts.Notices : undefined,
      color: SectorColors.announce,
    },
    {
      id: 'Clubs',
      label: t.communityUpdates?.tabClubs ?? 'Clubs',
      count: counts.Clubs > 0 ? counts.Clubs : undefined,
      color: SectorColors.clubs,
    },
    {
      id: 'Events',
      label: t.communityUpdates?.tabEvents ?? 'Events',
      count: counts.Events > 0 ? counts.Events : undefined,
      color: SectorColors.events,
    },
  ];

  return (
    <View style={styles.container}>
      {/* Section Header */}
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <Feather name="rss" size={13} color={C.textMuted} />
          <Text style={[styles.headerText, { color: C.textMuted, fontFamily: FontFamily.jakartaExtraBold }]} numberOfLines={1}>
            {t.communityUpdates?.header ?? 'COMMUNITY UPDATES'}
          </Text>
        </View>
        <View style={[styles.liveBadge, { backgroundColor: isDark ? 'rgba(59, 130, 246, 0.15)' : '#eff6ff' }]}>
          <View style={styles.pulseDot} />
          <Text style={[styles.liveText, { color: SectorColors.announce, fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
            {activeTab === 'Notices'
              ? (counts.Notices > 0 ? t.communityUpdates.unreadCount(counts.Notices) : t.communityUpdates.allCaughtUp)
              : (filtered.length > 99 ? '99+' : `${filtered.length} ${t.statusStrips?.metrics?.active ?? 'updates'}`)}
          </Text>
        </View>
      </View>

      {/* Segmented Tab Switcher - Standard Reusable SegmentedTabs */}
      <SegmentedTabs
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        style={{ marginBottom: 14, marginTop: 4 }}
      />

      {/* Feed List */}
      {loading ? (
        <View style={[styles.loadingBox, { backgroundColor: C.surface, borderColor: C.border }]}>
          <ActivityIndicator color={C.brand} size="small" />
        </View>
      ) : filtered.length === 0 ? (
        <View style={[styles.emptyBox, { backgroundColor: C.surface, borderColor: C.border }]}>
          <Feather name="inbox" size={24} color={C.textMuted} />
          <Text style={[styles.emptyText, { color: C.textMuted, fontFamily: FontFamily.jakartaMedium }]}>
            {t.communityUpdates?.noUpdates ?? 'No updates found for this category.'}
          </Text>
        </View>
      ) : (
        <View style={styles.listCol}>
          {filtered.slice(0, 6).map((item) => (
            <TouchableOpacity
              key={item.id}
              activeOpacity={0.75}
              onPress={() => {
                if (item.category === 'Notice' && item.rawId) {
                  setReadIds((prev) => new Set(prev).add(item.rawId!));
                  markAnnouncementAsRead(item.rawId, user?.id || 'guest');
                }
                navigation.navigate(item.route, item.params);
              }}
              style={[
                styles.card,
                {
                  backgroundColor: C.surface,
                  borderColor: C.border,
                },
              ]}
            >
              {/* Thumbnail / Category Box */}
              <View
                style={[
                  styles.thumbBox,
                  item.imageSource && !failedImages[item.id]
                    ? { backgroundColor: C.surface2, borderColor: C.border }
                    : { backgroundColor: 'transparent', borderColor: 'transparent' },
                ]}
              >
                {item.imageSource && !failedImages[item.id] ? (
                  <Image resizeMethod="resize"
                    source={item.imageSource}
                    style={styles.thumbImage}
                    resizeMode="cover"
                    onError={() => setFailedImages((prev) => ({ ...prev, [item.id]: true }))}
                  />
                ) : (
                  <View
                    style={styles.thumbFallback}
                  >
                    <Feather name={item.icon} size={32} color={C.text} />
                  </View>
                )}
              </View>

              {/* Text Column */}
              <View style={styles.cardContent}>
                {/* Meta Row: Badge · Source · Date */}
                <View style={styles.metaRow}>
                  <View
                    style={[
                      styles.catBadge,
                      {
                        backgroundColor: `${item.sectorColor}16`,
                        borderColor: `${item.sectorColor}38`,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.catBadgeText,
                        {
                          color: item.sectorColor,
                          fontFamily: FontFamily.jakartaBold,
                        },
                      ]}
                      numberOfLines={1}
                    >
                      {item.category}
                    </Text>
                  </View>
                  {item.category === 'Notice' && item.rawId && !readIds.has(item.rawId) && (
                    <View style={styles.unreadDot} />
                  )}
                  <Text style={[styles.metaDot, { color: C.textMuted }]}>·</Text>
                  <Text
                    style={[
                      styles.sourceText,
                      {
                        color: C.textMuted,
                        fontFamily: FontFamily.jakartaMedium,
                      },
                    ]}
                    numberOfLines={1}
                  >
                    {item.source}
                  </Text>
                  {item.date ? (
                    <>
                      <Text style={[styles.metaDot, { color: C.textMuted }]}>·</Text>
                      <Text
                        style={[
                          styles.dateText,
                          {
                            color: C.textMuted,
                            fontFamily: FontFamily.jakartaRegular,
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {item.date}
                      </Text>
                    </>
                  ) : null}
                </View>

                {/* Title */}
                <Text
                  style={[
                    styles.cardTitle,
                    {
                      color: C.text,
                      fontFamily: FontFamily.jakartaBold,
                    },
                  ]}
                  numberOfLines={1}
                >
                  {item.title}
                </Text>

                {/* Body Snippet */}
                <Text
                  style={[
                    styles.cardBody,
                    {
                      color: C.text2,
                      fontFamily: FontFamily.jakartaRegular,
                    },
                  ]}
                  numberOfLines={1}
                >
                  {item.body}
                </Text>
              </View>

              {/* Right Chevron */}
              <Feather name="chevron-right" size={16} color={C.textMuted} style={styles.chevron} />
            </TouchableOpacity>
          ))}

          {/* Footer action button */}
          <TouchableOpacity
            style={[styles.viewAllBtn, { backgroundColor: C.surface, borderColor: C.border }]}
            onPress={() => {
              if (activeTab === 'Notices') navigation.navigate('Announcements');
              else if (activeTab === 'Clubs') navigation.navigate('Clubs');
              else navigation.navigate('EventsBrowse');
            }}
            activeOpacity={0.75}
          >
            <Text style={[styles.viewAllTxt, { color: C.text, fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
              {activeTab === 'Notices'
                ? (t.communityUpdates?.viewAllNotices ?? 'View All Campus Notices')
                : activeTab === 'Clubs'
                ? (t.communityUpdates?.viewAllClubs ?? 'Browse All Campus Clubs')
                : (t.communityUpdates?.viewAllEvents ?? 'Explore All Varsity Events')}
            </Text>
            <Feather name="arrow-right" size={14} color={C.brand} />
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginTop: 4,
    marginBottom: 16,
  } as ViewStyle,

  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
    paddingHorizontal: 2,
  } as ViewStyle,

  headerLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  } as ViewStyle,

  headerText: {
    fontSize: 11,
    letterSpacing: 0.8,
    flexShrink: 1,
  },

  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
    flexShrink: 0,
    maxWidth: '50%',
  } as ViewStyle,

  pulseDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: SectorColors.announce,
  },

  liveText: {
    fontSize: 10.5,
    flexShrink: 1,
  },

  loadingBox: {
    padding: 24,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  } as ViewStyle,

  emptyBox: {
    padding: 24,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  } as ViewStyle,

  emptyText: {
    fontSize: 12,
  },

  listCol: {
    gap: 9,
  } as ViewStyle,

  card: {
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 16,
    borderWidth: 1,
    gap: 12,
    overflow: 'hidden',
  } as ViewStyle,

  thumbBox: {
    width: 48,
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
  } as ViewStyle,

  thumbImage: {
    width: '100%',
    height: '100%',
  },

  thumbFallback: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  } as ViewStyle,

  cardContent: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
  } as ViewStyle,

  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginBottom: 2,
  } as ViewStyle,

  catBadge: {
    paddingVertical: 1.5,
    paddingHorizontal: 6,
    borderRadius: 6,
    borderWidth: 1,
    flexShrink: 0,
  } as ViewStyle,

  catBadgeText: {
    fontSize: 9.5,
  },

  unreadDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: SectorColors.announce,
    marginLeft: 1,
    marginRight: 1,
  } as ViewStyle,

  metaDot: {
    fontSize: 10,
  },

  sourceText: {
    fontSize: 10.5,
    flexShrink: 1,
  },

  dateText: {
    fontSize: 10.5,
    flexShrink: 0,
  },

  cardTitle: {
    fontSize: 13,
    lineHeight: 17,
  },

  cardBody: {
    fontSize: 11.5,
    lineHeight: 15,
    marginTop: 1,
  },

  chevron: {
    marginLeft: 2,
  },

  viewAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 58,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 16,
    borderWidth: 1,
    marginTop: 6,
  } as ViewStyle,

  viewAllTxt: {
    fontSize: 14,
    flexShrink: 1,
  },
});
