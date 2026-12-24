# Starting Atlas by itself

Atlas can start by itself in two ways. Most people want the first one.

| | Start Atlas when I sign in | Run Atlas as a background service |
|---|---|---|
| Who it is for | Everyone | People who want Atlas running before anyone signs in, for example a PC that others reach over the network |
| Needs administrator rights | No | Yes, once, to set it up and to remove it |
| When Atlas starts | When you sign in to your own account | When the computer starts, before anyone signs in |
| Which account Atlas runs as | Your own | Its own account, which cannot open your files |
| How to turn it on | A switch in Atlas | One command, in an administrator window |
| Works with | The installed Atlas and a copy from the source code | A copy from the source code (the commands below are typed in its folder) |

On a Linux server without a screen, the installed Atlas can also be started by hand with `atlas-server`. It runs until you stop it, and
says how to open its screens from your own computer over SSH.

---

## 1. Start Atlas when I sign in

When this is on, Atlas starts each time you sign in to the computer. The window stays closed: Atlas waits in the tray (the small icons near the clock), and you open it from there.

It only affects your own account. Other people who use the same PC are not affected.

### How to turn it on or off

Atlas has a switch for this. Behind the scenes, Atlas does the following:

- **Windows:** adds an entry named `Atlas AI Command` to your own list of programs that start when you sign in. You can see it in Task Manager, on the "Startup apps" tab.
- **Linux:** puts a small file named `atlas-ai-command.desktop` in your own `.config/autostart` folder.
- **macOS:** puts a small file named `com.atlas-ai-command.app.plist` in your own `Library/LaunchAgents` folder. It takes effect from your next sign-in. (Not yet tried on a Mac: see the table at the end.)

Atlas always checks the real entry, so if you remove it by hand, Atlas shows the switch as off.

If you started Atlas without the desktop app (with `npm run core`), the switch starts that same program instead of the app. On Windows that opens a small black window at sign-in; the desktop app does not.

### What it protects against, and what it does not

- It does not change anything for other accounts, and needs no administrator rights.
- Atlas runs as you, so it can do what you can do. The other Safety protections (the sign-in key, the PIN, the owner switch) work exactly as when you start Atlas by hand.

### How to undo it

Turn the switch off. Or, by hand:

- **Windows:** Task Manager, "Startup apps" tab, right-click "Atlas AI Command", choose Disable.
- **Linux:** delete `~/.config/autostart/atlas-ai-command.desktop`.
- **macOS:** delete `~/Library/LaunchAgents/com.atlas-ai-command.app.plist`.

---

## 2. Run Atlas as a background service under its own account

When this is set up, Atlas runs from the moment the computer starts, even when nobody is signed in. It runs under its own special account, not yours. That account:

- has no password, and cannot be used to sign in;
- does not appear on the sign-in screen;
- cannot open your own files, except the folders you say yes to.

Your own account may read exactly two of its files: its sign-in key and the address where it listens. That is how the desktop app opens Atlas's screens for you. Nobody else on the PC can read them.

When you open the desktop app, it finds the service and uses it. It never starts a second copy of Atlas. If the service is not running, the app says so, tells you how to start it, and offers "Try again".

### Your work folders

Because the service cannot see your files, it cannot use your workspaces until you allow it. The desktop app asks you about each workspace it cannot reach:

> Let Atlas use the folder ...? This gives the Atlas service permission to read and change files in it.

Only if you press Yes is that one folder shared. A look-only workspace is shared for reading only. Atlas never shares a whole drive, your whole user folder, the folder that holds every user's folder, a system folder, or a hidden settings folder such as `.ssh`, whatever you answer.

You can add a workspace that the service cannot see yet. Atlas then shows it as waiting: "Atlas is waiting for your permission to use this folder. Answer the question in the Atlas window." The desktop app asks you about it, as above. Until you say yes, Atlas cannot open, change or run anything in that folder. Once it can see the folder, Atlas makes every normal check on it before using it, so a folder that turns out to be, for example, a link to a system folder stays unusable and says why.

The question always shows the real folder. If the workspace was added through a link, junction or shortcut, Atlas does not share it and asks you to add the real folder instead. Just before sharing, Atlas checks again that it is still exactly the same folder. On Windows it also holds the folder open while sharing it, so it cannot be renamed or swapped meanwhile. On Linux and macOS the sharing follows the check within a few milliseconds; that small gap remains.

