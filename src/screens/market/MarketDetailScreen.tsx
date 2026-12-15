import { useState, useCallback, useEffect } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet,
  ActivityIndicator, Alert, Image, Modal, Share, type ViewStyle,
} from 'react-native';
import { SafeAreaView } from '../../components/layout/SafeAreaView';

import { Feather } from '@expo/vector-icons';
import { useTheme } from '../../hooks/useTheme';
import { SubBar } from '../../components/layout/TopBar';
import { OfflineBanner } from '../../components/ui/OfflineBanner';
import { Avatar } from '../../components/ui/Avatar';
import { Icon } from '../../components/ui/Icon';
import { ContactSheet } from '../../components/ui/ContactSheet';
import { DirectionMapModal } from '../../components/location/DirectionMapModal';
import { AnimatedIcon } from '../../components/ui/AnimatedIcon';
import { FontFamily, Layout, Accent, SectorColors, LightColors } from '../../theme';
import { supabase } from '../../lib/supabase';
import { getCache, CacheKeys, withTimeout } from '../../services/cacheService';
import { fetchPeople, type Person } from '../../services/peopleService';
import {
  getCurrentUserCoordinates,
  getDistanceMeters,
  findMasterLocationByName,
  BUBT_COORDS,
  type Coordinates,
} from '../../services/locationService';
import { resolveHospitalLocation } from '../../constants/dhakaHospitalCoords';
import {
  openListingDmThread,
  updateListingStatus,
  deleteListingRow,
  moderateListingRow,
  getSavedListingIds,
  toggleSavedListing,
} from '../../services/marketService';
import { ModerationReasonModal } from '../../components/market/ModerationReasonModal';
import { useAuth } from '../../store/authStore';
import { useT } from '../../i18n';
import { useToast } from '../../components/ui/Toast';
import type { Listing } from '../../types/database';
import { useFocusRefresh } from '../../hooks/useFocusRefresh';

const MARKET_COLOR = SectorColors.market;

const MK_CATS: Record<string, { icon: keyof typeof Feather.glyphMap; fg: string; label: string }> = {
  books:       { icon: 'book-open', fg: Accent.blue,   label: 'Books'       },
  electronics: { icon: 'cpu',       fg: Accent.purple, label: 'Electronics' },
  furniture:   { icon: 'layers',    fg: Accent.amber,  label: 'Furniture'   },
  notes:       { icon: 'file-text', fg: Accent.teal,   label: 'Notes'       },
  drafting:    { icon: 'edit-3',    fg: '#f59e0b',     label: 'Drafting'    },
  labgear:     { icon: 'shield',    fg: '#10b981',     label: 'Lab Gear'    },
  other:       { icon: 'package',   fg: Accent.slate,  label: 'Other'       },
};

