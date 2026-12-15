import { useState, useEffect, useCallback, useMemo } from 'react';
import { View, Text, TouchableOpacity, Modal, ScrollView, StyleSheet } from 'react-native';
import { useNavigation, useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../store/authStore';
import { useTheme } from '../../hooks/useTheme';
import { useT } from '../../i18n';
import { AnimatedIcon } from '../ui/AnimatedIcon';
import { getMyReports } from '../../services/reportsService';
import { getSavedListingIds } from '../../services/marketService';
import { getCache, getCacheSync, setCache, CacheKeys, withTimeout } from '../../services/cacheService';
import type { Report } from '../../types/database';
import {
  nextDeparture,
  prayerState,
  formatTime12,
  fmtCountdown,
  minutesToHHMM,
  busCycleProgress,
  prayerIntervalProgress,
  nowDhakaMinutes,
  type PrayerItem,
} from '../../utils/transitPrayer';
import { localToday } from '../../utils/format';
import { FontFamily, SectorColors } from '../../theme';
import { useFocusRefresh } from '../../hooks/useFocusRefresh';

export type StatusStripId =
  | 'reports'
  | 'bus'
  | 'prayer'
  | 'blood'
  | 'rides'
  | 'market'
  | 'lostfound'
  | 'jobs'
  | 'study'
  | 'events'
  | 'clubs'
  | 'medical'
  | 'directory'
  | 'faculty'
  | 'routines'
  | 'calendar'
  | 'pdfmaker'
  | 'coverpage'
  | 'cgpa';

interface StatusStripOption {
  id: StatusStripId;
  title: string;
  subtitle: string;
  icon: keyof typeof Feather.glyphMap;
  color: string;
}

export const ALL_STATUS_STRIPS: StatusStripOption[] = [
  {
    id: 'reports',
    title: 'Reports',
    subtitle: 'Campus issue reporting and maintenance tracking',
    icon: 'alert-circle',
    color: SectorColors.reports,
  },
  {
    id: 'bus',
    title: 'Bus',
    subtitle: 'Upcoming departures and real-time route countdowns',
    icon: 'truck',
    color: SectorColors.bus,
  },
  {
    id: 'prayer',
    title: 'Prayer',
    subtitle: 'Daily Salah prayer times and Azan countdowns',
    icon: 'sun',
    color: SectorColors.prayer,
  },
  {
    id: 'blood',
    title: 'Blood',
    subtitle: 'Urgent blood requests and active campus donors',
    icon: 'heart',
    color: SectorColors.blood,
  },
  {
    id: 'rides',
    title: 'Rides',
    subtitle: 'Campus ride sharing, offers, and seat availability',
    icon: 'navigation',
    color: SectorColors.ride,
  },
  {
    id: 'market',
    title: 'Market',
    subtitle: 'Buy and sell student books, devices, and course items',
    icon: 'shopping-bag',
    color: SectorColors.market,
  },
  {
    id: 'lostfound',
    title: 'Lost & Found',
    subtitle: 'Report lost campus belongings and claimed items',
    icon: 'search',
    color: SectorColors.lostfound,
  },
  {
    id: 'jobs',
    title: 'Jobs',
    subtitle: 'Campus recruitment, internships, and student jobs',
    icon: 'briefcase',
    color: SectorColors.jobs,
  },
  {
    id: 'study',
    title: 'Study Hub',
    subtitle: 'Department course materials, notes, and CR files',
    icon: 'book-open',
    color: SectorColors.study,
  },
  {
    id: 'events',
    title: 'Events',
    subtitle: 'University events, workshops, hackathons, and RSVPs',
    icon: 'calendar',
    color: SectorColors.events,
  },
  {
    id: 'clubs',
    title: 'Clubs',
    subtitle: 'Student club activities, memberships, and news',
    icon: 'users',
    color: SectorColors.clubs,
  },
  {
    id: 'medical',
    title: 'Medical',
    subtitle: 'Doctor availability, hours, and campus clinic duty',
    icon: 'activity',
    color: SectorColors.medical,
  },
  {
    id: 'directory',
    title: 'Directory',
    subtitle: 'BUBT student directory and peer connection requests',
    icon: 'user',
    color: SectorColors.directory,
  },
  {
    id: 'faculty',
    title: 'Faculty',
    subtitle: 'Find teachers, supervisors, and department heads',
    icon: 'user-check',
    color: SectorColors.faculty,
  },
  {
    id: 'routines',
    title: 'Routines',
    subtitle: 'Intake schedules, class timings, and exam routines',
    icon: 'clock',
    color: SectorColors.routines,
  },
  {
    id: 'calendar',
    title: 'Calendar',
    subtitle: 'Semester schedule, university breaks, and holidays',
    icon: 'calendar',
    color: SectorColors.calendar,
  },
  {
    id: 'pdfmaker',
    title: 'PDF Maker',
    subtitle: 'Merge, compress, and organize coursework PDFs',
    icon: 'file',
    color: SectorColors.pdfmaker,
  },
  {
    id: 'coverpage',
    title: 'Cover Page',
    subtitle: 'Instant assignment front page cover generator',
    icon: 'file-text',
    color: SectorColors.coverpage,
  },
  {
    id: 'cgpa',
    title: 'CGPA Calc',
    subtitle: 'Calculate semester GPA and overall cumulative CGPA',
    icon: 'percent',
    color: '#0e9c8a',
  },
];

export const DEFAULT_STATUS_STRIP_IDS: StatusStripId[] = ['reports', 'bus', 'prayer'];

const inMemorySelectedStrips: Record<string, StatusStripId[]> = {};

// Exact row counts: fetching rows with .limit(50) capped every figure at 50.
const HEAD = { count: 'exact' as const, head: true };
async function countOf(q: PromiseLike<{ count: number | null; error: unknown }>): Promise<number | null> {
  const r = await q;
  return r.error ? null : (r.count ?? 0);
}
// All counts, or null if any query failed (then the cached figures stay).
function allCounted(vals: (number | null)[]): number[] | null {
  return vals.some((v) => v === null) ? null : (vals as number[]);
}

async function fetchMarketStats(uid: string) {
  const vals = await Promise.all([
    countOf(supabase.from('listings').select('id', HEAD)),
    countOf(supabase.from('listings').select('id', HEAD).eq('status', 'Available')),
    getSavedListingIds(uid).then((ids) => ids.length).catch(() => 0),
  ]);
  const n = allCounted(vals);
  if (!n) return null;
  const [total, active, saved] = n;
  return { total, active, saved };
}

async function fetchLostStats(uid: string) {
  const vals = await Promise.all([
    countOf(supabase.from('lost_found_items').select('id', HEAD).eq('status', 'Open').eq('type', 'Lost').is('deleted_at', null)),
    countOf(supabase.from('lost_found_items').select('id', HEAD).eq('status', 'Open').eq('type', 'Found').is('deleted_at', null)),
    countOf(supabase.from('claims').select('id', HEAD).eq('claimant_id', uid)),
  ]);
  const n = allCounted(vals);
  if (!n) return null;
  const [lost, found, claims] = n;
  return { lost, found, claims };
}

async function fetchJobStats(uid: string, today: string) {
  const open = () => supabase.from('jobs').select('id', HEAD).gte('deadline', today).is('deleted_at', null);
  const vals = await Promise.all([
    countOf(open()),
    countOf(open().eq('job_type', 'internship')),
    countOf(supabase.from('job_applications').select('id', HEAD).eq('student_id', uid)),
  ]);
  const n = allCounted(vals);
  if (!n) return null;
  const [openCount, interns, applied] = n;
  return { open: openCount, interns, applied };
}

async function fetchStudyStats(uid: string) {
  const vals = await Promise.all([
    countOf(supabase.from('study_materials').select('id', HEAD)),
    countOf(supabase.from('study_question_bank').select('id', HEAD)),
    countOf(supabase.from('study_bookmarks').select('item_id', HEAD).eq('user_id', uid)),
  ]);
  const n = allCounted(vals);
  if (!n) return null;
  const [notes, files, saved] = n;
  return { notes, files, saved };
}

async function fetchEventStats(uid: string, today: string) {
  const weekEnd = addDaysISO(today, 6);
  const upcoming = () => supabase.from('events').select('id', HEAD).gte('date', today).is('deleted_at', null);
  const vals = await Promise.all([
    countOf(upcoming()),
    countOf(upcoming().lte('date', weekEnd)),
    countOf(
      supabase.from('event_rsvps').select('event_id, events!inner(date)', HEAD)
        .eq('user_id', uid).gte('events.date', today),
    ),
  ]);
  const n = allCounted(vals);
  if (!n) return null;
  const [up, thisWeek, going] = n;
  return { upcoming: up, thisWeek, going };
}

async function fetchClubStats(uid: string) {
  const vals = await Promise.all([
    countOf(supabase.from('clubs').select('id', HEAD).eq('is_active', true)),
    countOf(supabase.from('club_members').select('id', HEAD).eq('user_id', uid)),
    countOf(supabase.from('club_posts').select('id', HEAD)),
  ]);
  const n = allCounted(vals);
  if (!n) return null;
  const [total, joined, posts] = n;
  return { total, joined, posts };
}

async function fetchFacultyStats() {
  const vals = await Promise.all([
    countOf(supabase.from('faculty').select('id', HEAD)),
    countOf(supabase.from('faculty').select('id', HEAD).eq('is_accepting_research', true)),
  ]);
  const n = allCounted(vals);
  if (!n) return null;
  const [total, mentors] = n;
  return { total, mentors };
}

// Calendar arithmetic on a YYYY-MM-DD Dhaka date, independent of device TZ.
function addDaysISO(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

const STORAGE_KEY = (uid?: string) => `@campusone_status_strips_${uid || 'guest'}`;

interface BusRouteData {
  id: string;
  name: string;
  to_departures: string[];
  from_departures: string[];
}

interface StripPillProps {
  id?: StatusStripId;
  icon?: keyof typeof Feather.glyphMap;
  color?: string;
  title: string;
  onPress: () => void;
  borderRightColor: string;
  textColor: string;
  chevronColor: string;
}

function StripPill({
  id,
  title,
  onPress,
  borderRightColor,
  textColor,
  chevronColor,
}: StripPillProps) {
  const t = useT();
  const displayTitle = (id && t.statusStrips?.titles?.[id]) || title;
  return (
    <TouchableOpacity
      activeOpacity={0.8}
      onPress={onPress}
      style={[styles.leftPill, { borderRightColor }]}
    >
      <Text style={[styles.pillText, { color: textColor }]} numberOfLines={1}>
        {displayTitle}
      </Text>
      <Feather name="chevron-right" size={13} color={chevronColor} />
    </TouchableOpacity>
  );
}

export function HomeStatusStrips({ refreshTrigger }: { refreshTrigger?: number }) {
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { C, isDark } = useTheme();
  const { user, profile } = useAuth();
  const t = useT();
  const M = (t.statusStrips?.metrics ?? {}) as Record<string, string>;
  const uid = user?.id || 'guest';

  const [selectedStrips, setSelectedStrips] = useState<StatusStripId[]>(
    () => inMemorySelectedStrips[uid] ?? DEFAULT_STATUS_STRIP_IDS
  );
  const [modalVisible, setModalVisible] = useState(false);
  const [tempSelected, setTempSelected] = useState<StatusStripId[]>(
    () => inMemorySelectedStrips[uid] ?? DEFAULT_STATUS_STRIP_IDS
  );

  // Synchronously initialize stats from memory cache if available
  const initialCache = getCacheSync<any>(CacheKeys.HOME_STATUS(uid));

  // Feature stats states
  const [reports, setReports] = useState<Report[]>(() => initialCache?.reports ?? []);
  const [busRoutes, setBusRoutes] = useState<BusRouteData[]>(() => initialCache?.busRoutes ?? []);
  const [savedBusRoutes, setSavedBusRoutes] = useState<string[]>(() => initialCache?.savedBusRoutes ?? []);
  const [prayerList, setPrayerList] = useState<PrayerItem[]>(() => initialCache?.prayerList ?? []);
  const [bloodStats, setBloodStats] = useState<{ urgent: number; total: number; donors: number }>(
    () => initialCache?.bloodStats ?? { urgent: 0, total: 0, donors: 0 }
  );
  const [rideStats, setRideStats] = useState<{ offers: number; requests: number; seats: number }>(
    () => initialCache?.rideStats ?? { offers: 0, requests: 0, seats: 0 }
  );
  const [marketStats, setMarketStats] = useState<{ total: number; active: number; saved: number }>(
    () => initialCache?.marketStats ?? { total: 0, active: 0, saved: 0 }
  );
  const [lostStats, setLostStats] = useState<{ lost: number; found: number; claims: number }>(
    () => initialCache?.lostStats ?? { lost: 0, found: 0, claims: 0 }
  );
  const [jobStats, setJobStats] = useState<{ open: number; interns: number; applied: number }>(
    () => initialCache?.jobStats ?? { open: 0, interns: 0, applied: 0 }
  );
  const [studyStats, setStudyStats] = useState<{ notes: number; files: number; saved: number }>(
    () => initialCache?.studyStats ?? { notes: 0, files: 0, saved: 0 }
  );
  const [eventStats, setEventStats] = useState<{ upcoming: number; thisWeek: number; going: number }>(
    () => initialCache?.eventStats ?? { upcoming: 0, thisWeek: 0, going: 0 }
  );
  const [clubStats, setClubStats] = useState<{ total: number; joined: number; posts: number }>(
    () => initialCache?.clubStats ?? { total: 0, joined: 0, posts: 0 }
  );
  const [doctorStats, setDoctorStats] = useState<{ onDuty: number; total: number }>(
    () => initialCache?.doctorStats ?? { onDuty: 0, total: 0 }
  );
  const [facultyStats, setFacultyStats] = useState<{ total: number; mentors: number }>(
    () => initialCache?.facultyStats ?? { total: 0, mentors: 0 }
  );

  const [tick, setTick] = useState(0);

  // Load custom 3-strip preferences
  useEffect(() => {
    (async () => {
      try {
        const saved = await AsyncStorage.getItem(STORAGE_KEY(user?.id));
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.length === 3) {
            inMemorySelectedStrips[uid] = parsed;
            setSelectedStrips(parsed);
            setTempSelected(parsed);
          }
        }
      } catch {
        // quiet fallback
      }
    })();
  }, [user?.id, uid]);

  // Initial and refresh data fetch
  const loadData = useCallback(async () => {
    if (!user) return;

    // 1. Instant cache load
    const cached = await getCache<any>(CacheKeys.HOME_STATUS(user.id));
    if (cached) {
      if (cached.reports) setReports(cached.reports);
      if (cached.busRoutes) setBusRoutes(cached.busRoutes);
      if (cached.savedBusRoutes) setSavedBusRoutes(cached.savedBusRoutes);
      if (cached.prayerList) setPrayerList(cached.prayerList);
      if (cached.bloodStats) setBloodStats(cached.bloodStats);
      if (cached.rideStats) setRideStats(cached.rideStats);
      if (cached.marketStats) setMarketStats(cached.marketStats);
      if (cached.lostStats) setLostStats(cached.lostStats);
      if (cached.jobStats) setJobStats(cached.jobStats);
      if (cached.studyStats) setStudyStats(cached.studyStats);
      if (cached.eventStats) setEventStats(cached.eventStats);
      if (cached.clubStats) setClubStats(cached.clubStats);
      if (cached.doctorStats) setDoctorStats(cached.doctorStats);
      if (cached.facultyStats) setFacultyStats(cached.facultyStats);
    }

    try {
      const todayISO = localToday();
      const staleCutoff = new Date(Date.now() - 21 * 86400000).toISOString();

      const needed = new Set(selectedStrips);

      const [
        repRes,
        busRes,
        savedBusRes,
        prayRes,
        bloodReqRes,
        donorsRes,
        ridesRes,
        marketRes,
        lostRes,
        jobsRes,
        studyRes,
        eventsRes,
        clubsRes,
        docRes,
        facRes,
      ] = await withTimeout(
        Promise.all([
          needed.has('reports') ? getMyReports(user.id) : Promise.resolve({ ok: false, data: [] as Report[] }),
          needed.has('bus') ? supabase.from('bus_routes').select('id, name, to_departures, from_departures').eq('active', true).limit(50) : Promise.resolve({ data: null, error: null }),
          needed.has('bus') ? supabase.from('saved_bus_routes').select('route_id').eq('user_id', user.id).limit(50) : Promise.resolve({ data: null, error: null }),
          needed.has('prayer') ? supabase.from('prayer_times').select('en, azan, key').order('sort').limit(20) : Promise.resolve({ data: null, error: null }),
          needed.has('blood') ? supabase.from('blood_requests').select('id, urgency').is('fulfilled_at', null).gte('created_at', staleCutoff).limit(500) : Promise.resolve({ data: null, error: null }),
          needed.has('blood') ? supabase.from('donors').select('*', { count: 'exact', head: true }) : Promise.resolve({ count: null, error: null }),
          needed.has('rides') ? supabase.from('rides').select('id, post_type, seats_total, seats_available').gte('date', todayISO).limit(500) : Promise.resolve({ data: null, error: null }),
          needed.has('market') ? fetchMarketStats(user.id) : Promise.resolve(null),
          needed.has('lostfound') ? fetchLostStats(user.id) : Promise.resolve(null),
          needed.has('jobs') ? fetchJobStats(user.id, todayISO) : Promise.resolve(null),
          needed.has('study') ? fetchStudyStats(user.id) : Promise.resolve(null),
          needed.has('events') ? fetchEventStats(user.id, todayISO) : Promise.resolve(null),
          needed.has('clubs') ? fetchClubStats(user.id) : Promise.resolve(null),
          needed.has('medical') ? supabase.from('doctors').select('id, is_on_leave').eq('active', true).limit(50) : Promise.resolve({ data: null, error: null }),
          needed.has('faculty') ? fetchFacultyStats() : Promise.resolve(null),
        ]),
        5000
      );

      const nextReports = repRes.ok ? repRes.data : (cached?.reports ?? []);
      const nextBusRoutes = busRes.data
        ? busRes.data.map((r: any) => ({
            id: r.id,
            name: r.name,
            to_departures: r.to_departures ?? [],
            from_departures: r.from_departures ?? [],
          }))
        : (cached?.busRoutes ?? []);
      const nextSavedBus = savedBusRes.data
        ? savedBusRes.data.map((r: any) => r.route_id)
        : (cached?.savedBusRoutes ?? []);
      const nextPrayer = prayRes.data
        ? prayRes.data.filter((p: any) => p.key !== 'jummah')
        : (cached?.prayerList ?? []);

      let nextBlood = cached?.bloodStats ?? { urgent: 0, total: 0, donors: 0 };
      if (bloodReqRes.data) {
        const reqs = bloodReqRes.data;
        const urgent = reqs.filter((r: any) => r.urgency === 'Urgent').length;
        const total = reqs.length;
        const donors = donorsRes.count ?? 0;
        nextBlood = { urgent, total, donors };
      }

      // Rides stats
      let nextRides = cached?.rideStats ?? { offers: 0, requests: 0, seats: 0 };
      if (ridesRes.data) {
        const offers = ridesRes.data.filter((r: any) => r.post_type === 'offer').length;
        const requests = ridesRes.data.filter((r: any) => r.post_type === 'request').length;
        const seats = ridesRes.data.reduce((sum: number, r: any) => sum + (r.seats_available ?? r.seats_total ?? 1), 0);
        nextRides = { offers, requests, seats };
      }

      const nextMarket = marketRes ?? cached?.marketStats ?? { total: 0, active: 0, saved: 0 };
      const nextLost = lostRes ?? cached?.lostStats ?? { lost: 0, found: 0, claims: 0 };
      const nextJobs = jobsRes ?? cached?.jobStats ?? { open: 0, interns: 0, applied: 0 };
      const nextStudy = studyRes ?? cached?.studyStats ?? { notes: 0, files: 0, saved: 0 };
      const nextEvents = eventsRes ?? cached?.eventStats ?? { upcoming: 0, thisWeek: 0, going: 0 };
      const nextClubs = clubsRes ?? cached?.clubStats ?? { total: 0, joined: 0, posts: 0 };

      // Medical stats
      let nextDoc = cached?.doctorStats ?? { onDuty: 0, total: 0 };
      if (docRes.data) {
        const total = docRes.data.length;
        const onDuty = docRes.data.filter((d: any) => !d.is_on_leave).length;
        nextDoc = { onDuty, total };
      }

      const nextFac = facRes ?? cached?.facultyStats ?? { total: 0, mentors: 0 };

      if (needed.has('reports')) setReports(nextReports);
      if (needed.has('bus')) {
        setBusRoutes(nextBusRoutes);
        setSavedBusRoutes(nextSavedBus);
      }
      if (needed.has('prayer')) setPrayerList(nextPrayer);
      if (needed.has('blood')) setBloodStats(nextBlood);
      if (needed.has('rides')) setRideStats(nextRides);
      if (needed.has('market')) setMarketStats(nextMarket);
      if (needed.has('lostfound')) setLostStats(nextLost);
      if (needed.has('jobs')) setJobStats(nextJobs);
      if (needed.has('study')) setStudyStats(nextStudy);
      if (needed.has('events')) setEventStats(nextEvents);
      if (needed.has('clubs')) setClubStats(nextClubs);
      if (needed.has('medical')) setDoctorStats(nextDoc);
      if (needed.has('faculty')) setFacultyStats(nextFac);

      setCache(CacheKeys.HOME_STATUS(user.id), {
        reports: nextReports,
        busRoutes: nextBusRoutes,
        savedBusRoutes: nextSavedBus,
        prayerList: nextPrayer,
        bloodStats: nextBlood,
        rideStats: nextRides,
        marketStats: nextMarket,
        lostStats: nextLost,
        jobStats: nextJobs,
        studyStats: nextStudy,
        eventStats: nextEvents,
        clubStats: nextClubs,
        doctorStats: nextDoc,
        facultyStats: nextFac,
      });
    } catch {
      // quiet fallback
    }
  }, [user, selectedStrips]);

  useFocusRefresh(loadData);

  useEffect(() => {
    if (refreshTrigger) {
      loadData();
    }
  }, [refreshTrigger, loadData]);

  const isFocused = useIsFocused();

  // Local 15-second tick loop to recalculate countdowns and progress bars (pauses when offscreen)
  useEffect(() => {
    if (!isFocused) return;
    const timer = setInterval(() => {
      setTick((t) => t + 1);
    }, 15000);
    return () => clearInterval(timer);
  }, [isFocused]);

  // Reports calculations
  const reportCounts = useMemo(() => {
    const open = reports.filter((r) => r.status === 'Open').length;
    const inProgress = reports.filter((r) => r.status === 'In Progress').length;
    const resolved = reports.filter((r) => r.status === 'Resolved').length;
    return { open, inProgress, resolved };
  }, [reports]);

  // Bus calculations
  const { nextBus, busProgress } = useMemo(() => {
    void tick;
    const pool =
      savedBusRoutes.length > 0
        ? busRoutes.filter((r) => savedBusRoutes.includes(r.id))
        : busRoutes;

    const dhakaH = Math.floor(nowDhakaMinutes() / 60);
    const departures = pool
      .map((r) => {
        const times = dhakaH >= 12
          ? (r.from_departures?.length ? r.from_departures : r.to_departures)
          : (r.to_departures?.length ? r.to_departures : r.from_departures);
        const d = nextDeparture(times ?? []);
        return d ? { route: r, ...d } : null;
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) => a.wait - b.wait);

    const best = departures[0] || null;
    const progress = best ? busCycleProgress(best.wait) : 0;
    return { nextBus: best, busProgress: progress };
  }, [busRoutes, savedBusRoutes, tick]);

  // Prayer calculations
  const { nextPrayer, prayerSt, prayerProgress } = useMemo(() => {
    void tick;
    if (!prayerList.length) {
      return { nextPrayer: null, prayerSt: null, prayerProgress: 25 };
    }
    const st = prayerState(prayerList);
    const next = st?.next || null;
    const progress = st
      ? prayerIntervalProgress(prayerList, st.currentIdx, next, st.wait)
      : 25;
    return { nextPrayer: next, prayerSt: st, prayerProgress: progress };
  }, [prayerList, tick]);

  // Customization modal handlers
  const handleOpenModal = () => {
    setTempSelected(selectedStrips);
    setModalVisible(true);
  };

  const handleToggle = (id: StatusStripId) => {
    if (tempSelected.includes(id)) {
      setTempSelected((prev) => prev.filter((item) => item !== id));
    } else {
      if (tempSelected.length < 3) {
        setTempSelected((prev) => [...prev, id]);
      } else {
        // Swap oldest selected card
        setTempSelected((prev) => [...prev.slice(1), id]);
      }
    }
  };

  const handleSavePreferences = async () => {
    if (tempSelected.length !== 3) return;
    try {
      await AsyncStorage.setItem(STORAGE_KEY(user?.id), JSON.stringify(tempSelected));
      inMemorySelectedStrips[uid] = tempSelected;
      setSelectedStrips(tempSelected);
    } catch {
      // quiet fallback
    }
    setModalVisible(false);
  };

  // Render individual strip by ID with 100% Zero-Spill Safe Labels (<7 chars)
  const renderStrip = (id: StatusStripId) => {
    switch (id) {
      case 'reports':
        return (
          <View key="reports" style={[styles.strip, { backgroundColor: C.surface, borderColor: C.border }]}>
            <StripPill id={id}
              icon="alert-circle"
              color={SectorColors.reports}
              title="Reports"
              onPress={() => navigation.navigate('MyReports')}
              borderRightColor={C.border}
              textColor={C.text}
              chevronColor={C.textMuted}
            />

            <View style={styles.metricsRow}>
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('MyReports')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{reportCounts.open}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.open}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('MyReports')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{reportCounts.inProgress}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.pending}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('MyReports')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{reportCounts.resolved}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.resolved}</Text>
              </TouchableOpacity>
            </View>
          </View>
        );

      case 'bus':
        return (
          <View key="bus" style={[styles.strip, { backgroundColor: C.surface, borderColor: C.border }]}>
            <StripPill id={id}
              icon="truck"
              color={SectorColors.bus}
              title="Bus"
              onPress={() => navigation.navigate('Bus')}
              borderRightColor={C.border}
              textColor={C.text}
              chevronColor={C.textMuted}
            />

            <View style={styles.metricsRow}>
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Bus')} style={styles.metricCol}>
                <Text style={[styles.metricValText, { color: C.text }]} numberOfLines={1}>
                  {nextBus ? nextBus.route.name.split(' ')[0] : M.all}
                </Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.route}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Bus')} style={styles.metricCol}>
                <Text style={[styles.metricValText, { color: C.text }]} numberOfLines={1}>
                  {nextBus ? formatTime12(minutesToHHMM(nextBus.mins)) : '--:--'}
                </Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.departs}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Bus')} style={styles.metricCol}>
                <Text style={[styles.metricValText, { color: C.text }]} numberOfLines={1}>
                  {nextBus ? (nextBus.tomorrow ? M.tomorrow : fmtCountdown(nextBus.wait)) : M.noBus}
                </Text>
                <View style={[styles.progressTrack, { backgroundColor: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.08)' }]}>
                  <View style={[styles.progressBar, { width: `${busProgress}%`, backgroundColor: SectorColors.bus }]} />
                </View>
              </TouchableOpacity>
            </View>
          </View>
        );

      case 'prayer':
        return (
          <View key="prayer" style={[styles.strip, { backgroundColor: C.surface, borderColor: C.border }]}>
            <StripPill id={id}
              icon="sun"
              color={SectorColors.prayer}
              title="Prayer"
              onPress={() => navigation.navigate('Prayer')}
              borderRightColor={C.border}
              textColor={C.text}
              chevronColor={C.textMuted}
            />

            <View style={styles.metricsRow}>
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Prayer')} style={styles.metricCol}>
                <Text style={[styles.metricValText, { color: C.text }]} numberOfLines={1}>
                  {nextPrayer ? (t.statusStrips?.prayerNames?.[nextPrayer.key ?? ''] ?? nextPrayer.en) : t.statusStrips?.titles?.prayer}
                </Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.salah}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Prayer')} style={styles.metricCol}>
                <Text style={[styles.metricValText, { color: C.text }]} numberOfLines={1}>
                  {nextPrayer ? formatTime12(nextPrayer.azan) : '--:--'}
                </Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.azan}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Prayer')} style={styles.metricCol}>
                <Text style={[styles.metricValText, { color: C.text }]} numberOfLines={1}>
                  {prayerSt ? (prayerSt.tomorrow ? M.tomorrow : fmtCountdown(prayerSt.wait)) : M.schedule}
                </Text>
                <View style={[styles.progressTrack, { backgroundColor: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.08)' }]}>
                  <View style={[styles.progressBar, { width: `${prayerProgress}%`, backgroundColor: SectorColors.prayer }]} />
                </View>
              </TouchableOpacity>
            </View>
          </View>
        );

      case 'blood':
        return (
          <View key="blood" style={[styles.strip, { backgroundColor: C.surface, borderColor: C.border }]}>
            <StripPill id={id}
              icon="heart"
              color={SectorColors.blood}
              title="Blood"
              onPress={() => navigation.navigate('Blood')}
              borderRightColor={C.border}
              textColor={C.text}
              chevronColor={C.textMuted}
            />

            <View style={styles.metricsRow}>
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Blood')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: bloodStats.urgent > 0 ? C.danger : C.text }]} numberOfLines={1}>
                  {bloodStats.urgent}
                </Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.urgent}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Blood')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{bloodStats.total}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.needed}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Blood')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{bloodStats.donors}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.donors}</Text>
              </TouchableOpacity>
            </View>
          </View>
        );

      case 'rides':
        return (
          <View key="rides" style={[styles.strip, { backgroundColor: C.surface, borderColor: C.border }]}>
            <StripPill id={id}
              icon="navigation"
              color={SectorColors.ride}
              title="Rides"
              onPress={() => navigation.navigate('Rides')}
              borderRightColor={C.border}
              textColor={C.text}
              chevronColor={C.textMuted}
            />

            <View style={styles.metricsRow}>
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Rides')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{rideStats.offers}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.offers}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Rides')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{rideStats.requests}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.requests}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Rides')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{rideStats.seats}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.seats}</Text>
              </TouchableOpacity>
            </View>
          </View>
        );

      case 'market':
        return (
          <View key="market" style={[styles.strip, { backgroundColor: C.surface, borderColor: C.border }]}>
            <StripPill id={id}
              icon="shopping-bag"
              color={SectorColors.market}
              title="Market"
              onPress={() => navigation.navigate('Market')}
              borderRightColor={C.border}
              textColor={C.text}
              chevronColor={C.textMuted}
            />

            <View style={styles.metricsRow}>
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Market')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{marketStats.total}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.items}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Market')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{marketStats.active}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.active}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Market')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{marketStats.saved}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.saved}</Text>
              </TouchableOpacity>
            </View>
          </View>
        );

      case 'lostfound':
        return (
          <View key="lostfound" style={[styles.strip, { backgroundColor: C.surface, borderColor: C.border }]}>
            <StripPill id={id}
              icon="search"
              color={SectorColors.lostfound}
              title="Lost"
              onPress={() => navigation.navigate('LostFoundBrowse')}
              borderRightColor={C.border}
              textColor={C.text}
              chevronColor={C.textMuted}
            />

            <View style={styles.metricsRow}>
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('LostFoundBrowse')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{lostStats.lost}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.lost}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('LostFoundBrowse')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{lostStats.found}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.found}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('LostFoundBrowse')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{lostStats.claims}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.claims}</Text>
              </TouchableOpacity>
            </View>
          </View>
        );

      case 'jobs':
        return (
          <View key="jobs" style={[styles.strip, { backgroundColor: C.surface, borderColor: C.border }]}>
            <StripPill id={id}
              icon="briefcase"
              color={SectorColors.jobs}
              title="Jobs"
              onPress={() => navigation.navigate('JobsBrowse')}
              borderRightColor={C.border}
              textColor={C.text}
              chevronColor={C.textMuted}
            />

            <View style={styles.metricsRow}>
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('JobsBrowse')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{jobStats.open}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.open}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('JobsBrowse')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{jobStats.interns}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.interns}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('JobsBrowse')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{jobStats.applied}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.applied}</Text>
              </TouchableOpacity>
            </View>
          </View>
        );

      case 'study':
        return (
          <View key="study" style={[styles.strip, { backgroundColor: C.surface, borderColor: C.border }]}>
            <StripPill id={id}
              icon="book-open"
              color={SectorColors.study}
              title="Study"
              onPress={() => navigation.navigate('StudyHub')}
              borderRightColor={C.border}
              textColor={C.text}
              chevronColor={C.textMuted}
            />

            <View style={styles.metricsRow}>
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('StudyHub')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{studyStats.notes}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.notes}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('StudyHub')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{studyStats.files}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.qBank}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('StudyHub')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{studyStats.saved}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.saved}</Text>
              </TouchableOpacity>
            </View>
          </View>
        );

      case 'events':
        return (
          <View key="events" style={[styles.strip, { backgroundColor: C.surface, borderColor: C.border }]}>
            <StripPill id={id}
              icon="calendar"
              color={SectorColors.events}
              title="Events"
              onPress={() => navigation.navigate('EventsBrowse')}
              borderRightColor={C.border}
              textColor={C.text}
              chevronColor={C.textMuted}
            />

            <View style={styles.metricsRow}>
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('EventsBrowse')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{eventStats.upcoming}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.upcoming}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('EventsBrowse')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{eventStats.thisWeek}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.thisWeek}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('EventsBrowse')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{eventStats.going}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.going}</Text>
              </TouchableOpacity>
            </View>
          </View>
        );

      case 'clubs':
        return (
          <View key="clubs" style={[styles.strip, { backgroundColor: C.surface, borderColor: C.border }]}>
            <StripPill id={id}
              icon="users"
              color={SectorColors.clubs}
              title="Clubs"
              onPress={() => navigation.navigate('Clubs')}
              borderRightColor={C.border}
              textColor={C.text}
              chevronColor={C.textMuted}
            />

            <View style={styles.metricsRow}>
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Clubs')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{clubStats.total}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.clubs}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Clubs')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{clubStats.joined}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.joined}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Clubs')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{clubStats.posts}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.posts}</Text>
              </TouchableOpacity>
            </View>
          </View>
        );

      case 'medical':
        return (
          <View key="medical" style={[styles.strip, { backgroundColor: C.surface, borderColor: C.border }]}>
            <StripPill id={id}
              icon="activity"
              color={SectorColors.medical}
              title="Medical"
              onPress={() => navigation.navigate('Medical')}
              borderRightColor={C.border}
              textColor={C.text}
              chevronColor={C.textMuted}
            />

            <View style={styles.metricsRow}>
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Medical')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: doctorStats.onDuty > 0 ? C.text : C.danger }]} numberOfLines={1}>{doctorStats.onDuty}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.onDuty}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Medical')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{doctorStats.total}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.doctors}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Medical')} style={styles.metricCol}>
                <Text style={[styles.metricValText, { color: C.text }]} numberOfLines={1}>{M.open}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.clinic}</Text>
              </TouchableOpacity>
            </View>
          </View>
        );

      case 'directory':
        return (
          <View key="directory" style={[styles.strip, { backgroundColor: C.surface, borderColor: C.border }]}>
            <StripPill id={id}
              icon="user"
              color={SectorColors.directory}
              title="Directory"
              onPress={() => navigation.navigate('Directory')}
              borderRightColor={C.border}
              textColor={C.text}
              chevronColor={C.textMuted}
            />

            <View style={styles.metricsRow}>
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Directory')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>4</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.connects}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Directory')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>1</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.requests}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Directory')} style={styles.metricCol}>
                <Text style={[styles.metricValText, { color: C.text }]} numberOfLines={1}>BUBT</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.campus}</Text>
              </TouchableOpacity>
            </View>
          </View>
        );

      case 'faculty':
        return (
          <View key="faculty" style={[styles.strip, { backgroundColor: C.surface, borderColor: C.border }]}>
            <StripPill id={id}
              icon="user-check"
              color={SectorColors.faculty}
              title="Faculty"
              onPress={() => navigation.navigate('Faculty')}
              borderRightColor={C.border}
              textColor={C.text}
              chevronColor={C.textMuted}
            />

            <View style={styles.metricsRow}>
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Faculty')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{facultyStats.total}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.teachers}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Faculty')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>{facultyStats.mentors}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.mentors}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Faculty')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>8</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.depts}</Text>
              </TouchableOpacity>
            </View>
          </View>
        );

      case 'routines': {
        const rDept = profile?.department?.trim() || 'CSE';
        const rIntake = profile?.intake?.trim() || '51';
        const rSec = profile?.section?.trim() || '2';
        return (
          <View key="routines" style={[styles.strip, { backgroundColor: C.surface, borderColor: C.border }]}>
            <StripPill id={id}
              icon="clock"
              color={SectorColors.routines}
              title="Routine"
              onPress={() => navigation.navigate('RoutinesBrowse', { initialTab: 'my_routine' })}
              borderRightColor={C.border}
              textColor={C.text}
              chevronColor={C.textMuted}
            />

            <View style={styles.metricsRow}>
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('RoutinesBrowse', { initialTab: 'my_routine' })} style={styles.metricCol}>
                <Text style={[styles.metricValText, { color: C.text }]} numberOfLines={1}>{`${rDept} ${rIntake}`}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{`Sec ${rSec}`}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('RoutinesBrowse', { initialTab: 'my_routine', subSchedule: 'class' })} style={styles.metricCol}>
                <Text style={[styles.metricValText, { color: C.brand }]} numberOfLines={1}>{M.timetable}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.visualGrid}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('RoutinesBrowse', { initialTab: 'my_routine', subSchedule: 'exam' })} style={styles.metricCol}>
                <Text style={[styles.metricValText, { color: SectorColors.routines }]} numberOfLines={1}>{M.exams}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.shiftsRooms}</Text>
              </TouchableOpacity>
            </View>
          </View>
        );
      }

      case 'calendar':
        return (
          <View key="calendar" style={[styles.strip, { backgroundColor: C.surface, borderColor: C.border }]}>
            <StripPill id={id}
              icon="calendar"
              color={SectorColors.calendar}
              title="Calendar"
              onPress={() => navigation.navigate('AcademicCalendar')}
              borderRightColor={C.border}
              textColor={C.text}
              chevronColor={C.textMuted}
            />

            <View style={styles.metricsRow}>
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('AcademicCalendar')} style={styles.metricCol}>
                <Text style={[styles.metricVal, { color: C.text }]} numberOfLines={1}>8</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.events}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('AcademicCalendar')} style={styles.metricCol}>
                <Text style={[styles.metricValText, { color: C.text }]} numberOfLines={1}>{M.midterm}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.exams}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('AcademicCalendar')} style={styles.metricCol}>
                <Text style={[styles.metricValText, { color: C.text }]} numberOfLines={1}>{M.summer}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.breaks}</Text>
              </TouchableOpacity>
            </View>
          </View>
        );

      case 'pdfmaker':
        return (
          <View key="pdfmaker" style={[styles.strip, { backgroundColor: C.surface, borderColor: C.border }]}>
            <StripPill id={id}
              icon="file"
              color={SectorColors.pdfmaker}
              title="PDF"
              onPress={() => navigation.navigate('PdfMaker')}
              borderRightColor={C.border}
              textColor={C.text}
              chevronColor={C.textMuted}
            />

            <View style={styles.metricsRow}>
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('PdfMaker')} style={styles.metricCol}>
                <Text style={[styles.metricValText, { color: C.text }]} numberOfLines={1}>{M.merge}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.files}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('PdfMaker')} style={styles.metricCol}>
                <Text style={[styles.metricValText, { color: C.text }]} numberOfLines={1}>{M.shrink}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.size}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('PdfMaker')} style={styles.metricCol}>
                <Text style={[styles.metricValText, { color: C.text }]} numberOfLines={1}>{M.scan}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.images}</Text>
              </TouchableOpacity>
            </View>
          </View>
        );

      case 'coverpage':
        return (
          <View key="coverpage" style={[styles.strip, { backgroundColor: C.surface, borderColor: C.border }]}>
            <StripPill id={id}
              icon="file-text"
              color={SectorColors.coverpage}
              title="Cover"
              onPress={() => navigation.navigate('CoverPageForm')}
              borderRightColor={C.border}
              textColor={C.text}
              chevronColor={C.textMuted}
            />

            <View style={styles.metricsRow}>
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('CoverPageForm')} style={styles.metricCol}>
                <Text style={[styles.metricValText, { color: C.text }]} numberOfLines={1}>4 Styles</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.styles}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('CoverPageForm')} style={styles.metricCol}>
                <Text style={[styles.metricValText, { color: C.text }]} numberOfLines={1}>BUBT</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.format}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('CoverPageForm')} style={styles.metricCol}>
                <Text style={[styles.metricValText, { color: C.text }]} numberOfLines={1}>{M.instant}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.maker}</Text>
              </TouchableOpacity>
            </View>
          </View>
        );

      case 'cgpa':
        return (
          <View key="cgpa" style={[styles.strip, { backgroundColor: C.surface, borderColor: C.border }]}>
            <StripPill id={id}
              icon="percent"
              color="#0e9c8a"
              title="CGPA"
              onPress={() => navigation.navigate('Cgpa')}
              borderRightColor={C.border}
              textColor={C.text}
              chevronColor={C.textMuted}
            />

            <View style={styles.metricsRow}>
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Cgpa')} style={styles.metricCol}>
                <Text style={[styles.metricValText, { color: C.text }]} numberOfLines={1}>4.00</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.target}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Cgpa')} style={styles.metricCol}>
                <Text style={[styles.metricValText, { color: C.text }]} numberOfLines={1}>{M.term}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.gpa}</Text>
              </TouchableOpacity>
              <View style={[styles.verticalDivider, { borderRightColor: C.border }]} />
              <TouchableOpacity activeOpacity={0.8} onPress={() => navigation.navigate('Cgpa')} style={styles.metricCol}>
                <Text style={[styles.metricValText, { color: C.text }]} numberOfLines={1}>{M.total}</Text>
                <Text style={[styles.metricSub, { color: C.textMuted }]} numberOfLines={1}>{M.credit}</Text>
              </TouchableOpacity>
            </View>
          </View>
        );

      default:
        return null;
    }
  };

  return (
    <View style={styles.container}>
      {/* Header Row with Title and Customize Pill */}
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <Feather name="activity" size={13} color={C.textMuted} />
          <Text
            style={[
              styles.headerText,
              { color: C.textMuted, fontFamily: FontFamily.jakartaExtraBold },
            ]}
          >
            {t.statusStrips?.header ?? 'CAMPUS PULSE'}
          </Text>
        </View>

        <TouchableOpacity
          activeOpacity={0.7}
          onPress={handleOpenModal}
          style={[
            styles.customizePill,
            { backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : C.border },
          ]}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Feather name="sliders" size={11} color={C.textMuted} />
          <Text
            style={[
              styles.customizeText,
              { color: C.textMuted, fontFamily: FontFamily.jakartaBold },
            ]}
          >
            {t.statusStrips?.customize ?? 'Customize'}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Render the 3 Selected Strips */}
      <View style={styles.stripsCol}>
        {selectedStrips.map((id) => renderStrip(id))}
      </View>

      {/* Customization Bottom Sheet Modal */}
      <Modal
        visible={modalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setModalVisible(false)}
          />

          <View
            style={[
              styles.modalSheet,
              {
                backgroundColor: C.surface,
                borderColor: C.border,
                paddingBottom: insets.bottom + 16,
              },
            ]}
          >
            {/* Grab Handle */}
            <View
              style={[
                styles.handleBar,
                { backgroundColor: isDark ? 'rgba(255, 255, 255, 0.2)' : 'rgba(0, 0, 0, 0.15)' },
              ]}
            />

            {/* Header */}
            <View style={styles.sheetHeader}>
              <View style={{ flex: 1 }}>
                <Text
                  style={[
                    styles.sheetTitle,
                    { color: C.text, fontFamily: FontFamily.jakartaExtraBold },
                  ]}
                >
                  {t.statusStrips?.modalTitle ?? 'Customize Status Cards'}
                </Text>
                <Text
                  style={[
                    styles.sheetSubtitle,
                    { color: C.textMuted, fontFamily: FontFamily.jakartaMedium },
                  ]}
                >
                  {t.statusStrips?.modalSubtitle ?? 'Choose 3 campus status cards to pin on your home feed'}
                </Text>
              </View>

              <View
                style={[
                  styles.counterPill,
                  {
                    backgroundColor:
                      tempSelected.length === 3
                        ? isDark
                          ? 'rgba(16, 185, 129, 0.2)'
                          : '#d1fae5'
                        : isDark
                          ? 'rgba(245, 158, 11, 0.2)'
                          : '#fef3c7',
                  },
                ]}
              >
                <Text
                  style={[
                    styles.counterText,
                    {
                      color:
                        tempSelected.length === 3
                          ? isDark
                            ? '#6ee7b7'
                            : '#065f46'
                          : isDark
                            ? '#fcd34d'
                            : '#92400e',
                      fontFamily: FontFamily.jakartaBold,
                    },
                  ]}
                >
                  {tempSelected.length}/3
                </Text>
              </View>
            </View>

            {/* Full Available Campus Features List */}
            <ScrollView
              style={styles.pickerList}
              contentContainerStyle={styles.pickerContent}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {ALL_STATUS_STRIPS.map((item) => {
                const isPicked = tempSelected.includes(item.id);
                const order = tempSelected.indexOf(item.id) + 1;

                return (
                  <TouchableOpacity
                    key={item.id}
                    activeOpacity={0.75}
                    onPress={() => handleToggle(item.id)}
                    style={[
                      styles.pickerItem,
                      {
                        backgroundColor: isPicked
                          ? isDark
                            ? 'rgba(255, 255, 255, 0.06)'
                            : C.surfaceAlt
                          : C.surface2,
                        borderColor: isPicked ? C.brand : C.border,
                      },
                    ]}
                  >
                    <View style={styles.pickerIconBox}>
                      <AnimatedIcon name={item.icon} size={32} color={C.text} />
                    </View>

                    <View style={{ flex: 1 }}>
                      <Text
                        style={[
                          styles.pickerItemTitle,
                          {
                            color: C.text,
                            fontFamily: isPicked
                              ? FontFamily.jakartaBold
                              : FontFamily.jakartaMedium,
                          },
                        ]}
                      >
                        {t.statusStrips?.titles?.[item.id] ?? item.title}
                      </Text>
                      <Text
                        style={[
                          styles.pickerItemSub,
                          { color: C.textMuted, fontFamily: FontFamily.jakartaRegular },
                        ]}
                        numberOfLines={1}
                      >
                        {t.statusStrips?.subtitles?.[item.id] ?? item.subtitle}
                      </Text>
                    </View>

                    {isPicked ? (
                      <View
                        style={[
                          styles.badgePicked,
                          { backgroundColor: C.brand },
                        ]}
                      >
                        <Text
                          style={[
                            styles.badgePickedText,
                            { fontFamily: FontFamily.jakartaExtraBold },
                          ]}
                        >
                          {order}
                        </Text>
                      </View>
                    ) : (
                      <View
                        style={[
                          styles.badgeUnpicked,
                          { borderColor: C.border },
                        ]}
                      />
                    )}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {/* Equal-Width Footer Buttons */}
            <View style={styles.sheetFooter}>
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={() => setModalVisible(false)}
                style={[
                  styles.cancelBtn,
                  { backgroundColor: C.surface2, borderColor: C.border },
                ]}
              >
                <Text
                  style={[
                    styles.cancelBtnText,
                    { color: C.textMuted, fontFamily: FontFamily.jakartaBold },
                  ]}
                >
                  {t.statusStrips?.cancel ?? 'Cancel'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.8}
                disabled={tempSelected.length !== 3}
                onPress={handleSavePreferences}
                style={[
                  styles.saveBtn,
                  {
                    backgroundColor: tempSelected.length === 3 ? C.brand : C.border,
                    opacity: tempSelected.length === 3 ? 1 : 0.5,
                  },
                ]}
              >
                <Feather
                  name="check"
                  size={16}
                  color={tempSelected.length === 3 ? '#ffffff' : C.textMuted}
                />
                <Text
                  style={[
                    styles.saveBtnText,
                    {
                      color: tempSelected.length === 3 ? '#ffffff' : C.textMuted,
                      fontFamily: FontFamily.jakartaBold,
                    },
                  ]}
                  numberOfLines={1}
                >
                  {t.statusStrips?.save ?? 'Save Changes'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginTop: 10,
    marginBottom: 16,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
  },
  headerLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  headerText: {
    fontSize: 11.5,
    letterSpacing: 0.8,
    flexShrink: 1,
  },
  customizePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    borderRadius: 8,
  },
  customizeText: {
    fontSize: 11,
  },
  stripsCol: {
    gap: 10,
  },
  strip: {
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  leftPill: {
    width: 100,
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 8,
    paddingRight: 6,
    borderRightWidth: 1,
  },
  pillText: {
    flex: 1,
    fontSize: 13.5,
    fontFamily: FontFamily.jakartaExtraBold,
    letterSpacing: -0.2,
    marginRight: 2,
  },
  metricsRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 2,
  },
  metricCol: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 1,
    paddingHorizontal: 1,
  },
  verticalDivider: {
    width: 1,
    height: 32,
    borderRightWidth: 1,
  },
  metricVal: {
    fontSize: 16.5,
    fontFamily: FontFamily.jakartaExtraBold,
    lineHeight: 20,
    textAlign: 'center',
  },
  metricValText: {
    fontSize: 13,
    fontFamily: FontFamily.jakartaBold,
    lineHeight: 17,
    textAlign: 'center',
  },
  metricSub: {
    fontSize: 10,
    fontFamily: FontFamily.jakartaMedium,
    marginTop: 2,
    lineHeight: 12,
    textAlign: 'center',
  },
  progressTrack: {
    width: 48,
    height: 4,
    borderRadius: 2,
    marginTop: 3,
    overflow: 'hidden',
  },
  progressBar: {
    height: '100%',
    borderRadius: 2,
  },

  // Modal styles
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    paddingTop: 12,
    paddingHorizontal: 20,
    maxHeight: '85%',
  },
  handleBar: {
    width: 40,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 14,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
    gap: 12,
  },
  sheetTitle: {
    fontSize: 17,
    letterSpacing: -0.3,
  },
  sheetSubtitle: {
    fontSize: 12.5,
    marginTop: 2,
  },
  counterPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
  },
  counterText: {
    fontSize: 12,
  },
  pickerList: {
    maxHeight: 380,
  },
  pickerContent: {
    gap: 10,
    paddingTop: 6,
    paddingBottom: 16,
  },
  pickerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  pickerIconBox: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickerItemTitle: {
    fontSize: 14.5,
  },
  pickerItemSub: {
    fontSize: 11.5,
    marginTop: 2,
  },
  badgePicked: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgePickedText: {
    color: '#ffffff',
    fontSize: 11,
  },
  badgeUnpicked: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
  },
  sheetFooter: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 14,
  },
  cancelBtn: {
    flex: 1,
    minHeight: 50,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: {
    fontSize: 14,
    flexShrink: 1,
  },
  saveBtn: {
    flex: 1,
    minHeight: 50,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  saveBtnText: {
    fontSize: 14,
    flexShrink: 1,
  },
});