Atlas asks about at most 5 folders by itself each time the window starts. If more are waiting, it says so once and asks nothing more until you choose **Folders waiting for permission** from the Atlas icon near the clock.

On Linux, Atlas uses the `setfacl` program to share a folder. If it is missing, Atlas shows you the exact commands to run.

**Linux, and folders inside your home folder.** To reach a workspace, the service must also be let through every folder above it, usually including your home folder. It cannot list those folders, but it can then open, by name, any file in them that every account on the computer may read. The question names those folders and says this before you answer. To avoid it, keep the folders you share with the service outside your home folder, for example in `/srv/atlas-work` or a folder made for it.

### Setting it up

#### Windows

1. Open the Start menu and type **PowerShell**.
2. Right-click **Windows PowerShell** and choose **Run as administrator**. Say Yes when Windows asks.
3. Type these two lines, pressing Enter after each (use the folder where Atlas is):

        cd "C:\path\to\Atlas AI Command"
        npm run service -- install

It prints each thing it does. In short it:

- builds a small service program from `tools/service/AtlasService.cs`, using the C# compiler that is part of Windows (nothing is downloaded), into `C:\Program Files\Atlas AI Command Service`;
- registers a Windows service named **Atlas AI Command** (`AtlasAICommand`), running as the built-in account `NT SERVICE\AtlasAICommand`, starting shortly after the computer starts;
- takes away every special right the service would otherwise have, except the right to pass through folders, so the service has nothing it could use to make itself the system;
- makes the shared data folder `C:\ProgramData\Atlas AI Command` together with its own complete permission list, in one step (so there is no moment in which other accounts could add anything to it): the system and administrators may do anything, the service may read and change, and your account may only see the list itself. It reads the list back and stops if it is not exactly that;
- marks the data folder so that commands Atlas runs with reduced rights ("careful commands") cannot read it;
- lets the service read (not change) the Atlas program folder;
- writes the file `service.json` in the data folder, which tells the desktop app to use the service;
- starts the service and checks that Atlas answers.

The install refuses to go ahead, changing nothing, when:

- **another account could change anything the service runs.** Every file and folder of the program is checked (its own code, its packages, its engines and Node.js itself), and links or junctions inside it are refused. The install tells you the exact command that makes the folder private to you. If your own account is not an administrator but can change the program, the install still goes ahead but warns you: anyone using your account can then control the service.
- **the data folder already exists and might not be Atlas's own.** Someone else could have made `C:\ProgramData\Atlas AI Command` before you, to read what Atlas keeps there. An existing folder is only used if it, and every file and folder inside it at every level, is owned by the system, administrators or the service, nobody else has any permission on any of them, it holds only what an earlier Atlas service leaves, and nothing inside is a link or junction. Otherwise, look at the folder, move it away, and run the install again.
- If an install fails after making the data folder, the folder is removed again, or, if anything other than what the install wrote is in it, renamed to "Atlas AI Command (untrusted ...)" so no later install uses it.

To share Atlas with someone else's account instead of your own, add `--owner <their account name>`.

#### Linux (with systemd)

In a terminal, in the Atlas folder:

    sudo env "PATH=$PATH" npm run service -- install

It makes a group `atlas-ai-owners` and adds you to it (sign out and in again afterwards), makes a system account `atlas-ai` with no password, no sign-in and no home folder, and registers `atlas-ai-command.service`. The service:

- keeps its data in `/var/lib/atlas-ai-command`, readable by nobody else except the two files your group is given;
- cannot gain more rights than it starts with, sees the system program folders as read-only, and has its own private temporary folder;
- may use the graphics card (through the `video` and `render` groups, when they exist). Nothing in the service file hides the card or its driver from Atlas;
- keeps what the graphics driver has worked out for the card in `/var/lib/atlas-ai-command/cache`, so models start sooner the next time. A service set up by an older Atlas has no such place: remove it and install it again to add one.

The use of a real graphics card by this service has not been tried yet. If it finds no card, look at whether the `render` group exists (`getent group render`) and the Vulkan driver is installed, then remove the service and install it again: the groups are looked up when it is installed.

The program must be in a folder that only you or the system administrator can change, such as `/opt/atlas-ai-command`, and that the service account can read. The same checks as on Windows apply: the whole program is checked, and an existing `/var/lib/atlas-ai-command` is only used if it is owned by the system administrator or the service, nobody else has rights to it, and it holds only what an earlier Atlas service leaves. When the service is removed, the data folder is kept and handed to the system administrator, so setting the service up again later can use it.

