import { useState, useEffect, useCallback } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, Image,
  TextInput, ActivityIndicator, Alert, Modal, RefreshControl,
  type ViewStyle, type TextStyle,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';

import { SafeAreaView } from '../../components/layout/SafeAreaView';
import { Feather } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useTheme } from '../../hooks/useTheme';
import { useAuth } from '../../store/authStore';
import { SubBar } from '../../components/layout/TopBar';
import { Avatar } from '../../components/ui/Avatar';
import { Icon } from '../../components/ui/Icon';
import { OfflineBanner } from '../../components/ui/OfflineBanner';
import { LoadError } from '../../components/ui/LoadState';
import { FontFamily, Layout, SectorColors, Accent } from '../../theme';
import { supabase, supabaseUrl } from '../../lib/supabase';
import { fetchPeople } from '../../services/peopleService';
import { getCache, setCache, CacheKeys, withTimeout } from '../../services/cacheService';
import { formatRelativeTime } from '../../utils/format';
import { useT } from '../../i18n';
import { useToast } from '../../components/ui/Toast';
import { openUrl } from '../../utils/link';
import { rankMatches, type MatchItem } from '../../utils/lostFoundMatch';
import { uploadProof, deleteFile, getSignedUrl } from '../../utils/storage';
import { ContactSheet } from '../../components/ui/ContactSheet';
import { DirectionMapModal } from '../../components/location/DirectionMapModal';
import {
  getCurrentUserCoordinates,
  getDistanceMeters,
  findMasterLocationByName,
  BUBT_COORDS,
  type Coordinates,
} from '../../services/locationService';
import { resolveHospitalLocation } from '../../constants/dhakaHospitalCoords';
import { BUCKETS } from '../../constants/app';
import type { LostFoundItem } from '../../types/database';
import { useFocusRefresh } from '../../hooks/useFocusRefresh';

const CAT_COLOR: Record<string, string> = {
  Personal: Accent.blue, Electronics: SectorColors.lostfound, Documents: Accent.green, Other: Accent.slate,
};
const CAT_ICON: Record<string, string> = {
  Personal: 'user', Electronics: 'smartphone', Documents: 'layers', Other: 'inbox',
};

interface ClaimRow {
  id: string;
  item_id: string;
  claimant_id: string;
  kind: string;
  message: string;
  proof_url: string | null;
  status: 'Pending' | 'Approved' | 'Rejected';
  created_at: string;
  profiles?: { full_name: string; avatar_url: string | null } | null;
}

interface Contact {
  full_name: string;
  email: string | null;
  whatsapp: string | null;
  avatar_url: string | null;
}

