**This is a beta.** Expect rough edges, and please report what breaks.

Everything Atlas needs is inside: no git, no Node.js, no Python, no CUDA. NVIDIA, AMD and Intel cards each have their engine in it. You only need your card's normal driver. AI models are not included; you choose and download them inside Atlas.

## Which file

| Your computer | File |
|---|---|
| Windows 10 or 11 | `Atlas-Setup-….exe` |
| Ubuntu, Debian or Mint, with or without a screen | `Atlas-….deb` |
| Another Linux, with a screen | `Atlas-….AppImage` |

All of them are for a 64-bit Intel or AMD processor. There is no Mac version yet.

**Already have an older beta?** Press "Look for a new version" at the bottom of the Atlas window. Betas 1 and 2 do not have that yet: close Atlas, delete the older Atlas file from your downloads, and install this one over it. Your models, chats and settings stay.

## Windows

Download the Setup file and double-click it. Atlas installs for your account only and opens by itself.

Windows will probably say **"Windows protected your PC"**, because this beta is not signed yet. If you downloaded it from this page, press **More info**, then **Run anyway**.

## Linux with a screen

```sh
sudo apt install ./Atlas-*.deb
```

Then open **Atlas AI Command** from your applications. For the AppImage: allow it to run in its file properties, then double-click it.

At the end it may say "Notice: Download is performed unsandboxed as root ... Permission denied". That is harmless: Atlas is installed.

## Linux server, without a screen

```sh
sudo apt install ./Atlas-*.deb
atlas-server
```

It prints two lines: one to type on your own computer, which connects over SSH, and the address to open in your browser there. Atlas listens on the server itself only. It is not open to the network unless you open it there yourself: the door for people, or "Link another PC".

With an AMD or Intel card, your account must be allowed to use it. If it is not, `atlas-server` tells you the one line to type.

## Good to know

- Tested automatically on clean Windows and Ubuntu computers without a graphics card. Of real graphics cards, only NVIDIA on Windows has been tried so far, not yet from this Setup file. AMD, Intel and every card on Linux are waiting for the first testers.
- Your models, chats and settings are also kept when you remove Atlas.
- A copy you started from the source code keeps its own data. The installed Atlas starts fresh beside it.
- `SHA256SUMS.txt` holds the fingerprint of each file, if you want to check your download.
