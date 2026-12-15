import { useState, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Modal,
  Alert,
  StyleSheet,
  RefreshControl,
  type ViewStyle,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';

import { SafeAreaView } from '../../components/layout/SafeAreaView';
import { LinearGradient } from 'expo-linear-gradient';
import { Feather } from '@expo/vector-icons';
import { useToast } from '../../components/ui/Toast';
import { useTheme } from '../../hooks/useTheme';
import { useT } from '../../i18n';
import { useAuth } from '../../store/authStore';
import { SubBar } from '../../components/layout/TopBar';
import { SegmentedTabs, type TabItem } from '../../components/ui/SegmentedTabs';
import { SkeletonList, LoadError } from '../../components/ui/LoadState';
import { OfflineBanner } from '../../components/ui/OfflineBanner';
import { FontFamily, Layout , SectorColors, darken } from '../../theme';
import { supabase } from '../../lib/supabase';
import { getCache, setCache, CacheKeys, withTimeout } from '../../services/cacheService';
import { nowDhakaMinutes } from '../../utils/transitPrayer';
import { localToday } from '../../utils/format';
import { useFocusRefresh } from '../../hooks/useFocusRefresh';

const PRAYER_GREEN = SectorColors.prayer;

function isRamadanNow(): boolean {
  try {
    const islamicMonth = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { month: 'numeric' }).format(new Date());
    return parseInt(islamicMonth, 10) === 9;
  } catch {
    return false;
  }
}

const SHOW_RAMADAN_STRIP = isRamadanNow();

interface PrayerTime {
  key: string;
  en: string;
  ar: string;
  azan: string;
  jamaat: string;
  sort: number;
}

interface Musallah {
  id: number;
  name: string;
  floor_desc: string;
  sort: number;
}

function computeNext(prayers: PrayerTime[]): PrayerTime | undefined {
  const isFriday = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Dhaka', weekday: 'short' }).format(new Date()) === 'Fri';
  const isToday = (p: PrayerTime) => p.key !== 'jummah' || isFriday;
  const nowMins = nowDhakaMinutes();
  const todayNext = prayers.find(p => {
    if (!isToday(p)) return false;
    const [h = 0, m = 0] = p.azan.split(':').map(Number);
    return h * 60 + m > nowMins;
  });
  if (todayNext) return todayNext;
  // Nothing left today (past Isha) - wrap to tomorrow's Fajr rather than
  // leaving the "next prayer" card unmounted for the rest of the night.
  return prayers.find(p => p.key !== 'jummah') ?? prayers[0];
}

