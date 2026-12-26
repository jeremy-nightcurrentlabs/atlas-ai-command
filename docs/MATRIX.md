# Talking to Atlas from Matrix

With this turned on you can write to Atlas from your phone or any other computer, using a Matrix
chat app such as Element. Family and friends you have added can write to it too, alone or in a
shared room. Every message goes through the same queue as the screens, so your own work on the PC
still comes first and the Pause button still works.

Messages in encrypted rooms are encrypted end to end: a chat server that only passes messages along cannot read them. Atlas does not yet check which of your devices are really yours, so whoever controls your chat server or account could add a device and read or write as you. For that reason a yes sent by chat never runs a command, and your own tools are used only in encrypted rooms.

## Before you start: three rules

1. **Atlas needs an account of its own.** Never give Atlas an account that you, another person or
   another program already uses. Two programs signed in as the same encrypted device damage that
   device's encryption, and it cannot be repaired afterwards. Atlas checks for this and refuses to
   start if it sees it, but please do not try.
2. **Never type or paste a password into a chat**, not to Atlas and not to anyone. The password goes
   into one file on your PC, once, and Atlas removes it from that file after signing in.
3. **Atlas answers only people you have added.** Anyone else gets one sentence a day saying they must
   ask you, and nothing more.

## Step 1: make an account for Atlas

On your chat server (your "homeserver"), register a new account the usual way, in your chat app or
on the server's web page. Pick a name such as `atlas`. Give it a long password and write the password
down for the next step. Give the account the display name "Atlas" (or any name you like: in shared
rooms people call Atlas by this name).

Then sign out of that account in your chat app. From now on only Atlas uses it.

You now have three details:

- the address of your chat server, for example `https://matrix.example.org`
- the account's full name, for example `@atlas:example.org`
- its password

## Step 2: put the details in a file

Make a text file called exactly `matrix.json` in Atlas's data folder. The Chat screen and the People
screen show the full path of the file they expect. Unless you chose another place, the data folder is:

| Computer | Data folder |
|---|---|
| Windows | `%LOCALAPPDATA%\Atlas AI Command` (paste that into the File Explorer address bar) |
| macOS | `~/Library/Application Support/Atlas AI Command` |
| Linux | `~/.local/share/atlas-ai-command` |

Put this in the file, with your own three details between the quote marks:

```json
{
  "homeserver": "https://matrix.example.org",
  "userId": "@atlas:example.org",
  "password": "the password you wrote down"
}
```

Use a plain text editor such as Notepad. On Windows, make sure the file is not secretly called
`matrix.json.txt` (in File Explorer, turn on View, Show, File name extensions).

## Step 3: turn the channel on

