import fs from 'fs';
import path from 'path';

const srcRoot = path.resolve(__dirname, '../..');
const read = (rel: string) => fs.readFileSync(path.join(srcRoot, rel), 'utf8');

describe('list performance hygiene', () => {
  it('removes dead useProgressiveCount hook completely', () => {
    expect(fs.existsSync(path.join(srcRoot, 'hooks/useProgressiveCount.ts'))).toBe(false);
  });

  it('uses FlatList, sync cache paint, and no display:none panes on core feed screens', () => {
    for (const rel of [
      'screens/blood/BloodScreen.tsx',
      'screens/rides/RidesScreen.tsx',
      'screens/jobs/JobsBrowseScreen.tsx',
      'screens/lostfound/LostFoundBrowseScreen.tsx',
      'screens/medical/MedicalScreen.tsx',
      'screens/market/MarketScreen.tsx',
      'screens/events/EventsBrowseScreen.tsx',
      'screens/directory/DirectoryScreen.tsx',
    ]) {
      const src = read(rel);
      expect(src).toContain('<FlatList');
      expect(src).toContain('getCacheSync');
      expect(src).not.toContain('useProgressiveCount');
      expect(src).not.toMatch(/display:\s*'none'/);
    }
  });

  it('paginates core feed queries with .range() instead of fetching full tables', () => {
    for (const rel of [
      'services/bloodService.ts',
      'services/jobsService.ts',
      'services/announcementService.ts',
      'screens/rides/RidesScreen.tsx',
      'screens/lostfound/LostFoundBrowseScreen.tsx',
      'screens/market/MarketScreen.tsx',
      'screens/events/EventsBrowseScreen.tsx',
      'screens/dashboard/ManageUsersScreen.tsx',
    ]) {
      expect(read(rel)).toContain('.range(');
    }
  });

  it('keeps SegmentedTabs font family constant to prevent mid-slide width snaps', () => {
    const src = read('components/ui/SegmentedTabs.tsx');
    expect(src).not.toContain('isActive ? FontFamily.jakartaBold : FontFamily.jakartaMedium');
  });

  it('avoids 500-row fetches on the Home screen and per-card Intl.DateTimeFormat in events', () => {
    expect(read('components/home/HomeCommunityUpdates.tsx')).not.toContain('.limit(500)');
    expect(read('components/home/HomeStatusStrips.tsx')).not.toContain('.limit(500)');
    expect(read('services/eventsService.ts')).not.toContain('new Intl.DateTimeFormat');
  });

  it('selects real schema columns on blood_pledges, donors, and rides queries', () => {
    expect(read('services/bloodService.ts')).not.toMatch(/from\('blood_pledges'\)\.select\('id'/);
    expect(read('components/home/HomeStatusStrips.tsx')).not.toMatch(/from\('donors'\)\.select\('id'/);
    expect(read('components/home/HomeStatusStrips.tsx')).not.toContain('seats_available');
  });
});
