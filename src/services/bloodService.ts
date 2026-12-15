// Blood donation data layer. All blood screens go through here so the
// queries, RPC result shapes and eligibility rules live in one place.
import { supabase } from '../lib/supabase';
import { fetchPeople } from './peopleService';
import { withTimeout } from './cacheService';
import { localToday } from '../utils/format';
import type { ServiceResult } from './authService';
import type { BloodRequest, Donor } from '../types/database';

export type DonorWithName = Donor & { profiles: { full_name: string; avatar_url: string | null } | null };
export type BloodRequestWithPledges = BloodRequest & { pledge_count?: number };

export const BLOOD_PAGE_SIZE = 25;

export interface BloodFeed {
  requests: BloodRequestWithPledges[];
  donors: DonorWithName[];
  requestsHasMore: boolean;
  donorsHasMore: boolean;
  requestTotal: number;
  donorTotal: number;
  requestGroupCounts: Record<string, number>;
  donorGroupCounts: Record<string, number>;
  respondedIds: Set<string>;
  myDonor: Donor | null;
  myDonationCount: number;
}

export interface MyDonorData {
  donor: Donor | null;
  phone: string | null;
}

function staleCutoffIso(): string {
  return new Date(Date.now() - 21 * 86400000).toISOString();
}

function countByGroup(rows: Array<{ blood_group?: string | null }> | null | undefined): Record<string, number> {
  const map: Record<string, number> = {};
  for (const row of rows ?? []) {
    if (row.blood_group) map[row.blood_group] = (map[row.blood_group] ?? 0) + 1;
  }
  return map;
}

async function attachPledgeCounts(rows: BloodRequest[]): Promise<BloodRequestWithPledges[]> {
  if (rows.length === 0) return [];
  const ids = rows.map(r => r.id);
  const { data } = await supabase.from('blood_pledges').select('request_id').in('request_id', ids);
  const counts: Record<string, number> = {};
  for (const p of (data ?? []) as Array<{ request_id: string }>) {
    counts[p.request_id] = (counts[p.request_id] ?? 0) + 1;
  }
  return rows.map(r => ({ ...r, pledge_count: counts[r.id] ?? 0 }));
}

async function attachDonorProfiles(rows: Donor[]): Promise<DonorWithName[]> {
  if (rows.length === 0) return [];
  const people = await fetchPeople(rows.map(d => d.user_id));
  return rows.map(d => ({
    ...d,
    profiles: people[d.user_id]
      ? { full_name: people[d.user_id].full_name, avatar_url: people[d.user_id].avatar_url }
      : null,
  }));
}