#### macOS (not yet tried on a Mac)

In Terminal, in the Atlas folder:

    sudo env "PATH=$PATH" npm run service -- install

It makes a hidden account `_atlasai`, a group `atlas-ai-owners` (with you in it), the data folder `/Library/Application Support/Atlas AI Command`, and a background service `com.atlas-ai-command.service`.

### Checking on it

    npm run service -- status

This needs no administrator rights. It says whether the service is set up and running, where its data is, and whether your account can reach it.

If the service stops by itself, it is started again, waiting a little longer each time. If it stops 5 times within an hour, it stays stopped until someone looks. On Windows, an administrator can read what happened in `C:\ProgramData\Atlas AI Command\logs\service.log`.

### What it protects against, and what it does not

It protects against:

- **Atlas, or a brain using Atlas's tools, reading your personal files.** The service's account cannot open them, except the folders you said yes to.
- **Another account on the PC reading Atlas's data or sign-in key.** Only the service, the system and administrators can open the data folder; only your account is given the key.
- **Another account planting a fake service file** to point your window at a different program. The desktop app only believes the service file when neither it nor its folder can have been made or changed by an ordinary account; otherwise it ignores it and warns you. It also only ever connects to this PC, and only after the program there proves it knows the key.
- **Another account changing the program the service runs.** The install refuses if they could.

It does not protect against:

- **Administrators of the PC.** They can read and change everything, as with any program.
- **Anything you share.** A folder you said yes to can be read and changed by Atlas, and by the brains and tools you allow in Atlas.
- **Your own account.** You can still change the Atlas program, and the service will run your changes.

### How to undo it

In an administrator window (Windows) or with `sudo` (Linux and macOS), in the Atlas folder:

    npm run service -- remove

This stops and removes the service, its program folder, its accounts and groups (Linux and macOS), its permission to read the Atlas program (Windows), and the `service.json` file. The desktop app then goes back to running Atlas for your account alone.

Your Atlas data is **kept**; the command says where. Delete that folder yourself if you no longer want it.

Folders you shared with the service still mention its old account. That is harmless. On Windows, the command prints how to tidy one up.

---

## Tested on

| | Windows 11 | Linux (Ubuntu in WSL, with systemd) | macOS |
|---|---|---|---|
| Start when I sign in: the switch, through a test folder | Yes, by the automated tests | Yes, by the automated tests (file format) | File format only, by the automated tests |
| Start when I sign in: the real entry | Yes, by hand with a separate test entry, then removed | Not tried on a real desktop | **Not tried: no Mac was available** |
| Background service: status, and refusing without administrator rights | Yes | Yes | **Not tried** |
| Background service: the small service program builds | Yes, with the compiler that is part of Windows | Not needed | Not needed |
| Background service: refusing a data folder someone else made, one with a link or junction inside, one holding other things, or a program others can change | Yes, with stand-in folders by the automated tests (no administrator rights) | Yes, for real: each was refused and nothing was changed | **Not tried** |
| Background service: a fresh data folder gets exactly the expected permission list | Yes, with a stand-in folder (the owner had to be this account instead of administrators) | Yes, for real | **Not tried** |
| Background service: a real install, run, check and remove | **Not tried: no administrator rights were available** | Yes (see below) | **Not tried** |
| Desktop app ignores an untrusted service file | Yes, by the automated tests | Yes, for real: believed for the owner after a real install, refused when installing from a folder every account can write to | **Not tried** |
| A workspace waiting for permission | Yes, by the automated tests (the folder made unreadable to this account) | Yes, for real: a folder in a private home folder waited, could not be read or written, then became usable once allowed; a link to a system folder stayed unusable | **Not tried** |
| Sharing a workspace with the service | The permission commands are checked by the automated tests; the real sharing was not tried (no service) | Not tried with setfacl (it was not installed on the test system); the plain message with the commands to run was shown | **Not tried** |

The Linux check was a real install in a test Linux system (Debian 13 in WSL, with systemd): the service ran under the `atlas-ai` account with the video and render groups; an ordinary second account could not read the sign-in key, the address or anything else; the owner (in the owners group) could read the key and the address and nothing else; Atlas answered with the key and refused without it; a new sign-in key stayed readable by the owner; and after `remove` the service, account and group were gone and the data folder was kept.