On the Chat screen, turn Matrix on. Atlas signs in once, creates its own sign-in (shown in your
account's device list as "Atlas AI Command"), and rewrites the file without the password. After that
the file holds a sign-in key instead. Treat the file as a secret: do not copy it anywhere, do not
send it to anyone, and do not use its contents in any other program.

The Chat screen shows "Signed in" and how many rooms Atlas is in. If something is wrong it says what,
in plain words.

## Step 4: tell Atlas who people are

On the People screen, add each person's Matrix name (for example `@sam:example.org`) to that person,
including your own name on yourself, the owner. Atlas uses this to know who is writing, what they
may use, and whose invitation to accept.

Do this before inviting Atlas to a room: Atlas declines invitations from people it does not know.

## Step 5: make a room and invite Atlas

In your chat app, start a new room (encrypted is the usual default, and it is what you want) and
invite Atlas's account. Atlas joins within a few seconds. Then write "hello".

- In a room with just you and Atlas, it answers everything you write.
- In a shared room it answers only when someone mentions its name, or sends a command.

The first message in a new encrypted room can take a moment longer while the devices exchange keys.
Your chat app may show a shield or a warning that Atlas's device is "not verified". That is expected:
Atlas does not do the verification steps. The messages are still encrypted.

## Commands

Write these as a message. They work the same everywhere.

| Command | What it does |
|---|---|
| `.menu`, or "what can you do?" | What works in this room, in short |
| `.help`, `.help find`, `find help` | The whole list, or more about one thing. Only what works in this room is shown |
| `.status` | Whether Atlas is open, paused or on hold, what is running, how many are waiting, and where your own requests are |
| `.brains` | The brains you may use |
| `.brain name` | Chooses which brain answers you in this room (a name, part of a name, or its number in the list) |
| `.draw a lighthouse at sunset` | Makes a picture and sends it to the room |
| `.draw better <idea>`, `.pic` | A text model works the idea out first. The last picture once more |
| `.file`, `.file shopping list.csv`, or "make that a file" | Sends the last answer, or the part about that, as a `.md`, `.txt`, `.html`, `.csv` or `.json` file. In an encrypted room the file is encrypted too |
| `.stop` | Stops your own request from this room |
| `.new` | Forgets the conversation in this room and starts fresh |

Around the house. `.help remind`, `.help find`, `.help car`, `.help events`, `.help research`, `.help schedule`, `.help recap`, `.help chatter`, `.help trivia`, `.help price`, `.help poll`, `.help bet` and `.help paper` say more:

| Command | What it does |
|---|---|
| `.remind me friday 3pm call the vet` | Sets a reminder for you. In a room with only you and Atlas you can write it without the dot |
| `.remind me every other friday 6pm bins, 1 hour before`, `.remind me every day 8am pills until dec 31` | Comes back on the days you say, with an end and a first word ahead of time |
| `.remind Sam in 1 hour to call`, `.remind us friday 7pm movie night` | A reminder for somebody else or for the whole room. They can take it off |
| `.remind zone central` | The time zone your reminders go by |
| `.weather Austin`, `.weather` | Today and the next days, with official warnings in the United States |
| `every weekday at 6:30am give me the weather for Austin` | Plain words set a time for a command or a question |
| `.reminders`, `.reminders done 2`, `.reminders move 2 friday 5pm` | Your reminders: the list, take one off, give one another time |
| `.snooze 10 minutes` | Reminds you of the last one again |
| `.reminders pause 2`, `resume 2`, `rename 2 ...`, `week`, `clear` | More for your list |
| `.find standing desk under 300`, `.find used kayak within 60 miles` | Looks for something to buy. Up to four things, with commas between them |
| `.find home 19103`, `.find home` | Your ZIP code, for "near me". Only you see it |
| `.car 2015-2020 honda civic under 15000 near 19103` | Looks for a used car |
| `.car list`, `.car now`, `.car pause 2`, `.car remove 2` | The cars Atlas is watching for, for you |
| `.watch standing desk under 300`, `.car watch ...`, `.watch last` | Keeps looking, and tells this room when something new turns up or gets cheaper |
| `.watchlist`, `.watchlist remove 1` | What Atlas is looking for, for you. Also `pause 1`, `resume 1` and `now 1` |
| `.watchlist changes`, `.watchlist find 2` | What changed lately. The same thing at other shops, in stock |
| `.watch https://...` | Watches one product page: price, sold out, there again |
| `.events in Austin and Waco this weekend`, `.events more 2` | What is on, with day, place and price. More about number 2 |
| `.events plan saturday with the kids, back by 2pm` | Events that fit into one day |
| `.research which robot vacuum is best for dog hair` | Looks it up, reads the pages and answers with sources. Takes a few minutes |
| `.schedule every thursday 6pm .events in Austin this weekend` | Does a command, or answers a question, by itself at that time. It stands in `.reminders` |
| `.trivia space 5 easy`, then `.a` `.b` `.c` `.d` | A round of trivia. `.next` shows the answer, `.stop` ends the game |
| `.price kitchen gadget`, then `.guess 25` and `.done` | Guess what something from a shop costs. The closest without going over wins |
| `.dispute` | Says that the answer to the last trivia question is wrong. Its source is looked at again |
| `.scores` | Everybody's points |
| `.poll pizza or tacos`, `.vote 1`, `.endpoll` | Everyone in the room votes once and can change it. `.poll` shows how it stands |
| `.bet 50 on Sam`, `.bank` | Play money on who wins a game with others. Bets close with the first answer or guess |
| `.paper start`, `.paper buy $500 AAPL`, `.paper sell all AAPL`, `.paper portfolio` | Stocks with pretend money at real prices. `.paper leaderboard` shows who is doing best. Needs a key from Alpaca on the Home screen |
| `.paper why AAPL`, `.paper ideas`, `.paper ideas review` | What the news says about a stock, and ideas with their reasons. They never trade |
| `.recap`, `.recap on` | A summary of the last messages. Atlas keeps them only where the owner sent `.recap on` |
| `.chatter on`, `.chatter now` | Now and then a joke, a riddle or a question from Atlas. The owner turns it on |
| `.stats` | Who asked for how much here in the last 30 days, and the points |

Searching needs keys that the owner adds on the Home screen, under Searches. Brave Search or Firecrawl find things in shops, MarketCheck cars at dealers, eBay things and cars from sellers. ScrapeCreators adds Facebook Marketplace and events, which Facebook's rules do not allow programs to collect, so think before you add it. Until then Atlas answers with links
that have the search filled in. A person other than the owner can start 20 searches a day.

For the owner only:

| Command | What it does |
|---|---|
| `.pause` | Stops work now and keeps its place, and frees the graphics card |
| `.resume` | Carries on |
| `.yes` / `.no` | Answers when Atlas asks before doing something (see below) |
| `.room` | How this room is set up. `.room answers everything`, `.room when called`, `.room games off`, `.room voice dry humour`. Only in an encrypted room |
| `.calendar`, `.calendar week`, `.calendar dentist` | What is on your calendar. Read only. Only in an encrypted room with nobody else |
| `.packages` | What is on its way, read from your email. Only in an encrypted room with nobody else |
| `.check`, `.check now`, `.check fine`, `.check here` | What changed in Atlas itself since you last said that it was fine. `here`: tell me in this room. Only in an encrypted room with nobody else |
| `.status` | In an encrypted room with only you and Atlas it also says what is set up, and what went wrong last |

When a brain wants to do something that needs your say-so, such as changing a file, Atlas says in the
room what it wants to do and waits. Only your `.yes` counts. If someone else asked for it, it is simply
not done.

Atlas remembers the last part of each conversation only while it is running and only for half an hour
of silence. Conversations are never written to disk.

## Settings

On the Chat screen you can choose:

- **The brain that answers chat** when a person has not chosen one themselves.
- **Which rooms Atlas may use.** Leave empty for "any room a known person invites it to". If you list
  rooms, Atlas ignores every other room and declines other invitations.

- **How Atlas sounds**, in a few words of your own, for every room or for one. It changes the tone only.
- **For each room**: whether Atlas answers everything or only when it is called, and which kinds of things
  are off there, such as games or searches. What is off does not run at set times either.

With a key for Brave Search on the Home screen, Atlas looks things up on the web for ordinary questions in chat.
It then names the pages it read and when. That line is written by the program, only when pages were really read.

Turning Matrix off stops Atlas listening at once. Messages sent while it was off, or while Atlas was
closed, are not answered when it comes back.

## If something goes wrong

| What you see | What to do |
|---|---|
| "The file matrix.json is not in the data folder yet" | Check the file's name and place (step 2). |
| "The file matrix.json could not be read" | A quote mark or comma is missing. Compare it with the example. |
| "The chat server did not accept that name and password" | Check the three details. Sign in to that account once in your chat app to be sure they are right, then sign out again. |
| "This sign-in belongs to a device that already does encryption for another program" | The file holds another program's sign-in. Open `matrix.json`, remove the `accessToken` and `deviceId` lines, add the `"password"` line for Atlas's own account, and turn the channel on again. Atlas then makes its own sign-in. |
| "The chat server no longer accepts Atlas's sign-in" | Atlas's device was signed out, perhaps from your chat app's device list. Do the same as the row above. |
| "The chat server cannot be reached right now" | Atlas keeps trying by itself. Check your internet connection and the server address. |
| "Encrypted rooms cannot be used" | The encryption add-on did not install. Run `npm install` in the Atlas folder again and restart Atlas. |
| Atlas does not join a room | Add the inviting person's Matrix name on the People screen first, then invite Atlas again. If you listed rooms in the settings, add the room there. |
| Atlas says "I do not know you yet" | Add that person's Matrix name on the People screen. |
| Atlas says it could not read a message | The encryption key did not arrive. Send the message again. If it keeps happening in one room, make a new room and invite Atlas to it. |
| Atlas stays silent in a shared room | Mention its name in your message, or use a command. |

### Starting over with a fresh sign-in

If the encryption seems broken for good, give Atlas a new sign-in: turn Matrix off, put the
`"password"` line back in `matrix.json` in place of the `accessToken` and `deviceId` lines, and turn
Matrix on. Atlas makes a new device. Old messages in old rooms stay unreadable to the new device;
new messages work. You can remove the old "Atlas AI Command" device from the account's device list in
your chat app.

Do not delete or copy the `matrix-crypto` folder in the data folder by hand. It holds Atlas's
encryption keys and belongs to the sign-in in `matrix.json`.
