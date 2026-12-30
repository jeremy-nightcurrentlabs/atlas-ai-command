# Talking to Atlas from Telegram or Discord

You can write to Atlas from Telegram and Discord, with a bot that you make yourself. Both are on the People screen, under Chat.

## Read this first

**Telegram and Discord can read what is said there.** Neither is encrypted from end to end for bots. Atlas keeps your private things out
of it, as it does in every room that is not encrypted:

- your calendar, parcels, the summary of your day and your own memories are not said there, and nothing new is remembered from there. What
  you marked for the whole household may be used
- your own tools are not used there. Looking something up on the web works, when you have set that up
- `.yes` does not count there, and `.room` changes nothing. `.no` works
- only the reminders set in that chat are listed or changed there
- pictures, files and recordings that people send are left out, and Atlas says so

For private things use the Atlas screens, or [Matrix](MATRIX.md) with an encrypted room. All the commands are in that guide.

Atlas answers only people you linked. Anybody else gets one sentence a day.

Both need the internet to be allowed on the Safety screen.

## Telegram

1. In Telegram, open a chat with [@BotFather](https://t.me/botfather), Telegram's own bot for making bots.
2. Send `/newbot`. Give your bot a name, for example Atlas, and a username that ends in `bot`.
3. BotFather answers with a token. Paste it on the People screen, under Chat, Telegram, and press "Save". "Test" says whether it works.
   Show the token to nobody: whoever has it can write as your bot.
4. Turn Telegram on.
5. Choose yourself and press "Link somebody". Open the link on your phone and press "Start", or send the code to your bot.

**In a group**, add your bot to it. Atlas leaves a group that somebody it does not know put it into. It answers a reply to its own message and
commands such as `/ask how long do I boil an egg`. A command may begin with `/` or with a dot. Telegram's privacy mode hides everything else from
the bot, also commands with a dot and most mentions of its name. To change that, send `/setprivacy` to @BotFather, choose your bot and press
"Disable". Then take the bot out of the group and add it again.

## Discord

1. Open the [Discord Developer Portal](https://discord.com/developers/applications), make a new application, give it a name and press "Create".
2. Open "Bot" at the left. Under "Token", press "Reset Token" and copy it. Show it to nobody.
3. On the same page, under "Privileged Gateway Intents", turn on "Message Content". Without it, Atlas hears only what is said to it alone, and
   messages that call it by name or answer it. After a change, turn Discord off and on in Atlas.
4. Paste the token on the People screen, under Chat, Discord, press "Save", and turn Discord on.
5. Press "Add it to a server" and choose yours. The bot asks to see channels, read earlier messages, write, and send files, and for nothing else.
6. Choose yourself, press "Link somebody", and send the code to the bot in a private chat.

On a server Atlas answers when somebody calls it with @, replies to it, or sends a command such as `.weather Austin`.

## Linking people

Choose a person, press "Link somebody" and give them the code. They send it to the bot in a private chat within ten minutes. It works once.
Atlas then knows them by the number the service gave them, because a name can be changed and taken by somebody else. "Unlink" ends it.

What works in each chat, and how Atlas sounds, is set under "Rooms and voice", as for Matrix. A chat is listed there once somebody you linked has written in it.

## If something goes wrong

| What you see | What to do |
|---|---|
| "did not accept the token" | Make a new token (`/token` at @BotFather, or "Reset Token" at Discord), and paste it. |
| "Another program uses the same bot" | Make a bot that only Atlas uses, or stop the other program. |
| "This bot already works for another service" | Make a new bot for Atlas. |
| "cannot be reached right now" | Atlas keeps trying by itself. |
| Atlas is silent in a Telegram group | See privacy mode above. |
| Atlas is silent on a Discord server | See "Message Content" above, and check that the bot may see that channel. |
| "I do not know you yet" | Link that person with a code. |

Messages that were sent while Atlas was closed, or while the app was off, are not answered later.
