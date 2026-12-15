import {
  View, Text, TouchableOpacity, ScrollView, StyleSheet, type ViewStyle,
} from 'react-native';
import { SafeAreaView } from '../../components/layout/SafeAreaView';
import { useTheme } from '../../hooks/useTheme';
import { useAuth } from '../../store/authStore';
import { useT } from '../../i18n';
import { SubBar } from '../../components/layout/TopBar';
import { SectorIcon } from '../../components/ui/SectorIcon';
import { Icon } from '../../components/ui/Icon';
import { FontFamily, Layout } from '../../theme';
import { supabase } from '../../lib/supabase';
import { resolveNotifTarget } from '../../utils/notifTarget';
import { useToast } from '../../components/ui/Toast';
import { getCache, setCache, CacheKeys } from '../../services/cacheService';

const SECTOR_LABELS: Record<string, string> = {
  reports: 'Reports', lostfound: 'Lost & Found', clubs: 'Clubs', events: 'Events',
  jobs: 'Jobs', announce: 'Announcements', study: 'Study Hub', bus: 'Bus',
  medical: 'Medical', market: 'Marketplace', ride: 'Ride Share', blood: 'Blood',
  directory: 'Directory', prayer: 'Prayer', faculty: 'Faculty',
};


function timeAgo(iso: string): string {
  const secs = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (secs < 60) return 'Just now';
  if (secs < 3600) return `${Math.floor(secs / 60)}m`;
  if (secs < 86400) return `${Math.floor(secs / 3600)}h`;
  return `${Math.floor(secs / 86400)}d`;
}

export function NotifDetailScreen({ route, navigation }: any) {
  const { C, isDark } = useTheme();
  const { user } = useAuth();
  const t = useT();
  const toast = useToast();
  const n = route.params?.notification;
  if (!n) return null;
  const sectorLabel = t.sectorTitles?.[n.sector] ?? (t.notif?.sectorLabel ? t.notif.sectorLabel(n.sector) : (SECTOR_LABELS[n.sector] ?? n.sector));

  async function markUnread() {
    const { error } = await supabase.from('notifications').update({ read: false }).eq('id', n.id);
    if (error) { toast({ type: 'error', title: t.common.error, message: error.message }); return; }
    if (user?.id) {
      const cacheKey = CacheKeys.NOTIFICATIONS(user.id);
      const cached = await getCache<any[]>(cacheKey);
      if (cached) {
        setCache(cacheKey, cached.map(x => x.id === n.id ? { ...x, read: false } : x));
      }
    }
    navigation.goBack();
  }

  async function muteSector() {
    if (!user?.id) return;
    const { error } = await supabase.from('notif_prefs').upsert({ user_id: user.id, sector: n.sector, enabled: false });
    if (error) { toast({ type: 'error', title: t.common.error, message: error.message }); return; }
    navigation.goBack();
  }

  async function openRelated() {
    const target = await resolveNotifTarget(n.reference_type, n.reference_id, n.sector);
    if (target) {
      navigation.navigate(target.screen as any, target.params as any);
    } else {
      toast({
        type: 'info',
        title: sectorLabel,
        message: 'The referenced item is no longer available.',
      });
    }
  }

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: C.bg }]}>
      <SubBar title={sectorLabel} onBack={() => navigation.goBack()} />
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingHorizontal: Layout.screenPadding }]}
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <View style={styles.header}>
          <SectorIcon sector={n.sector} size="lg" dark={isDark} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.time, { color: C.textMuted, fontFamily: FontFamily.jakartaSemiBold }]}>
              {timeAgo(n.created_at) === 'Just now' ? t.notif.justNow : t.notif.timeAgo(timeAgo(n.created_at))}
            </Text>
          </View>
        </View>

        {/* Title + body */}
        <Text style={[styles.title, { color: C.text, fontFamily: FontFamily.jakartaExtraBold }]}>{n.title}</Text>
        <Text style={[styles.body, { color: C.text2, fontFamily: FontFamily.jakartaMedium }]}>{n.body}</Text>

        {/* Related card */}
        <Text style={[styles.sectionLabel, { color: C.textMuted, fontFamily: FontFamily.jakartaExtraBold }]}>{t.notif.relatedTo}</Text>
        <TouchableOpacity
          style={[styles.relatedCard, { backgroundColor: C.surface, borderColor: C.border }]}
          onPress={openRelated}
          activeOpacity={0.75}
        >
          <SectorIcon sector={n.sector} size="sm" dark={isDark} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.relatedTitle, { color: C.text, fontFamily: FontFamily.jakartaBold }]}>{sectorLabel}</Text>
            <Text style={[styles.relatedSub, { color: C.textMuted, fontFamily: FontFamily.jakartaMedium }]}>{t.notif.viewDetails}</Text>
          </View>
          <Icon name="chevR" size={18} color={C.textMuted} />
        </TouchableOpacity>

        {/* Primary action */}
        <TouchableOpacity
          style={[styles.actionBtn, { backgroundColor: C.brand }]}
          onPress={openRelated}
          activeOpacity={0.85}
        >
          <Text style={[styles.actionTxt, { color: '#fff', fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>{t.notif.viewDetails}</Text>
          <Icon name="chevR" size={18} color="#fff" />
        </TouchableOpacity>

        {/* Secondary actions */}
        <View style={styles.secondaryRow}>
          <TouchableOpacity
            style={[styles.secondaryBtn, { backgroundColor: C.surface, borderColor: C.border }]}
            onPress={markUnread}
            activeOpacity={0.85}
          >
            <Icon name="bell" size={16} color={C.text} />
            <Text style={[styles.secondaryTxt, { color: C.text, fontFamily: FontFamily.jakartaSemiBold }]} numberOfLines={2}>{t.notif.markUnread}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.secondaryBtn, { backgroundColor: C.surface, borderColor: C.border }]}
            onPress={muteSector}
            activeOpacity={0.85}
          >
            <Icon name="bellOff" size={16} color={C.text} />
            <Text style={[styles.secondaryTxt, { color: C.text, fontFamily: FontFamily.jakartaSemiBold }]} numberOfLines={2}>{t.notif.muteSector(sectorLabel)}</Text>
          </TouchableOpacity>
        </View>

        <View style={{ height: 30 }} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 } as ViewStyle,
  scroll: { paddingTop: 16, paddingBottom: 20 } as ViewStyle,
  header: { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 4 } as ViewStyle,
  time: { fontSize: 13, marginTop: 6 } as any,
  title: { fontSize: 21, letterSpacing: -0.4, lineHeight: 28, marginTop: 18 } as any,
  body: { fontSize: 15, lineHeight: 22.5, marginTop: 10 } as any,
  sectionLabel: { fontSize: 11, letterSpacing: 0.8, marginTop: 20, marginBottom: 9 } as any,
  relatedCard: { flexDirection: 'row', alignItems: 'center', gap: 13, padding: 14, borderRadius: 16, borderWidth: 1 } as ViewStyle,
  relatedTitle: { fontSize: 14 } as any,
  relatedSub: { fontSize: 12.5, marginTop: 1 } as any,
  actionBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, minHeight: 58, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 16, marginTop: 18 } as ViewStyle,
  actionTxt: { fontSize: 15, flexShrink: 1 } as any,
  secondaryRow: { flexDirection: 'row', gap: 10, marginTop: 10 } as ViewStyle,
  secondaryBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, minHeight: 58, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 16, borderWidth: 1 } as ViewStyle,
  secondaryTxt: { fontSize: 14.5, flexShrink: 1 } as any,
});