export function MarketDetailScreen({ route, navigation }: any) {
  const { C, isDark } = useTheme();
  const { user, profile } = useAuth();
  const t = useT();
  const toast = useToast();
  const isAdmin = profile?.role === 'admin';

  // Support both listingId and id safely
  const { listingId, id: paramId } = route.params ?? {};
  const id = listingId || paramId;

  const [listing, setListing] = useState<Listing | any>(null);
  const [failed, setFailed] = useState(false);
  const [sellerProfile, setSellerProfile] = useState<Person | null>(null);
  const [isSaved, setIsSaved] = useState(false);
  const [dmLoading, setDmLoading] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [contactInfo, setContactInfo] = useState<{ name: string | null; whatsapp: string | null } | null>(null);
  const [contactSheetOpen, setContactSheetOpen] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [mapModalOpen, setMapModalOpen] = useState(false);
  const [userCoords, setUserCoords] = useState<Coordinates | null>(null);
  const [distanceText, setDistanceText] = useState<string | null>(null);
  const [moderateModalOpen, setModerateModalOpen] = useState(false);
  const [moderateLoading, setModerateLoading] = useState(false);
  const [isOffline, setIsOffline] = useState(false);

  // Obtain user's live coordinates for distance calculation
  useEffect(() => {
    getCurrentUserCoordinates().then(loc => {
      if (loc) setUserCoords(loc);
    });
  }, []);

  // Compute live distance to handover meetup spot
  useEffect(() => {
    if (!listing?.meetup_spot || !userCoords) return;
    const targetCoords: Coordinates | null = (listing.latitude != null && listing.longitude != null && Number.isFinite(listing.latitude) && Number.isFinite(listing.longitude))
      ? { latitude: listing.latitude, longitude: listing.longitude }
      : (findMasterLocationByName(listing.meetup_spot)?.coords || resolveHospitalLocation(listing.meetup_spot).coords || (listing.meetup_spot.toLowerCase().includes('bubt') ? BUBT_COORDS : null));
    if (targetCoords) {
      const m = getDistanceMeters(userCoords.latitude, userCoords.longitude, targetCoords.latitude, targetCoords.longitude);
      const km = m / 1000;
      const txt = km < 1 ? `${Math.round(m)} m away` : `${km < 10 ? km.toFixed(1) : Math.round(km)} km away`;
      setDistanceText(txt);
    }
  }, [listing?.meetup_spot, listing?.latitude, listing?.longitude, userCoords]);

  // Load wishlist bookmark state
  useEffect(() => {
    if (id) {
      getSavedListingIds(user?.id).then(ids => setIsSaved(ids.includes(id))).catch(() => {});
    }
  }, [id, user?.id]);

  const load = useCallback(async () => {
    if (!id) { setFailed(true); return; }

    // 1. Check local cache first
    const cached = await getCache<any[]>(CacheKeys.MARKET_LISTINGS);
    const found = cached?.find(l => l.id === id);
    if (found) {
      setListing(found);
      fetchPeople([found.seller_id]).then(p => {
        if (p[found.seller_id]) setSellerProfile(p[found.seller_id]);
      }).catch(() => {});
    }

    // 2. Fetch fresh from DB with 5-second timeout
    try {
      const { data: l, error } = await withTimeout(
        supabase
          .from('listings')
          .select('*')
          .eq('id', id)
          .maybeSingle(),
        5000
      );

      if (error || !l) {
        if (found) {
          setIsOffline(true);
        } else {
          setFailed(true);
        }
        return;
      }

      setIsOffline(false);
      setListing(l);
      // Resolve seller info via directory RPC
      const people = await fetchPeople([l.seller_id]);
      if (people[l.seller_id]) {
        setSellerProfile(people[l.seller_id]);
      }
    } catch {
      if (found) {
        setIsOffline(true);
      } else {
        setFailed(true);
      }
    }
  }, [id]);

  useFocusRefresh(load);

  // Toggle favorite
  async function handleToggleBookmark() {
    if (!id) return;
    const { saved } = await toggleSavedListing(id, user?.id);
    setIsSaved(saved);
    toast({
      type: 'info',
      title: saved ? t.market2.savedListings : 'Removed',
      message: saved ? 'Added to your wishlist' : 'Removed from your wishlist',
    });
  }

  // Native share sheet
  async function handleShare() {
    if (!listing) return;
    try {
      const priceTxt = listing.price === 0 ? t.market2.free : `৳${listing.price}`;
      await Share.share({
        title: listing.title,
        message: `${listing.title} (${priceTxt}) on CampusOne Marketplace.\n${listing.description || ''}`,
      });
    } catch {
      // Ignored if cancelled
    }
  }

  // In-App Direct Chat via open_dm_thread RPC
  async function handleMessageSeller() {
    if (!listing || !user || dmLoading) return;
    setDmLoading(true);
    try {
      const res = await openListingDmThread(listing.code, listing.seller_id);
      if (!res.success) {
        toast({ type: 'error', title: t.common.error, message: res.error ?? 'Could not start conversation' });
        return;
      }
      const priceLabel = (listing.price ?? 0) === 0 ? 'Free' : `৳ ${listing.price}`;
      const introText = `Hi, I'm interested in your listing "${listing.title}" (${priceLabel}). Is this still available?`;
      navigation.navigate('MessageThread', {
        kind: 'dm',
        id: listing.seller_id,
        title: sellerProfile?.full_name ?? t.market2.seller,
        initialText: introText,
      });
    } catch (e: any) {
      toast({ type: 'error', title: t.common.error, message: e?.message ?? 'Failed to open message thread' });
    } finally {
      setDmLoading(false);
    }
  }

  // Reveal WhatsApp contact via RPC
  async function revealContact() {
    if (!listing) return;
    const { data: c, error } = await supabase.rpc('listing_contact', { p_code: listing.code });
    if (error) {
      toast({ type: 'error', title: t.common.error, message: 'Connect to internet to reveal contact' });
      return;
    }
    setRevealed(true);
    const row = Array.isArray(c) ? c[0] : c;
    if (row) {
      setContactInfo({ name: row.name ?? null, whatsapp: row.whatsapp ?? null });
      setContactSheetOpen(true);
    }
  }

  // Owner status actions
  function handleToggleSold() {
    if (!listing || !id) return;
    const isCurrentlySold = listing.status === 'Sold';
    const alertTitle = isCurrentlySold ? t.market2.relistConfirmTitle : t.market2.markSoldConfirmTitle;
    const alertBody = isCurrentlySold ? t.market2.relistConfirmBody : t.market2.markSoldConfirmBody;
    const nextStatus = isCurrentlySold ? 'Available' : 'Sold';

    Alert.alert(alertTitle, alertBody, [
      { text: t.common.cancel, style: 'cancel' },
      {
        text: isCurrentlySold ? t.market2.relistListing : t.market2.markSold,
        onPress: async () => {
          const res = await updateListingStatus(id, nextStatus);
          if (!res.success) {
            toast({ type: 'error', title: t.common.error, message: res.error });
            return;
          }
          setListing((prev: any) => ({ ...prev, status: nextStatus }));
          toast({ type: 'success', title: t.common.done, message: `Listing marked as ${nextStatus.toLowerCase()}` });
        },
      },
    ]);
  }

  // Delete / Moderate listing action
  function handleDeleteListing() {
    if (!id || !listing) return;
    if (listing.seller_id !== user?.id && !isAdmin) {
      toast({ type: 'error', title: t.common.error, message: 'You are not authorized to delete this listing' });
      return;
    }

    // If an administrator is moderating someone else's listing, require a structured reason
    if (isAdmin && !isOwn) {
      setModerateModalOpen(true);
      return;
    }

    Alert.alert(t.market2.deleteListingTitle, t.market2.deleteListingBody, [
      { text: t.common.cancel, style: 'cancel' },
      {
        text: t.common.delete ?? 'Delete',
        style: 'destructive',
        onPress: async () => {
          const res = await deleteListingRow(id);
          if (!res.success) {
            toast({ type: 'error', title: t.common.error, message: res.error });
            return;
          }
          navigation.goBack();
        },
      },
    ]);
  }

  // Admin reasoned moderation confirmation
  async function handleConfirmModeration(reason: string) {
    if (!id || !listing) return;
    setModerateLoading(true);
    try {
      const res = await moderateListingRow(id, reason, listing.seller_id, listing.title, listing.code);
      if (!res.success) {
        toast({ type: 'error', title: t.common.error, message: res.error });
        return;
      }
      setModerateModalOpen(false);
      toast({ type: 'success', title: t.common.done, message: t.market2.removedToast ?? 'Listing removed and seller notified' });
      navigation.goBack();
    } finally {
      setModerateLoading(false);
    }
  }

  // Navigate to course in Study Hub
  async function handleNavigateCourse() {
    if (!listing?.course_code) return;
    const code = listing.course_code.trim();
    const { data } = await supabase
      .from('courses')
      .select('id')
      .ilike('code', code)
      .maybeSingle();

    if (data?.id) {
      navigation.navigate('CourseDetail', { courseId: data.id });
    } else {
      navigation.navigate('StudyHub');
    }
  }

  if (!listing) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: C.bg }]}>
        <SubBar title={t.market2.marketplace} onBack={() => navigation.goBack()} />
        <View style={styles.center}>
          {failed ? (
            <Text style={{ color: C.textMuted, fontFamily: FontFamily.jakartaMedium }}>{t.common.notFound}</Text>
          ) : (
            <ActivityIndicator color={MARKET_COLOR} />
          )}
        </View>
      </SafeAreaView>
    );
  }

  const catMeta = MK_CATS[listing.category?.toLowerCase()] ?? MK_CATS.other;
  const tintBg = isDark ? `${catMeta.fg}24` : `${catMeta.fg}14`;
  const isOwn = listing.seller_id === user?.id;
  const isSold = listing.status === 'Sold';
  const isFree = (listing.price ?? 0) === 0;

  // Condition color & localized label
  const condColor = listing.condition === 'New' ? '#059669' : listing.condition === 'Like New' ? '#2563EB' : '#64748B';
  const condBg = isDark ? `${condColor}2e` : `${condColor}14`;
  const condLabel = listing.condition === 'New' ? t.market2.condNew : listing.condition === 'Like New' ? t.market2.condLikeNew : listing.condition === 'Used' ? t.market2.condUsed : (listing.condition ?? '');
  const displayCatLabel = listing.category && !MK_CATS[listing.category.toLowerCase()]
    ? listing.category
    : (t.market2 as any)[`cat${catMeta.label.replace(/\s+/g, '')}`] ?? catMeta.label;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: C.bg }]}>
      <SubBar
        title={t.market2.marketplace}
        onBack={() => navigation.goBack()}
        rightSlot={
          <View style={styles.topRightRow}>
            <TouchableOpacity onPress={handleShare} style={styles.topIconBtn} hitSlop={8} activeOpacity={0.7}>
              <Feather name="share-2" size={19} color={C.text} />
            </TouchableOpacity>
            <TouchableOpacity onPress={handleToggleBookmark} style={styles.topIconBtn} hitSlop={8} activeOpacity={0.7}>
              <Feather
                name="heart"
                size={20}
                color={isSaved ? '#ef4444' : C.text}
                style={isSaved ? { transform: [{ scale: 1.1 }] } : undefined}
              />
            </TouchableOpacity>
          </View>
        }
      />

      <ScrollView
        contentContainerStyle={[styles.content, { paddingHorizontal: Layout.screenPadding }]}
        showsVerticalScrollIndicator={false}
      >
        <OfflineBanner visible={isOffline} onRetry={load} />

        {/* Hero Photo / Lightbox Trigger */}
        <TouchableOpacity
          style={[styles.bigThumb, { backgroundColor: tintBg }]}
          onPress={() => { if (listing.photo_url) setLightboxOpen(true); }}
          activeOpacity={listing.photo_url ? 0.9 : 1}
        >
          {listing.photo_url ? (
            <>
              <Image resizeMethod="resize" source={{ uri: listing.photo_url }} style={StyleSheet.absoluteFill} resizeMode="cover" />
              <View style={styles.zoomHintPill}>
                <Feather name="maximize-2" size={12} color="#fff" />
                <Text style={styles.zoomHintText}>Tap to zoom</Text>
              </View>
            </>
          ) : (
            <Feather name={catMeta.icon} size={68} color={catMeta.fg} />
          )}

          {isSold && (
            <View style={styles.soldOverlay}>
              <View style={[styles.soldPill, { backgroundColor: '#fff' }]}>
                <Text style={[styles.soldTxt, { color: LightColors.text, fontFamily: FontFamily.jakartaExtraBold }]}>
                  {t.market2.sold}
                </Text>
              </View>
            </View>
          )}
        </TouchableOpacity>

        {/* Title */}
        <Text style={[styles.title, { color: C.text, fontFamily: FontFamily.jakartaExtraBold }]}>
          {listing.title}
        </Text>

        {/* Price & Free Badge */}
        <View style={styles.priceRow}>
          {isFree ? (
            <View style={[styles.freePill, { backgroundColor: '#16a34a' }]}>
              <Text style={[styles.freePillTxt, { fontFamily: FontFamily.jakartaExtraBold }]}>
                {t.market2.free} · {t.market2.giveaway}
              </Text>
            </View>
          ) : (
            <Text style={[styles.price, { color: isSold ? C.textMuted : C.text, fontFamily: FontFamily.jakartaExtraBold }]}>
              ৳{(listing.price ?? 0).toLocaleString('en-US')}
            </Text>
          )}

          {listing.negotiable && !isFree && (
            <View style={[styles.pill, { backgroundColor: isDark ? 'rgba(13,148,136,0.2)' : 'rgba(13,148,136,0.1)' }]}>
              <Text style={[styles.pillTxt, { color: Accent.teal, fontFamily: FontFamily.jakartaBold }]}>
                {t.market2.negotiable}
              </Text>
            </View>
          )}
        </View>

        {/* Attribute Pills */}
        <View style={styles.pills}>
          <View style={[styles.pill, { backgroundColor: C.surface2 }]}>
            <Feather name={catMeta.icon} size={12} color={catMeta.fg} />
            <Text style={[styles.pillTxt, { color: C.text, fontFamily: FontFamily.jakartaSemiBold }]}>
              {displayCatLabel}
            </Text>
          </View>

          <View style={[styles.pill, { backgroundColor: condBg }]}>
            <Text style={[styles.pillTxt, { color: condColor, fontFamily: FontFamily.jakartaBold }]}>
              {condLabel}
            </Text>
          </View>

          {listing.course_code ? (
            <TouchableOpacity
              style={[styles.pill, { backgroundColor: isDark ? 'rgba(37,99,235,0.2)' : 'rgba(37,99,235,0.1)' }]}
              onPress={handleNavigateCourse}
              activeOpacity={0.75}
            >
              <Feather name="book" size={11} color={Accent.blue} />
              <Text style={[styles.pillTxt, { color: Accent.blue, fontFamily: FontFamily.jakartaBold }]}>
                {listing.course_code} ↗
              </Text>
            </TouchableOpacity>
          ) : null}

          {isSold && (
            <View style={[styles.pill, { backgroundColor: C.dangerBg }]}>
              <View style={[styles.soldDot, { backgroundColor: C.danger }]} />
              <Text style={[styles.pillTxt, { color: C.danger, fontFamily: FontFamily.jakartaSemiBold }]}>
                {t.market2.sold}
              </Text>
            </View>
          )}
        </View>

        {/* Interactive Meetup Handover Spot (With Real Distance & Map Directions) */}
        {listing.meetup_spot ? (
          <TouchableOpacity
            style={[styles.spotCard, { backgroundColor: C.surface2, borderColor: C.border }]}
            onPress={() => setMapModalOpen(true)}
            activeOpacity={0.8}
          >
            <View style={styles.spotIconWrap}>
              <AnimatedIcon family="feather" name="map-pin" size={32} color={C.text} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.spotLabel, { color: C.textMuted, fontFamily: FontFamily.jakartaBold }]}>
                {t.market2.meetupSpot || 'HANDOVER LOCATION'}
              </Text>
              <Text style={[styles.spotValue, { color: C.text, fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
                {listing.meetup_spot}
              </Text>
              {distanceText && (
                <Text style={[styles.spotDistanceTxt, { color: MARKET_COLOR, fontFamily: FontFamily.jakartaSemiBold }]}>
                  {distanceText} · Tap for directions
                </Text>
              )}
            </View>
            <View style={[styles.mapHintBadge, { backgroundColor: C.surface2, borderColor: C.border }]}>
              <Text style={[styles.mapHintTxt, { color: C.text, fontFamily: FontFamily.jakartaBold }]}>
                Map
              </Text>
              <AnimatedIcon family="feather" name="arrow-up-right" size={13} color={C.text} />
            </View>
          </TouchableOpacity>
        ) : null}

        {/* Description */}
        <Text style={[styles.sectionLabel, { color: C.textMuted, fontFamily: FontFamily.jakartaExtraBold }]}>
          {t.market2.details}
        </Text>
        <Text style={[styles.body, { color: C.text2, fontFamily: FontFamily.jakartaMedium }]}>
          {listing.description || 'No additional description provided.'}
        </Text>

        {/* Verified Student Seller Card */}
        <Text style={[styles.sectionLabel, { color: C.textMuted, fontFamily: FontFamily.jakartaExtraBold, marginTop: 20 }]}>
          {t.market2.seller}
        </Text>
        <TouchableOpacity
          style={[styles.sellerCard, { backgroundColor: C.surface, borderColor: C.border }]}
          onPress={() => navigation.navigate('StudentProfile', { studentId: listing.seller_id, id: listing.seller_id })}
          activeOpacity={0.8}
        >
          <Avatar name={sellerProfile?.full_name ?? undefined} size="md" />
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <Text style={[styles.sellerName, { color: C.text, fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
                {sellerProfile?.full_name ?? t.market2.verifiedStudent}
              </Text>
              <Feather name="check-circle" size={13} color="#16a34a" />
            </View>
            <Text style={[styles.sellerSub, { color: C.textMuted, fontFamily: FontFamily.jakartaMedium }]}>
              {sellerProfile?.department ?? t.market2.verifiedStudent}
            </Text>
          </View>
          <View style={styles.profileChevron}>
            <Text style={[styles.profileLinkTxt, { color: MARKET_COLOR, fontFamily: FontFamily.jakartaBold }]}>
              {t.market2.viewProfile}
            </Text>
            <Feather name="chevron-right" size={15} color={MARKET_COLOR} />
          </View>
        </TouchableOpacity>

        {/* Action Panel */}
        {isOwn ? (
          <View style={styles.ownerActions}>
            <View style={styles.ownerRow}>
              <TouchableOpacity
                style={[styles.halfBtn, { backgroundColor: C.surface, borderColor: C.border }]}
                onPress={() => navigation.navigate('MarketPost', { listing })}
                activeOpacity={0.8}
              >
                <Icon name="sliders" size={16} color={C.text} />
                <Text style={[styles.halfBtnTxt, { color: C.text, fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
                  {t.common.edit}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.halfBtn, { backgroundColor: C.surface, borderColor: C.border }]}
                onPress={handleToggleSold}
                activeOpacity={0.8}
              >
                <Feather name={isSold ? 'rotate-ccw' : 'check'} size={16} color={isSold ? MARKET_COLOR : '#16a34a'} />
                <Text style={[styles.halfBtnTxt, { color: isSold ? MARKET_COLOR : '#16a34a', fontFamily: FontFamily.jakartaBold }]} numberOfLines={1}>
                  {isSold ? t.market2.relistListing : t.market2.markSold}
                </Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={[styles.deleteBtn, { backgroundColor: C.dangerBg }]}
              onPress={handleDeleteListing}
              activeOpacity={0.8}
            >
              <Icon name="trash" size={16} color={C.danger} />
              <Text style={[styles.deleteBtnTxt, { color: C.danger, fontFamily: FontFamily.jakartaBold }]}>
                {t.market2.deleteListing}
              </Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.buyerActions}>
            {/* Primary: In-App Message */}
            {!isSold && (
              <TouchableOpacity
                style={[styles.actionBtn, { backgroundColor: MARKET_COLOR, opacity: dmLoading ? 0.7 : 1 }]}
                onPress={handleMessageSeller}
                disabled={dmLoading}
                activeOpacity={0.85}
              >
                {dmLoading ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <>
                    <Feather name="message-square" size={18} color="#fff" />
                    <Text style={[styles.actionTxt, { color: '#fff', fontFamily: FontFamily.jakartaBold }]}>
                      {t.market2.messageSeller}
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            )}

            {/* Secondary: Reveal WhatsApp / Direct Call */}
            {revealed ? (
              <TouchableOpacity
                style={[styles.contactCard, { backgroundColor: C.surface, borderColor: Accent.teal }]}
                onPress={() => setContactSheetOpen(true)}
                activeOpacity={0.8}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[styles.contactLabel, { color: Accent.teal, fontFamily: FontFamily.jakartaBold }]}>
                    {t.market2.contactInfo}
                  </Text>
                  <View style={styles.contactRow}>
                    <Feather name="phone" size={15} color={C.textMuted} />
                    <Text style={[styles.contactTxt, { color: C.text, fontFamily: FontFamily.jakartaMedium }]} numberOfLines={1}>
                      {contactInfo?.whatsapp ?? t.market2.whatsappNotShared}
                    </Text>
                  </View>
                </View>
                <View style={[styles.contactCallBtn, { backgroundColor: C.successBg }]}>
                  <Feather name="phone" size={16} color={C.success} />
                </View>
              </TouchableOpacity>
            ) : !isSold ? (
              <TouchableOpacity
                style={[styles.secActionBtn, { backgroundColor: C.surface2, borderColor: C.border }]}
                onPress={revealContact}
                activeOpacity={0.85}
              >
                <Feather name="phone" size={16} color={C.text} />
                <Text style={[styles.secActionTxt, { color: C.text, fontFamily: FontFamily.jakartaBold }]}>
                  {t.market2.contactInfo}
                </Text>
              </TouchableOpacity>
            ) : null}
          </View>
        )}

        {/* Admin Moderation 58dp Take Down Bar */}
        {!isOwn && isAdmin && (
          <TouchableOpacity
            style={[
              styles.adminTakeDownBar58,
              {
                backgroundColor: C.dangerBg,
                borderColor: C.danger + '40',
                marginTop: 14,
              },
            ]}
            onPress={handleDeleteListing}
            activeOpacity={0.8}
          >
            <View style={styles.iconSlot32}>
              <Feather name="shield-off" size={20} color={C.danger} />
            </View>
            <Text style={[styles.adminTakeDownTxt, { color: C.danger, fontFamily: FontFamily.jakartaBold }]}>
              {t.market2.takeDownListing ?? 'Take Down Listing (Admin)'}
            </Text>
          </TouchableOpacity>
        )}

        <View style={{ height: 32 }} />
      </ScrollView>

      {/* Lightbox Tap-to-Zoom Modal */}
      <Modal visible={lightboxOpen} transparent animationType="fade" onRequestClose={() => setLightboxOpen(false)}>
        <View style={styles.lightboxOverlay}>
          <TouchableOpacity style={styles.lightboxCloseBtn} onPress={() => setLightboxOpen(false)} hitSlop={12}>
            <Feather name="x" size={24} color="#fff" />
          </TouchableOpacity>
          {listing.photo_url && (
            <Image source={{ uri: listing.photo_url }} style={styles.lightboxImg} resizeMode="contain" />
          )}
        </View>
      </Modal>

      {/* Contact Bottom Sheet */}
      <ContactSheet
        visible={contactSheetOpen}
        onClose={() => setContactSheetOpen(false)}
        title={t.market2.contactInfo}
        name={contactInfo?.name ?? sellerProfile?.full_name ?? t.market2.seller}
        phone={contactInfo?.whatsapp}
        inAppChatAction={handleMessageSeller}
      />

      {/* Direction & Live Route Map Modal */}
      <DirectionMapModal
        visible={mapModalOpen}
        onClose={() => setMapModalOpen(false)}
        destination={listing?.meetup_spot || 'Campus Handover'}
        destinationCoords={(listing?.latitude != null && listing?.longitude != null && Number.isFinite(listing.latitude) && Number.isFinite(listing.longitude))
          ? { latitude: listing.latitude, longitude: listing.longitude }
          : (findMasterLocationByName(listing?.meetup_spot)?.coords || resolveHospitalLocation(listing?.meetup_spot || '').coords || null)}
        sectorColor={MARKET_COLOR}
        iconName="map-pin"
        title="Meetup Route & Directions"
      />

      {/* Admin Moderation Reason Modal */}
      <ModerationReasonModal
        visible={moderateModalOpen}
        onClose={() => setModerateModalOpen(false)}
        onConfirm={handleConfirmModeration}
        loading={moderateLoading}
        listingTitle={listing?.title}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 } as ViewStyle,
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' } as ViewStyle,
  content: { paddingTop: 12, paddingBottom: 20 } as ViewStyle,

  topRightRow: { flexDirection: 'row', alignItems: 'center', gap: 10 } as ViewStyle,
  topIconBtn: { padding: 4 } as ViewStyle,

  bigThumb: {
    height: 220,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    overflow: 'hidden',
  } as ViewStyle,
  zoomHintPill: {
    position: 'absolute',
    bottom: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(0,0,0,0.6)',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 12,
  } as ViewStyle,
  zoomHintText: { color: '#fff', fontSize: 10.5, fontFamily: FontFamily.jakartaSemiBold } as any,

  soldOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(15,23,42,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  } as ViewStyle,
  soldPill: { paddingHorizontal: 16, paddingVertical: 7, borderRadius: 20 } as ViewStyle,
  soldTxt: { fontSize: 13 } as any,

  title: { fontSize: 21, letterSpacing: -0.4, lineHeight: 28, marginTop: 14 } as any,

  priceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 6,
  } as ViewStyle,
  price: { fontSize: 24 } as any,
  freePill: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 14,
  } as ViewStyle,
  freePillTxt: { color: '#fff', fontSize: 14 } as any,

  pills: { flexDirection: 'row', gap: 7, flexWrap: 'wrap', marginTop: 10 } as ViewStyle,
  pill: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 5.5, borderRadius: 20 } as ViewStyle,
  pillTxt: { fontSize: 12 } as any,
  soldDot: { width: 6, height: 6, borderRadius: 3 } as ViewStyle,

  spotCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 13,
    borderRadius: 16,
    borderWidth: 1,
    marginTop: 14,
  } as ViewStyle,
  spotIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  } as ViewStyle,
  spotLabel: { fontSize: 10, letterSpacing: 0.6 } as any,
  spotValue: { fontSize: 14, marginTop: 1 } as any,
  spotDistanceTxt: { fontSize: 11.5, marginTop: 2 } as any,
  mapHintBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 10,
    borderWidth: 1,
  } as ViewStyle,
  mapHintTxt: { fontSize: 11.5 } as any,

  sectionLabel: { fontSize: 11, letterSpacing: 0.8, marginTop: 18, marginBottom: 8 } as any,
  body: { fontSize: 14.5, lineHeight: 23 } as any,

  sellerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    padding: 13,
    borderRadius: 16,
    borderWidth: 1,
  } as ViewStyle,
  sellerName: { fontSize: 14.5, flexShrink: 1 } as any,
  sellerSub: { fontSize: 12, marginTop: 2 } as any,
  profileChevron: { flexDirection: 'row', alignItems: 'center', gap: 3 } as ViewStyle,
  profileLinkTxt: { fontSize: 12 } as any,

  buyerActions: { gap: 10, marginTop: 20 } as ViewStyle,
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    height: 58,
    borderRadius: 16,
  } as ViewStyle,
  actionTxt: { fontSize: 15 } as any,

  secActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    height: 58,
    borderRadius: 16,
    borderWidth: 1,
  } as ViewStyle,
  secActionTxt: { fontSize: 14.5 } as any,

  ownerActions: { gap: 10, marginTop: 20 } as ViewStyle,
  ownerRow: { flexDirection: 'row', gap: 10 } as ViewStyle,
  halfBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    minHeight: 46,
    paddingHorizontal: 10,
    borderRadius: 14,
    borderWidth: 1,
  } as ViewStyle,
  halfBtnTxt: { fontSize: 14, flexShrink: 1 } as any,

  deleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 46,
    borderRadius: 14,
  } as ViewStyle,
  deleteBtnTxt: { fontSize: 14 } as any,

  // Admin 58dp Take Down Bar Standard
  adminTakeDownBar58: {
    height: 58,
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    gap: 10,
  } as ViewStyle,
  adminTakeDownTxt: {
    fontSize: 14.5,
  } as any,
  iconSlot32: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  } as ViewStyle,

  contactCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 13,
    borderRadius: 14,
    borderWidth: 1,
    gap: 8,
  } as ViewStyle,
  contactCallBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  } as ViewStyle,
  contactLabel: { fontSize: 11.5, marginBottom: 2 } as any,
  contactRow: { flexDirection: 'row', alignItems: 'center', gap: 8 } as ViewStyle,
  contactTxt: { fontSize: 13.5, flex: 1 } as any,

  lightboxOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  } as ViewStyle,
  lightboxCloseBtn: {
    position: 'absolute',
    top: 50,
    right: 20,
    zIndex: 10,
    padding: 8,
  } as ViewStyle,
  lightboxImg: {
    width: '94%',
    height: '75%',
  } as any,
});
