// Prepares what the builds of the phone apps need. Nothing it makes is kept in git.
//   node prepare.mjs app       the app's own page, in dist/ (the build runs this by itself)
//   node prepare.mjs icons     every size of the icon, from icon/
//   node prepare.mjs android   the Android project: made new, then changed where Atlas differs from Tauri's own
//   node prepare.mjs ios       the iPhone project (on a Mac)
//   node prepare.mjs numbers   the version for the stores, as a piece of configuration for `tauri build --config`
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const HERE = import.meta.dirname, ROOT = path.join(HERE, '..');
const at = (...p) => path.join(HERE, ...p);

/**
 * The numbers the stores count by. They must go up with every version, and a beta comes before the version it leads to:
 * 0.1.0-beta.4 is 100004, 0.1.0 is 100099, 0.1.1-beta.1 is 100101.
 */
export function storeNumber(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/.exec(version);
  if (!m) throw new Error(`"${version}" is not a version such as 0.1.0 or 0.1.0-beta.2`);
  const [major, minor, patch] = m.slice(1, 4).map(Number), beta = m[4] === undefined ? 99 : Number(m[4]);
  if (major > 20 || minor > 999 || patch > 999 || (m[4] !== undefined && (beta < 1 || beta > 98))) throw new Error(`${version} does not fit in a store number`);
  return ((major * 1000 + minor) * 1000 + patch) * 100 + beta;
}
/** Apple refuses a build number it has seen, also for a second try of the same version. So the minutes since 2026 began come after it. */
export const appleBuild = (n, now = Date.now()) => `${n}.${Math.floor((now - Date.UTC(2026, 0)) / 60_000)}`;
/** One exact place in a file made by Tauri. If a new Tauri writes it differently, the build stops instead of leaving something out. */
export function swap(text, from, to, where) {
  if (text.split(from).length !== 2) throw new Error(`${where}: expected exactly one "${from}". Tauri's own project has changed: look at mobile/prepare.mjs.`);
  return text.replace(from, () => to);
}
export function manifest(xml) {
  const may = name => `<uses-permission android:name="android.permission.${name}" />`;
  // RECORD_AUDIO is for talking instead of typing (android/Ear.kt): Android asks the person the first time the microphone is pressed. The
  // others are for notifications (android/Watch.kt): to show them, to keep a line to the PC, and to see when the network comes back.
  xml = swap(xml, may('INTERNET'), ['INTERNET', 'ACCESS_LOCAL_NETWORK', 'RECORD_AUDIO', 'POST_NOTIFICATIONS', 'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_SPECIAL_USE', 'ACCESS_NETWORK_STATE'].map(may).join('\n    '), 'AndroidManifest.xml');
  // A phone or tablet without a microphone can have the app all the same.
  xml = swap(xml, '<application', '<uses-feature android:name="android.hardware.microphone" android:required="false" />\n    <application', 'AndroidManifest.xml');
  // It runs as a program of its own, so that it goes on without the app and can not take the app down with it. None of Android's named
  // purposes fits, and the special one has to be explained: people at Google Play read this.
  xml = swap(xml, '</application>', `    <service
            android:name=".Watch"
            android:exported="false"
            android:process=":watch"
            android:foregroundServiceType="specialUse">
            <property
                android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
                android:value="Off until the user switches it on. Keeps one line open from this phone to the user's own PC on a private network, to say when the program there needs an answer or has finished work. There is no server in between that could send push messages." />
        </service>
    </application>`, 'AndroidManifest.xml');
  // The sign-in to a PC stays on this phone: it is not copied to a backup or to another phone.
  return swap(xml, 'android:usesCleartextTraffic="${usesCleartextTraffic}"', 'android:networkSecurityConfig="@xml/network_security_config"\n        android:allowBackup="false"\n        android:dataExtractionRules="@xml/data_extraction_rules"', 'AndroidManifest.xml');
}
/** lib.rs calls these by their names, which the build would otherwise shorten or leave out. */
const KEEP = '-keepclassmembers class com.atlasaicommand.mobile.MainActivity {\n  public void atlasNotify(java.lang.String);\n  public void atlasMic(java.lang.String);\n}\n';
/** Signs with the key named in the environment. Without one, the file stays unsigned. */
export function gradle(kts) {
  kts = swap(kts, '    buildTypes {\n', `    signingConfigs {
        create("atlas") {
            System.getenv("ANDROID_KEYSTORE")?.let { storeFile = file(it) }
            storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
            keyAlias = System.getenv("ANDROID_KEY_ALIAS")
            keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
        }
    }
    // Google's encrypted list of libraries: only Google can read it, and F-Droid refuses it.
    dependenciesInfo {
        includeInApk = false
        includeInBundle = false
    }
    buildTypes {
`, 'build.gradle.kts');
  return swap(kts, '        getByName("release") {\n', '        getByName("release") {\n            if (System.getenv("ANDROID_KEYSTORE") != null) signingConfig = signingConfigs.getByName("atlas")\n', 'build.gradle.kts');
}