// Feed hides fulfilled requests and ages out anything older than 21 days
// (nothing auto-expires them server-side). Fetches Page 1 of each tab plus
// exact totals and 8-group counts so tabs switch instantly without loading full tables.
export async function getBloodFeed(userId: string | undefined): Promise<ServiceResult<BloodFeed>> {
  try {
    const staleCutoff = staleCutoffIso();
    const [rRes, dRes, pRes, mRes, countRes, rGroupsRes, dGroupsRes] = await withTimeout(
      Promise.all([
        supabase.from('blood_requests').select('*')
          .is('fulfilled_at', null)
          .gte('created_at', staleCutoff)
          .order('created_at', { ascending: false })
          .range(0, BLOOD_PAGE_SIZE),
        supabase.from('donors').select('*')
          .order('created_at', { ascending: false })
          .range(0, BLOOD_PAGE_SIZE),
        userId
          ? supabase.from('blood_pledges').select('request_id').eq('donor_id', userId).limit(200)
          : Promise.resolve({ data: [], error: null }),
        userId
          ? supabase.from('donors').select('*').eq('user_id', userId).maybeSingle()
          : Promise.resolve({ data: null, error: null }),
        userId
          ? supabase.from('blood_pledges').select('request_id', { count: 'exact', head: true }).eq('donor_id', userId).not('fulfilled_at', 'is', null)
          : Promise.resolve({ count: 0, error: null }),
        supabase.from('blood_requests').select('blood_group', { count: 'exact' })
          .is('fulfilled_at', null)
          .gte('created_at', staleCutoff)
          .limit(500),
        supabase.from('donors').select('blood_group', { count: 'exact' }).limit(1000),
      ]),
      5000
    );
    if (rRes.error || dRes.error) return { ok: false, error: (rRes.error ?? dRes.error)!.message };

    const rawRequests = (rRes.data ?? []) as BloodRequest[];
    const requestsHasMore = rawRequests.length > BLOOD_PAGE_SIZE;
    const pageRequests = requestsHasMore ? rawRequests.slice(0, BLOOD_PAGE_SIZE) : rawRequests;

    const rawDonors = (dRes.data ?? []) as Donor[];
    const donorsHasMore = rawDonors.length > BLOOD_PAGE_SIZE;
    const pageDonors = donorsHasMore ? rawDonors.slice(0, BLOOD_PAGE_SIZE) : rawDonors;

    const [requests, donors] = await Promise.all([
      attachPledgeCounts(pageRequests),
      attachDonorProfiles(pageDonors),
    ]);

    return {
      ok: true,
      data: {
        requests,
        donors,
        requestsHasMore,
        donorsHasMore,
        requestTotal: rGroupsRes.count ?? requests.length,
        donorTotal: dGroupsRes.count ?? donors.length,
        requestGroupCounts: countByGroup(rGroupsRes.data as any),
        donorGroupCounts: countByGroup(dGroupsRes.data as any),
        respondedIds: new Set((pRes.data ?? []).map((p: any) => p.request_id)),
        myDonor: (mRes?.data as Donor | null) ?? (userId ? (pageDonors.find(d => d.user_id === userId) ?? null) : null),
        myDonationCount: countRes?.count ?? 0,
      },
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network timeout' };
  }
}

export async function getBloodRequestsPage(
  offset: number,
  groupFilter = 'All',
  limit = BLOOD_PAGE_SIZE,
): Promise<ServiceResult<{ items: BloodRequestWithPledges[]; hasMore: boolean }>> {
  try {
    let q = supabase.from('blood_requests').select('*')
      .is('fulfilled_at', null)
      .gte('created_at', staleCutoffIso())
      .order('created_at', { ascending: false });
    if (groupFilter !== 'All') q = q.eq('blood_group', groupFilter);
    const { data, error } = await withTimeout(q.range(offset, offset + limit), 5000);
    if (error) return { ok: false, error: error.message };
    const raw = (data ?? []) as BloodRequest[];
    const hasMore = raw.length > limit;
    const page = hasMore ? raw.slice(0, limit) : raw;
    const items = await attachPledgeCounts(page);
    return { ok: true, data: { items, hasMore } };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network timeout' };
  }
}

export async function getBloodDonorsPage(
  offset: number,
  groupFilter = 'All',
  limit = BLOOD_PAGE_SIZE,
): Promise<ServiceResult<{ items: DonorWithName[]; hasMore: boolean }>> {
  try {
    let q = supabase.from('donors').select('*')
      .order('created_at', { ascending: false });
    if (groupFilter !== 'All') q = q.eq('blood_group', groupFilter);
    const { data, error } = await withTimeout(q.range(offset, offset + limit), 5000);
    if (error) return { ok: false, error: error.message };
    const raw = (data ?? []) as Donor[];
    const hasMore = raw.length > limit;
    const page = hasMore ? raw.slice(0, limit) : raw;
    const items = await attachDonorProfiles(page);
    return { ok: true, data: { items, hasMore } };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network timeout' };
  }
}

export async function getMyDonor(userId: string): Promise<ServiceResult<MyDonorData>> {
  const [dRes, pRes] = await Promise.all([
    supabase.from('donors').select('*').eq('user_id', userId).maybeSingle(),
    supabase.from('profiles').select('whatsapp, phone').eq('id', userId).maybeSingle(),
  ]);
  if (dRes.error) return { ok: false, error: dRes.error.message };
  const phone = pRes.data?.whatsapp || pRes.data?.phone || null;
  return {
    ok: true,
    data: {
      donor: (dRes.data as Donor) ?? null,
      phone,
    },
  };
}

export async function pledgeToRequest(requestId: string, userId: string): Promise<ServiceResult<null>> {
  const { error } = await supabase.from('blood_pledges').upsert(
    { request_id: requestId, donor_id: userId },
    { onConflict: 'request_id,donor_id', ignoreDuplicates: true }
  );
  if (error) return { ok: false, error: error.message };
  return { ok: true, data: null };
}

// Donor stamps their own last-donation date (RLS allows own-row updates);
// resets the 90-day eligibility clock.
export async function markDonatedToday(userId: string): Promise<ServiceResult<null>> {
  const { data, error } = await supabase.from('donors')
    .update({ last_donated: localToday() })
    .eq('user_id', userId)
    .select('user_id');
  if (error) return { ok: false, error: error.message };
  if (!data || data.length === 0) return { ok: false, error: 'Donor profile not found. Please register first.' };
  return { ok: true, data: null };
}

export async function updateDonorAlertUrgency(
  userId: string,
  urgency: 'urgent_only' | 'today_plus' | 'all'
): Promise<ServiceResult<null>> {
  const { error } = await (supabase.from('donors') as any)
    .update({ alert_urgency: urgency })
    .eq('user_id', userId);
  if (error) return { ok: false, error: error.message };
  return { ok: true, data: null };
}

// donor_contact returns table(name, whatsapp)
export async function getDonorContact(donorUserId: string): Promise<ServiceResult<{ name: string | null; whatsapp: string | null } | null>> {
  const { data, error } = await supabase.rpc('donor_contact', { p_user_id: donorUserId });
  if (error) return { ok: false, error: error.message };
  const row = (Array.isArray(data) ? data[0] : data) as { name?: string | null; whatsapp?: string | null } | null;
  if (!row) return { ok: true, data: null };
  return { ok: true, data: { name: row.name ?? null, whatsapp: row.whatsapp ?? null } };
}

// Requester contact is only revealed to donors who pledged (consent-by-pledge).
export async function getRequesterContact(
  code: string,
): Promise<ServiceResult<{ name: string | null; whatsapp: string | null } | null>> {
  const { data, error } = await supabase.rpc('blood_requester_contact', { p_code: code });
  if (error) return { ok: false, error: error.message };
  const row = Array.isArray(data) ? data[0] : data;
  return { ok: true, data: row ?? null };
}

export async function getRequest(requestId: string): Promise<ServiceResult<BloodRequest | null>> {
  const { data, error } = await supabase.from('blood_requests').select('*').eq('id', requestId).maybeSingle();
  if (error) return { ok: false, error: error.message };
  return { ok: true, data: (data as BloodRequest) ?? null };
}

export interface Pledge {
  donor_id: string;
  full_name: string | null;
  blood_group: string | null;
  last_donated: string | null;
  fulfilled_at: string | null;
  pledged_at: string;
}

// Requester-only responder list (names come via the SECURITY DEFINER RPC).
export async function getResponders(requestId: string): Promise<ServiceResult<Pledge[]>> {
  const { data, error } = await supabase.rpc('donor_pledges_for_request', { p_request_id: requestId });
  if (error) return { ok: false, error: error.message };
  return { ok: true, data: (data ?? []) as Pledge[] };
}

export async function confirmDonation(requestId: string, donorId: string): Promise<ServiceResult<null>> {
  const { data, error } = await supabase.rpc('confirm_blood_donation', {
    p_request_id: requestId,
    p_donor_id: donorId,
  });
  const res = (Array.isArray(data) ? data[0] : data) as { ok?: boolean; error?: string } | null;
  if (error || !res?.ok) return { ok: false, error: res?.error ?? error?.message ?? 'Could not confirm.' };
  return { ok: true, data: null };
}

export async function markRequestFulfilled(requestId: string): Promise<ServiceResult<null>> {
  // .select() so an RLS-filtered zero-row update (not the owner) is
  // detectable - without it, error comes back null either way.
  const { data, error } = await supabase.from('blood_requests')
    .update({ fulfilled_at: new Date().toISOString() })
    .eq('id', requestId)
    .select('id');
  if (error) return { ok: false, error: error.message };
  if (!data || data.length === 0) return { ok: false, error: 'Not allowed to update this request.' };
  return { ok: true, data: null };
}

/**
 * Grants 90-day direct messaging access between blood requester and pledged donor
 * via the database's `open_dm_thread` RPC.
 */
export async function openBloodDmThread(code: string, targetUserId: string): Promise<{ success: boolean; error?: string }> {
  try {
    const { data, error } = await supabase.rpc('open_dm_thread', {
      p_context_type: 'blood',
      p_code: code,
      p_target: targetUserId,
    });
    if (error) return { success: false, error: error.message };
    return { success: !!data };
  } catch (e: any) {
    return { success: false, error: e?.message ?? 'Failed to open message thread' };
  }
}

/**
 * Grants 90-day direct messaging access to an eligible blood donor from the directory
 * via the database's `open_dm_thread` RPC.
 */
export async function openDonorDmThread(targetUserId: string): Promise<{ success: boolean; error?: string }> {
  try {
    const { data, error } = await supabase.rpc('open_dm_thread', {
      p_context_type: 'donor',
      p_code: targetUserId,
      p_target: targetUserId,
    });
    if (error) return { success: false, error: error.message };
    return { success: !!data };
  } catch (e: any) {
    return { success: false, error: e?.message ?? 'Failed to open message thread' };
  }
}

