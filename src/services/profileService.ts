import { supabase } from '../lib/supabase';
import type { Profile } from '../types/database';
import type { ServiceResult } from './authService';

export interface SocialLinks {
  facebook: string;
  instagram: string;
  telegram: string;
  linkedin: string;
  show_phone: boolean;
  show_socials: boolean;
}

export function parseSocialLinks(raw: unknown): SocialLinks {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
  return {
    facebook: typeof obj.facebook === 'string' ? obj.facebook : '',
    instagram: typeof obj.instagram === 'string' ? obj.instagram : '',
    telegram: typeof obj.telegram === 'string' ? obj.telegram : '',
    linkedin: typeof obj.linkedin === 'string' ? obj.linkedin : '',
    show_phone: typeof obj.show_phone === 'boolean' ? obj.show_phone : true,
    show_socials: typeof obj.show_socials === 'boolean' ? obj.show_socials : true,
  };
}

// Extracts the storage object path only when the URL points to this user's own
// file inside the public `photos` bucket (ignores OAuth URLs and other users).
export function extractOwnedAvatarPath(
  url: string | null | undefined,
  userId: string,
): string | null {
  if (!url || !userId) return null;
  const marker = '/storage/v1/object/public/photos/';
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  const rawPath = url.slice(idx + marker.length).split(/[?#]/)[0];
  let path: string;
  try {
    path = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  const expectedPrefix = `avatars/${userId}/`;
  return path.startsWith(expectedPrefix) && path.length > expectedPrefix.length ? path : null;
}

export async function updateProfile(
  userId: string,
  updates: Partial<Pick<Profile, 'full_name' | 'department' | 'whatsapp' | 'intake' | 'section' | 'avatar_url' | 'directory_visible' | 'show_whatsapp' | 'allow_dms' | 'social_links' | 'student_id' | 'blood_group' | 'phone' | 'program' | 'address'>>,
): Promise<ServiceResult<Profile>> {
  const { data, error } = await supabase
    .from('profiles')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', userId)
    .select()
    .single();
  if (error) return { ok: false, error: error.message };
  return { ok: true, data: data as Profile };
}