const NO_COPY = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
${['cloud-backup', 'device-transfer'].map(k => `  <${k}>\n${['root', 'file', 'database', 'sharedpref', 'external'].map(d => `    <exclude domain="${d}" path="." />`).join('\n')}\n  </${k}>`).join('\n')}
</data-extraction-rules>
`;

const tauri = (...args) => execFileSync(process.execPath, [at('node_modules', '@tauri-apps', 'cli', 'tauri.js'), ...args], { cwd: HERE, stdio: 'inherit' });
const change = (file, how) => fs.writeFileSync(file, how(fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n')));

const steps = {
  app() {
    fs.rmSync(at('dist'), { recursive: true, force: true });
    fs.cpSync(at('app'), at('dist'), { recursive: true });
    // The letters and the mark are those of the page invited people see.
    for (const f of ['InterVariable.woff2', 'Inter-LICENSE.txt', 'mark.svg', 'mark-day.svg']) fs.copyFileSync(path.join(ROOT, 'src', 'ui', 'member', f), at('dist', f));
  },
  icons() { tauri('icon', at('icon', 'icon.json')); },
  android() {
    steps.app();
    steps.icons();
    fs.rmSync(at('src-tauri', 'gen', 'android'), { recursive: true, force: true });
    tauri('android', 'init', '--ci', '--skip-targets-install');
    steps.icons();
    const main = at('src-tauri', 'gen', 'android', 'app', 'src', 'main');
    change(path.join(main, 'AndroidManifest.xml'), manifest);
    change(at('src-tauri', 'gen', 'android', 'app', 'build.gradle.kts'), gradle);
    fs.copyFileSync(at('android', 'network_security_config.xml'), path.join(main, 'res', 'xml', 'network_security_config.xml'));
    fs.writeFileSync(path.join(main, 'res', 'xml', 'data_extraction_rules.xml'), NO_COPY);
    // Tauri's build takes every .pro file it finds there.
    if (!fs.readFileSync(at('src-tauri', 'gen', 'android', 'app', 'build.gradle.kts'), 'utf8').includes('include("**/*.pro")')) throw new Error('build.gradle.kts no longer takes every .pro file. Look at mobile/prepare.mjs.');
    fs.writeFileSync(at('src-tauri', 'gen', 'android', 'app', 'atlas.pro'), KEEP);
    fs.mkdirSync(path.join(main, 'res', 'drawable'), { recursive: true });
    fs.copyFileSync(at('android', 'ic_atlas.xml'), path.join(main, 'res', 'drawable', 'ic_atlas.xml'));
    const activity = path.join(main, 'java', 'com', 'atlasaicommand', 'mobile', 'MainActivity.kt');
    if (!fs.existsSync(activity)) throw new Error('MainActivity.kt is not where it was. Look at mobile/prepare.mjs.');
    for (const f of ['MainActivity.kt', 'Ear.kt', 'OwnPc.kt', 'Watch.kt']) fs.copyFileSync(at('android', f), path.join(path.dirname(activity), f));
  },
  ios() {
    steps.app();
    steps.icons();
    fs.rmSync(at('src-tauri', 'gen', 'apple'), { recursive: true, force: true });
    tauri('ios', 'init', '--ci', '--skip-targets-install');
    steps.icons();
  },
  numbers() {
    const n = storeNumber(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version);
    // Apple's number has the time in it, and all of this ends up inside the app. Only iPhone builds get it, on a Mac: the Android app must
    // come out the same whenever it is built, or F-Droid does not take it with our signature.
    console.log(JSON.stringify({ bundle: { android: { versionCode: n }, ...(process.platform === 'darwin' && { iOS: { bundleVersion: appleBuild(n) } }) } }));
  },
};

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const step = process.argv[2];
  if (!Object.hasOwn(steps, step)) { console.error(`Say what to prepare: ${Object.keys(steps).join(', ')}`); process.exit(1); }
  steps[step]();
}
