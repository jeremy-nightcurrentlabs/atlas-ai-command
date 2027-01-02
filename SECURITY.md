# Security

## Reporting a problem

Please do not open a public issue for a security problem. Use GitHub's private
"Report a vulnerability" button on this repository (Security tab). Say what you did, what
happened, and what you expected. You will get an answer as soon as a maintainer can look.

## What Atlas is built to protect, in plain words

Atlas runs on your own computer and is meant for a home: you, your family, and later friends
you choose to share with. This is what it does and does not defend against today.

| Who or what | Protected? | How |
|---|---|---|
| Someone on your home network or the internet | Yes | Atlas listens on this computer only (127.0.0.1). Nothing outside it can connect, until you open the door for people, link a PC, or press "Link another PC" (see "Sharing with other people" and "Pools"). |
| A web page open in your browser | Yes | Every request needs a sign-in; requests that come from any other site or port are refused; the page cannot read anything. |
| A model server you added that misbehaves | Mostly | Its replies are shown as plain text, never run. It cannot redirect your request elsewhere. |
| A download that was tampered with | Yes, at install | Each engine download must match a fingerprint written in the source code, or it is refused. |
| Your questions and answers being kept | Your choice | Your own conversations in Try it, Home and the Workspace are kept until you delete them, in `spaces/conversations` in the data folder, for your account only and not encrypted. Settings, Clean up turns this off and deletes one or all of them. What is kept is described under "Your conversations". What people you invited ask, and what is said in chat apps, is not kept this way. The records of activity hold counts (who, when, how much), never the words. A request is saved only until it has been answered, then wiped. A plan that waits for your yes in the Workspace is saved only until that work has ended. Work in the Workspace that was cut off when Atlas closed is saved until you resume, restore or leave it, with no time limit. The Proof screen keeps its work too: what you asked for, the plan, the exam, the best few results with their pictures, and the card in `proofs` in the data folder, for your account only and not encrypted, until you delete that proof. `proof-key.pem` beside it signs the cards: whoever can read that file can sign cards as this Atlas. Kept as well is what Atlas learned, described under Models from the internet, and your folders. |
| Work leaving your computer without you knowing | Yes | "Where may Atlas send your work?" starts at "This PC only" and is checked every time a brain is used. |
| Another person using your Windows account at the keyboard | Partly | An optional PIN stops casual or accidental changes. It is not a strong lock. |
| Another program running as you | **No** | Anything running under your own account can read Atlas's files. This is true of almost every desktop program. |
| Another account on the same computer | Depends where Atlas is installed | Atlas's data folder is locked to your account. The program folder must also be one that other accounts cannot write to; the Safety screen checks this and tells you. |

## Your conversations

- Atlas keeps the words of your own conversations in Try it, Home and Ask Atlas, the names of files you attached, and which files an answer changed. It is on until you turn it
  off in Settings, under Clean up.
- Never kept: what stands in a file you attached or had open, pictures you attached, and what Atlas recognizes as a key, a password, a card or account number, an email
  address or a phone number. Those are blacked out. Atlas goes by the shape, so a name, a street or an odd password is not recognized.
- An answer may repeat what stood in a file, a web page or an email, and then those words are kept with the answer.
- When words of strangers were read in a conversation on the Home screen, that is kept with it, so Atlas asks as often after a restart as before.
- Atlas keeps up to 2,000 conversations, or 500 MB. Only beyond that the oldest are deleted.
- A deleted conversation can be brought back for ten minutes, from memory only. With a PIN set, renaming, deleting and the choice itself ask for it.
- Whoever can read your files can read them, as with almost every desktop program.

## New versions of Atlas

- Atlas asks GitHub (`api.github.com`) which versions there are when you press "Look for a new version", and once a day, starting a minute
  after Atlas starts, only if you said yes to that. Nothing about you, your work or your version is sent. GitHub sees your internet address.
- Nothing is downloaded or installed without a press. The download must have the size and the fingerprint (SHA-256) GitHub lists for that
  release, or it is deleted. This shows that the file is whole and is the one on the releases page. **The files are not signed**, so it does
  not protect you if someone got into the project's GitHub account.
- On Ubuntu, Debian and Mint the package is installed by a small script that belongs to the system (`tools/installer/install-update`), after your
  system's own password window, every time. The script copies the file to a folder only the system can change, checks that copy, takes
  only a newer version of Atlas, and installs that copy. A bad program running in your own account could still show you such a window
  for a file of its own: give your password only right after you pressed Install in Atlas.

## Models from the internet, and your folders

- Atlas goes to the internet for models only when you press Refresh or Download, only to Hugging Face, and only
  lists well-known publishers. Every downloaded file is checked against the fingerprint Hugging Face publishes
  for it; a file that does not match is deleted. You can turn this off on the Safety screen.
- Atlas sees no folder on your computer until you add it as a workspace. Each one is "look only" until you
  allow changes. Whole drives, system folders, your whole user folder, key folders and Atlas's own data are
  refused. Links that lead out of a workspace are not followed.
- Before Atlas changes or deletes a file, it keeps a copy in its own data folder, so it can be put back.
- Atlas can learn from code that was proven to work. This is off until you turn it on under "What Atlas learned" in the Workspace. Then it keeps
  your request, what had failed, the attempt that failed and the changed lines in `solutions.json` in the data folder, readable only by your
  account and not encrypted, at most 400 of them. Passwords, keys, mail addresses, phone, card and bank account numbers, internet addresses of
  computers and names of user folders are blacked out first, as far as Atlas recognizes them. It does not recognize names, street addresses or
  business secrets, so each one waits until you have looked at it (you can turn that off). You can name projects that nothing is saved from,
  and delete one, those of a project, or all. Only your own work is kept, not that of people you invited. They are told only to models on this
  PC, never to one on the internet or on another PC, and no model is trained with them.
- An adapter (an add-on for a model) is taken in only when the file is a whole LoRA adapter and nothing else. It is read as numbers and text; nothing in it
  is run by Atlas. Atlas makes and tests none itself, and turns one on only when you say so. If the file or the model changes, the adapter is off from the next start of Atlas.
- Pictures in a workspace are shown fenced in: a script in them does not run. A web page does run, in the live preview on the
  Workspace screen, closed off from everything else: it has no part in your session and cannot reach the screens, Atlas itself or
  other programs on this PC, and loads nothing from the internet. It gets only the kinds of files web pages use, from its own workspace,
  through a random address that only reads and ends with the preview; never hidden files, git's own files or files that usually hold passwords.
  In the Atlas window nothing gets out of it. If you open the screens in an ordinary browser instead, a page written on purpose to do so
  could still send something out, over a direct link as video calls use it (WebRTC) or in the name of a site it tries to open.
- A previewed page can tell the Workspace screen two things, and nothing else: the faults it ran into (a script that stopped, a file
  that did not load), and the one thing you clicked after you pressed "Click something to ask about it". This is the only place where a screen of Atlas
  listens to messages. It takes them only from the window of the preview frame that is on screen, only in one exact shape, with
  every text cut short and shown as text, and only a limited number from one page. A message cannot send a request, press a
  button or change a setting: it adds a line at the preview, and a chip at the Ask Atlas box only right after you pressed
  "Click something to ask about it". You see the chip, you can take it off, and you press Send. What a page reported goes to a brain marked as
  reported by the page, not as your words, and without the preview's address. A page may lie in it: the worst it can do is
  describe a thing or a fault that is not there, in a file a brain can read anyway. In the other direction the screen tells the
  page only "start pointing" and "stop pointing". The frame is as closed as before, and the rules sent with a page are the same;
  the one change in a page is that its ordinary scripts are asked for from its own address in the open way (`crossorigin`),
  so that a fault in them can be named with its file and line.
- Version history uses the git program on your computer, with git's own sign-in for sending and getting versions.
- For repositories, issues and pull requests Atlas needs a sign-in of its own, and only when you choose one: the sign-in git
  already saved on this PC (Atlas asks git for it and holds it in memory only), or an access key you make on GitHub (kept in
  one private file in the data folder). It is sent to `api.github.com` and nowhere else, and never shown, logged or given to a brain.
- A brain may read the issues and pull requests of the project a workspace sends to, and no other. Making, commenting and
  sending ask you first with the full text; merging asks every time. What people wrote on GitHub is given to a brain as text
  from others. Before versions are sent, Atlas names the files in them that usually hold passwords.
- All use of GitHub can be turned off on the Safety screen.

## The lock around Atlas

