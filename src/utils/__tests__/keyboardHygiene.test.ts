import fs from 'fs';
import path from 'path';

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__') out.push(...collectTsFiles(full));
    } else if (/\.tsx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe('keyboard avoidance hygiene', () => {
  const srcRoot = path.resolve(__dirname, '../..');
  const files = collectTsFiles(srcRoot);

  it('never imports KeyboardAvoidingView from react-native (breaks under Android edge-to-edge)', () => {
    const offenders = files.filter((f) =>
      /import\s*\{[^}]*\bKeyboardAvoidingView\b[^}]*\}\s*from\s*['"]react-native['"]/.test(
        fs.readFileSync(f, 'utf8'),
      ),
    );
    expect(offenders).toEqual([]);
  });

  it('never sets KeyboardAvoidingView behavior to undefined on Android', () => {
    const offenders = files.filter((f) =>
      /behavior=\{Platform\.OS\s*===\s*['"]ios['"]\s*\?\s*['"]padding['"]\s*:\s*undefined\}/.test(
        fs.readFileSync(f, 'utf8'),
      ),
    );
    expect(offenders).toEqual([]);
  });

  it('wraps App.tsx with KeyboardProvider', () => {
    const appSource = fs.readFileSync(path.resolve(srcRoot, '../App.tsx'), 'utf8');
    expect(appSource).toContain('<KeyboardProvider>');
  });
});
