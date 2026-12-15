import fs from 'fs';
import path from 'path';

const srcRoot = path.resolve(__dirname, '../..');
const read = (rel: string) => fs.readFileSync(path.join(srcRoot, rel), 'utf8');

describe('scroll layout hygiene', () => {
  it('scrolls tabs and action row inside KeyboardAwareScrollView in EditProfileModal', () => {
    const src = read('components/profile/EditProfileModal.tsx');
    const scrollStart = src.indexOf('<KeyboardAwareScrollView');
    const scrollEnd = src.indexOf('</KeyboardAwareScrollView>');
    const tabsPos = src.indexOf('<SegmentedTabs');
    const savePos = src.indexOf('Save Changes');
    expect(scrollStart).toBeGreaterThan(-1);
    expect(tabsPos).toBeGreaterThan(scrollStart);
    expect(tabsPos).toBeLessThan(scrollEnd);
    expect(savePos).toBeGreaterThan(scrollStart);
    expect(savePos).toBeLessThan(scrollEnd);
    expect(src).not.toContain('styles.bottomBar');
  });

  it('keeps BusRouteEditorModal and FacultyProfileScreen primary actions inline instead of absolute docks', () => {
    expect(read('screens/bus/BusRouteEditorModal.tsx')).not.toContain('styles.bottomDock');
    expect(read('screens/faculty/FacultyProfileScreen.tsx')).not.toContain('styles.bottomDock');
  });

  it('keeps top tabs and search bars inside scrollable containers on full pages and fullscreen modals', () => {
    const issues = read('screens/reports/CampusIssuesScreen.tsx');
    expect(issues.indexOf('<SegmentedTabs')).toBeLessThan(issues.indexOf('const renderCampusItem'));

    for (const rel of [
      'screens/dashboard/AdminDashboardScreen.tsx',
      'screens/dashboard/AllReportsScreen.tsx',
      'screens/reports/ReportDetailScreen.tsx',
    ]) {
      const src = read(rel);
      const tabsPos = src.indexOf("<SegmentedTabs<'trade' | 'all'>");
      const scrollBeforeTabs = src.lastIndexOf('<ScrollView', tabsPos);
      const scrollCloseBeforeTabs = src.lastIndexOf('</ScrollView>', tabsPos);
      expect(scrollBeforeTabs).toBeGreaterThan(scrollCloseBeforeTabs);
    }

    expect(read('screens/clubs/ClubAddMemberScreen.tsx')).toContain('ListHeaderComponent={listHeader}');
    expect(read('screens/dashboard/ManageStudyHubScreen.tsx')).toContain('ListHeaderComponent={crListHeader}');
  });
});