- The core of Atlas, the part that works with models, files and tools, is held by the
  [permission model of Node.js](https://nodejs.org/api/permissions.html). It can open its own program and data folders, `Pictures/Atlas`, the
  places of the system where programs stand, the models of an Ollama, and the note that starts Atlas when you sign in. Your other files are refused.
- Each folder you add has a helper program of its own, which Node lets open that folder and nothing else. For a "look only" folder it
  has no right to write. It cannot start programs. When you remove the folder, the helper is ended.
- Node follows links out of a folder. So the helper looks where a path really leads before it opens it, and refuses what lies outside. Another
  program that changes a link in that very moment could still get around this.
- The same is looked at in Atlas's own folders, where a command could leave a link that leads out.
- To let you choose a folder, a third kind of helper sees the names of files and folders everywhere. It can open no file, and ends a minute after you chose.
- A model file you keep somewhere else can be read, and nothing beside it.
- **What it does not hold:** this lock is a seat belt against mistakes in Atlas, and against a model that talks Atlas into a wrong path. Node's own
  documentation says that it does not hold malicious code. Commands, git, connectors, the browser and the programs that run the models
  are programs of their own and are not held by it (see "Careful commands"). The small program that opens the window has your normal rights. The internet is not limited by it.
- `ATLAS_NO_LOCK=1` starts Atlas without the lock, to find out whether a fault comes from it.

## Email

- Atlas reaches a mailbox only after you add it under Tools, Email. It signs in to that mailbox's own servers, over an encrypted line, and
  only when the server proves its name. The password you make for Atlas is kept in a private file in the data folder, is tried before
  it is kept, and is never shown, logged or given to a brain. A program running under your own account could still read that file.
- **Sending has three locks.** You turn sending on for a mailbox (it starts as "Read only"). Every address must be on your list of trusted addresses,
  letter for letter; a whole domain cannot be. And you see each email in full and say yes; if it changes after that, it is not sent.
  No brain can change the list or the switch, and lifting a safeguard on the Safety screen does not lift any of the three.
- Emails are written by strangers, and one may try to give orders to a brain. Parts of an email that a person would not see are left out, the rest is
  handed over marked as other people's words, and a forged sender or a link that lies about where it goes is named. A brain can still be
  fooled. So for the rest of an answer in which it read email, everything that goes out or runs is asked about, also what you allowed otherwise,
  except where you lifted the safeguard for asking or trusted that exact command.
- Reading leaves no trace in the mailbox. Atlas stores no emails; drafts are kept until they are sent or deleted. What an answer says about an email is kept with your conversation.
- Only you have these tools, and only on this PC's own screens: not people you invited, chat rooms, or models on other PCs under the stricter rules.
  **A brain that runs on the internet sees every email it reads.**
- Files that usually hold passwords (such as `.env` and key files) are never handed to a brain.

## Your browser

- Atlas can use a real browser on this PC only after you turn it on under Tools or Home, "Your browser". It is a separate window with a profile of its own in the data folder: Atlas cannot see your own tabs,
  passwords or sign-ins. What you sign in to in that window, Atlas can use as you. "Delete its sign-ins" removes all of it.
- The browser is controlled over a private line between the two programs. No port is opened, and the browser's own protections stay on.
- Atlas asks before it reads or uses a new site, once in each answer, by the site's exact name. Sites you put on the list, or "every website", are not asked about.
- Before a step that sends, buys, posts, deletes or agrees to something, Atlas asks each time and shows what stands in the form. It goes by the names of buttons and the kind of form. **A site that
  names its buttons falsely can get around that**, so allow only sites you trust. You can also have Atlas ask before every step, or never.
- Atlas types nothing into fields for passwords, codes and card numbers, and does not read them. It answers No when a page asks "are you sure?" in a box. Downloads and choosing files are off.
- Addresses of this PC and of the home network are not opened, and nothing is read or used there if a website leads to one.
- A website may try to give orders to a brain. Its words are marked as a stranger's, hidden text is left out, and for the rest of the answer whatever else goes out or runs is asked about. **A brain can still be
  fooled**, for example into carrying words from one site you allowed to another. After an answer has read email, new sites and everything typed are asked about too.
- Scheduled requests that you set in Home or on the dashboard may look at websites only when you turn that on, and only at sites on your list: "every website" and "never ask" do not count for them.
  Such a request opens the first page of a site or an address that you wrote in the request, never one a model made up, because an address can carry words away or do something. It can scroll and go back, and
  clicks and types nothing. When a site leads to one that is not on the list, Atlas stops and reads nothing of it. After it has read a page, whatever sends, changes or runs something is asked about, also what you
  allowed before, and without an answer it is not done. It keeps out when you or another answer use the browser. **It opens the site with your sign-ins there**, so opening counts as a visit by you.
- Only you have these tools, and only on this PC's own screens: not people you invited, chat rooms, your phone, or models on other PCs. **A brain that runs on the internet sees every page it reads.**
- What Atlas did in the browser is listed on the Tools screen while Atlas runs, and is not kept.

## Connectors to other services

- A list of trusted connectors ships with Atlas. None is used until you add it, and adding shows what will leave your computer.
- A key you give for a service is kept in one private file in the data folder. It is never shown again and never sent to the screens.
- A service that wants your account (Notion, Linear, Jira and Confluence, Asana, Sentry) opens its own sign-in page in your normal browser. You type your password there; Atlas never sees it. What Atlas gets is a pass for that one service, which you can end at any time.
  - The browser comes back to an address on this PC (127.0.0.1) that is open only while you sign in, ten minutes at most, and accepts only the answer to the sign-in you started.
  - The pass is kept in a private file in the data folder, not encrypted: whoever can read your files can use it. It is sent only to the service it was made for, and never to a model, a screen, the record of changes or another PC.
  - Before anything is opened, Atlas checks that the sign-in belongs to that service, uses https and has the protections of OAuth 2.1 (PKCE). If not, it refuses.
  - "Sign out" and "Remove" delete the pass here and ask the service to end it too. If the service does not answer, Atlas says so, and you can remove Atlas in your account settings there.
- A connector that is a program on your computer is started at a fixed version, with only the folders you chose and without your other settings and keys. It is still someone else's program: add only what you need.
- What a connector sends back is treated as text to read, never as instructions to Atlas.
- You can ask to approve each use, switch a connector off, or turn all connectors off on the Safety screen.

## Other programs on this PC that use your models

- On the Connectors screen you can let another program on this PC, such as your mail program, use your models for its AI help. Until you do, nothing listens for it, and it stops when you remove the last program.
- It has an address of its own, 127.0.0.1 port 47801, which only this PC can reach. Nothing else of Atlas is there: no screens, settings, files, conversations or tools of yours.
- Every program has its own key. It is shown once, and Atlas keeps only its fingerprint. Removing the program ends its key and whatever it was asking at that moment.
- Only text models that run on this PC are offered. What a program sends never goes to another PC in your pool or to a service on the internet.
- A program may offer its own tools to the model, such as searching your mail. Atlas passes on what the model asks for, and the program decides. Atlas uses none of its own tools for it.
- A web page that got hold of a key could use the address too, so give a key only to the program it was made for.

## Searches on the Home screen

- Looking for things uses Brave Search, looking for cars uses MarketCheck. Each works only with a key of your own, and only while
  "Where may Atlas send your work?" allows the internet. That setting is checked again before each search.
- What leaves this PC: the words of the search with its price, and for cars also the make, the years, the miles and the ZIP code. Then Atlas opens the pages of up
  to eight shops the search found, so those shops see the internet address of your home, as with any browser. No names, no conversation, no cookies.
- The keys lie in `home-keys.json` in the data folder, not encrypted, readable only by your account. They are never shown again, never written to a log, and
  each goes only to its own service. MarketCheck takes its key as part of the address, so an error from there is never repeated word for word.
- A shop's page is read only over https and only from an address on the internet: a name or a redirect that leads into your own network is refused at the
  moment of connecting. At most 3 MB is read, no program in the page runs, and only the product's name and price are taken out of it.
- Atlas stops at a number of searches a month that you can change (900 and 450 to begin with), so a search that repeats cannot run up a bill unnoticed.
  Other people can start 20 a day each.
- A model may start a search only as a tool, and that asks you first until you decide otherwise. What it found is given to it as text, not as instructions.
- Searches Atlas keeps looking for, what it found for them and the points of games are kept on this PC. The conversation on the Home screen is kept
  as described under "Your conversations".
- The links to eBay, Facebook and Google send nothing until you press them. They open in your own browser.

- With keys for eBay (an App ID and a Cert ID), the words, the price limits and the ZIP code also go to api.ebay.com. The pass eBay gives in return is kept in memory only. What sellers write never reaches a model.
- With a key for Firecrawl, a page of a shop that does not answer Atlas, or that shows no price, is opened by Firecrawl. It gets the address of that page and nothing else, at most three pages for each search. When Brave Search has no key or does not answer, the words of a web search go to Firecrawl too. Atlas stops at 800 credits a month, which you can change. Atlas asks for plain reading only, not for a disguise, and never sends it pages of Facebook and other social networks, Craigslist or eBay.
- **Facebook, only with a key for ScrapeCreators:** the words of the search, the price limits and a position rounded to about half a mile go to api.scrapecreators.com, and to find that position, your ZIP code or the town. It reads public pages of Facebook, which the rules of Facebook do not allow programs to do. So it is off until the owner adds a key.
  Atlas never opens Facebook and never signs in there. Who sells is not kept, and what is written in a listing never reaches a model. Atlas stops at 150 credits a day, which you can change, and searches that run by themselves stop earlier.
- For a car that is new to a search, its VIN, or its make, model and year, goes to vpic.nhtsa.dot.gov and api.nhtsa.gov, the road safety office of the United States, at most 300 times a day.
- The ZIP code and town a person saves are kept on this PC only, and go when the person is removed.

## Atlas checks itself

- Once a night Atlas compares its own program files, the settings that decide who gets in and what goes out, the people and the files with keys with how they were when the owner last said "that was me".
- Of settings and keys it keeps only a keyed digest, never what is in them. It also asks the database, the disk, the model programs and the other Safety checks. Nothing leaves this PC.
- Only the owner sees the result: on the Safety screen, or in an encrypted room with nobody else, which is looked at again before the morning message is sent. Accepting a change or turning the check off needs the PIN, where one is set.
- **What it does not do:** it does not look after Windows or other programs, and it changes nothing. A program that runs as you, and can change Atlas's files and database, could also change this record. An update is trusted by its version number, so changed files that also claim a new version are not reported.

## Calendar, packages, weather and reminders for others

- The private address of a calendar works like a password. It is kept in `home-calendars.json`, readable only by your account, is taken only as https, and is never shown again or written to a log. Atlas can only read the calendar.
- `.calendar` and `.packages` answer only the owner, on this PC's own screens or in an encrypted room with nobody else, and that is looked at again just before the answer is sent. No model reads the emails.
  Your calendar reaches a model in two cases only: when you put `.calendar` in a routine with other steps, where the model you use there gets it, and when you turn on "Keep an eye on". That one also gets your parcels, and the senders and subjects of unread email. `.packages` opens the mailbox to read only, and never repeats a link from a mail.
- `.weather` sends the name of the place to Open-Meteo, and for places in the United States its position to the National Weather Service.
- A reminder for somebody else is limited in number, is told only in the room where it was made, and that person can remove it. In a shared room your list shows only the reminders set there. A reminder for the room may call everyone, at most 10 a day for each person.

## Research, events and chat rooms

- `.research` and `.events` send search words to Brave Search with your key, and Atlas opens the pages that are found, with the same limits as for shops above. For research a model plans the search words from
  the question, so do not put anything private in a question to research.
- What a page says is given to a model as text, without any tools. A fact is used only when the words it stands on are on that page. That shows the page says it, not that it is true.
- Watching one page opens only the address you gave, over https and only on the internet, a few times a day.
- Nothing said in a chat room is kept, unless the owner sends `.recap on` there. Then up to 300 messages of that room are kept for at most seven days in the database on this PC, not encrypted, also in a room that is.
  Tell the people in it. `.recap off` wipes them, and so does removing a person for that person's messages.
- `.chatter` is off until the owner turns it on in a room. Nothing of what is said in the room goes into it.
- A command set with `.schedule` runs with the rights of the person who set it. In a room that is not encrypted, the owner can schedule commands only, not questions to a brain.
- With a Brave key, a brain may look things up while it answers in chat. Only search words go to Brave, and only https pages that the search found, or that the person wrote, are opened. In a room without encryption that is its only tool for the owner. After it has read words of strangers, setting or cancelling a reminder is asked about first. For the owner that holds for the rest of that conversation too, until `.new`.
- The answer to a question the owner set for later in a private room is not said there when somebody else came in while it was made. It is on the Atlas screens.
- News and pages reach a model only as quoted text. Ideas for paper trading never trade.
- `.room` is refused in a room without encryption. Files made with `.file` are built in memory and encrypted where the room is.

## Paper trading

- Paper trading is pretend money in a list on this PC. There is no code in Atlas that could send an order to a broker or an exchange, and a model can look at an account but not trade in it.
- The prices come from the market data of Alpaca, with a free key of your own, and only while "Where may Atlas send your work?" allows the internet.
  That setting is checked again before each request. What leaves this PC: the short names of the stocks. No names, no amounts, nothing about who asks.
- The key has two parts. Both lie in `paper-keys.json` in the data folder, not encrypted, readable only by your account. They are never shown again, never written to a log,
  and go only to Alpaca. A key for paper trading is enough. Do not use one of an account with real money.
- Prices are asked for when somebody looks or trades, once a minute while the Paper trading tab is open, and once after the market closes on a weekday. Everyone together can ask 100 times a minute.
  The line of past prices asks the same service, with the same key, for the last three months of one stock: the one in the form, or else the first one held or watched.

## Lists and reminders

- What stands on a list is kept in the database on this PC until it is taken off. Undo works for ten minutes and is in memory only. Each person has their own lists, and where others read along only what was put there from that room is told or changed.
- The last 50 reminders that were told are kept as well, until the reminder is deleted. What a brain answered to a scheduled request is not.
- Trades, polls and bets are on this PC only. Everyone who can write in a room with Atlas can see who is ahead. A poll is wiped when it ends, and what a person had is wiped when you remove them.
- Buying, selling, voting and betting do not ask for your PIN, as nothing in them is worth anything. Saving a key and starting an account over do.
- A stock that is split (two new shares for one old) is not adjusted, so a holding can look as if it lost half its worth.

## What the home assistant remembers, does by itself, and may use

- **Memory.** What you ask Atlas to remember stands in the data folder until you delete it. A brain that answers you is given what fits your question, so a brain on the internet or on another PC is sent it as well.
  A brain can only keep something after you have read the exact words and said yes. Atlas refuses what looks like a password, a PIN, a key or a card number, but an oddly written one can slip through.
  Other people's memories are not shown to you, and yours not to them. Only what you marked for the household is used for everyone.
- **By itself.** The summary of the day is put together without a model. For the list of things to keep an eye on, a model gets your list and short facts, such as the subjects of unread mail. It has no tools, and what it says is only shown.
  By itself Atlas uses only a model on this PC for this.
- **Routines** run with the rights of whoever starts them. Commands inside a routine may only look things up. A routine that comes from a file is off until you have read it and turned it on.
- **Your smart home.** The key for it goes only to the address you gave, and no redirect is followed. Locks, alarms, garage doors and gates are hidden at first. When you allow them they ask every time, and only on this PC's screens.
  Scenes and groups that contain one count as one, where the other program says what is in them. **Atlas can only go by what that program tells it.**
- **Files and photos** you hand over are kept in memory only. What stands in them counts as the words of a stranger: for the rest of that conversation, whatever goes out, runs or lasts is asked about.
- **Voice.** Only Atlas's own page may use the microphone, and your browser asks you first. Sound stays in memory, 60 seconds at most, and goes to a model on this PC. Spoken words never give one of the commands that begin with a dot, and are never a yes, not to a question and not to a plan in the Workspace. What Atlas understands in plain words, such as "remind me at five", works when it is spoken too, and asks for your PIN where the typed words do. Atlas's own speech to text is downloaded once, only when you press the button, and only the exact file named in `src/core/speech/speech.ts` is used. It runs in a program of its own that opens no door and is told nothing else about Atlas.
  On your own phone the same holds: the phone only records and plays, and the recording goes to your PC over the same line as everything else there. Only its page may ask for the microphone, which needs https, and never that of a guest, and the Android app records by itself after a touch and a yes for that PC. In the chat you read the words before you send them. On Home they are sent at once.
- **Live conversation.** The microphone stays open until you end it, leave the screen, or say nothing for ten minutes, and the screen shows that all the while. When another program covers Atlas, it ends after a minute out of sight. What it hears is sent when somebody pauses, without your looking at it first, so it also takes what others in the room say. Set a PIN if that worries you: then reminders, routines and whatever else changes something ask for it.
  In the Workspace a request that was spoken never deletes anything without a question, because a word may be misheard. A web address that was not clear is shown before it is used. The names of sites you said stay in this browser and help with the next one.
  Only the words go to the model you chose there, and the screen names that model when it is on the internet or on another PC. While Atlas asks you something, the microphone lets nothing in. The voices are a second download of the same kind (`src/core/speech/talker.ts`).

## Telegram and Discord

- Both are off until you save the token of a bot you made and turn them on. Atlas asks them for news. Nothing on your PC is opened to the outside.
- **They are not encrypted from end to end.** The company behind each one can read what is said there, and could write in anybody's name. So everything there counts
  as a room that is not encrypted: no calendar, mail, memories of yours or summary of the day, no tools of yours, no `.yes`, no room settings, and only the reminders that were set in that chat.
  Forged messages could still do what any linked person may do there: ask a brain, set reminders, search, and send `.pause` or `.resume` as you.
- People are known by the number the service gives them, never by a name. A code links them: it works once, for ten minutes, in a private chat, and ends after ten wrong tries.
  Atlas keeps only its fingerprint, in memory.
- The token is in `chat-keys.json` in the data folder, which only you can read. It goes to `api.telegram.org`, or to `discord.com` and Discord's own line at `discord.gg`, and no redirect is followed.
  It is never shown again and is not logged. `chat-apps.json` holds the numbers and names of the chats, and no words that were said.
- Pictures and files that people send there are not fetched. Words that were passed on from somebody else do not count as a request.
- Answers never call a whole room, and links are sent without a preview where the service allows that. Nothing is passed on from one service to another.

## Your own ChatGPT or Grok plan as a brain

You can sign in with ChatGPT or Grok (Brains, "Your ChatGPT plan" and "Your Grok plan") and use your own subscription.

- What you ask such a brain, and what it reads for that, goes to OpenAI or xAI. So it is added only after a clear yes, and works only
  while "Where may Atlas send your work?" allows the internet. That setting is checked again each time.
- You type your password on the page of OpenAI or xAI, in your own browser. Atlas never sees it.
- ChatGPT uses the sign-in OpenAI offers to open-source programs. The passes it gives are kept in `chatgpt-signin.json` in Atlas's data folder, which
  only your account can read. They are not encrypted there. They are sent to OpenAI alone, never shown on a screen and never written to the log. Signing out
  deletes them and asks OpenAI to end them.
- xAI offers no sign-in of that kind to other programs. It does let them use a subscription through its own program, Grok Build. You install that
  yourself, it does the signing in, and it keeps the sign-in in a folder of its own inside Atlas's data folder. Atlas does not read it. A sign-in you
  already have in Grok Build is not touched.
- Neither brain gets tools other than those of Atlas, so the same questions, limits, kept copies and records apply as for any other brain. Grok Build
  gets them through an address on this PC (127.0.0.1) with a key made for one conversation. It starts in an empty folder, without your keys and without
  the settings of your other programs, and Atlas ends it if it brings a tool of its own. What it writes down about a conversation is removed afterwards.
- They are for you alone. People you invited and other PCs cannot use them, they cannot be shared, and Atlas never chooses them by itself.
- Limits to know about: Grok Build has the rights of your account, as when you start it yourself, so this rests on Grok Build keeping to its
  settings. What OpenAI and xAI do with what they receive follows from your agreement with them.

## Models on the internet with a key of your own

You can add models of Anthropic, OpenAI, Google, xAI and OpenRouter (Brains, "A model on the internet") with a key you make at that company.

- What you ask such a brain, the pictures you add and the parts of your files it reads go to that company. So it is added only after a clear yes, and works
  only while "Where may Atlas send your work?" allows the internet. That is checked again before every request. Until then nothing is sent, not even the key.
- OpenRouter passes your work on to the company that runs the model you chose. Free models there often keep what they are sent.
- Saving a key, removing one and adding a brain ask for your PIN if you set one. The keys are kept in `online-keys.json` in Atlas's data folder, which only
  your account can read. They are not encrypted there: a program that runs as you could read them. No screen, log, error message or list of changes shows a key.
- A key goes only to the address of its own company. These addresses are fixed in Atlas, and a redirect to another address is refused.
- These brains are for you alone. People you invited and other PCs cannot use them, they cannot be shared, and Atlas never chooses them by itself.
- They get the tools of Atlas and no others, with the same questions, limits, kept copies and records as any other brain.
- Limits to know about: the company bills you for every answer, and Atlas sets no limit on what you spend. Set one at the company. Removing a key from
  Atlas does not end it: delete it at the company if somebody may have seen it. What a company keeps follows from your agreement with it. Atlas asks
  OpenAI and xAI not to store the answers, but they may still keep a copy for a while to look for misuse.

## Lifting a safeguard

Atlas starts careful. When a safeguard is in your way, you can lift it, after Atlas says what could go wrong: for 15
minutes, one hour, eight hours, or until you put it back. These can be lifted: asking before files are changed or the
internet is used, asking before a command is run, reduced rights for commands, keeping workspaces apart (Windows),
keeping password files from models, refusing whole drives and system folders, the limit on how long a model works by
itself, the stricter rules for models on other PCs, and refusing harmful requests from other people (next part).

- Only the screens of Atlas on this PC can lift one, and they ask for your PIN if you set one. Nothing a brain says, a file
  it read, a guest, a chat room or another PC can do it.
- It counts for what you ask on the screens of this PC only: never for people you invited, for chat rooms, or for a request you planned for later.
  The one exception is refusing harmful requests: that is about what other people ask, so lifting it counts for them. The warning says so.
- While anything is lifted, every screen shows it at the top. A time limit runs out by the clock, also while Atlas is
  closed. Every lift is written in the record of changes.
- Lifting is a real risk, and the warnings mean what they say. With asking and reduced rights both lifted, a model that
  makes a mistake or is misled by a web page can do anything on this PC that you can do.
- A command runs with your rights when reduced rights are lifted, so it could then also reach Atlas's own data folder.

Four things cannot be lifted: Atlas's own data stays closed to a brain's file tools (it holds the key to these screens),
guests never use the tools or files of this PC, nobody lifts the safeguards of another person's PC, and sexual content
involving anyone under 18 is refused, from everybody.

## What this PC refuses to make

People you share this PC with cannot have it make just anything. This is on from the start. Your PC does the work, so your
PC decides: the asker's PC cannot switch it off. It holds for the page for invited people, other PCs in a pool (also when a
model here works in rounds with another PC's tools), chat rooms, and pictures a model asks for.

- **Refused for other people:** nude or sexual pictures, very bloody or cruel pictures, explicit sexual writing, help with
  weapons or hurting people, help with serious crime, and ways to harm oneself (with words about where to find help). You can
  allow each one on the Safety screen, and add up to 200 words or phrases of your own.
- **Your own requests** on this PC's screens are not checked, unless you turn that on. In a chat room they are.
- **Always refused, also for you:** sexual content involving anyone under 18. There is no switch.
- **How:** clear cases are refused at once by a list of words and phrases, before any model is started. When the words only give
  a reason to look, a text model on this PC says what kind of request it is. No clear answer means no. You can also have a model
  look at every request. No other service is asked and nothing leaves this PC for the check.
- **The asker** reads that this PC does not permit it. The request is not passed on to a third PC. When the shared queue had sent
  a request away by itself and the other PC refuses, it is done on the asker's own PC, under that PC's rules.
- **The record** holds who asked, when, and the kind that was refused, never the words. For self-harm and for your own words the
  kind is left out.

A video is checked by the same rules as a picture. Only the owner can ask for one, and it is made on this PC only.

What it cannot do: it reads requests, not finished pictures, videos or answers. A clever wording, another language or a picture model that
draws more than it was asked can get past it, and a small model can judge wrongly in both directions. A model whose refusals were taken out ("abliterated") is used as judge only when there is no other text model, also for requests made to that model itself. The word lists are
mostly English. Someone who changes the program on their own PC can remove the check there. It is a fence, not a guarantee:
share your PC only with people you trust.

## Tools a brain can use

- A brain can only use tools Atlas offers it for that request. A name it makes up, or a tool that was not offered, is refused.
- Tools that only look things up run without asking. Tools that change something, run a program, or reach outside wait for your yes. You can say "always" for one tool, switch any tool off, or turn tools off altogether.
- A question can offer up to four answers: no, yes once, yes for this session, and always. Atlas works out for each question which are possible, and says in a full sentence what each would cover.
- **Yes, for this session** covers one kind of thing (one tool; writing files, changing files and making folders count as one) in one workspace. It is the workspace the tool really works in, whatever the request is about. It means you no longer see what a command does or what a tool sends, so give it only for work you follow.
  - It counts for what you ask on this PC's screens and on your own phones. Never for chat rooms, requests planned for later, guests, other programs or models on other PCs.
  - It is kept in memory only: until Atlas closes, for at most 12 hours, or until you take it back. It also ends when the workspace is removed, made look only or gets another folder, when you turn on or change the PIN, put all safeguards back or turn tools off, and when the phone it was said on is taken off the list.
  - Once an answer has read text from outside (a web page, an issue or pull request on GitHub, a connector or one of your own tools), it no longer counts for commands in that answer, helpers included. Atlas asks about each one and says why. Commands you allowed always, and folders where Atlas may work freely, are not affected. After email it is stricter still: see below what else is asked about then.
  - Commands keep the rights that the question showed. If commands would get more rights later, Atlas asks again. It is not offered for a whole drive or a system folder.
  - It does not count for sending email or for planning a request for later, nor, once an answer has read words of strangers such as email, for anything that goes out, runs or lasts. Those are asked about each time.
  - Only your own answer to a question gives one. No model, web page or guest can. Each one given and taken back is written in the list of changes. The Tools screen shows what is allowed now.
- **After Atlas was closed in the middle of work in the Workspace**, that work waits for you. It does not go on by itself, and a command or
  change that was cut off is never done again by itself. No yes from before counts, except what you allowed always.
  - To undo an answer also after a restart, `answers` in the data folder keeps, for the newest answers, the names of the files it changed, their fingerprints and when it ended. No words and no code.
  - While an answer runs commands, `before-command` holds copies of the project's files from before them, not encrypted, and never files that usually hold passwords. They are deleted when the answer ends, or at the next start.
  - What a command does outside the project, to the version history, or inside folders such as `node_modules` cannot be restored.
    Atlas cannot tell who changed a file while a command ran, so a file you changed at that moment counts as changed by the command. A copy is kept before it is restored.
- Running commands can never be set to "always" as a whole. "Always" for a command means exactly this command in this workspace. Atlas then stops asking only for that command, letter for letter, in that one workspace, and only for your own requests. A command that differs by one character asks again. The Tools screen lists what you allowed this way and lets you take it back.
- For one folder you can choose "Atlas may work freely in this folder" (Workspace screen, "Change"). Your own models then change files,
  run commands and tests, and try sites there without asking each time. What stays:
  - Only for what you ask on this PC's screens. Your own phone, requests planned for later, chat rooms and models on other PCs ask as before.
  - Only while commands there get reduced rights (see "Careful commands"). With full rights, or where this PC cannot reduce them, each command asks.
  - Opening a website, using a service, sending to GitHub and installing Chromium still ask. Whole drives and system folders cannot have this choice.
  - The risk you take: a command can read many of your files and use the internet, and text a model read can mislead it. So it could send
    something out without you seeing it. Use it for project folders. Atlas keeps a copy of what its own file tools change, not of what a command changes.
- A brain can run a project's own tests, type check, linter or build ("Run the project's own tests and checks"). That is a command like any other: the same question with the
  whole command, the same reduced rights and time limit, the same Stop. When the command comes from a file of the project (a script in package.json, a Makefile, AGENTS.md),
  the question shows what that file says, letter for letter, and "always" for that command ends when the script changes. Atlas never installs packages for it.
- A question that got no yes is not asked a second time in the same answer.
- A tool you made that runs a program asks every time, unless you mark that tool as trusted. Only you can do that, a tool a brain suggested can never arrive trusted, and changing what the tool runs takes the trust away. Be careful with a trusted tool that has blanks a brain fills in: text a brain read somewhere (a web page, a file) could steer what it puts in them.
- A question nobody answers is treated as no after five minutes.
- What a tool returns is text for the brain to read. It is never treated as an instruction to Atlas, and it cannot approve anything.
- A brain can try out a web page it made ("Try out a web page"). The page runs in a second, closed copy of the app's browser that is
  never shown and ends after each trial: no internet and nothing else on your network or PC, no files except those of that workspace
  (never the ones that usually hold passwords), no settings or keys of Atlas. It is offered to models on this PC only. You can switch
  it off on the Tools screen. Web pages made by a model are still programs: outside this room, a page you open has the rights your browser gives it.
  A model on this PC that can see also gets up to three pictures of the page. They are held in memory for its next step only: never saved, logged or sent anywhere.
- A brain can start a project's own server and use the site ("Start a site and try it out"). The server is a command like any other. The
  closed browser reaches only the ports named for that server, and only when nothing else was using them before.
- A brain can open a website in the closed browser ("Open a website"). You are asked, with the address and every step. A yes counts for that
  site until the end of the answer; a script of the model asks every time, unless you allowed the whole tool for the session or always. The browser is signed in nowhere and keeps nothing. It refuses
  addresses of this PC and your home network. The page may load parts from other sites. What a site says is only text to the brain, but it can be meant to mislead it.
- You can install a separate Chromium for tests that start a browser of their own. It is downloaded from Google's store only after your
  yes, one exact version, and refused when its SHA-256 fingerprint is not the one in Atlas. It lies beside Atlas's data, not in it, and runs
  under the rules for commands. Such tests start it without its own sandbox, so use it for your project's pages and not for strange websites.
- People you invited are offered only the few tools marked safe for everyone, and a tool that needs approval is never run for them.
- The record of tool use keeps the tool's name, who, when and whether it worked. It does not keep what was sent or returned.
- A brain can use tools for at most twelve rounds in one answer, or forty when it works in a workspace, unless you lift that limit.
- A brain working in a workspace can start helpers: other brains that each do one part of the job. A helper has no more rights than the
  answer it works for. You are asked about the same things; a yes to every file change in an answer counts for its helpers too, and ends
  with the answer. A helper cannot start helpers, a looker and a checker get no tools that change files (a checker can ask to run a command,
  which you are asked about), and builders started together can each change only their own files. An answer has at most 12 helpers, plus
  the checks Atlas starts by itself.
- You can choose, for each workspace, which model checks the work and which one is asked for help. If that model is on the internet,
  Atlas asks you first, and says which model, which company, and that code from this project is sent there. A yes counts for one answer.
  You can also allow it always in one workspace (this needs your PIN, if you set one) or never. No lifted safeguard counts as such a yes,
  and models cannot give it. For requests planned for later, chat rooms, people you invited and answers a model on another PC had a hand
  in, no online model is used for these parts. Files that usually hold passwords are never sent with a question to the expert.
- A second opinion on finished coding work is off until you choose, for one project, which model gives it. If that model is on the
  internet, your request, the files that were changed, the files that belong to them, the README, what was checked, and the names of the
  other files of code go to its company. You see that list, and the exact text, before you press Send, and you can take out any file, also
  for good. What is sent is what you saw: if a file changed in between, nothing is sent and you see it anew. Files that usually hold
  passwords never go along. Keys and passwords that Atlas recognizes in the text are blacked out, but it cannot recognize all of them.
  Files that look like data stay on your PC unless you tick them.
- You can let Atlas send without asking, for one project. This needs your PIN, if you set one, and so does a higher limit. Atlas then
  sends at most 30 a day, and stops at your limit in dollars a month where it knows the price. The "never" for online models in a
  project, the switch on the Tools screen and a safety setting that keeps work at home all count here too. The record of changes says how
  many files went to which company. The second opinion can only name faults: it has no tools, and repairs are made on your PC as an
  ordinary answer that you can review and undo.
- Pictures for a project are made by a picture model on this PC; nothing about them is sent anywhere. Without such a model, Atlas asks
  before it downloads one, and says from where and how large it is. What each picture shows is kept in Atlas's own folder and not in
  the project, until the workspace is taken out of Atlas. The pictures are changes to files like any other: asked about, kept in
  earlier versions, and undone with the answer.
- The backup model for coding is a second opinion that counts for all projects without one of their own. It is never a model on the
  internet: Atlas refuses such a choice. So nothing is asked before it gets the work. Files that usually hold passwords stay out of what it is
  given here too. By itself it repairs only faults that point at code Atlas found in the files, and what Atlas's own checks saw to be wrong,
  once for each piece of work. Its repair is an ordinary answer with the same questions as any other, for example before a file is deleted.
- A helper goes to another PC only under the rules for work with tools there. After that, the rest of the answer is held to the stricter
  rules for models on other PCs, because what the other PC wrote helps decide it.
- What a checker says is the opinion of a model. "Found nothing wrong" is not a proof that there is nothing wrong.

## The test room of Proof

Proof opens work a model wrote, and files somebody sent you, in a closed test room. The work is taken to be hostile. What it does
is described in [docs/PROOF.md](docs/PROOF.md); this is what keeps it closed.

- **A program of its own.** The room is a second Electron program that is never shown. Atlas starts it with a folder of its own
  that is deleted afterwards, and without Atlas's keys and settings.
- **The browser's sandbox.** The work runs in the sandbox of Chromium, and has no bridge to the room or to Atlas. There is no switch to
  turn that off. The room looks at itself first: when the sandbox is not on, or its own trial page does not work, no work is opened.
- **No network.** Requests to anything but the work itself are refused in the page, by the browser session and by a proxy that does
  not exist. That holds for the internet, your home network and this PC.
- **No files, no permissions.** No reading of files, no downloads, no camera, microphone or place, no reading of the clipboard, no other windows, no message boxes.
- **Nothing stays.** Every check gets a fresh session that is only in memory.
- **An exam cannot do more than its steps.** It is a list of clicks, keys, looks and calls, never program code. A proof file from somebody else is read
  strictly, and refused when anything in it is not as Atlas writes it.
- **Work is never opened by Atlas itself.** The screen offers it as a download.

| | Windows | Linux | macOS |
|---|---|---|---|
| How Atlas sees that the sandbox is on | It asks Electron | It reads it from the system for the running page (seccomp) | It asks Electron |
| If it cannot be on | Proof does not run | Proof does not run. This is so when Atlas runs as root, or where the system does not let ordinary programs make a sandbox (user namespaces) | Proof does not run |
| Tested: no connection gets out, a file cannot be read, a page that freezes or eats memory is closed | Yes, on Windows 11 | Yes | **No, not tested** |
| Tested in a packed app | **No** | Yes, laid out as the installer does it | **No** |

Limits to know about:

- The sandbox is Chromium's. A fault in Chromium could let hostile work out, and the room itself runs with your rights: it does not
  have the reduced rights of careful commands. Keep Atlas and its Electron up to date.
- A page can use up to 700 MB and a good part of the processor for a while before it is closed, and several checks run at once.
- Copying to the clipboard from inside the room is answered without doing it, by a rule in the page itself and not by the sandbox. We closed the ways
  round it that we found. Work made to find another could replace what you copied last.
- The room protects your PC. It does not find bad intentions. Work can notice that it is being tested and behave well there. **When you
  open the finished file, it runs in your ordinary browser with the internet and all that your browser allows.** The card says that nobody looked for this.
- The signature on a card shows which key signed it, not that the sender or the sender's PC was honest. See "Checking somebody
  else's proof" in PROOF.md.
- What you ask, the plan and the work are sent to the models you choose. If one is on another PC or on the internet, they go there.

## Careful commands

A brain could be tricked by text it read (a web page, a file) into asking for a command that looks harmless but is
not. So commands a brain asks for run with reduced rights: as far as your computer allows without administrator
rights, such a command cannot change most of your files. It can change files only in its own workspace folder and
scratch folder. You still see and approve every command first,
unless you let Atlas work freely in that folder; then this fence is the one that counts.

Who runs careful:

- "Brains" (the usual setting): commands from the Run a command tool and programs started by your own tools are
  careful. Commands you type yourself in the command window run with full rights.
- "All": every command is careful, also the ones you type.
- "Off": nothing is careful.
- For one workspace you can choose full rights, on the Workspace screen. Do that only for a workspace whose
  commands you trust, or when a command needs more than its folder.
- When a careful command reports a problem, the brain is told in one sentence that it ran with reduced rights,
  so it can tell you if that was the cause.

What each kind of computer does:

| | Windows | Linux | macOS |
|---|---|---|---|
| How | The command runs at "low integrity level", started by a small helper Atlas builds once from source kept in `tools/confine/AtlasLow.cs` with the C# compiler that comes with Windows. Nothing is downloaded. | The program bubblewrap, if it is installed and your system allows it. | The sandbox program that comes with macOS. |
| Can change the workspace folder | Yes | Yes | Yes |
| Can change other folders, such as Documents or Desktop | No | No | No |
| Can change your settings in the Windows registry | No | (not used) | (not used) |
| Can read Atlas's own data, such as its sign-in key | No | No (hidden) | No |
| Can read your other files | **Yes.** On Windows this protects against changes, not against reading. | Mostly yes, except your home folder, which looks empty | Yes |
| Can use the network | Yes (builds and installs need it) | Yes, except a command for a model on another PC, which gets none | Yes, except a command for a model on another PC, which gets none (untested) |
| Can send keystrokes or messages to your other programs | No | No new terminal input | Not limited |
| Programs it leaves running after it ends | Ended | Ended | Not limited |
| Where temporary files and download caches go | The scratch folder | The scratch folder | The scratch folder |
| Tested | Yes, on Windows 11 | Yes, on Debian 13 in WSL with bubblewrap 0.12 | **No, not tested**: there is no Mac to test on |

What Atlas changes on your computer for this, and how to undo it:

- Windows marks each workspace folder the first time a careful command runs there, so that low-level programs may
  change it. A big folder can take a while; the command window says so. Windows itself passes the mark on to what is
  inside, and does not follow links out of the folder. The mark stays while the workspace is in
  Atlas, because Atlas's own version history actions there then also run with reduced rights and need it. It is
  taken off when you remove the workspace or set it to look only.
- Windows also marks Atlas's data folder so that low-level programs can neither read nor change it. No
  administrator rights are needed for either mark.
- Each workspace gets a scratch folder inside Atlas's data folder (`confine/scratch`), for temporary files and the
  caches of npm, pip, Go, NuGet and Yarn.
- Atlas never marks a whole drive, your whole user folder or a folder that holds it, system and program folders,
  the folder of programs that start with Windows, Atlas's own data, or Atlas itself. A workspace like that runs its
  commands with full rights, and the command window says why.

Limits to know about:

- On Windows a careful command is kept out of your other workspaces by a mark on each of them. Windows then gives some
  programs no secure connection (curl and web requests in PowerShell, for example). npm and git are not affected.
  Atlas says so when it happens, and you can lift "Keeping workspaces apart" for a while. With only one workspace there is
  nothing to keep apart, and nothing is held back.
- That mark is looked at again before each careful command, also on files that have permissions of their own. What it does not
  cover: a file another program gives such permissions while a command is already running, and one file that has a name in two
  workspaces (a hard link, which some package managers make): it can be changed through either.
  A file with no list of permissions at all, which is rare, stays open to every program of yours, careful commands included.

- If careful commands are not possible on your computer (for example bubblewrap is not installed), commands run
  with full rights as before, and the command window says why. If careful running was set up and then fails, the
  command is not run at all; it is never quietly run with full rights instead.
- On Windows a low-level command can still read most of your files and send what it read over the network. Your
  approval of each command is the main protection against that. When the command is for a model on another PC,
  the question says so in plain words before you answer. Atlas cannot take the network away from a command on
  Windows.
- On Linux and macOS a command for a model on another PC runs with no network at all, so what it can read it
  cannot send anywhere by itself. What it prints still goes back to that PC.
- Apart from that, on all three systems a careful command can still use the network, and can reach programs that listen on this
  PC's own network address (for example a database or a local web service). On Linux the private connections of
  your account's programs (the session bus, key agents, container programs) are hidden, and the settings that point
  at them are taken out of its environment. On Windows and macOS the settings that point at a key agent or a
  container program are taken out.
- On Windows a careful command cannot read or change the clipboard, change system settings, or sign out or shut
  down the PC. It can still empty the clipboard.
- On Windows a file that is hard-linked to a place outside the workspace takes the workspace's mark at both names,
  so a careful command could change it through either name.
- The approval you see for a brain's command starts with the rights it will get: "Run with reduced rights",
  "Run with FULL rights", or "Will NOT run".
- When Atlas runs as a service and reduced rights are not possible, a command that should have them is refused
  rather than run with the service's rights. You can choose full rights for that workspace if you accept that.
- A command is refused if its workspace folder was moved or replaced by a link since it was added.
- Once a command has run with reduced rights in a workspace, Atlas treats that folder's version history as
  untrusted from then on. Such a command could have left settings, hooks or hidden projects there that make git
  run programs. So every one of Atlas's own git actions there runs with reduced rights too, or is refused with
  the reason if that is not possible. Choosing full rights or turning careful commands off does not change this;
  only removing the workspace from Atlas does. A workspace where no careful command has ever run uses git as
  before. The first careful command in a folder waits until any of Atlas's own version history actions there
  has ended, and from that moment Atlas uses git there only with reduced rights.
- In such a workspace Atlas never runs git with full rights on the folder at all, not even to send or to get the
  latest. Sending and getting the latest still use your saved sign-in, through a private copy of the history that
  Atlas keeps in its own data folder, where commands with reduced rights can neither look nor change anything:
  - To send, git with reduced rights packs the branch into one file, which goes straight into Atlas's own folder.
    Atlas checks that file, takes it into its private copy, and sends from there.
  - To get the latest, Atlas fetches into its private copy, packs the result into a new file in the workspace's
    scratch folder, and git with reduced rights takes it into the folder from there.
  - The address Atlas sends to is one it remembers itself: read from the folder's settings just before the first
    command with reduced rights ran there, or set by you through Atlas (connecting the folder on the Workspace
    screen). Only network addresses are accepted (https, ssh, git, or user@host:path), never a folder on this PC.
    If the folder's own setting is changed later, Atlas ignores it and says so; if Atlas has no address, it says how
    to set one.
  - Hooks and projects inside the project are never used in the private copy, and the branch name is checked first.
  - While Atlas sends or gets the latest, a careful command in that folder, or in a folder inside or around it,
    waits until it is done. If such a command is running, Atlas does not start and says why.
- In every workspace, Atlas's own git calls use only a real `.git` folder at the top of the workspace, and name it
  exactly, so files planted elsewhere in the folder (such as files called HEAD, config, objects and refs) never make
  git treat the folder itself as its history. For the same reason Atlas does not create a file or folder called HEAD,
  objects or refs at the top of a workspace, whether a brain or you ask for it.
- In a folder where no careful command has run, a brain's file tools can write a `.gitattributes` file. That can make
  Atlas's version history actions pass files through programs you have set up for git yourself, on the whole PC
  (for example large-file storage). Only your own programs run that way, never one named by the folder.
- When a careful command ends, anything it left running in the background is ended too.
- If Atlas is removed, the workspace folders it prepared stay marked. To undo that, remove those workspaces from
  Atlas (on the Workspace screen) before removing Atlas.
- On Windows the Git Bash programs (such as its `bash`, `sh`, `ls` or `whoami`) do not start under reduced rights.
  Tools that keep settings in your user folder (for example a global npm install, or signing in to a service) cannot
  save them. `node`, `git`, `npm` and PowerShell itself work.
- On Linux the home folder is empty inside the box, except that the usual places where programming tools are
  installed (such as `.nvm`, `.pyenv`, `.rustup`, `.cargo/bin` and `.local/bin`) and git's own settings file are
  shown, read only. Keys and sign-ins in the home folder (such as `.ssh`, `.aws`, `.npmrc` or `.netrc`) are never shown.
- The macOS sandbox profile has not been tried on a Mac. Atlas tries it once with a harmless command, and if that
  does not work, careful commands are reported as not possible rather than breaking your commands. It also still
  lets a command open other programs through the system, which then run with your full rights, so treat careful
  commands on a Mac as weaker than on Windows or Linux.

## Sharing with other people

- Sharing is off until you turn it on. See [docs/SHARING.md](docs/SHARING.md).
- The door for other people is a separate, small address on one private network address you choose. Atlas refuses to listen on every address or on a public one. Your own screens stay on this PC only.
- Each person has their own key, made from a one-time invitation. Keys and invitation codes are stored only as fingerprints. Wrong codes are slowed down.
- A person can reach only their own requests and pictures. Settings, files, other people and the owner's sign-in key are not reachable through the door, and a member's key does not work on the owner's screens.
- When a model writes a file for a person, Atlas holds it in memory for an hour and does not save it as a file on your disk. Only that person can fetch it, always as a download and never opened as a page of Atlas. Atlas does not check what is in it: a script a model wrote should be read before it is run.
- A person who opens the door in a browser is encrypted by Tailscale or a VPN, where you use one. On a plain home network the door speaks plain http until you turn on **Encrypt the link**. While people were invited and it is off, the People and Safety screens say so in red.
- **Encrypt the link** makes the door answer browsers with https on the same port (TLS 1.2 or 1.3 as built into Node.js). Plain requests from a browser then get only the way to the https page. The sign-in cookie is one that browsers never send in plain.
  - The certificate is made and signed by Atlas itself, for that one address, and good for 800 days. Its key lies in `door-cert.json` in the data folder, not encrypted, readable only by your account, and never leaves this PC.
  - No company vouches for a home address, so every browser warns the first time. **What it protects against:** someone on your network who listens. **What it does not:** someone who actively puts their own computer in between while a person clicks the warning away. To rule that out, compare the SHA-256 fingerprint in the browser with the one under People (Detailed view), or use Tailscale.
  - If the certificate cannot be made or saved, the door for people stays closed. It never falls back to plain by itself.
  - A browser on https is never taken for a linked PC: what only the sealed line may do needs the secret of that line.
- The phone app is a browser for the door and gets no rights beyond it. It opens only private addresses, stays on the PC you chose, and a page from a PC cannot call the app. Over Tailscale or a VPN it speaks plain http, which those encrypt. A home network link with **Encrypt the link** it opens only with the very certificate of that PC.
  - It learns that certificate once, with the code you type. The code is not sent: the app sends a name made from it and a random number, and the PC answers with its certificate and a proof (HMAC-SHA-256) that nobody can make without the code. Codes have about 80 random bits, so listening to this gives nobody a way to guess one.
  - From then on the app accepts that certificate, to the last byte, at that address, and no other. If the PC shows another one, or suddenly none, the app does not open it and asks for a new code.
  On Android the sign-in is left out of backups. It holds no keys of yours and sends nothing to us.
- **The owner's own phone** (People, "Your own phone") is not a guest with more rights. It is let in another way:
  - Only by a code made on the PC's own screens, with the PIN where one is set. The code works once, for ten minutes, is kept in memory only, and five phones are the most. An invitation can never become one.
  - Only over Tailscale, a VPN or **Encrypt the link**. Without that, no code is made, a code that comes in plain is thrown away, and a phone that is in gets nothing.
  - Its key is made by the PC, kept there only as a fingerprint and apart from the keys of people, and on the phone in a cookie that pages cannot read. It does not open the PC's own screens.
  - It sees what is running, with the first words of your own requests. What guests ask is never shown.
  - It can do much of what you can do at the PC: ask for work in the workspaces on your list, also with pictures, say yes or no, also for this session or always, see what an answer changed and undo it, stop work, and pause Atlas. It can take back what you allowed.
  - A yes to anything that changes something, every yes that lasts, undoing an answer, and everything that needs the PIN on the PC need it on the phone too, where one is set. Saying no, stopping work, pausing or resuming Atlas and taking a yes back do not.
  - Lifted safeguards and "Atlas may work freely in this folder" do not count for what the phone asks. Atlas asks, and a yes to a program or the internet needs two touches.
  - It also uses parts of the PC's own screens. Each address it may ask for is on a list (`src/core/phone-desk`), and one that is not on the list does not exist for it:
    - **Workspace:** read, change, rename, delete and restore files, save versions, send them to the address the PC remembered and get the latest, and run the project's tests.
    - **Control:** choose the usual model and which ones stay loaded, download and unload models, set how hot the PC may get, resume, restore or end work that was cut off, answer plans, read your own conversations and pictures, send emails Atlas wrote, read the records, update Atlas, and choose whether it starts by itself.
    - **Home:** talk with Home, and use its lists, reminders, devices, routines, daily summary and what Atlas remembers for you.
  - Plans, work that was cut off and tests count as asked for at the PC. Where Atlas may work freely, or a safeguard for your own models is lifted, the phone therefore cannot start them. Only work the phone itself asked for can still be resumed there.
  - It sees the names of your workspaces, not where the folders lie. Places on the PC are also taken out of error messages. Two things are shown as they are: the text of a file, and what changed in it.
  - What an answer changed in files that usually hold passwords is left out. Opening such a file, an older copy of it or its changes needs the PIN where one is set. The `.git` folder stays closed.
  - It cannot add a workspace or change what Atlas may do there, lift safeguards, turn off the automatic stop for heat, change the PIN, keys, connectors or the door, let anybody in, change what other people may do, or open a terminal. Who saves versions and where they are sent is set on the PC.
  - Sending an email Atlas wrote from the Control page, and switching the internet on for Atlas, cannot be done from the phone until a PIN is set. The same holds for opening a lock, a garage door or a gate and for turning off an alarm. Locking and closing always work.
  - Files sent from the phone go only into a workspace Atlas may change, 200 MB each at most. They are written beside the old file first, so a line that breaks off leaves nothing half done, and a file that is replaced is kept under "Older copies of files". Files that usually hold passwords need the PIN where one is set, in both directions.
  - Reminders, the daily summary and what Atlas keeps an eye on reach the phone by the same line as questions. Nothing goes through a server of ours or of Google. On the lock screen Android shows only that there is something, where it hides private contents. A reminder can be ticked off or put off from its notification only while the PIN is not asked for.
  - Without a PIN, the lock of the phone is all that stands between somebody who holds it and all of this: they can have commands run on your PC in your name, read and delete files in your workspaces, and switch devices that Atlas may use. Set a PIN if you use a phone.
  - Every phone is on a list on the PC. Taking one off ends it and its open lines at once, and what was allowed for the session with it. What it allowed "always" stays: look at the Tools screen after you lose a phone.
- Another PC in a pool never speaks to the door in plain. See "The sealed line" below.
- The name of your PC is told only to people who were let in, not to anyone who merely reaches the door.
- Brains that reach the internet are not shared unless you switch that on for the one brain. Check your provider's terms first.

## Pools: several PCs sharing work

- A pool is off until you turn it on or accept a link. While it is off, Atlas contacts no other PC, except to look for one and ask it when you press "Link another PC".
- **Finding and asking.** Nothing answers on your network until you press "Link another PC". After that press, and for ten minutes, other PCs on your private networks can learn this PC's name and ask to be linked. They can do nothing else there. Asking gives no rights: a link needs an Accept on the PC that was asked, and the PIN if one is set. The same press tries Atlas's port once on each address of your own networks (the last 254 of each) and on the PCs Tailscale knows. If exactly one PC is ready to be linked, it is asked at once.
- **What an Accept sets up.** On both PCs: the pool is turned on, Atlas may send work as far as your own networks (if it was "This PC only"), and the address the other PC used stays open for linked PCs. That address is not the door for people: only a linked PC gets anything there, only over the sealed line, and it is closed when the pool is off or the last linked PC is removed. Sending your requests to other PCs by themselves, and letting their models work on your files, stay off until you turn them on.
- **The number.** Before a link there is no shared secret, so the two PCs agree one (X25519) and both show six digits made from everything they said. The asking PC commits to its part before it sees the other's, so somebody in between has one guess in a million for each question. Compare the numbers before you press Accept: a yes without comparing gives that protection up. The PCs' names and addresses are not secret while they ask; the invitation code is encrypted with the agreed secret.
- **One yes, not two.** The PC that asks does not wait for a second yes on its own screen. So something on your network that pretends to be your other PC could answer yes in its place and be linked with the asking PC: it could then use that PC's models as a guest, and see what you send to it. The asking PC keeps showing the number after the link, with Undo beside it. If nobody pressed Accept on your other PC, or it showed another number, press Undo.
- One address may have one question open and may ask six times a minute. After three times No it is quiet for half an hour. At most three questions wait at once, for five minutes each.
- **The firewall button** (Windows) adds one rule: Atlas's program, the door's port, private addresses only. It also switches off rules that shut Atlas's program out. Windows asks for an administrator's yes, and Atlas records the change.
- There is no server in the middle. Your PC talks straight to the door of each PC you joined, with a key it got from a one-time invitation. The keys are kept in one private file in the data folder, and are never shown again, sent to the screens or written in the record of changes.
- A link to another PC is taken only as plain http to a numeric private address (Tailscale, a VPN, your home network or this PC). Names, public addresses and links that point somewhere else are refused. The link is written as http because people open the same link in a browser; a PC uses it only for the address.
- **The sealed line.** Everything two PCs in a pool say to each other is encrypted by Atlas itself, on any network: joining, keys, questions, answers, files and tool calls. It is ordinary TLS 1.2 as built into Node.js, with a shared secret in place of certificates (TLS-PSK, ECDHE-PSK with ChaCha20-Poly1305 or AES-256-GCM). The secret is the invitation code while joining and the sign-in key afterwards; neither is ever sent, and each side makes the secret from what it holds. Whoever holds neither can not read the line and cannot stand in for the other PC, so a PC also knows it reached the door that made the invitation. A fresh key is agreed for every connection. If the other side does not hold the same secret, nothing is sent in plain instead: the request fails.
  - What this does not do: it does not hide that two PCs are talking, how much, or when. It does not protect a person's browser (see above). An invitation code is as good as the way you passed it on: someone who reads the code before it is used can join in your friend's place.
- "Where may Atlas send your work?" holds for the pool as well. On "This PC only", no other PC is contacted.
- The owner of the PC that runs a request could see it. Pool only with people you trust.
- One hop only. What another PC sends to yours is answered on yours or not at all; it is never passed on to a third PC. Your PC decides this from its own record of who is a PC and who is a person, not from anything the sender says.
- A guest's request once it has used a tool, and brains that are not on the other PC itself (such as an internet service), never go through a pool. Your own requests that use tools or a workspace go only to a PC for which you said "models on this PC may work on your files".
- What another PC answers is shown as text, and is never treated as instructions to Atlas.
- "Models on this PC may work on your files" is off for each PC until you turn it on, for a while or for good. Then:
  - The model there is told about your tools and asks for them; your own Atlas uses them here. The other PC never gets a way in to yours: your Atlas asks it, never the other way round.
  - Whatever the model asks to read in the open workspace is sent to that PC, and its owner could see it. That can be any file there. Atlas asks you once in each answer before the model reads anything; your yes covers its reading for the rest of that answer and is not remembered after it. Files whose names say that they usually hold passwords or keys are not sent. A password inside an ordinary file is not noticed.
  - "Yes to every file change in this answer" is not offered for a model on another PC: each change is shown and asked about.
  - It works in the one workspace the request is about. It gets no list of your other workspaces, no connectors, no reminders and no tools you made. It may ask to use GitHub for that one project; each use asks you, reading included.
  - Every file change and every command is asked about, whatever you allow your own models. You see the new text of a file before you say yes. You can say yes to all writing of files in one answer; deleting, renaming, saving versions and commands still ask each time. Commands always run with reduced rights, or not at all.
  - The owner of that PC decides what really runs there. It may be another model than it says, or a person. Read what you approve.
  - These rules stay until the end of the answer, also when it is finished by a model on your own PC. You can lift them ("Stricter rules for models on other PCs").
- The PC that lends a model never uses its own tools or files for such work. It counts the whole piece of work as one request, up to 60 rounds or one hour, and then counts again.
- Each PC stays in charge of itself: its own queue, its owner's switch, its limits for guests. Your PC only asks.
- The other PC reports its own load and its own models, and automatic sharing trusts those reports. A dishonest PC could attract your waiting requests by claiming to be free and to have your models. You can switch automatic sending off for any one PC.
- A request on another PC cannot be held for ever. It is stopped after 90 seconds without progress before the first word, two minutes without progress after it, or 30 minutes in all (15 for a picture). Signs of life that are not progress do not count.
- Your model never carries on from words another PC wrote. A request that comes back from another PC starts again from the beginning, and takes its own place in line, never ahead of your own.
- The mesh tells the PCs you let in your switch, the length of your line, your graphics card, the models they may use, and the kind, state and time left of the work under way. Never the words, who asked, files, or the name of a model they may not use. Vote totals are shared unless you turn that off.
- Everything another PC says is checked for kind, length and range and used only as data. Its votes count for little, its real times and failures here count for more than what it promises, and a PC that asks for places can hold only a few, for 8 seconds each.
- "Automatic" keeps every rule in this list. It never chooses an internet brain by itself.
- Turning the pool off, removing a PC, or leaving Open on your own switch stops what the shared queue had sent away, and the other PC is told. Tightening "Where may Atlas send your work?" ends it on your side, but the other PC is not told.

### Shared Model Split

- Using other PCs' cards is off until you turn it on. Lending your card is off for each PC until you say yes to that PC. Both choices ask for the PIN if you set one. Taking your card back never does.
- A linked PC can ask for your card, or ask you to take requests. That only shows a line on your screen. Only you can say yes, on your PC, with the PIN if you set one, and you see the risk before you lend. Strangers and people you invited cannot ask. The note that comes with a request is at most 140 characters, is shown as that PC's words, and no model reads it. At most one request of each kind waits for each PC, and after a No it can't be repeated for an hour, also not after a restart. A PC can put at most three new requests of a kind on your screen in an hour. If your Atlas is paused or takes no work from others, lending the card would do nothing, so Allow turns that on too and says so first.
- The engine's own line between computers (llama.cpp's RPC) has no sign-in and no encryption, and its makers call it fragile and insecure. Atlas never puts it on the network. The lending program answers on 127.0.0.1 only, and the other PC reaches it through the sealed line and your door, with its own key, for one loan at a time.
- The lending program itself trusts what it is sent, so Atlas reads every message before it arrives. Only the commands that running a model needs pass, and never those that reach into the network. Every message must have the length its kind has, and every piece of a model must lie whole in memory that the same line was given. When something does not add up, the line is cut, the loan ends, and you read why. The PC that borrows checks the answers in the same way.
- The program also runs in a box. On Linux with bubblewrap it sees the system, the engines, the graphics card and the folder where it keeps parts of models, and no other files of yours. On Windows it runs at low integrity level: it can change only that folder and the few places that Windows leaves open to such programs, and cannot read Atlas's data, but it can read most of your other files. If the box does not work where it should, the card is not lent. Where there can be no box (Linux without a working bubblewrap, and the Flatpak), the screen for lending says so.
- **What this does not solve.** The check knows the form of a job, not everything the driver of your card makes of it. In the box the program can still use the network of your PC, and on Linux it can reach programs that listen on so-called abstract sockets, which can include the screen on older desktops (X11). So lend only to your own PCs or to someone you trust. The program is started without your keys and passwords in its environment.
- While a card is lent, or a split model runs, other programs on the same PC could reach the port on 127.0.0.1.
- The PC that lends its card gets parts of the model and numbers that are worked out from your words, not the words themselves. A skilled owner could work some of them back.
- Parts of the model are kept on the lending PC in `split-cache` in the data folder, at most 40 GB, and deleted when it lends to nobody any more.
- Each side sends a sign of life every 5 seconds. After 20 seconds of silence both let go.