export function LostFoundDetailScreen({ route, navigation }: any) {
  const { C } = useTheme();
  const { user, profile } = useAuth();
  const isAdmin = profile?.role === 'admin';
  const t = useT();
  // Hooks must run unconditionally - the missing-param bail-out lives below them.
  const { itemId } = route.params ?? {};
  const id = itemId;

  const toast = useToast();
  const [item, setItem] = useState<LostFoundItem | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [poster, setPoster] = useState<{ full_name: string; avatar_url: string | null } | null>(null);
  const [claims, setClaims] = useState<ClaimRow[]>([]);
  const [matches, setMatches] = useState<MatchItem[]>([]);
  const [contact, setContact] = useState<Contact | null>(null);
  const [claimNote, setClaimNote] = useState('');
  const [proofUri, setProofUri] = useState<string | null>(null);
  const [showClaim, setShowClaim] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deciding, setDeciding] = useState<string | null>(null);
  const [contactSheetOpen, setContactSheetOpen] = useState(false);
  const [fullscreenPhotoVisible, setFullscreenPhotoVisible] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [mapModalOpen, setMapModalOpen] = useState(false);
  const [userCoords, setUserCoords] = useState<Coordinates | null>(null);
  const [distanceText, setDistanceText] = useState<string | null>(null);

  // Obtain user's live coordinates for distance calculation
  useEffect(() => {
    getCurrentUserCoordinates().then(loc => {
      if (loc) setUserCoords(loc);
    });
  }, []);

  // Compute live distance to item location
  useEffect(() => {
    if (!item?.location || !userCoords) return;
    const targetCoords: Coordinates | null = (item.latitude != null && item.longitude != null && Number.isFinite(item.latitude) && Number.isFinite(item.longitude))
      ? { latitude: item.latitude, longitude: item.longitude }
      : (findMasterLocationByName(item.location)?.coords || resolveHospitalLocation(item.location).coords || (item.location.toLowerCase().includes('bubt') ? BUBT_COORDS : null));
    if (targetCoords) {
      const m = getDistanceMeters(userCoords.latitude, userCoords.longitude, targetCoords.latitude, targetCoords.longitude);
      const km = m / 1000;
      const txt = km < 1 ? `${Math.round(m)} m away` : `${km < 10 ? km.toFixed(1) : Math.round(km)} km away`;
      setDistanceText(txt);
    }
  }, [item?.location, item?.latitude, item?.longitude, userCoords]);

  const isMine = item?.poster_id === user?.id;
  const myApprovedClaim = claims.find(c => c.claimant_id === user?.id && c.status === 'Approved') ?? null;
  const myPendingClaim = claims.find(c => c.claimant_id === user?.id && c.status === 'Pending') ?? null;
  const myActiveClaim = myApprovedClaim || myPendingClaim;
  const myRejectedClaim = claims.find(c => c.claimant_id === user?.id && c.status === 'Rejected') ?? null;

  const load = useCallback(async () => {
    if (!id) return;
    setLoadError(false);

    // 1. Optimistic cache load
    const cachedItems = await getCache<LostFoundItem[]>(CacheKeys.LOST_FOUND);
    const cached = cachedItems?.find(i => i.id === id);
    if (cached) {
      setItem(cached);
      const people = await fetchPeople([cached.poster_id]);
      if (people[cached.poster_id]) {
        setPoster({ full_name: people[cached.poster_id].full_name, avatar_url: people[cached.poster_id].avatar_url });
      }
    }

    try {
      const [itemRes, claimsRes] = await withTimeout(
        Promise.all([
          supabase
            .from('lost_found_items')
            .select('*')
            .eq('id', id)
            .single(),
          supabase
            .from('claims')
            .select('*')
            .eq('item_id', id)
            .order('created_at', { ascending: false }),
        ]),
        5000
      );

      if (itemRes.error || !itemRes.data) {
        if (cached) {
          setIsOffline(true);
          return;
        }
        if (itemRes.error?.code === 'PGRST116') {
          setNotFound(true);
        } else {
          setLoadError(true);
        }
        return;
      }

      setIsOffline(false);
      setNotFound(false);
      setLoadError(false);
      const people = await fetchPeople([
        (itemRes.data as any)?.poster_id,
        ...((claimsRes.data as any[]) ?? []).map(c => c.claimant_id),
      ]);
      const named = (uid: string) => people[uid]
        ? { full_name: people[uid].full_name, avatar_url: people[uid].avatar_url }
        : null;
      let loaded: LostFoundItem | null = null;
      loaded = itemRes.data as LostFoundItem;
      setItem(loaded);
      setPoster(named((itemRes.data as any).poster_id));

      if (claimsRes.data) {
        setClaims((claimsRes.data as any[]).map(c => ({ ...c, profiles: named(c.claimant_id) })) as ClaimRow[]);
      }

      if (loaded && loaded.status === 'Open') {
        const oppType = loaded.type === 'Lost' ? 'Found' : 'Lost';
        const { data: cand } = await supabase
          .from('lost_found_items')
          .select('id, title, description, type, category, status, created_at, poster_id, location')
          .eq('type', oppType)
          .eq('category', loaded.category)
          .eq('status', 'Open')
          .is('deleted_at', null)
          .neq('id', loaded.id)
          .order('created_at', { ascending: false })
          .limit(40);
        setMatches(rankMatches(loaded, (cand ?? []) as MatchItem[]));
      } else {
        setMatches([]);
      }
    } catch {
      if (cached) {
        setIsOffline(true);
      } else {
        setLoadError(true);
      }
    }
  }, [id]);

  async function onRefresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  useFocusRefresh(load);

  // Reveal the counterpart's contact once an approved claim involves me.
  useEffect(() => {
    (async () => {
      if (!user) return;
      const approved = claims.find(c =>
        c.status === 'Approved' && (c.claimant_id === user.id || item?.poster_id === user.id));
      if (!approved) { setContact(null); return; }
      const { data } = await supabase.rpc('claim_contact', { p_claim_id: approved.id });
      const row = Array.isArray(data) ? data[0] : data;
      if (row) setContact(row as Contact);
    })();
  }, [claims, item?.poster_id, user]);

  async function pickProof() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      toast({ type: 'error', title: t.common.error, message: t.lf.mediaPermissionRequired });
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: false,
      quality: 0.7,
    });
    if (!result.canceled && result.assets[0]) setProofUri(result.assets[0].uri);
  }

  async function handleClaim() {
    if (isOffline) {
      toast({ type: 'info', title: 'Offline Mode', message: 'Internet connection required to submit a claim.' });
      return;
    }
    const msg = claimNote.trim();
    if (busy || !item || !user) return;
    if (msg.length < 10) { toast({ type: 'error', title: t.common.error, message: t.lostfound.messageTooShort }); return; }
    setBusy(true);
    let proofPath: string | null = null;
    if (proofUri) {
      const up = await uploadProof(proofUri, user.id, 'image/jpeg');
      if (!up.success) { setBusy(false); toast({ type: 'error', title: t.common.error, message: up.error }); return; }
      proofPath = up.path;
    }
    const { error } = await supabase.from('claims').insert({
      item_id: item.id,
      claimant_id: user.id,
      kind: item.type === 'Found' ? 'claim' : 'notify',
      message: msg,
      proof_url: proofPath,
    });
    setBusy(false);
    if (error) {
      if (proofPath) {
        await deleteFile(BUCKETS.proofs, proofPath).catch(() => {});
      }
      const friendlyMsg = error.code === '23505' ? t.lf.claimDuplicateErr : error.message;
      toast({ type: 'error', title: t.common.error, message: friendlyMsg });
      return;
    }
    setShowClaim(false);
    setClaimNote('');
    setProofUri(null);
    await load();
  }

  function decide(claim: ClaimRow, status: 'Approved' | 'Rejected') {
    if (isOffline) {
      toast({ type: 'info', title: 'Offline Mode', message: 'Internet connection required to review claims.' });
      return;
    }
    if (deciding) return;
    const approve = status === 'Approved';
    Alert.alert(
      approve ? t.lostfound.approveConfirmTitle : t.lostfound.rejectConfirmTitle,
      approve ? t.lostfound.approveConfirmBody : t.lostfound.rejectConfirmBody,
      [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: approve ? t.lostfound.approve : t.lostfound.reject,
          style: approve ? 'default' : 'destructive',
          onPress: async () => {
            setDeciding(claim.id);
            try {
              const { error } = await supabase.from('claims').update({ status }).eq('id', claim.id);
              if (error) { toast({ type: 'error', title: t.common.error, message: error.message }); return; }
              if (approve && item) {
                const cached = await getCache<LostFoundItem[]>(CacheKeys.LOST_FOUND);
                if (cached) {
                  await setCache(CacheKeys.LOST_FOUND, cached.map(i => i.id === item.id ? { ...i, status: 'Resolved' } : i));
                }
              }
              await load();
            } finally {
              setDeciding(null);
            }
          },
        },
      ],
    );
  }

  function handleMarkResolved() {
    if (!item || !isMine || item.status !== 'Open') return;
    Alert.alert(
      t.lf.markResolvedTitle,
      t.lf.markResolvedBody,
      [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: t.lf.markResolvedBtn,
          onPress: async () => {
            setBusy(true);
            const { error } = await supabase
              .from('lost_found_items')
              .update({ status: 'Resolved' })
              .eq('id', item.id);
            setBusy(false);
            if (error) {
              toast({ type: 'error', title: t.common.error, message: error.message });
              return;
            }
            const cached = await getCache<LostFoundItem[]>(CacheKeys.LOST_FOUND);
            if (cached) {
              await setCache(CacheKeys.LOST_FOUND, cached.map(i => i.id === item.id ? { ...i, status: 'Resolved' } : i));
            }
            toast({ type: 'success', title: t.common.done, message: t.lf.markResolvedSuccess });
            await load();
          },
        },
      ],
    );
  }

  function handleDeleteItem() {
    if (!item || (!isMine && !isAdmin)) return;
    Alert.alert(
      t.lf.deletePostTitle,
      t.lf.deletePostBody,
      [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: t.lf.deletePost,
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            const { data: deleted, error } = await supabase.rpc('soft_delete_lost_found_item', { p_item_id: item.id });
            setBusy(false);
            if (error || !deleted) {
              toast({ type: 'error', title: t.common.error, message: error?.message ?? 'Could not delete post.' });
              return;
            }
            const cached = await getCache<LostFoundItem[]>(CacheKeys.LOST_FOUND);
            if (cached) {
              await setCache(CacheKeys.LOST_FOUND, cached.filter(i => i.id !== item.id));
            }
            toast({ type: 'success', title: t.common.done, message: t.lf.deleteSuccess });
            navigation.goBack();
          },
        },
      ],
    );
  }

  function handleWithdrawClaim() {
    if (!myPendingClaim || busy) return;
    Alert.alert(
      'Withdraw claim?',
      'Are you sure you want to withdraw your pending claim?',
      [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: 'Withdraw',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            const proofPath = myPendingClaim.proof_url;
            const { error } = await supabase.from('claims').delete().eq('id', myPendingClaim.id);
            setBusy(false);
            if (error) {
              toast({ type: 'error', title: t.common.error, message: error.message });
              return;
            }
            if (proofPath && !proofPath.startsWith('http')) {
              await deleteFile(BUCKETS.proofs, proofPath).catch(() => {});
            }
            await load();
          },
        },
      ],
    );
  }

  async function viewProof(claim: ClaimRow) {
    if (!claim.proof_url) return;
    let url: string | null = null;
    if (claim.proof_url.startsWith(`${supabaseUrl}/`)) {
      url = claim.proof_url;
    } else if (!claim.proof_url.startsWith('http')) {
      url = await getSignedUrl(BUCKETS.proofs, claim.proof_url);
    } else {
      toast({ type: 'error', title: t.common.error, message: 'Invalid proof URL source.' });
      return;
    }
    if (url) openUrl(url);
    else toast({ type: 'error', title: t.common.error, message: t.common.loadingError });
  }

  if (!itemId) return null;

  if (!item) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: C.bg }]}>
        <SubBar title={t.lf.title} onBack={() => navigation.goBack()} />
        <View style={styles.center}>
          {notFound ? (
            <Text style={{ color: C.textMuted, fontFamily: FontFamily.jakartaMedium }}>{t.common.notFound}</Text>
          ) : loadError ? (
            <LoadError onRetry={load} />
          ) : (
            <ActivityIndicator color={C.brand} />
          )}
        </View>
      </SafeAreaView>
    );
  }

  const fg = CAT_COLOR[item.category] ?? Accent.slate;
  const bg = `${fg}1e`;
  const isLost = item.type === 'Lost';
  const resolved = item.status === 'Resolved';

  const claimBadge = (status: ClaimRow['status']) =>
    status === 'Approved' ? { fg: C.success, bgc: C.successBg, label: t.lostfound.approvedBadge } :
    status === 'Rejected' ? { fg: C.danger, bgc: C.dangerBg, label: t.lostfound.rejectedBadge } :
    { fg: C.warn, bgc: C.warnBg, label: t.lostfound.pendingBadge };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: C.bg }]}>
      <SubBar title={t.lf.title} onBack={() => navigation.goBack()} />
      <OfflineBanner
        visible={isOffline}
        message="Showing cached item details. Connect to the internet to submit claims or manage item."
      />
      <KeyboardAwareScrollView
        style={{ flex: 1 }}
        bottomOffset={24}
        contentContainerStyle={[styles.content, { paddingHorizontal: Layout.screenPadding }]}
        showsVerticalScrollIndicator={false}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={SectorColors.lostfound} />}
      >
        {/* Large category thumb / photo */}
        <TouchableOpacity
          style={[styles.thumbLg, { backgroundColor: bg }]}
          onPress={() => item.photo_url && setFullscreenPhotoVisible(true)}
          activeOpacity={item.photo_url ? 0.9 : 1}
          disabled={!item.photo_url}
        >
          {item.photo_url ? (
            <Image resizeMethod="resize"
              source={{ uri: item.photo_url }}
              style={styles.heroImg}
              resizeMode="cover"
            />
          ) : (
            <Icon name={CAT_ICON[item.category] ?? 'inbox'} size={48} color={C.text} />
          )}
          <View style={[styles.typeOverlay, isLost ? { backgroundColor: C.dangerBg } : { backgroundColor: C.successBg }]}>
            <View style={[styles.typeDot, { backgroundColor: isLost ? C.danger : C.success }]} />
            <Text style={[styles.typeText, { color: isLost ? C.danger : C.success, fontFamily: FontFamily.jakartaBold }]}>
              {item.type}
            </Text>
          </View>
          {item.photo_url ? (
            <View style={styles.zoomHint}>
              <Feather name="maximize-2" size={11} color="#fff" />
              <Text style={[styles.zoomHintTxt, { fontFamily: FontFamily.jakartaMedium }]}>
                {t.lf.viewFullPhoto}
              </Text>
            </View>
          ) : null}
        </TouchableOpacity>

        <Text style={[styles.title, { color: C.text, fontFamily: FontFamily.jakartaExtraBold }]}>
          {item.title}
        </Text>

        <View style={[styles.catPill, { backgroundColor: bg }]}>
          <Icon name={CAT_ICON[item.category] ?? 'inbox'} size={13} color={fg} />
          <Text style={[styles.catPillTxt, { color: fg, fontFamily: FontFamily.jakartaBold }]}>
            {item.category}
          </Text>
        </View>

        <Text style={[styles.sectionLabel, { color: C.textMuted, fontFamily: FontFamily.jakartaExtraBold }]}>
          {t.lf.detailsLabel}
        </Text>
        <Text style={[styles.body, { color: C.text2, fontFamily: FontFamily.jakartaMedium }]}>
          {item.description}
        </Text>

        {/* Info grid */}
        <View style={[styles.infoGrid, { backgroundColor: C.surface, borderColor: C.border }]}>
          <TouchableOpacity
            style={[styles.infoCell, { borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: C.border }]}
            onPress={() => setMapModalOpen(true)}
            activeOpacity={0.75}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={[styles.infoLabel, { color: C.textMuted, fontFamily: FontFamily.jakartaBold }]}>{t.lf.where}</Text>
              <Feather name="arrow-up-right" size={12} color={SectorColors.lostfound} />
            </View>
            <View style={styles.infoVal}>
              <Icon name="pin" size={15} color={C.text} />
              <Text style={[styles.infoTxt, { color: C.text, fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
                {item.location}
              </Text>
            </View>
            {distanceText && (
              <Text style={{ fontSize: 10.5, color: SectorColors.lostfound, fontFamily: FontFamily.jakartaSemiBold, marginTop: 2 }}>
                {distanceText} · View map
              </Text>
            )}
          </TouchableOpacity>
          <View style={styles.infoCell}>
            <Text style={[styles.infoLabel, { color: C.textMuted, fontFamily: FontFamily.jakartaBold }]}>{t.lf.when}</Text>
            <View style={styles.infoVal}>
              <Icon name="clock" size={13} color={C.textMuted} />
              <Text style={[styles.infoTxt, { color: C.text, fontFamily: FontFamily.jakartaMedium }]}>
                {formatRelativeTime(item.created_at)}
              </Text>
            </View>
          </View>
        </View>

        {/* Posted by */}
        <View style={[styles.byCard, { backgroundColor: C.surface, borderColor: C.border }]}>
          <Avatar uri={poster?.avatar_url} name={poster?.full_name} size="sm" />
          <View style={{ flex: 1 }}>
            <Text style={[styles.byName, { color: C.text, fontFamily: FontFamily.jakartaBold }]}>
              {poster?.full_name ?? t.lf.anonymous}
            </Text>
            <Text style={[styles.bySub, { color: C.textMuted, fontFamily: FontFamily.jakartaRegular }]}>
              {item.type === 'Found' ? t.lf.foundBy : t.lf.postedBy}
            </Text>
          </View>
        </View>

        {/* Owner / Admin Management Controls */}
        {(isMine || isAdmin) && (
          <View style={[styles.ownerCard, { backgroundColor: C.surface, borderColor: C.border }]}>
            <View style={styles.ownerHeader}>
              <Feather name="shield" size={13} color={C.textMuted} />
              <Text style={[styles.ownerTitle, { color: C.textMuted, fontFamily: FontFamily.jakartaBold }]}>
                {t.dash.manage.toUpperCase()}
              </Text>
            </View>
            <View style={styles.ownerActionsRow}>
              {isMine && (
                <TouchableOpacity
                  style={[styles.ownerBtn, { backgroundColor: C.surface2, borderColor: C.border }]}
                  onPress={() => navigation.navigate('LostFoundEdit', { itemId: item.id })}
                  activeOpacity={0.75}
                >
                  <Feather name="edit-2" size={13} color={C.text} />
                  <Text style={[styles.ownerBtnTxt, { color: C.text, fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
                    {t.lf.editPost}
                  </Text>
                </TouchableOpacity>
              )}

              {isMine && !resolved && (
                <TouchableOpacity
                  style={[styles.ownerBtn, { backgroundColor: C.successBg, borderColor: C.success }]}
                  onPress={handleMarkResolved}
                  disabled={busy}
                  activeOpacity={0.75}
                >
                  <Feather name="check-circle" size={13} color={C.success} />
                  <Text style={[styles.ownerBtnTxt, { color: C.success, fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
                    {t.lf.markResolvedBtn}
                  </Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={[styles.ownerBtn, { backgroundColor: C.dangerBg, borderColor: C.danger }]}
                onPress={handleDeleteItem}
                disabled={busy}
                activeOpacity={0.75}
              >
                <Feather name="trash-2" size={13} color={C.danger} />
                <Text style={[styles.ownerBtnTxt, { color: C.danger, fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
                  {t.lf.deletePost}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {resolved && (
          <View style={[styles.resolvedBanner, { backgroundColor: C.successBg }]}>
            <Icon name="check" size={16} color={C.success} />
            <Text style={[styles.resolvedTxt, { color: C.success, fontFamily: FontFamily.jakartaBold }]}>
              {t.lostfound.itemResolved}
            </Text>
          </View>
        )}

        {/* Contact unlocked (either side of an approved claim) */}
        {contact && (
          <>
            <Text style={[styles.sectionLabel, { color: C.textMuted, fontFamily: FontFamily.jakartaExtraBold }]}>
              {t.lostfound.contactUnlocked.toUpperCase()}
            </Text>
            <TouchableOpacity
              style={[styles.contactCard, { backgroundColor: C.surface, borderColor: C.success }]}
              onPress={() => setContactSheetOpen(true)}
              activeOpacity={0.8}
            >
              <Avatar uri={contact.avatar_url} name={contact.full_name} size="sm" />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.byName, { color: C.text, fontFamily: FontFamily.jakartaBold }]}>
                  {contact.full_name}
                </Text>
                {contact.whatsapp ? (
                  <Text style={[styles.contactLine, { color: C.text2, fontFamily: FontFamily.jakartaMedium }]} numberOfLines={1}>
                    {contact.whatsapp}
                  </Text>
                ) : contact.email ? (
                  <Text style={[styles.contactLine, { color: C.text2, fontFamily: FontFamily.jakartaMedium }]} numberOfLines={1}>
                    {contact.email}
                  </Text>
                ) : null}
              </View>
              <View style={styles.contactBtns}>
                <View style={styles.contactBtn}>
                  <Icon name="phone" size={20} color={C.text} />
                </View>
              </View>
            </TouchableOpacity>
          </>
        )}

        {/* Possible matches - surfaced to the poster while the item is open */}
        {isMine && !resolved && matches.length > 0 && (
          <>
            <Text style={[styles.sectionLabel, { color: C.textMuted, fontFamily: FontFamily.jakartaExtraBold }]}>
              {t.lostfound.possibleMatches.toUpperCase()}
            </Text>
            <Text style={[styles.matchSubtitle, { color: C.textMuted, fontFamily: FontFamily.jakartaMedium }]}>
              {t.lostfound.possibleMatchesSub}
            </Text>
            <View style={{ gap: 10, marginTop: 10 }}>
              {matches.map(m => {
                return (
                  <TouchableOpacity
                    key={m.id}
                    style={[styles.matchCard, { backgroundColor: C.surface, borderColor: C.border }]}
                    onPress={() => navigation.push('LostFoundDetail', { itemId: m.id })}
                    activeOpacity={0.75}
                  >
                    <View style={styles.matchThumb}>
                      <Icon name={CAT_ICON[m.category] ?? 'inbox'} size={32} color={C.text} />
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.matchTitle, { color: C.text, fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
                        {m.title}
                      </Text>
                      <Text style={[styles.matchSub, { color: C.textMuted, fontFamily: FontFamily.jakartaMedium }]} numberOfLines={1}>
                        {m.type} · {m.location} · {formatRelativeTime(m.created_at)}
                      </Text>
                    </View>
                    <Icon name="chevR" size={18} color={C.textMuted} />
                  </TouchableOpacity>
                );
              })}
            </View>
          </>
        )}

        {/* Poster: incoming claims */}
        {isMine && (
          <>
            <Text style={[styles.sectionLabel, { color: C.textMuted, fontFamily: FontFamily.jakartaExtraBold }]}>
              {t.lostfound.claimsTitle.toUpperCase()} ({claims.length})
            </Text>
            {claims.length === 0 ? (
              <Text style={[styles.body, { color: C.textMuted, fontFamily: FontFamily.jakartaMedium }]}>
                {t.lostfound.noClaims}
              </Text>
            ) : (
              <View style={{ gap: 10 }}>
                {claims.map(cl => {
                  const badge = claimBadge(cl.status);
                  return (
                    <View key={cl.id} style={[styles.claimCard, { backgroundColor: C.surface, borderColor: C.border }]}>
                      <View style={styles.claimTop}>
                        <Avatar uri={cl.profiles?.avatar_url} name={cl.profiles?.full_name} size="sm" />
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={[styles.byName, { color: C.text, fontFamily: FontFamily.jakartaBold }]}>
                            {cl.profiles?.full_name ?? t.lf.student}
                          </Text>
                          <Text style={[styles.bySub, { color: C.textMuted, fontFamily: FontFamily.jakartaRegular }]}>
                            {formatRelativeTime(cl.created_at)}
                          </Text>
                        </View>
                        <View style={[styles.claimBadge, { backgroundColor: badge.bgc }]}>
                          <Text style={[styles.claimBadgeTxt, { color: badge.fg, fontFamily: FontFamily.jakartaBold }]}>
                            {badge.label}
                          </Text>
                        </View>
                      </View>
                      <Text style={[styles.claimMsg, { color: C.text2, fontFamily: FontFamily.jakartaMedium }]}>
                        {cl.message}
                      </Text>
                      <View style={styles.claimActions}>
                        {cl.proof_url ? (
                          <TouchableOpacity
                            style={[styles.claimBtn, { backgroundColor: C.surface2 }]}
                            onPress={() => viewProof(cl)}
                            activeOpacity={0.75}
                          >
                            <Icon name="image" size={14} color={C.text2} />
                            <Text style={[styles.claimBtnTxt, { color: C.text2, fontFamily: FontFamily.jakartaBold }]}>
                              {t.lostfound.viewProof}
                            </Text>
                          </TouchableOpacity>
                        ) : <View />}
                        {cl.status === 'Pending' && !resolved && (
                          <View style={{ flexDirection: 'row', gap: 7 }}>
                            <TouchableOpacity
                              style={[styles.claimBtn, { backgroundColor: C.dangerBg }]}
                              onPress={() => decide(cl, 'Rejected')}
                              disabled={!!deciding}
                              activeOpacity={0.75}
                              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                            >
                              <Text style={[styles.claimBtnTxt, { color: C.danger, fontFamily: FontFamily.jakartaBold }]}>
                                {t.lostfound.reject}
                              </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={[styles.claimBtn, { backgroundColor: C.success }]}
                              onPress={() => decide(cl, 'Approved')}
                              disabled={!!deciding}
                              activeOpacity={0.8}
                              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                            >
                              {deciding === cl.id
                                ? <ActivityIndicator size="small" color={C.white} />
                                : (
                                  <Text style={[styles.claimBtnTxt, { color: C.white, fontFamily: FontFamily.jakartaBold }]}>
                                    {t.lostfound.approve}
                                  </Text>
                                )}
                            </TouchableOpacity>
                          </View>
                        )}
                      </View>
                    </View>
                  );
                })}
              </View>
            )}
          </>
        )}

        {/* Claimant: active claim status (Approved or Pending) */}
        {!isMine && myActiveClaim && (
          <View style={[styles.myClaimCard, {
            backgroundColor: myActiveClaim.status === 'Approved' ? C.successBg : C.warnBg,
          }]}>
            <Icon
              name={myActiveClaim.status === 'Approved' ? 'check' : 'clock'}
              size={16}
              color={claimBadge(myActiveClaim.status).fg}
            />
            <Text style={[styles.myClaimTxt, { color: claimBadge(myActiveClaim.status).fg, fontFamily: FontFamily.jakartaBold }]}>
              {myActiveClaim.status === 'Approved' ? t.lostfound.claimStatusApproved : t.lostfound.claimStatusPending}
            </Text>
            {myActiveClaim.status === 'Pending' && (
              <TouchableOpacity
                style={[styles.withdrawClaimBtn, { backgroundColor: C.dangerBg, borderColor: C.danger }]}
                onPress={handleWithdrawClaim}
                disabled={busy}
                activeOpacity={0.75}
              >
                <Feather name="x-circle" size={13} color={C.danger} />
                <Text style={[styles.withdrawClaimTxt, { color: C.danger, fontFamily: FontFamily.jakartaBold }]}>
                  Withdraw
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* Claimant: rejected claim notice with resubmission offer */}
        {!isMine && !myActiveClaim && myRejectedClaim && !showClaim && (
          <View style={[styles.myRejectedCard, { backgroundColor: C.dangerBg, borderColor: C.danger }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
              <Icon name="x" size={16} color={C.danger} />
              <Text style={[styles.myClaimTxt, { color: C.danger, fontFamily: FontFamily.jakartaBold }]}>
                {t.lostfound.claimStatusRejected}
              </Text>
            </View>
            <Text style={[styles.claimResubmitSub, { color: C.text2, fontFamily: FontFamily.jakartaMedium }]}>
              {t.lf.claimResubmitHint}
            </Text>
            {!resolved && (
              <TouchableOpacity
                style={[styles.resubmitBtn, { backgroundColor: C.surface, borderColor: C.danger }]}
                onPress={() => setShowClaim(true)}
                activeOpacity={0.8}
              >
                <Feather name="refresh-cw" size={13} color={C.danger} />
                <Text style={[styles.resubmitBtnTxt, { color: C.danger, fontFamily: FontFamily.jakartaBold }]}>
                  {t.lf.resubmitClaim}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* Claimant: submit claim */}
        {!resolved && !isMine && !myActiveClaim && (
          showClaim ? (
            <View style={styles.claimBox}>
              <TextInput
                style={[styles.textarea, { backgroundColor: C.surface, borderColor: C.border, color: C.text, fontFamily: FontFamily.jakartaRegular }]}
                value={claimNote}
                onChangeText={setClaimNote}
                placeholder={t.lf.claimNotePlaceholder}
                placeholderTextColor={C.textMuted}
                multiline
                numberOfLines={3}
                textAlignVertical="top"
              />

              <Text style={[styles.sectionLabel, { color: C.textMuted, fontFamily: FontFamily.jakartaExtraBold, marginTop: 12, marginBottom: 6 }]}>
                {t.lostfound.proofLabel}
              </Text>
              {proofUri ? (
                <View style={[styles.proofPreviewWrap, { borderColor: C.border }]}>
                  <Image source={{ uri: proofUri }} style={styles.proofPreview} resizeMode="cover" />
                  <TouchableOpacity
                    style={[styles.proofRemove, { backgroundColor: C.dangerBg }]}
                    onPress={() => setProofUri(null)}
                    activeOpacity={0.75}
                  >
                    <Icon name="x" size={13} color={C.danger} />
                    <Text style={[styles.claimBtnTxt, { color: C.danger, fontFamily: FontFamily.jakartaBold }]}>
                      {t.lostfound.removeProof}
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <TouchableOpacity
                  style={[styles.proofPick, { borderColor: C.border, backgroundColor: C.surface }]}
                  onPress={pickProof}
                  activeOpacity={0.75}
                >
                  <Icon name="image" size={17} color={C.textMuted} />
                  <Text style={[styles.claimBtnTxt, { color: C.text2, fontFamily: FontFamily.jakartaBold }]}>
                    {t.lostfound.addProof}
                  </Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={[styles.actionBtn, { backgroundColor: C.brand, opacity: claimNote.trim().length >= 10 ? 1 : 0.5, marginTop: 12 }]}
                onPress={handleClaim}
                disabled={busy}
              >
                {busy ? (
                  <ActivityIndicator color={C.white} />
                ) : (
                  <View style={styles.btnRow}>
                    <Icon name="handshake" size={17} color={C.white} />
                    <Text style={[styles.btnTxt, { color: C.white, fontFamily: FontFamily.jakartaBold }]}>
                      {item.type === 'Found' ? t.lf.sendClaim : t.lf.notifyPoster}
                    </Text>
                  </View>
                )}
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity
              style={[styles.actionBtn, { backgroundColor: C.brand, marginTop: 18 }]}
              onPress={() => {
                if (!user) {
                  toast({ type: 'info', title: t.lf.signInRequiredTitle, message: t.lf.signInRequiredBody });
                  return;
                }
                setShowClaim(true);
              }}
            >
              <View style={styles.btnRow}>
                <Icon name="handshake" size={17} color={C.white} />
                <Text style={[styles.btnTxt, { color: C.white, fontFamily: FontFamily.jakartaBold }]}>
                  {item.type === 'Found' ? t.lf.claimThisItem : t.lf.iFoundIt}
                </Text>
              </View>
            </TouchableOpacity>
          )
        )}

        <View style={{ height: 26 }} />
      </KeyboardAwareScrollView>
      {contact && (
        <ContactSheet
          visible={contactSheetOpen}
          onClose={() => setContactSheetOpen(false)}
          title={t.lostfound.contactUnlocked}
          name={contact.full_name}
          phone={contact.whatsapp}
          email={contact.email}
          avatarUri={contact.avatar_url}
        />
      )}

      {/* Full-screen Photo Viewer Modal */}
      <Modal
        visible={fullscreenPhotoVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setFullscreenPhotoVisible(false)}
      >
        <View style={styles.modalBg}>
          <SafeAreaView style={styles.modalSafe}>
            <View style={styles.modalTopBar}>
              <Text style={[styles.modalTitle, { fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
                {item.title}
              </Text>
              <TouchableOpacity
                onPress={() => setFullscreenPhotoVisible(false)}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                style={styles.modalCloseBtn}
              >
                <Feather name="x" size={20} color="#fff" />
              </TouchableOpacity>
            </View>
            <TouchableOpacity
              style={styles.modalImgContainer}
              activeOpacity={1}
              onPress={() => setFullscreenPhotoVisible(false)}
            >
              {item.photo_url ? (
                <Image
                  source={{ uri: item.photo_url }}
                  style={styles.modalFullImg}
                  resizeMode="contain"
                />
              ) : null}
            </TouchableOpacity>
          </SafeAreaView>
        </View>
      </Modal>

      {/* In-App Interactive Route & Location Map Modal */}
      <DirectionMapModal
        visible={mapModalOpen}
        onClose={() => setMapModalOpen(false)}
        destination={item.location}
        destinationCoords={(item.latitude != null && item.longitude != null && Number.isFinite(item.latitude) && Number.isFinite(item.longitude))
          ? { latitude: item.latitude, longitude: item.longitude }
          : (findMasterLocationByName(item.location)?.coords || resolveHospitalLocation(item.location).coords || null)}
        sectorColor={SectorColors.lostfound}
        iconName="map-pin"
        title="Item Location & Directions"
        badgeText={item.type === 'Found' ? 'Found Item Location' : 'Lost Item Spot'}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 } as ViewStyle,
  content: { paddingTop: 12, paddingBottom: 20 } as ViewStyle,
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' } as ViewStyle,

  thumbLg: {
    height: 190,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    overflow: 'hidden',
  } as ViewStyle,
  heroImg: {
    width: '100%',
    height: '100%',
  } as any,

  typeOverlay: {
    position: 'absolute',
    top: 12,
    left: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 20,
  } as ViewStyle,

  typeDot: { width: 6, height: 6, borderRadius: 3 } as ViewStyle,
  typeText: { fontSize: 11 } as any,

  title: { fontSize: 21, letterSpacing: -0.5, marginTop: 16, lineHeight: 28 } as any,

  catPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 20,
    alignSelf: 'flex-start',
    marginTop: 8,
  } as ViewStyle,

  catPillTxt: { fontSize: 12.5 } as any,

  sectionLabel: {
    fontSize: 11,
    letterSpacing: 0.8,
    marginTop: 20,
    marginBottom: 8,
  } as any,

  body: { fontSize: 14.5, lineHeight: 22 } as any,

  infoGrid: {
    flexDirection: 'row',
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
    marginTop: 16,
  } as ViewStyle,

  infoCell: { flex: 1, padding: 14 } as ViewStyle,
  infoLabel: { fontSize: 11, letterSpacing: 0.4, marginBottom: 6 } as any,
  infoVal: { flexDirection: 'row', alignItems: 'center', gap: 5 } as ViewStyle,
  infoTxt: { fontSize: 13, flex: 1 } as any,

  byCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    marginTop: 12,
  } as ViewStyle,

  byName: { fontSize: 14 } as any,
  bySub: { fontSize: 12, marginTop: 2 } as any,

  resolvedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    marginTop: 18,
  } as ViewStyle,

  resolvedTxt: { fontSize: 14, flexShrink: 1 } as any,

  contactCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1.5,
  } as ViewStyle,
  contactLine: { fontSize: 12, marginTop: 2 } as any,
  contactBtns: { flexDirection: 'row', gap: 7 } as ViewStyle,
  contactBtn: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center' } as ViewStyle,

  matchSubtitle: { fontSize: 12, lineHeight: 17, marginTop: -2 } as any,
  matchCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 14, borderWidth: 1 } as ViewStyle,
  matchThumb: { width: 40, height: 40, borderRadius: 11, alignItems: 'center', justifyContent: 'center', flexShrink: 0 } as ViewStyle,
  matchTitle: { fontSize: 14 } as any,
  matchSub: { fontSize: 12, marginTop: 2 } as any,

  claimCard: { borderRadius: 14, borderWidth: 1, padding: 13 } as ViewStyle,
  claimTop: { flexDirection: 'row', alignItems: 'center', gap: 10 } as ViewStyle,
  claimBadge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999 } as ViewStyle,
  claimBadgeTxt: { fontSize: 10.5 } as any,
  claimMsg: { fontSize: 13, lineHeight: 19, marginTop: 9 } as any,
  claimActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 11,
  } as ViewStyle,
  claimBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 40,
    minWidth: 76,
    borderRadius: 10,
  } as ViewStyle,
  claimBtnTxt: { fontSize: 12.5, flexShrink: 1 } as any,

  ownerCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 13,
    marginTop: 14,
  } as ViewStyle,
  ownerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 10,
  } as ViewStyle,
  ownerTitle: {
    fontSize: 11,
    letterSpacing: 0.6,
  } as TextStyle,
  ownerActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  } as ViewStyle,
  ownerBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 48,
    minWidth: 96,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
  } as ViewStyle,
  ownerBtnTxt: {
    fontSize: 12.5,
    flexShrink: 1,
  } as TextStyle,

  myClaimCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    padding: 13,
    borderRadius: 14,
    marginTop: 18,
  } as ViewStyle,
  myClaimTxt: { flex: 1, fontSize: 13, lineHeight: 18 } as any,
  withdrawClaimBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    minHeight: 36,
    borderRadius: 10,
    borderWidth: 1,
  } as ViewStyle,
  withdrawClaimTxt: {
    fontSize: 12,
  } as TextStyle,

  myRejectedCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 13,
    marginTop: 18,
    gap: 8,
  } as ViewStyle,
  claimResubmitSub: {
    fontSize: 12,
    lineHeight: 17,
  } as TextStyle,
  resubmitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 4,
  } as ViewStyle,
  resubmitBtnTxt: {
    fontSize: 12.5,
    flexShrink: 1,
  } as TextStyle,

  claimBox: { marginTop: 18 } as ViewStyle,

  textarea: {
    borderRadius: 14,
    borderWidth: 1.5,
    paddingHorizontal: 14,
    paddingTop: 12,
    fontSize: 14,
    minHeight: 90,
  } as any,

  proofPick: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 58,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    borderWidth: 1.5,
    borderStyle: 'dashed',
  } as ViewStyle,
  proofPreviewWrap: { borderRadius: 14, borderWidth: 1, overflow: 'hidden' } as ViewStyle,
  proofPreview: { width: '100%', height: 150 } as any,
  proofRemove: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
  } as ViewStyle,

  actionBtn: {
    minHeight: 58,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  } as ViewStyle,

  btnRow: { flexDirection: 'row', alignItems: 'center', gap: 9 } as ViewStyle,
  btnTxt: { fontSize: 15, flexShrink: 1 } as any,

  zoomHint: {
    position: 'absolute',
    bottom: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    paddingHorizontal: 9,
    paddingVertical: 4.5,
    borderRadius: 20,
  } as ViewStyle,
  zoomHintTxt: {
    color: '#fff',
    fontSize: 11,
  } as any,

  modalBg: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.94)',
  } as ViewStyle,
  modalSafe: {
    flex: 1,
  } as ViewStyle,
  modalTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Layout.screenPadding,
    paddingVertical: 12,
  } as ViewStyle,
  modalTitle: {
    color: '#fff',
    fontSize: 16,
    flex: 1,
    marginRight: 16,
  } as TextStyle,
  modalCloseBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  } as ViewStyle,
  modalImgContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 8,
  } as ViewStyle,
  modalFullImg: {
    width: '100%',
    height: '100%',
  } as any,
});
