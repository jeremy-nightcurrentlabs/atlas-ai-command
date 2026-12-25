## Which file

Everything Atlas needs is inside: no git, no Node.js, no Python, no CUDA. NVIDIA, AMD and Intel cards each have their engine in it, and so do Apple chips. You only need your card's normal driver. AI models are not included; you choose and download them inside Atlas.

| Your computer | File |
|---|---|
| Windows 10 or 11 | `Atlas-Setup-….exe` |
| Windows 11 on arm64 (Snapdragon) | `Atlas-Setup-…-arm64.exe` |
| Mac with an Apple chip (M1 or newer), macOS 13.3 or newer | `Atlas-…-mac-arm64.dmg` |
| Mac with an Intel processor, macOS 13.3 or newer | `Atlas-…-mac-x64.dmg` |
| Ubuntu, Debian or Mint, with or without a screen | `Atlas-…-amd64.deb` |
| The same on arm64 | `Atlas-…-arm64.deb` |
| Fedora or openSUSE | `Atlas-…-x86_64.rpm`, or `…-aarch64.rpm` |
| Another Linux, with a screen | `Atlas-…-x86_64.AppImage`, or `…-arm64.AppImage` |
| Any Linux with Flatpak | `Atlas-…-x86_64.flatpak`, or `…-aarch64.flatpak` |
| Without installing: unpack it anywhere and start it | `Atlas-…-windows-x64.zip`, `…-windows-arm64.zip`, `…-linux-x64.tar.gz` or `…-linux-arm64.tar.gz` |
| Android phone, when it is on this page | `Atlas-…-android.apk` |
| iPhone, only for people who sign apps themselves | `Atlas-…-ios-unsigned.ipa` |

Not sure on Linux? Type `uname -m`: `x86_64` means amd64, and `aarch64` means arm64. The `.snap` files are for people who prefer snap. [This page](https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/blob/main/docs/RELEASES-LINUX.md) says how to install a `.snap`, a `.flatpak` and an `.rpm`.

**Already have an older beta?** Press "Look for a new version" at the bottom of the Atlas window. Betas 1 and 2 do not have that yet: close Atlas, delete the older Atlas file from your downloads, and install this one over it. Your models, chats and settings stay.

## Windows

Download the Setup file and double-click it. Atlas installs for your account only and opens by itself.

Windows will probably say **"Windows protected your PC"**, because this beta is not signed yet. If you downloaded it from this page, press **More info**, then **Run anyway**.

## Mac

Open the `.dmg` file and drag Atlas into Applications.

If your Mac says that it **cannot check Atlas**, or that Atlas is damaged: Apple has not looked at this version yet. If you downloaded it from this page, open the Terminal app, paste this line and press Enter, then open Atlas:

```sh
xattr -dr com.apple.quarantine "/Applications/Atlas AI Command.app"
```

On a Mac with an Intel processor, models run on the processor and not on the graphics card.

## Linux with a screen

```sh
sudo apt install ./Atlas-*.deb
```

Then open **Atlas AI Command** from your applications. For the AppImage: allow it to run in its file properties, then double-click it.

At the end it may say "Notice: Download is performed unsandboxed as root ... Permission denied". That is harmless: Atlas is installed.

On Fedora: `sudo dnf install ./Atlas-*.rpm`. With Flatpak: `flatpak install --user ./Atlas-*.flatpak`.

## Phones

The phone app connects to your own Atlas PC. It does nothing without one. Your computer's Atlas has to be running, and you need an invitation made on it ([how](https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/blob/main/mobile/README.md)).

An iPhone does not install the unsigned file by itself. It is there for people who sign apps with their own Apple account. With a free account Apple lets such an app run for 7 days, and then it must be signed again.

## Linux server, without a screen

```sh
sudo apt install ./Atlas-*.deb
atlas-server
```

It prints two lines: one to type on your own computer, which connects over SSH, and the address to open in your browser there. Atlas listens on the server itself only. It is not open to the network unless you open it there yourself: the door for people, or "Link another PC".

With an AMD or Intel card, your account must be allowed to use it. If it is not, `atlas-server` tells you the one line to type.

## Good to know

- Every file here was tried automatically on a clean computer of its own kind (Windows, Ubuntu and macOS, each on Intel and on arm64) without a graphics card, before this page appeared. Of real graphics cards, only NVIDIA on Windows has been tried so far, not yet from this Setup file. AMD, Intel and every card on Linux are waiting for the first testers.
- Your models, chats and settings are also kept when you remove Atlas.
- A copy you started from the source code keeps its own data. The installed Atlas starts fresh beside it.
- `SHA256SUMS.txt` holds the fingerprint of each file, if you want to check your download. GitHub has also signed a note about where each file was built: `gh attestation verify <file> --repo jeremy-nightcurrentlabs/atlas-ai-command`.