function timeUntil(timeStr: string): string {
  const [hh, mm] = timeStr.split(':').map(Number);
  if (isNaN(hh) || isNaN(mm)) return '';
  const targetMins = (hh % 24) * 60 + mm;
  const nowMins = nowDhakaMinutes();
  let diff = targetMins - nowMins;
  if (diff <= 0) diff += 24 * 60; // wraps to tomorrow
  const h = Math.floor(diff / 60);
  const m = diff % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function PrayerScreen({ navigation }: any) {
  const { C, isDark } = useTheme();
  const toast = useToast();
  const t = useT();
  const { profile } = useAuth();
  const isAdmin = profile?.role === 'admin';
  const [prayers, setPrayers] = useState<PrayerTime[]>([]);
  const [musallah, setMusallah] = useState<Musallah[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [view, setView] = useState<'today' | 'month'>('today');
  const [editPrayer, setEditPrayer] = useState<PrayerTime | null>(null);
  const [jamaatInput, setJamaatInput] = useState('');
  const [musEdit, setMusEdit] = useState<{ id: number | null; name: string; floor_desc: string } | null>(null);

  const prayerTabs: TabItem<'today' | 'month'>[] = useMemo(() => [
    { id: 'today', label: t.prayer2.today, icon: 'clock', accentColor: PRAYER_GREEN },
    { id: 'month', label: t.prayer2.month, icon: 'calendar', accentColor: PRAYER_GREEN },
  ], [t.prayer2]);

  const load = useCallback(async () => {
    // 1. Instant cache load
    const [cachedPrayers, cachedMus] = await Promise.all([
      getCache<PrayerTime[]>(CacheKeys.PRAYER_TIMES),
      getCache<Musallah[]>(CacheKeys.MUSALLAH_LOCATIONS),
    ]);
    if (cachedPrayers && cachedPrayers.length > 0) {
      setPrayers(cachedPrayers);
      setLoading(false);
    }
    if (cachedMus && cachedMus.length > 0) {
      setMusallah(cachedMus);
    }

    // 2. Fetch fresh with 5s timeout
    try {
      const [prayersRes, musRes] = await withTimeout(
        Promise.all([
          supabase.from('prayer_times').select('*').order('sort'),
          supabase.from('musallah_locations').select('*').order('sort'),
        ]),
        5000
      );

      if (prayersRes.error) {
        if (!cachedPrayers || cachedPrayers.length === 0) {
          setLoadFailed(true);
        } else {
          setIsOffline(true);
        }
        setLoading(false);
        return;
      }

      setLoadFailed(false);
      setIsOffline(false);
      setPrayers(prayersRes.data as PrayerTime[]);
      setCache(CacheKeys.PRAYER_TIMES, prayersRes.data as PrayerTime[]);

      if (musRes.data) {
        setMusallah(musRes.data as Musallah[]);
        setCache(CacheKeys.MUSALLAH_LOCATIONS, musRes.data as Musallah[]);
      }
      setLoading(false);
    } catch {
      if (!cachedPrayers || cachedPrayers.length === 0) {
        setLoadFailed(true);
      } else {
        setIsOffline(true);
      }
      setLoading(false);
    }
  }, []);

  useFocusRefresh(load);

  async function onRefresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  async function saveJamaat() {
    if (!editPrayer) return;
    if (!/^\d{1,2}:\d{2}$/.test(jamaatInput.trim())) { toast({ type: 'error', title: t.prayer2.invalid, message: t.prayer2.invalidTime }); return; }
    const { error } = await supabase
      .from('prayer_times')
      .update({ jamaat: jamaatInput.trim() })
      .eq('key', editPrayer.key);
    if (error) { toast({ type: 'error', title: 'Error', message: error.message }); return; }
    setEditPrayer(null);
    load();
  }

  async function saveMusallah() {
    if (!musEdit || !musEdit.name.trim()) return;
    if (musEdit.id) {
      const { error } = await supabase
        .from('musallah_locations')
        .update({ name: musEdit.name.trim(), floor_desc: musEdit.floor_desc.trim() })
        .eq('id', musEdit.id);
      if (error) { toast({ type: 'error', title: 'Error', message: error.message }); return; }
    } else {
      const { error } = await supabase
        .from('musallah_locations')
        .insert({ name: musEdit.name.trim(), floor_desc: musEdit.floor_desc.trim(), sort: musallah.length + 1 });
      if (error) { toast({ type: 'error', title: 'Error', message: error.message }); return; }
    }
    setMusEdit(null);
    load();
  }

  function deleteMusallah(m: Musallah) {
    Alert.alert(t.common.delete ?? 'Delete', `Remove "${m.name}"?`, [
      { text: t.common.cancel, style: 'cancel' },
      {
        text: t.common.delete ?? 'Delete', style: 'destructive',
        onPress: async () => {
          const { error } = await supabase.from('musallah_locations').delete().eq('id', m.id);
          if (error) { toast({ type: 'error', title: t.common.error, message: error.message }); return; }
          load();
        },
      },
    ]);
  }

  const next = computeNext(prayers);
  const dailyPrayers = useMemo(() => prayers.filter(p => p.key !== 'jummah'), [prayers]);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: C.bg }]}>
      <SubBar title={t.prayer2.prayerTimes} onBack={() => navigation.goBack()} />
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingHorizontal: Layout.screenPadding }]}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.brand} />}
      >
        <OfflineBanner visible={isOffline} onRetry={load} />
        {/* Loading / error / empty states */}
        {loading ? (
          <SkeletonList />
        ) : loadFailed ? (
          <LoadError onRetry={load} />
        ) : prayers.length === 0 && !refreshing && (
          <View style={styles.empty}>
            <Text style={[styles.emptyTitle, { color: C.text, fontFamily: FontFamily.jakartaBold }]}>
              {t.prayer2.noTimes}
            </Text>
            <Text style={[styles.emptySub, { color: C.textMuted, fontFamily: FontFamily.jakartaMedium }]}>
              {t.prayer2.pullRefresh}
            </Text>
          </View>
        )}

        {/* Next prayer card */}
        {next && (
          <LinearGradient
            colors={[SectorColors.prayer, darken(SectorColors.prayer)]}
            start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
            style={styles.nextCard}
          >
            <Text style={[styles.nextLabel, { fontFamily: FontFamily.jakartaSemiBold }]}>{t.prayer2.nextPrayer}</Text>
            <View style={styles.nextRow}>
              <Text style={[styles.nextName, { fontFamily: FontFamily.jakartaExtraBold }]}>{next.en}</Text>
              <Text style={[styles.nextIn, { fontFamily: FontFamily.jakartaBold }]}>
                {t.prayer2.inTime(timeUntil(next.azan))}
              </Text>
            </View>
            <Text style={[styles.nextTimes, { fontFamily: FontFamily.jakartaSemiBold }]}>
              {t.prayer2.azanJamaat(next.azan, next.jamaat)}
            </Text>
          </LinearGradient>
        )}

        {/* Ramadan strip */}
        {SHOW_RAMADAN_STRIP && prayers.length > 0 && (
          <View style={[styles.ramadanStrip, { backgroundColor: isDark ? `${PRAYER_GREEN}24` : `${PRAYER_GREEN}14` }]}>
            <View style={styles.ramadanCell}>
              <Text style={[styles.ramadanLbl, { color: C.textMuted, fontFamily: FontFamily.jakartaBold }]}>{t.prayer2.sehriEnds}</Text>
              <Text style={[styles.ramadanVal, { color: PRAYER_GREEN, fontFamily: FontFamily.jakartaExtraBold }]}>
                {prayers.find(p => p.key === 'fajr')?.azan ?? '-'}
              </Text>
            </View>
            <View style={[styles.ramadanDiv, { backgroundColor: `${PRAYER_GREEN}44` }]} />
            <View style={styles.ramadanCell}>
              <Text style={[styles.ramadanLbl, { color: C.textMuted, fontFamily: FontFamily.jakartaBold }]}>{t.prayer2.iftar}</Text>
              <Text style={[styles.ramadanVal, { color: PRAYER_GREEN, fontFamily: FontFamily.jakartaExtraBold }]}>
                {prayers.find(p => p.key === 'maghrib')?.azan ?? '-'}
              </Text>
            </View>
          </View>
        )}

        {/* Today / Month toggle */}
        <View style={{ marginVertical: 10 }}>
          <SegmentedTabs
            tabs={prayerTabs}
            activeTab={view}
            onTabChange={setView}
          />
        </View>

        {/* Month table - campus runs a fixed timetable, so every day shares
            the same times; today's row is highlighted. */}
        <View style={view === 'month' ? undefined : styles.hidden}>
          <View style={[styles.tableCard, { backgroundColor: C.surface, borderColor: C.border, marginTop: 0 }]}>
            <View style={[styles.monthRow, { paddingVertical: 10 }]}>
              <Text style={[styles.monthDayCol, { color: C.textMuted, fontFamily: FontFamily.jakartaExtraBold, fontSize: 10.5 }]} numberOfLines={1} adjustsFontSizeToFit>{t.prayer2.dayCol}</Text>
              {dailyPrayers.map(p => (
                <Text key={p.key} style={[styles.monthCol, { color: C.textMuted, fontFamily: FontFamily.jakartaExtraBold, fontSize: 10.5 }]} numberOfLines={1} adjustsFontSizeToFit>
                  {p.en.slice(0, 3).toUpperCase()}
                </Text>
              ))}
            </View>
            {(() => {
              const [curY, curM, curD] = localToday().split('-').map(Number);
              const daysInMonth = new Date(Date.UTC(curY, curM, 0)).getUTCDate();
              const rows = [];
              for (let d = 1; d <= daysInMonth; d++) {
                const isToday = d === curD;
                rows.push(
                  <View key={d}>
                    <View style={[styles.divider, { backgroundColor: C.border }]} />
                    <View style={[styles.monthRow, isToday && { backgroundColor: isDark ? `${PRAYER_GREEN}24` : `${PRAYER_GREEN}12` }]}>
                      <Text style={[styles.monthDayCol, {
                        color: isToday ? PRAYER_GREEN : C.text,
                        fontFamily: isToday ? FontFamily.jakartaExtraBold : FontFamily.jakartaBold,
                      }]} numberOfLines={1} adjustsFontSizeToFit>
                        {d}
                      </Text>
                      {dailyPrayers.map(p => (
                        <Text key={p.key} style={[styles.monthCol, {
                          color: isToday ? C.text : C.text2,
                          fontFamily: FontFamily.jakartaMedium,
                        }]} numberOfLines={1} adjustsFontSizeToFit>
                          {p.azan}
                        </Text>
                      ))}
                    </View>
                  </View>
                );
              }
              return rows;
            })()}
          </View>
        </View>

        {/* Timetable */}
        <View style={view === 'today' ? undefined : styles.hidden}>
        <View style={[styles.tableCard, { backgroundColor: C.surface, borderColor: C.border, marginTop: 0 }]}>
          {/* Header row */}
          <View style={styles.tableHeader}>
            <View style={{ flex: 1 }} />
            <Text style={[styles.colLabel, { color: C.textMuted, fontFamily: FontFamily.jakartaExtraBold }]} numberOfLines={1}>{t.prayer2.azan}</Text>
            <Text style={[styles.colLabel, { color: C.textMuted, fontFamily: FontFamily.jakartaExtraBold }]} numberOfLines={1}>{t.prayer2.jamaat}</Text>
          </View>

          {prayers.map((p, i) => {
            const isNext = p === next;
            const rowBg = isNext
              ? (isDark ? `${PRAYER_GREEN}24` : `${PRAYER_GREEN}12`)
              : 'transparent';
            return (
              <View key={p.key}>
                {i > 0 && <View style={[styles.divider, { backgroundColor: C.border }]} />}
                <View style={[styles.tableRow, { backgroundColor: rowBg }]}>
                  <Text style={[
                    styles.prayerName,
                    {
                      color: isNext ? PRAYER_GREEN : C.text,
                      fontFamily: isNext ? FontFamily.jakartaExtraBold : FontFamily.jakartaBold,
                      flex: 1,
                    },
                  ]}>
                    {p.en}
                  </Text>
                  <Text style={[styles.timeVal, { color: C.text2, fontFamily: FontFamily.jakartaSemiBold }]} numberOfLines={1}>{p.azan}</Text>
                  {isAdmin ? (
                    <TouchableOpacity
                      style={{ width: 82, alignItems: 'flex-end' }}
                      onPress={() => { setJamaatInput(p.jamaat); setEditPrayer(p); }}
                      activeOpacity={0.7}
                    >
                      <Text style={[styles.timeVal, { width: undefined, color: PRAYER_GREEN, fontFamily: FontFamily.jakartaBold, textDecorationLine: 'underline' }]} numberOfLines={1}>
                        {p.jamaat}
                      </Text>
                    </TouchableOpacity>
                  ) : (
                    <Text style={[styles.timeVal, { color: C.text, fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>{p.jamaat}</Text>
                  )}
                </View>
              </View>
            );
          })}
        </View>
        </View>

        {/* Musallah locations */}
        <View style={styles.musHeader}>
          <Text style={[styles.musTitle, { color: C.textMuted, fontFamily: FontFamily.jakartaExtraBold }]}>{t.prayer2.musallahLocations}</Text>
          {isAdmin && (
            <TouchableOpacity onPress={() => setMusEdit({ id: null, name: '', floor_desc: '' })} hitSlop={8} activeOpacity={0.7}>
              <Feather name="plus-circle" size={18} color={PRAYER_GREEN} />
            </TouchableOpacity>
          )}
        </View>
        {musallah.length === 0 ? (
          <Text style={[styles.emptySub, { color: C.textMuted, fontFamily: FontFamily.jakartaMedium }]}>{t.prayer2.noLocations}</Text>
        ) : (
          <View style={[styles.tableCard, { backgroundColor: C.surface, borderColor: C.border, marginTop: 0 }]}>
            {musallah.map((m, i) => (
              <View key={m.id}>
                {i > 0 && <View style={[styles.divider, { backgroundColor: C.border }]} />}
                <View style={styles.musRow}>
                  <Feather name="map-pin" size={20} color={C.text} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.musName, { color: C.text, fontFamily: FontFamily.jakartaBold }]}>{m.name}</Text>
                    {m.floor_desc ? (
                      <Text style={[styles.musFloor, { color: C.textMuted, fontFamily: FontFamily.jakartaMedium }]}>{m.floor_desc}</Text>
                    ) : null}
                  </View>
                  {isAdmin && (
                    <>
                      <TouchableOpacity onPress={() => setMusEdit({ id: m.id, name: m.name, floor_desc: m.floor_desc ?? '' })} hitSlop={8} activeOpacity={0.7}>
                        <Feather name="edit-2" size={15} color={C.textMuted} />
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => deleteMusallah(m)} hitSlop={8} activeOpacity={0.7}>
                        <Feather name="trash-2" size={15} color={C.danger} />
                      </TouchableOpacity>
                    </>
                  )}
                </View>
              </View>
            ))}
          </View>
        )}

        <View style={{ height: 12 }} />
      </ScrollView>

      {/* Admin: edit jamaat */}
      <Modal visible={!!editPrayer} transparent animationType="slide" onRequestClose={() => setEditPrayer(null)}>
        <KeyboardAvoidingView style={styles.overlay} behavior="padding">
          <TouchableOpacity style={{ flex: 1 }} onPress={() => setEditPrayer(null)} />
          <View style={[styles.sheet, { backgroundColor: C.surface }]}>
            <Text style={[styles.sheetTitle, { color: C.text, fontFamily: FontFamily.jakartaExtraBold }]}>
              {editPrayer?.en} jamaat time
            </Text>
            <TextInput
              style={[styles.sheetInput, { backgroundColor: C.bg, borderColor: C.border, color: C.text, fontFamily: FontFamily.jakartaMedium }]}
              value={jamaatInput} onChangeText={setJamaatInput} placeholder="13:30" placeholderTextColor={C.textMuted}
              keyboardType="numbers-and-punctuation" autoFocus
            />
            <TouchableOpacity style={[styles.sheetBtn, { backgroundColor: PRAYER_GREEN }]} onPress={saveJamaat} activeOpacity={0.8}>
              <Text style={[styles.sheetBtnTxt, { fontFamily: FontFamily.jakartaBold }]}>Save</Text>
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Admin: add/edit musallah */}
      <Modal visible={!!musEdit} transparent animationType="slide" onRequestClose={() => setMusEdit(null)}>
        <KeyboardAvoidingView style={styles.overlay} behavior="padding">
          <TouchableOpacity style={{ flex: 1 }} onPress={() => setMusEdit(null)} />
          <View style={[styles.sheet, { backgroundColor: C.surface }]}>
            <Text style={[styles.sheetTitle, { color: C.text, fontFamily: FontFamily.jakartaExtraBold }]}>
              {musEdit?.id ? 'Edit location' : 'Add location'}
            </Text>
            <TextInput
              style={[styles.sheetInput, { backgroundColor: C.bg, borderColor: C.border, color: C.text, fontFamily: FontFamily.jakartaMedium }]}
              value={musEdit?.name ?? ''} onChangeText={t => setMusEdit(m => m ? { ...m, name: t } : m)}
              placeholder={t.prayer2.namePlaceholder} placeholderTextColor={C.textMuted}
            />
            <TextInput
              style={[styles.sheetInput, { backgroundColor: C.bg, borderColor: C.border, color: C.text, fontFamily: FontFamily.jakartaMedium }]}
              value={musEdit?.floor_desc ?? ''} onChangeText={t => setMusEdit(m => m ? { ...m, floor_desc: t } : m)}
              placeholder={t.prayer2.floorPlaceholder} placeholderTextColor={C.textMuted}
            />
            <TouchableOpacity
              style={[styles.sheetBtn, { backgroundColor: PRAYER_GREEN, opacity: musEdit?.name.trim() ? 1 : 0.5 }]}
              onPress={saveMusallah} disabled={!musEdit?.name.trim()} activeOpacity={0.8}
            >
              <Text style={[styles.sheetBtnTxt, { fontFamily: FontFamily.jakartaBold }]}>Save</Text>
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  hidden: { display: 'none' } as ViewStyle,
  safe: { flex: 1 } as ViewStyle,
  scroll: { paddingTop: 8, paddingBottom: 20 } as ViewStyle,

  nextCard: {
    padding: 16,
    borderRadius: 18,
  } as ViewStyle,

  nextLabel: {
    fontSize: 12.5,
    color: 'rgba(255,255,255,0.9)',
  } as any,

  nextRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    gap: 10,
    marginTop: 4,
  } as ViewStyle,

  nextName: {
    fontSize: 26,
    color: '#fff',
    flexShrink: 1,
  } as any,

  nextIn: {
    fontSize: 15,
    color: 'rgba(255,255,255,0.92)',
    flexShrink: 1,
  } as any,

  nextTimes: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.85)',
    marginTop: 2,
  } as any,

  tableCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    marginTop: 14,
  } as ViewStyle,

  ramadanStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    paddingVertical: 12,
    marginTop: 12,
  } as ViewStyle,
  ramadanCell: { flex: 1, alignItems: 'center', gap: 2 } as ViewStyle,
  ramadanDiv: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch' } as ViewStyle,
  ramadanLbl: { fontSize: 10, letterSpacing: 0.7 } as any,
  ramadanVal: { fontSize: 17 } as any,

  viewToggle: { flexDirection: 'row', gap: 7, marginTop: 14, marginBottom: 10 } as ViewStyle,
  viewChip: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 11, borderWidth: 1 } as ViewStyle,
  viewChipTxt: { fontSize: 12.5 } as any,

  monthRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8 } as ViewStyle,
  monthDayCol: { width: 40, fontSize: 12 } as any,
  monthCol: { flex: 1, textAlign: 'right', fontSize: 11 } as any,

  tableHeader: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 8,
  } as ViewStyle,

  colLabel: {
    width: 82,
    textAlign: 'right',
    fontSize: 11,
    letterSpacing: 0.6,
  } as any,

  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 13,
  } as ViewStyle,

  prayerName: { fontSize: 15 } as any,

  timeVal: {
    width: 82,
    textAlign: 'right',
    fontSize: 14,
  } as any,

  divider: { height: StyleSheet.hairlineWidth } as ViewStyle,

  empty: {
    alignItems: 'center',
    paddingTop: 60,
    gap: 8,
  } as ViewStyle,

  emptyTitle: { fontSize: 16 } as any,
  emptySub: { fontSize: 13, textAlign: 'center' } as any,

  musHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 20,
    marginBottom: 8,
    paddingHorizontal: 2,
  } as ViewStyle,
  musTitle: { fontSize: 11, letterSpacing: 0.7 } as any,
  musRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 15,
    paddingVertical: 12,
  } as ViewStyle,
  musName: { fontSize: 14 } as any,
  musFloor: { fontSize: 12, marginTop: 1 } as any,

  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' } as ViewStyle,
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 22,
    paddingBottom: 36,
  } as ViewStyle,
  sheetTitle: { fontSize: 17, marginBottom: 12 } as any,
  sheetInput: { height: 46, borderRadius: 12, borderWidth: 1, paddingHorizontal: 13, paddingVertical: 0, textAlignVertical: 'center', fontSize: 14, marginBottom: 10 } as any,
  sheetBtn: { height: 48, borderRadius: 13, alignItems: 'center', justifyContent: 'center', marginTop: 6 } as ViewStyle,
  sheetBtnTxt: { color: '#fff', fontSize: 15 } as any,
});
