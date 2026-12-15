import { parseSocialLinks, extractOwnedAvatarPath } from '../profileService';

describe('parseSocialLinks', () => {
  it('returns clean defaults for null, undefined, or non-object input', () => {
    const defaults = {
      facebook: '',
      instagram: '',
      telegram: '',
      linkedin: '',
      show_phone: true,
      show_socials: true,
    };
    expect(parseSocialLinks(null)).toEqual(defaults);
    expect(parseSocialLinks(undefined)).toEqual(defaults);
    expect(parseSocialLinks('Electrical')).toEqual(defaults);
    expect(parseSocialLinks(['bad'])).toEqual(defaults);
  });

  it('extracts valid fields and preserves explicit false privacy toggles', () => {
    expect(
      parseSocialLinks({
        facebook: 'fb.com/student',
        instagram: '@student',
        telegram: '@tg',
        linkedin: 'https://linkedin.com/in/student',
        show_phone: false,
        show_socials: false,
      }),
    ).toEqual({
      facebook: 'fb.com/student',
      instagram: '@student',
      telegram: '@tg',
      linkedin: 'https://linkedin.com/in/student',
      show_phone: false,
      show_socials: false,
    });
  });

  it('ignores non-string or non-boolean junk values', () => {
    expect(
      parseSocialLinks({
        facebook: 123,
        show_phone: 'false',
      }),
    ).toEqual({
      facebook: '',
      instagram: '',
      telegram: '',
      linkedin: '',
      show_phone: true,
      show_socials: true,
    });
  });
});

describe('extractOwnedAvatarPath', () => {
  const uid = 'cfc1f8a9-f514-4cd7-a3a6-f6aecb1df6b2';

  it('extracts storage path for the current user avatar in photos bucket', () => {
    const url = `https://xhgpxvyqrufbbuivttmi.supabase.co/storage/v1/object/public/photos/avatars/${uid}/1797104495390.jpg?t=123`;
    expect(extractOwnedAvatarPath(url, uid)).toBe(`avatars/${uid}/1797104495390.jpg`);
  });

  it('returns null for another user avatar or external OAuth URLs', () => {
    const otherUrl = 'https://xhgpxvyqrufbbuivttmi.supabase.co/storage/v1/object/public/photos/avatars/other-user/123.jpg';
    const googleUrl = 'https://lh3.googleusercontent.com/a/ACg8ocK12345';
    expect(extractOwnedAvatarPath(otherUrl, uid)).toBeNull();
    expect(extractOwnedAvatarPath(googleUrl, uid)).toBeNull();
    expect(extractOwnedAvatarPath(null, uid)).toBeNull();
  });
});