## Temperatures

- On Windows, Atlas asks the address 127.0.0.1:8085 on this same PC for the processor's temperature, and for that of an
  AMD or Intel graphics card that tells none itself. Libre Hardware Monitor answers there if you run it. Nothing about you or your work is sent. A program that pretended to be it could at most
  cause or prevent a warning or a pause.
- The program that answers there reads the hardware through a driver it adds to Windows, and runs as administrator. It is not part of Atlas, and Atlas never installs or starts it. The Dashboard says how to set it so that only this PC can reach it.

## Known limits (being worked on)

- The address check for "where work may be sent" looks a name up once and the request looks it
  up again. A hostile name server could give two different answers. Use numeric addresses for
  brains on your network if this worries you.
- The built-in engines are started with a key only Atlas knows, but for a moment before an
  engine starts, another program on the same computer could take the port it was about to use.

- Atlas never runs a project's git hooks, and a brain cannot write into git's own folder. Commands you run yourself in the terminal are git as usual.
- Chat encryption protects against a chat server that only watches. Atlas accepts devices that have not been verified, so someone who controls your chat server or your chat account could add a device, read Atlas's answers and write as you. That is why a chat yes never runs a command, and why your own tools are used only in encrypted rooms. Remembering your devices is planned.
- The chat encryption library is downloaded by its own install step without a fingerprint check of ours.
- A connector's tools are remembered by name. A connector that renames its tools could put a different tool under a name you allowed; keep "ask each time" on for connectors you do not fully trust.
- Only an invitation you made "for a PC" makes a PC. What a joiner says about itself gives it nothing: a PC that comes with an invitation made for a person is turned away, and the invitation stays good. (Before, saying "I am a PC" was believed, and a guest could use it to get around the daily limit.) A changed copy of Atlas could still join as a person with a person's invitation. If you have switched on passing on requests from people you invited, its requests could then take one hop to another PC of yours. Leave passing on switched off unless you need it.
- Taking a PC out of your pool throws your key for it away and tells the other PC, which stops accepting that key. If the other PC cannot be reached at that moment the key stays valid there until its owner removes your PC.
- Wrong invitation codes slow the next try from the same address only, so one guesser cannot keep a real invitee out.
- A Windows command that ends by itself can leave background programs running.
- A model file is checked to be a genuine download, not to be a good or safe model. Atlas has not tested every model in the list.

