# Atlas for iPhone and Android

A phone can't run the models Atlas runs, so the app doesn't try. It connects to **your own Atlas PC** and shows the page
that PC offers: to people you invited, asking, pictures and files; to you, also what Atlas is doing and what waits for your yes. There is no server of ours in between.

It is built with [Tauri](https://tauri.app). The desktop app is a different program (Electron) and shares no build with it.

## Using it

1. On the PC: open Atlas, go to **People**, and press **Use my home Wi-Fi** under **Your own phone**. To use the app away from
   home too, choose **From anywhere, with the free app Tailscale** under "How people reach this rig" instead. Tailscale then has to be on the phone as well.
2. For your own phone, press **Make a code for my phone** there. For somebody else, make an invitation. Send nobody the code for
   your own phone.
3. In the app, type the link (or paste the whole message with link and code), press **Connect**, then type the code and press
   **Join**.

After that the app opens that PC by itself. The arrow at the top left leads to the list of your PCs, and so does Android's own way back.
The page of your own phone has five pages, with the bar at the bottom: **Overview**, **Chat**, **Workspace**, **Home** and **Control**. **Sign out** is in the menu with the three dots.

### Notifications on Android

They are off. To switch them on, open the page of your own phone, then the menu with the three dots, and press **Notifications**. Android then
asks whether Atlas may show them. From then on the phone says:

- **Atlas needs your answer**, when a question waits for your yes or no. A tap opens the app, where you read it and answer. There is no "yes" in the
  notification itself. When the question is answered elsewhere, it goes away.
- **Finished**, when something you asked for on the phone or in a workspace took longer than 15 seconds.
- **Reminders, your daily summary and what Atlas keeps an eye on.** A reminder has the buttons **Done** and **In 10 minutes**, unless the PC asks for a PIN.

In the **Quiet hours** (page Home, its settings) only reminders make a sound. Questions come without one, and everything else reaches the phone when the quiet ends.

There is no server of ours that could send them, and nothing goes through Google. So the phone itself keeps one line open to your PC, and as long as it
does, Android shows **Watching** with the name of the PC and a button **Turn off**. What that means:

- **The phone has to reach the PC:** on your home Wi-Fi, or anywhere with Tailscale or a VPN on. Otherwise nothing arrives. The app tries again by itself, at
  least every 5 minutes while the phone is awake, and at once when a network comes back. Questions that still wait then are shown.
  To a PC without **Encrypt the link** it speaks only while a VPN such as Tailscale is on, on this phone itself.
  Most questions count as No when nobody answers for 5 minutes.
- **Battery:** a word comes from the PC every 25 seconds, and more while Atlas writes. That uses some battery all day,
  more on mobile data than on Wi-Fi. We have not measured how much. Android shows it under Settings, Battery.
- **They can be late.** The app does not keep the phone awake. When it has been lying still for long, or saves battery, Android may hold back what arrives. If that
  bothers you, set the battery use of Atlas to **Unrestricted** in Android's settings. Some makers of phones end such apps all the same.
- **After a restart of the phone** nothing is watched until you open the app once.
- One PC at a time: switching them on for another PC ends them for the first.
- On the lock screen only "Atlas needs your answer" is shown where Android hides private contents. What it is about is not.
- Signing out, taking the PC off the list, or taking the phone away on the PC ends them.

On an iPhone there are none: iOS lets no app hold such a line open.

### Talking instead of typing

On the page of your own phone there is a microphone in the chat and on Home, once speech to text is on your PC (Home, **Abilities**, **Voice**). A model on your PC
writes down what you say. Nothing goes to Google, Apple or anybody else.

- **Android:** the app records by itself, also over Tailscale. Android asks the first time, and the app asks again for every other PC you talk to. It listens
  only after a touch, only while it is in front, and for a minute at most.
- **iPhone, and any browser:** the microphone works only over https, so only with **Encrypt the link**. Over Tailscale without it there is no button.

Files a model made for you are saved in **Downloads** on Android, and in the Files app under **Atlas** on an iPhone.

What your own phone can and cannot do: [Your own phone](../docs/SHARING.md#your-own-phone). Guests see the page for asking, and nothing else.

## How it is made

| Where | What |
|---|---|
| `app/` | The app's own page: the list of PCs, and adding one |
| `src-tauri/src/address.rs` | Which addresses may be opened: private ones only |
| `src-tauri/src/look.rs` | Looks whether Atlas answers, to say in words what is wrong, and checks the certificate of the PC with the code |
| `src-tauri/src/pins.rs` | Remembers which certificate belongs to which PC |
| `src-tauri/src/own.rs`, `android/OwnPc.kt` | Accept that certificate and no other, on an iPhone and on Android |
| `src-tauri/src/lib.rs` | The window: it stays on the PC you chose |
| `src-tauri/src/on-pc.js` | Adds the way back to the page of a PC, and what Android's way back does there |
| `android/Watch.kt` | Notifications: keeps the line to the PC, as a program of its own beside the app |
| `android/Ear.kt` | The microphone: records while the page of a PC is spoken to |
| `android/` | What Android needs beside that |
| `prepare.mjs` | Makes the Android and iPhone projects new for each build. They are not kept in git |
| `test/try-app.mjs` | Uses the real app the way a person does |

What keeps it safe:

- It opens addresses of home networks, VPNs and Tailscale, never an address on the internet, and a page can't lead it elsewhere.
- A page from a PC can't call the app. Only the app's own page may. On Android the page can ask to switch notifications on or off, only for the very PC that is
  shown, and only after a touch. It can't name an address.
- The microphone on Android works only after a touch, for a PC you said yes to, and its sound goes only to the page of that PC. The web view itself gives it to no
  page. On an iPhone the web view asks, with the address of the PC in the question.
- The sign-in is a cookie on the phone. It is not copied into backups on Android. While notifications are on, a copy of it is in the app's private folder.
- On home Wi-Fi with **Encrypt the link**, the PC uses a certificate of its own. The app accepts only the one the PC proved with your code.
- An invitation without **Encrypt the link** is not encrypted on home Wi-Fi, as with any browser. Tailscale and VPNs encrypt by themselves.

## Building it

You need Node.js 24 and Rust. For Android also a JDK and the Android SDK with an NDK (`ANDROID_HOME`, `NDK_HOME`). For iPhone, a Mac with Xcode 26 or later.

```sh
cd mobile
npm ci
node prepare.mjs android        # or: node prepare.mjs ios
npx tauri android build --debug --apk --target aarch64
```

To try it on a Linux computer, without a phone:

```sh
node prepare.mjs icons
(cd src-tauri && cargo build)
xvfb-run -a -s '-screen 0 500x900x24' node test/try-app.mjs linux src-tauri/target/debug/atlas-mobile out/tried
```

## Signing: what the owner puts in GitHub

`.github/workflows/mobile.yml` builds everything without any of these, but then only test files: an Android app that can be
tried and not updated, and an iPhone app that no iPhone installs.

Put them in the repository under **Settings → Secrets and variables → Actions → New repository secret**. Never in a file, an
issue or a chat.

### Android

| Secret | What it is |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | The file with your key, written as text |
| `ANDROID_KEYSTORE_PASSWORD` | Its password |
| `ANDROID_KEY_ALIAS` | The name of the key in it: `atlas` below |
| `ANDROID_KEY_PASSWORD` | Only if the key has a password of its own |
| `PLAY_SERVICE_ACCOUNT` | Only for Google Play: the JSON key of a service account that may publish the app |

You make the key yourself, once, for free. `keytool` comes with Java. In PowerShell on Windows:

```sh
keytool -genkeypair -keystore atlas.keystore -storetype PKCS12 -alias atlas -keyalg RSA -keysize 4096 -validity 10000
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$PWD\atlas.keystore")) | Set-Clipboard
```

The second line puts the text for `ANDROID_KEYSTORE_BASE64` on the clipboard. **Keep the file and its password somewhere safe:**
without them nobody who has the app can ever get an update.

Google Play needs a developer account. The first version has to be uploaded there by hand (the `.aab` file); later ones go
to the internal test track by themselves.

### iPhone, iPad and TestFlight

You need the paid Apple Developer Program, but no Mac and no certificate: Apple makes the certificate when the app is signed.

| Secret | Where you find it |
|---|---|
| `APPLE_TEAM_ID` | [developer.apple.com/account](https://developer.apple.com/account), Membership details: ten letters and digits |
| `APPLE_API_KEY_ID` | [App Store Connect](https://appstoreconnect.apple.com/access/integrations/api), Users and Access, Integrations: make a team key with the role **Admin** |
| `APPLE_API_ISSUER` | On the same page, above the list: the Issuer ID |
| `APPLE_API_PRIVATE_KEY` | The whole text of the `.p8` file you can download there once |

Before the first upload, make the app in App Store Connect once: **Apps → + → New App**, with the bundle ID
`com.atlasaicommand.mobile` (register it first under Identifiers in the developer account).

### F-Droid

Nothing in the Android app comes from Google. Every build is looked through for that with F-Droid's own scanner. There are two ways to F-Droid.

**Our own list.** Every release puts the signed app on it, and the website carries it. In the F-Droid app, people add this address under
**Settings → Repositories**: `https://atlasaicommand.com/fdroid/repo?fingerprint=E5CF53B7E9967C8F201041DBEAAB8E15C7FD05E50AD5F8009FDBC6AFBF4030D8`. The part after the
question mark lets F-Droid check that the list is really ours. The list is signed with a key of its own:

| Secret | What it is |
|---|---|
| `FDROID_KEYSTORE_BASE64` | The file with the key for the list, written as text. Made like the Android key above, with the name `atlas-fdroid` |
| `FDROID_KEYSTORE_PASSWORD` | Its password |

Without these secrets, or without a signed Android app, there is no list.

**The list of F-Droid itself.** F-Droid builds the app from the source. When its file is the same as ours to the last byte, it gives out ours,
with our signature. That has to be so from the first version it takes: it can not be switched on later. So the app we give out is built with
the same tools and paths as F-Droid's ([`android/tools.sh`](android/tools.sh)), and **F-Droid recipe** under Actions builds it both ways and
compares the two files. The recipe to hand in is [`fdroid/com.atlasaicommand.mobile.yml`](fdroid/com.atlasaicommand.mobile.yml), and
[`fdroid/HAND-IN.md`](fdroid/HAND-IN.md) says how, and what F-Droid asks for first.

What both lists say about the app, with its pictures, is in [`fastlane/`](fastlane/metadata/android/en-US). A new version writes its own
"What's new" there, and its number in `fdroid/version.txt`, where F-Droid finds it.

Once F-Droid has the app with our signature, it can be updated from either place.

## Sending out a version

The version is the one in the `package.json` of Atlas. Start **Phone apps** by hand under Actions with **publish** on, or call
it from another workflow. It sends the signed apps to TestFlight and to Google Play's internal test track, only after all trials
passed, and only where the secrets are there.
