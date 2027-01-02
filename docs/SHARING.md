# Sharing your rig with other people

You can let family, friends or a team send requests to your rig from their own phones and
computers. They get a small page with a chat box, and can download files a model writes for them
(a small website, a script, a letter). They do not get your screens, your files, your settings or
anyone else's requests.

Sharing is **off** until you turn it on, and you can turn it off again at any time.

## How it works

- Atlas's own screens answer only on your PC. That never changes.
- When you turn sharing on, Atlas opens a second, much smaller address (the "door") on **one
  private network address** that you choose. It never listens on every address and never on a
  public internet address. PCs you link come in at an address that is for linked PCs only (see below).
- Each person joins once with an invitation code you make for them. Their device then holds
  its own key. You can sign a person out, pause them, or remove them, and it takes effect at once.
- Everyone's requests go into the same queue as yours. Yours go first. You can pause the rig,
  or switch off "requests from others", whenever you need the PC for yourself.
- People are placed in a group. The group decides which brains they may use, whether they may
  make pictures, and how many requests a day they get.
- People you invite can use brains that run on your PC. A brain that reaches the internet with
  your key is not shared unless you switch sharing on for that one brain. Brains that use a
  personal sign-in are never shared. Check the terms of your provider before sharing a key.

## Recommended: Tailscale

Tailscale is a free (for personal use) private network between devices. Everything between
your PC and the other person's device is encrypted, nothing is opened on your router, and it
works when they are away from home.

1. Install Tailscale from tailscale.com on this PC and sign in.
2. Share this PC with each person: in the Tailscale admin page choose this machine, press
   **Share**, and send them the link. They install Tailscale on their device and accept.
   (People in your own Tailscale account, such as your own phone, can skip this.)
3. In Atlas, open **People**, and under "How people reach this rig" choose **From anywhere, with the free app Tailscale**.
   Atlas finds the Tailscale address by itself and shows the link to give out.
4. Make an invitation for each person. Send them the link and the code. They open the link in
   a browser with Tailscale switched on, type the code once, and they are in.

If Tailscale is not running when Atlas starts, the door stays closed and opens by itself when
Tailscale comes up.

## The app for iPhone and Android

The app shows the same page as the browser, remembers your PCs and opens the one you used last. It is also the way to use your
own PC from your phone: see the next section.

The app is new and not in the stores yet. What it needs and how it is built: [mobile/README.md](../mobile/README.md).

## Your own phone

You can look after Atlas from your own phone. This is not an invitation: people you invite never get this page.

1. On the PC, open Atlas and go to **People**. Under **Your own phone**, press **Use my home Wi-Fi**. The phone has to be on the
   same network. To use it away from home too, choose **From anywhere, with the free app Tailscale** under "How people reach this rig" instead.
2. Give the phone a name and press **Make a code for my phone**. If you set a PIN, Atlas asks for it. If Atlas says that the
   firewall of the PC keeps your phone out, press **Let Atlas through**.
3. On the phone, type the link in the Atlas app and press **Connect**, then type the code. It works once, for ten minutes.

| On the phone you can | Only on the PC |
| --- | --- |
| See what is running, who asked, and which helpers are at work | Change people, keys, connectors and how others reach the PC |
| See downloads and reminders | Add a workspace, or allow changes in one |
| Read what waits for your permission, and say no, yes, yes for this session, or always | Lift a safeguard, or turn off the automatic stop for heat |
| See what is allowed without asking, and take it back | Let another phone in |
| Stop work, and pause Atlas | Set or change the PIN |
| Ask questions, also with pictures, and make pictures | Open a terminal |
| Have Atlas work in one of your workspaces, see what changed there, and undo it | Choose who saves versions, and where they are sent |
| Read, change, rename, delete and restore files there, save and send versions, and run tests | Start plans, tests or work that was cut off where Atlas may work freely or a safeguard is lifted |
| Choose, load and download models, and see how hot the PC is | Add a model of your own or an online one |
| Resume work that was cut off, answer plans, and send emails Atlas wrote | |
| Read your conversations, pictures and records, and update Atlas | |
| Send photos and files into a workspace, and save files from it on the phone | |
| Use Home: talk, also by voice, lists, reminders, devices, routines and what Atlas remembers | Connect your home, and choose what others may do there |