## Design rules contributors must keep

1. Nothing listens anywhere but 127.0.0.1 unless the owner has chosen otherwise: the door for people, a PC they linked, or ten minutes after pressing "Link another PC".
2. No message content in logs, the database (beyond the saved place of unfinished work), or usage records. The owner's own conversations stand only in
   `spaces/conversations`, and only while the owner wants them kept. Proof keeps its
   content only in its own folder, `proofs`, and removes all of it with the proof.
   `logs/ai.log` follows this too: it says how each request to a model went (sizes, times, why it stopped, which tools were
   used and why one did not work), never what was asked, answered or read, and no file names. Deleting the records of activity empties it.
3. The screens never build HTML from data: text goes onto the page as text.
4. No request to any outside address at run time except ones the owner asked for (a brain's own
   address, engine downloads from the pinned list, and the searches of the Home screen with the owner's keys).
5. Anything that starts a program, or changes what a program is started with, cannot be set through the web interface.
   The one deliberate exception is the terminal: commands run only in a workspace where the owner turned commands on,
   turning it on and running are PIN-guarded, and a command a brain asks for is shown to the owner every time, except an
   exact command the owner chose to stop being asked about.
6. Every new changing route is guarded by the PIN check, and every new setting is range-checked.
7. New engine builds are added with their SHA-256 fingerprint, never without.
