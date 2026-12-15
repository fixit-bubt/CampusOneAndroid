import fs from 'fs';
import path from 'path';

const srcRoot = path.resolve(__dirname, '../..');
const read = (rel: string) => fs.readFileSync(path.join(srcRoot, rel), 'utf8');

describe('text overflow hygiene', () => {
  it('bounds StatusBadge text inside its row so long badges truncate instead of spilling', () => {
    const src = read('components/ui/StatusBadge.tsx');
    expect(src).toContain("maxWidth: '100%'");
    expect(src).toContain('flexShrink: 1');
  });

  it('clips and shrinks SegmentedTabs cells so multi-tab labels never escape pills', () => {
    const src = read('components/ui/SegmentedTabs.tsx');
    expect(src).toContain("overflow: 'hidden'");
    expect(src).toContain('minWidth: 0');
    expect(src).toContain('flexShrink: 0');
  });

  it('uses minHeight and minWidth: 0 in CollapsibleSection headers', () => {
    const src = read('components/ui/CollapsibleSection.tsx');
    expect(src).toContain('minHeight: 72');
    expect(src).toContain('minWidth: 0');
    expect(src).not.toMatch(/header:\s*\{[^}]*\boverflow:\s*'visible'/);
  });

  it('caps BottomTabNavigator label font scaling to fit narrow 5-tab slots', () => {
    const src = read('navigation/BottomTabNavigator.tsx');
    expect(src).toContain('maxFontSizeMultiplier');
  });

  it('does not rely on Text.defaultProps (ignored by React 19 function components)', () => {
    const appSrc = fs.readFileSync(path.resolve(srcRoot, '../App.tsx'), 'utf8');
    expect(appSrc).not.toContain('defaultProps');
  });

  it('does not nest percentage height: 100% children inside minHeight-only bars we refactored', () => {
    expect(read('screens/blood/BloodScreen.tsx')).not.toMatch(/areaPickerBtn:\s*\{[^}]*height:\s*'100%'/);
    expect(read('screens/rides/RidePostScreen.tsx')).not.toMatch(/dropdownMain:\s*\{[^}]*height:\s*'100%'/);
    expect(read('screens/bus/BusRouteEditorModal.tsx')).not.toMatch(/fullInput:\s*\{[^}]*height:\s*'100%'/);
  });

  it('keeps scrollable modal sheets outside clickable backdrop wrappers', () => {
    expect(read('screens/pdfmaker/MediaPickerModal.tsx')).toMatch(/<View style=\{styles\.albumModalBackdrop\}>/);
    expect(read('screens/reports/ReportFormScreen.tsx')).not.toMatch(/<Pressable style=\{styles\.modalBackdrop\}/);
  });
});