- **Set a PIN on the Safety screen.** Then a yes on the phone and undoing need the PIN too. Without one, anyone who
  holds your unlocked phone can have work done on your PC in your name, commands included. They can also read and delete files in
  your workspaces, and switch devices that Atlas may use.
- **Some things need a PIN to be set first:** sending an email from the Control page, switching the internet on for Atlas, and
  opening a lock, a garage door or a gate or turning off an alarm.
  Opening a file that usually holds passwords asks for the PIN where there is one.
- **Yes, for this session** covers one kind of thing in one workspace, until Atlas closes or for at most 12 hours. The question says
  exactly what. It counts on the PC and on your phones. After Atlas has read a web page or a GitHub issue, it asks about each
  command again for the rest of that answer.
- In a folder where Atlas may work freely, it still asks about what you ask in the chat on the phone.
- Atlas waits about five minutes for an answer, then takes it as No. The phone shows a question while the page is open. In the
  Android app you can also switch on **Notifications** in the menu, see [the app](../mobile/README.md#notifications-on-android).
- **Lost the phone?** Under **Your own phone** on the PC, press **Take off**. It is out at once. Then look at the Tools screen for
  anything that was allowed always.
- On your home Wi-Fi the line is encrypted with a certificate the PC made itself. The app checks with the code that the certificate
  is really the one of your PC, so it shows no warning. A browser cannot check that, so it warns the first time.
- Home networks hand out a new address now and then. The door then closes, and Atlas asks you to choose again. Your phone needs a new
  code after that. A fixed address for the PC, set in the router, prevents it.

## At home, or through your own VPN

If you and the others already share a VPN (WireGuard, ZeroTier, a company VPN) or are all on
the same home network, choose **Only at home, or through your own VPN** and pick the address the others can
reach. Atlas lists only the private addresses this PC really has.

Things to know:

- A VPN encrypts the connection for you. On a plain home network a person's browser is not encrypted until
  you turn it on: Atlas offers **Encrypt the link** as soon as you invite someone. PCs you link are always encrypted.
- With **Encrypt the link** on, the link starts with `https`. The first time, and now and then after that, the browser
  warns that it does not know this PC. That is expected. Choose **Advanced** (on an iPhone or Mac **Show Details**), then go
  on to the page. People who had joined before stay signed in. If you turn it off again, they need a new invitation.
- The Atlas phone app opens such a link without a warning: it checks the PC with the code of the invitation. An app older than this
  version of Atlas cannot open it yet.
- If the address changes (many home networks hand out a new one now and then), the door closes
  and Atlas asks you to choose again.
- **Never forward the port on your router to the internet.** If you want people to reach you
  from outside your home, use Tailscale.

## What a person can and cannot do

| They can | They cannot |
| --- | --- |
| Ask a brain their group allows, and see the answer | See or change any setting |
| | Make videos: those are for the owner only |
| Make pictures, if their group allows it | See your files, folders or workspaces |
| Download files a model writes for them, for an hour after the answer | See or change files on your PC |
| See where their request is in the queue | See anyone else's requests or pictures |
| Stop their own request | Use tools that change things on your PC |
| Sign out | Invite others |

## Pools: several PCs sharing work

Two or more people who each run Atlas, and who trust each other, can put their PCs in a pool. When
your PC is busy, a request can be answered by the same model on a friend's PC that is free, and
you can pick a brain on a friend's PC yourself. There is no server in the middle: the PCs talk
straight to each other, door to door.

A pool is **off** until you turn it on. While it is off, Atlas contacts no other PC.

### How it works

- A PC in a pool is a guest at another PC's door, just like an invited person. The other owner
  makes an invitation; your PC joins with the code and keeps the key.
- Joining gives **your** PC the right to send requests **there**. For work to flow both ways,
  each owner invites the other. With three PCs, each of the three invites the other two.
- Every PC stays in charge of itself. Its own queue decides what runs next, its owner's requests
  come first, and its owner's switch (Running, Paused, Stopped) and guest limits apply to your PC as to
  any other guest.

### Linking two PCs, the easy way

1. On one PC, press **Link another PC** (on the Dashboard, the Mesh screen, or People, then Share with other PCs). It can now be found for ten minutes.
2. On the other PC, press the same button. It finds the first one and asks it.
3. The first PC shows who is asking, and a number. Press **Accept** if both PCs show the same number.

That is all. Atlas makes the keys, links the PCs both ways and saves it. The box then says what the other PC has to offer, and
offers two things that stay off until you choose them: sending your requests to a free PC, and letting models there work on your files.
**Undo**, on the PC that asked, takes the new link away on both.

Both PCs must be on the same home network, or both on Tailscale. The door for people stays as it is: linked PCs get an address of
their own, which nobody else can use. PCs you linked before, with a code, stay linked.

If the PCs do not find each other, the usual reasons are a different network on each PC (Tailscale on one and the home network on
the other), a guest Wi-Fi that keeps devices apart, or a firewall. Atlas says which one it thinks it is. On Windows, **Let Atlas
through** adds a rule for Atlas alone, for its one port and for private networks only; Windows asks you first. On Linux, Atlas shows the command to type.

### Linking two PCs with a code, step by step

This way works for a PC that cannot be found, and with an older Atlas. The example uses Tailscale.

Say the PCs are yours and Sam's.

1. Both of you install Tailscale and share your PCs with each other, as described under
   "Recommended: Tailscale" above.
2. Both of you open the door in Atlas: **From anywhere, with the free app Tailscale**. Each Atlas shows its link, which looks
   like `http://100.64.0.2:47800/`.
3. Sam makes an invitation for your PC and sends you his link and the code. A group of its own for
   PCs is a good idea: it lets Sam choose which brains PCs may use and how many requests a day.
4. On your PC, turn "Share work with other PCs" on, then add a PC: a name you choose ("Sam's PC"), Sam's link, and
   the code. The code works once.
5. Under "Where may Atlas send your work?" on the Safety screen (Your choices), choose **this PC and your home
   network**. Tailscale addresses count as your private network. On "This PC only" sharing
   contacts nobody.
6. You do the same for Sam: make an invitation, send him your link and the code, and he adds
   your PC.

Sam's brains now show up in your list as, for example, "Llama 3 on Sam's PC". They take no room
on your graphics card.

### The mesh: Atlas chooses the model and the PC

The PCs you linked form a mesh. Each PC you are linked to keeps you up to date as things happen: which models it lends you,
how long its line is, and whether it is open. The **Mesh** screen shows it as a map with every queue, and
**Open in its own window** keeps the map beside your other work.

Leave the choice on **Automatic (Atlas chooses)** and Atlas picks for each request:

1. It works out what kind of request it is (writing code, translating, careful thinking, a quick question and so on) on
   your PC, without asking a model.
2. It compares every model on your PC and on the PCs you allow: how good the model is at that kind of task, how long the
   line is, whether the model is loaded already, how fast it really has been, and how hard that PC has worked lately.
3. It asks the chosen PC whether the place is really free. A yes keeps the place for a few seconds, so two PCs never count on the same one.
4. It says why, under the answer and on the Mesh screen.

If a PC fails, the request starts again somewhere else, and that PC is left alone for a while. A request that
waits on another PC is called back when it could be done much sooner elsewhere.

**Votes and stars.** A model starts with a mark worked out from its size and what it was made for. Thumbs up and down under
answers move that mark, separately for each kind of task, and your own stars on the Mesh screen count most. In chat rooms, use
`.good` and `.bad`. Totals of your votes are shared with your pool unless you switch that off; one other PC can move a mark only a little.

**What other PCs are told:** your switch, the length of your line, your graphics card and its free memory, the models they may use with their
speed, and for each request under way its kind, its state and the time left. They are never told the words, who asked, or the name of a model they may not use.
"Share my queue with my other PCs" turns the list of work off; the length of the line is still told, or they could not plan around it.

**What Automatic never does:** it never picks a brain on the internet by itself, never sends your tools or workspaces to another PC,
never sends anything while your switch is not Open, and never sends work to a PC you switched off for that.
Sending your requests to other PCs still has to be turned on on the "Share with other PCs" tab.

**Linking both ways at once.** If the invitation was made with "link both ways" and the person who joins ticks it too, one
code links both PCs. Both doors must be open. Otherwise, each owner invites the other as described above.

### Shared Model Split: one big model on several PCs

Everything above sends a whole request to one PC. Shared Model Split is for a model that is **too big for any one of them**:
it is cut between its layers, and each PC holds a part on its graphics card. A 16 GB card and an 8 GB card together run
models that need about 20 GB.

1. Link the PCs as above. Both need the same version of Atlas.
2. On each PC that lends its card: open **Brains, Across PCs**, and under **"Lend this graphics card"** tick the PC that may use it.
3. On the PC that has the model: open the same page, and under **"Which PCs run it?"** tick one PC or several. Beside each stands how much it has free, or why it cannot help now.
4. The same page lists what these PCs can run together. **"Show all ... and download"** opens the Models screen with only those. Download one and use it like any other. The model file is only needed on this PC.

Instead of step 2 you can ask from your own PC: see "Asking another PC to share" below.

What to expect:

- Atlas uses as few of the ticked PCs as the model needs, the one with the most room first, because every PC more makes it slower. A PC that is not ticked is never used. When all are ticked, a PC that you link later joins in as well, once its owner lends its card.
- It gives **room, not speed**. The PCs take turns on every word, and each turn crosses the network. A model that fits on one PC is never split.
- Use a network cable. The first load sends the other PC its part of the model: about a minute and a half for 10 GB on an
  ordinary (gigabit) home network, much longer on Wi-Fi. Large parts are kept there, up to 40 GB, so later loads are quicker.
- A model of experts that can share this PC's card with its own memory does that instead ("graphics card and the PC's memory"). That memory is much nearer than another PC.
- The owner of a lent card comes first. When their own work waits for the card, the loan ends at the next quiet moment. "Take it back now", Pause, Stop and a card that is too hot end it at once.
- If a PC drops out in the middle of an answer, Atlas tries once more with the PCs that are left, and otherwise says why it cannot.
- One card is lent to one PC at a time. A model that needs other PCs is not offered to PCs that are guests of yours.
- NVIDIA cards, and other cards whose memory Atlas can measure exactly, can take part. A processor, graphics built into it, and Macs cannot lend yet.

Lend your card only to a PC you trust fully: see "Shared Model Split" in [SECURITY.md](../SECURITY.md).

### Asking another PC to share

You don't have to walk over to the other PC, or explain to its owner where the switch is. On Brains, Across PCs, or on the
People screen, tab "Share with other PCs", press **"Ask to share"** beside a linked PC and choose what you ask for:

- **Its graphics card**, for models that are too big for your PC alone (Shared Model Split). After a yes, that PC is ticked for you, so step 3 above is done.
- **To take your requests**, when that PC is paused or takes no requests from others.

You can add a short note. The owner there sees a line at the top of every screen, such as "Sam's laptop asks to use this graphics
card", with **Decline** and **Allow**. The desktop app also shows a message of the system. Allow first says what it means. The card can
be lent for 1 hour, for 8 hours, or until the owner turns it off. You see the answer at the top of your own Atlas.

- Nothing is shared before the owner there says yes, and they can take it back at any moment.
- A request waits for a day. You can take it back in the same box.
- After a No, the same thing can't be asked again for an hour, and after three for a day. New requests for the same thing are taken three times an hour.
- If that PC is paused or takes no requests from others, a yes opens it for everyone its owner lets in, not only for you. Atlas says so before the yes.
- Both PCs must be linked already and need the version of Atlas that has this button.

### What is shared

- **Brains you pick.** Choose a brain "on Sam's PC" and your request is answered there. You see
  the words as they are written. Stop stops it there too.
- **The shared queue**, if you switch on "send my own requests to a free PC". A request for one of
  your own brains that would have to wait behind other work goes instead to a linked PC that
  has **the same model** and less waiting. If that PC refuses or fails before any of the answer
  has arrived, the request goes back in line on your PC. Atlas notes on each request where it ran.
- **Requests from people you invited** are passed on in the same way only if you also switch on
  "requests from people I invited may be passed on".

### Coding on your PC with a model on another PC

Your friend has the big graphics card, and the project is on your laptop. Both run Atlas:

1. Link the PCs as above. On the People screen, tab "Share with other PCs", at your friend's PC, turn on **"May models on this PC work on
   your files?"**: for a while, or always.
2. On the Workspace screen, open your folder and pick the brain on your friend's PC.
3. Ask for what you want. The model thinks on your friend's PC. Your own Atlas reads and writes the files and runs the
   commands on yours, and asks you before each change.

The parts of the project the model needs are sent to your friend's PC. Your friend's PC never reaches into yours, and you
get no access to your friend's files either. [SECURITY.md](../SECURITY.md) has the exact rules.

Both PCs need this version of Atlas. Someone without Atlas can use the invite page instead and gets files as downloads.

### What you should know

- **The owner of the PC that runs a request could see it.** Atlas itself keeps counts and not
  words, but that PC is not yours. Pool only with people you would trust with what you ask.
- One hop only. A request that reached your PC from another PC is never passed on to a third.
- Your own requests that use tools or a workspace go only to a PC whose models you let work on
  your files (see below), and stay where they are once a tool has been used. A request from a
  person you invited may be passed on (if you allow that) only before it has used a tool.
- Brains that reach the internet are never pooled. Only brains that run on the other PC itself
  are offered.
- "The same model" means the same model file or model name on both PCs.
- While your own switch is not at Running, nothing is sent away: your requests wait, as you asked.
- If the other PC is paused, has reached its daily limit for you, or is not answering, Atlas says
  so in plain words and sends nothing there.
- Your own switch and work on other PCs. When you press Pause, Stop, or "Finish this, then stop", a
  request the shared queue had sent to another PC is stopped there and comes back into your own
  line. It starts again on your PC from the beginning: your model never carries on from words
  another PC wrote. A request on a brain you picked yourself on another PC is left to finish, and
  it never keeps your PC from stopping. Closing Atlas stops it there; it is asked again from the
  start next time.
- **The other PC reports its own load and its own models.** The shared queue believes what it
  says, so a dishonest PC could draw your waiting requests to itself by claiming to be free and
  to have your models. For each PC you can switch off "send work there by itself"; brains you
  pick there by hand still work.
- A request on another PC has time limits, so no PC can hold it for ever: 90 seconds without
  progress before the first word, two minutes without progress after it, and 30 minutes in all
  for an answer (15 for a picture). Then it is stopped there. A request the shared queue sent
  that has no words yet comes back to your PC; otherwise it fails and says why.
- If you turn sharing off or remove a PC, requests under way there are stopped, and the other
  PC is told. If you tighten "Where may Atlas send your work?" while a request is running on
  another PC, the request ends on your side at once, but the other PC is not told (your PC may
  no longer speak to it) and may finish the work for nobody.
- A request that runs on another PC is asked with that PC's own settings. Limits on answer
  length, and picture settings other than the description and size, are not sent along.
- At most 20 PCs can be added. A link must be a numeric private address, as Atlas shows it;
  names and public internet addresses are refused.
- What two PCs in a pool say to each other is always encrypted by Atlas itself, on any network.
  The invitation must be one made "for a PC".
- Removing a PC throws its key away on your side and tells the other PC, which then stops
  accepting that key. Your PC still shows in the other owner's list of people until they remove it.

### Known limits

- Requests answered on another PC that runs an older Atlas are counted, but their size is recorded as zero.
- The mesh works best when every PC has this version. An older Atlas is asked every 15 seconds instead, and is not asked before work is sent.
- The kind of a request is worked out from words and patterns, mostly English ones. A request it does not recognise counts as an everyday question.
- Instructions you give a brain as a "system" message are sent to another PC as an ordinary
  turn of the conversation, because the door takes only questions and answers.

### Planned, not built yet

Public pools (sharing with people you do not know) and a hosted meeting place that helps PCs
find and reach each other are planned. Neither exists today: a pool is private, and every link
is made by two owners who both say yes.

## Chat rooms instead of the page

People can also reach Atlas through a chat room once you connect a chat account. See
[MATRIX.md](MATRIX.md). The same groups, limits and queue apply either way.
