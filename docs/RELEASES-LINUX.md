# Installing on Linux: apt, snap, Flatpak, rpm

The [releases page](https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/releases) has a `.deb`, an `.rpm`, an AppImage, a Flatpak and a `.tar.gz`. [Flatpak](#flatpak), [Fedora and openSUSE](#fedora-and-opensuse) and [unpacking it yourself](#without-installing) are further down. With apt and snap new versions come by themselves, and both use that same `.deb`:

| | apt repository | snap |
| --- | --- | --- |
| For | Debian 12 and newer, Ubuntu 22.04 and newer | systems with snapd that allow classic snaps |
| New versions come | with `sudo apt upgrade` | by themselves |
| What Atlas can do | everything | everything |
| Your data | `~/.local/share/atlas-ai-command` | the same folder |

Both exist only after the owner of the project has set them up once (see below).

## apt: add the repository

Copy these lines into a terminal. The first fetches the key that the lists are signed with, the second says where the lists are.

```sh
sudo curl -fsSL -o /usr/share/keyrings/atlas-ai-command.gpg https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/releases/download/apt/atlas-ai-command.gpg
sudo tee /etc/apt/sources.list.d/atlas-ai-command.sources > /dev/null <<'END'
Types: deb
URIs: https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/releases/download/
Suites: apt/
Architectures: amd64 arm64
Signed-By: /usr/share/keyrings/atlas-ai-command.gpg
END
sudo apt update
sudo apt install atlas-ai-command
```

The `/` after `apt` belongs there. The download is about 1.1 GB. From then on `sudo apt update && sudo apt upgrade` brings new versions.

Good to know:

- Already installed from a downloaded `.deb`? Add the repository in the same way. Nothing has to be removed, and your data stays.
- Installing the `.deb` by hand does not add the repository. That is your choice.
- The button "Look for a new version" in Atlas keeps working. It installs the same package, so apt then sees that you have the newest version already.
- To stop: `sudo rm /etc/apt/sources.list.d/atlas-ai-command.sources /usr/share/keyrings/atlas-ai-command.gpg`. Atlas stays installed.
- If `apt update` says that a file has an unexpected size or was not found, a new version is being published at that moment. Try again a few minutes later. Nothing is installed from a half-finished list.

## snap

```sh
sudo snap install --classic atlas-ai-command
```

This works once the Snap Store has accepted Atlas. A `.snap` file from the releases page can be installed before that. snapd did not check who made such a file, and does not update it:

```sh
sudo snap install --classic --dangerous ./atlas-ai-command_*.snap
```

On a computer without a screen, start `atlas-ai-command.server`: it is the same as `atlas-server` in the `.deb`.

### Why it is a classic snap

A snap is usually "strict": it is shut in, and sees only what it is given. Atlas would then lose what it is for:

| What Atlas does | In a strict snap |
| --- | --- |
| The window, chats, internet, sound | works |
| Models on the processor, and on AMD and Intel cards (Vulkan) | works with the `opengl` interface and the `mesa-2404` snap |
| Models on NVIDIA cards (CUDA) | should work with `opengl`, which opens the card and the driver's files. Not tried |
| Opening folders in your home folder | works with `home`, but not for hidden folders, or anything outside it |
| Running your own programs: git, Python, compilers, tests | **no**. Only programs inside the snap can be started |
| Careful commands (bubblewrap) | **no**. A strict snap may not make such a box, and commands would run without it |
| The closed rooms where pages from a model are tried and marked | only with `browser-support` and `allow-sandbox: true`, which the store gives by hand to publishers it trusts. The other way is to turn Chromium's sandbox off, and Atlas does not do that |

So a strict snap would also need approval by hand, and still do less. A classic snap has the same rights as a program from a `.deb`. The store accepts one only after a person has looked at it.

Two things to know about the classic snap: some systems, such as Ubuntu Core, do not allow classic snaps. And on Ubuntu 22.04, or another system with older libraries, the desktop's own libraries must be installed, because the ones in the snap are for 24.04 and newer. Atlas says so when it starts.

### Where things are

- **Data** is in `~/.local/share/atlas-ai-command`, as with the `.deb`. That is on purpose. snapd copies the snap's own data folder (`SNAP_USER_DATA`) at every update, and models can be hundreds of gigabytes. Removing the snap leaves your data. The snap and the `.deb` can be exchanged, but do not run both at once.
- **Libraries.** Atlas uses the system's own, because they fit the graphics driver. Where some are missing, as on a server, `snap/local/atlas-start` points to just those in the snap, from `~/snap/atlas-ai-command/common/libraries`.
- **Updates** are made by snapd. Atlas can tell that it runs from a snap, and shows the line for updating now instead of a Download button.

## Flatpak

Download the `.flatpak` file for your processor from the releases page. Then, in the folder it is in:

```sh
flatpak install --user ./Atlas-*.flatpak
flatpak run com.atlasaicommand.Atlas
```

Flatpak fetches the base system the file needs from Flathub, once. It is large, because git, Python and compilers are in it.

- **What it may do:** use the graphics card, the network and your home folder. Atlas cannot see folders outside your home folder.
- **Commands** run inside the Flatpak: they have the programs that are in it, not those of your system. A command a brain asks for sees only its own workspace folder.
- **NVIDIA cards** have not been tried in the Flatpak. When you have one and models run slowly, take another file.
- **Data** is in `~/.var/app/com.atlasaicommand.Atlas`, apart from that of a `.deb` or a snap.
- **New versions:** Atlas tells you when there is one. Download the new file and install it the same way.
- **Without a screen:** `flatpak run --command=atlas-server com.atlasaicommand.Atlas`.
- **To remove it:** `flatpak uninstall com.atlasaicommand.Atlas`. Your data stays, unless you add `--delete-data`.

It is not on Flathub.

## Fedora and openSUSE

```sh
sudo dnf install ./Atlas-*.rpm        # Fedora
sudo zypper install --allow-unsigned-rpm ./Atlas-*.rpm        # openSUSE
```

The file is tried on Fedora before each version comes out, not on openSUSE. `atlas-server` is in it too. For a new version, download the new file and install it the same way.

## Without installing

```sh
tar -xzf Atlas-*-linux-x64.tar.gz
./Atlas-*/atlas-ai-command        # or ./Atlas-*/atlas-server
```

The system must have the libraries that a desktop has. On Ubuntu 24.04 and newer take the `.deb`: Ubuntu does not let an unpacked program make the sandbox its window needs.

## For the owner: the apt repository

`tools/installer/apt-repo.ts` makes the repository from the `.deb` files of a release. It stands on two GitHub releases:

- the packages stay on the release of their version, such as `v0.1.0-beta.4`
- the lists (`InRelease`, `Release`, `Release.gpg`, `Packages`, `Packages.gz`) and the public key are the files of one release with the fixed tag `apt`. Each new version replaces them.

apt adds `apt/InRelease` to the address in `URIs`, and also the `Filename` in the list, such as `v0.1.0-beta.4/Atlas-0.1.0-beta.4-amd64.deb`. Both follow GitHub's redirects. `test/apt-repo.test.ts` proves that with a real apt.

### Make the key, once

On your own computer, not in CI. Choose a long passphrase when asked, and keep it.

```sh
export GNUPGHOME=$(mktemp -d)
gpg --quick-gen-key "Atlas AI Command packages <noreply@atlasaicommand.com>" ed25519 sign never
gpg --armor --export-secret-keys > atlas-apt-private.asc
```

Put it in the repository's settings on GitHub, under Secrets and variables, Actions:

| Secret | What it holds |
| --- | --- |
| `APT_GPG_KEY` | everything in `atlas-apt-private.asc`, with its first and last line |
| `APT_GPG_PASSPHRASE` | the passphrase. Leave it out if the key has none |

Then keep `atlas-apt-private.asc` somewhere safe that is not this computer, such as a password manager, and delete the file here. Whoever has the key and the passphrase can sign lists in your name. If the key is lost, everyone has to fetch a new public key by hand.

Without `APT_GPG_KEY` the script says so, makes nothing and ends well, so a release is not held up.

**A new key for an old one:** put both private keys in `APT_GPG_KEY`, one after the other, with the same passphrase. Lists are then signed with both, and the public key file holds both. After a time in which people have fetched the new file, take the old key out.

### Good to know

- The release `apt` must be a pre-release and never "latest", and "immutable releases" must be off in the repository's settings, because its files are replaced.
- **Betas.** The list names one version. While there are only betas, that is the newest beta. Once there is a finished version, a new beta must not go in the list, or everybody gets it with `apt upgrade`.
- **By-Hash** cannot be used: it needs folders, and a release has none. While the files are being replaced, for some seconds, apt can find a new file beside an old one. It then keeps its old lists and says so.
- **Valid-Until** is left out. With it, apt would refuse the repository when no version came out for a while. The price: somebody who controls a person's connection could hide a new version from apt. They could not give it a false one.
- Do not delete the release of the version that is in the list.

## For the owner: the snap

`snap/snapcraft.yaml` puts the `.deb` in the shape snapd wants. Nothing is built again. On a computer with snapcraft and the processor the `.deb` is for:

```sh
cp dist/Atlas-*-amd64.deb snap/local/atlas.deb
snapcraft pack
```

To get it into the Snap Store:

1. Make an account on [snapcraft.io](https://snapcraft.io) and take the name: `snapcraft register atlas-ai-command`
2. Ask for classic confinement with a new topic in the category [store-requests](https://forum.snapcraft.io/c/store-requests) of the snapcraft forum. People read it, and it can take weeks. The [rules](https://snapcraft.io/docs/reference/administration/reviewing-classic-confinement-snaps/) name the kinds of programs that may have it. One is agents that run code the user asks for and need files and programs that nobody can know beforehand. Say that Atlas is one of these. "Strict is difficult" is not a reason they accept.
3. When it is accepted, make a key for CI and save what it prints as the secret `SNAPCRAFT_STORE_CREDENTIALS`: `snapcraft export-login --snaps=atlas-ai-command --acls=package_access,package_push,package_update,package_release -`

The store can refuse a snap before that, so CI must send it only when the owner has turned that on. The `.snap` is about 1.2 GB. No limit on the size is written down, so the first upload is the test.
