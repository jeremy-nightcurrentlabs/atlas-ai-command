# What changed in each version

Every beta has its own number, its own tag in git and its own downloads on the
[releases page](https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/releases). Older betas stay there. Atlas shows its
version, and the exact copy of the code it was built from, at the bottom of its window.

Finished changes are written under "Next" when they reach `main`, in one plain line each. How a version is made:
[docs/RELEASING.md](https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/blob/main/docs/RELEASING.md).

## Next

## 0.1.0-beta.14 (2027-01-02)

- **The phone app, made anew:** it looks like Atlas on the PC now, and a bar at the bottom leads to five pages: Overview, Chat, Workspace, Home and Control.
- **Workspace on the phone:** open your projects, read and change files, see what changed, save versions, send them to GitHub and run the tests. Photos and files from the phone can go straight into a folder.
- **Home on the phone:** lists, reminders, routines, devices, the daily summary and all of its settings, with the questions of the set-up. You can write or talk to it.
- **Control on the phone:** load and unload models, get new ones, see the heat and the line of waiting work, go on with work that was cut off, read plans and say go, look at drafts of emails, and install a new version of Atlas.
- **Messages on the phone:** reminders, your daily summary, finished work and questions reach the phone. In quiet hours only reminders and questions come through.
- **Safer from afar:** unlocking a door, opening a garage or turning off an alarm from the phone needs a PIN that is set on the PC.
- **Atlas is locked to the folders you give it:** the part of Atlas that does the work now runs under a lock of Node.js. It opens its own files and no folder of yours until you add one. Each folder you add gets a small helper that can open only that folder, without the right to change anything while it is "look only", and it is closed when you remove the folder. You are asked the same questions as before. Commands, git and the programs that run the models are not held by this lock.
- **Undo brings back the original after quick changes:** when commands changed a file twice at nearly the same time and its size stayed the same, Atlas could miss the last change, and undo then left the file as it was. It now looks into such files instead of going by their date.
- **Pages in your browser on a busy PC:** Atlas could say that no website was open although the page had just loaded. It now asks the page itself.
- **Not tried for real yet:** the new phone app on a real phone. Tests on simulated Android phones and iPhones passed, but they did not open Workspace, Home or Control, and did not show a reminder's message. The new lock was tried on Linux and Windows, not on a Mac. A loan between two PCs with the protection of beta 13 is also still untried.

## 0.1.0-beta.13 (2027-01-02)

- **Lending a graphics card is safer:** Atlas now reads every message from the other PC before the lending program gets it. When something does not add up, it cuts the line, ends the loan and tells you why. The lending program also runs with reduced rights, so it can change very little on your PC. Update both PCs. Still lend only to your own PCs, or to someone you trust.
- **Newest repairs for the window:** Electron 45.8.3, the part that draws Atlas's window, brings the newest security repairs of Chromium.
- **Not tried for real yet:** a loan between two PCs with the new protection. The protection itself was tried with a real NVIDIA card on Windows, and on Linux with a stand-in for the card.

## 0.1.0-beta.12 (2027-01-01)

- **Tips for features you might miss:** now and then, when it fits what you are doing, the Workspace shows a small card with one useful feature, such as a checker that repairs mistakes, a second opinion, a plan before the work begins, or talking instead of typing. One button turns it on or opens it. There is at most one tip a day, a "No thanks" is for good, and "Show tips?" in the Settings turns all of them off.
- **Let Atlas get to know your day:** Home has a new "Set up" page that asks about 20 short questions about your home, your mornings, work, evenings and week, one at a time, and builds your home assistant from the answers: a morning summary with the weather, reminders at the right moments, birthdays, a dinner plan, and an eye on rain, parcels and prices. The answers decide which questions follow, and your day fills up beside them as you go. Every question can be skipped, you can finish at any point, and nothing is set up before you have seen the plan and said yes. You can also answer by typing or talking in English. The answers stay on your PC, and you can read, change or delete them at any time.
- **The morning summary** can greet you by name and come at another time at the weekend.
- **All features in one place:** "Features" at the top of the Workspace lists what Atlas can do there and what is on already, with the options for experienced users folded away below.
- **Close files with an X:** every open file in the Workspace has an X on its tab, previews too. When something is not saved, Atlas asks first.
- **Everyday file work in the Workspace:** copy, cut, paste, duplicate and move files, drop files in from your PC, sort the list, see two files side by side, and use a menu with the right mouse button on files and tabs. Files that other programs add show up, and open tabs stay open when you change folders.
- **A better editor:** undo takes back whole words and still works after you look at another file, long lines can wrap, and there is Replace and "Go to a line". Text you had not saved is offered again after a crash.
- **See what was made:** open a finished web page in your own browser, or show a file in its folder. When Atlas is done, the preview, the review and Undo are in sight.
- **Go back to an earlier version:** press a saved version to see what it changed, and go back to it. How the files are now is saved first.
- **Atlas keeps your conversations:** Try it, Home and the Workspace list your earlier conversations, with names, search and delete. They stay on this PC, and you can switch this off under Settings, Clean up.
- **Nothing lost when you quit:** Atlas asks before it closes on unsaved text or work that is going on. If its inner part stops, it starts again by itself.
- **Messages in Windows:** when Atlas is not in front, it tells you that a reminder is due, that it needs your yes, or that a long task has ended, and never what it is about. You can switch this off.
- **Main model and checker:** the two coding models have plainer names. When both are the same model, Atlas says so and offers a better pair.
- **Lists:** a to-do list, a shopping list and any other, on Home and by asking the assistant.
- **Email:** read the newest messages and write an email on the Email page. Nothing that you read there reaches a model by itself.
- **Try it:** ask again, change a question, add a picture or a text file, see pictures large, and choose square, wide or tall.
- **Models:** delete the file when you remove a model, pause a download, see its speed and the time left, rename a model, and sort the list.
- **Charts in paper trading,** and a picked stock fills in the form.
- **Nothing left unsent without a word:** when a question in the Workspace cannot be sent yet, Atlas waits a moment for the models, or says why.
- **Questions in your language:** everything Atlas asks before it does something is translated, on the PC and on the phone. Commands, file names and addresses stay letter for letter.
- **Which programs use the graphics card:** on the Dashboard, press "Which programs?" to see what else holds its memory.
- **Find words in a preview:** Ctrl+F in the Workspace also looks inside a web page that is being shown.
- **Pictures you add in the Workspace or from your phone** now count as content from others, like in Try it. Atlas asks before it runs a command or sends something in that answer.
- **Plainer words on every screen,** a search in Settings that knows ordinary words, a list of keyboard shortcuts (F1), and a message with Undo where something is taken away.
- **Bug fixes:** what Atlas knows about your files stays up to date, answers about a web page, an email, a connector or a page in your browser go deeper when you ask for more, on your phone too where that works, and a window that was closed comes back with its size and place.
- **Real pictures in your projects:** when a page or an app needs pictures, the coding model says what each one shows, and a picture model on your PC makes them. All of them are made in one go, so that the two models change places on the graphics card only once. You see which picture is being made, how long it will take, and can stop it. Without a picture model Atlas asks in the conversation whether to download a free and open one; after a no it draws simple pictures as before. Under "Pictures" in the Workspace you look at them, change the words and have one made anew, put the earlier one back, or use your own photo. What you stop stays stopped: plain grey pictures keep the places, nothing is drawn instead, and the answer names what is missing. Atlas never makes up the face of a real person: there it keeps a grey place for your photo.
- **How the work stands, said more exactly:** the report under an answer names what a helper found wrong, and says of each page whether it was opened after the last change. An earlier answer can only be undone when Atlas is not at work in the same project.
- **Every wish is on the list:** Atlas itself cuts a coding request into its single wishes, so that none is forgotten, and says at the end which it tried and found working, which do not work, and which nobody tried. A list with numbers inside one line is understood too.
- **Tests count only when they ran:** when you ask for tests and nobody has run them, Atlas no longer calls that wish checked, and says it in the first line of its report.
- **Sharper checks of pages:** for large requests, Atlas now also looks whether a form keeps what it shows, and whether "all" really means all.
- **Atlas tries programs and servers itself:** it runs them in a copy of your project, with made-up data, and compares what comes out with your words. Web pages that come from a project's own server are opened and used too.
- **Large coding requests are built in parts:** each part is done with a fresh memory, tried by Atlas and repaired before the next one begins. A repair that breaks something else is taken back. You see which part is at work.
- **Coding with small models:** models of up to about 12 billion parameters get fewer tools, the files of your request at once, shorter instructions and an easier way to change files. They begin with about a fifth of what they had to read before.
- **Load a big model the fastest way, if you choose so:** under Brains, a model that shares the graphics card with ordinary memory has a new choice that locks all of it in memory. It writes faster, and leaves very little memory for other programs. It is off until you turn it on.
- **Not tried for real yet:** the home assistant questions answered by voice with a real microphone, the sharper checks of pages with a real large model, the messages in Windows while the PC is locked, and most of the new things in this version on a Mac. They were tested with stand-ins, or on Windows or Linux only.

## 0.1.0-beta.11 (2027-01-01)

- **Bug fix, models that were all "too big":** while another program held the graphics card, the Models page called nearly every model too big and switched its download off. What suits your PC now goes by its graphics card at idle, with nothing loaded, and the page says separately when the card is busy right now. The same holds for the welcome setup and for several PCs together. A model that you download meanwhile is no longer set up to run slowly for good.
- **Bug fix, a big model that used only part of the graphics card:** a model that shares the card with ordinary memory, and that was added with a fixed size for what it keeps in mind, could start in the slowest way with gigabytes of the card left free. Atlas now goes by what the model's own file says it needs, and fills the card. It leaves more of the card free for a model that also reads pictures, and on Windows it locks only a part of a big model in memory, or none of it, when locking all of it would leave other programs too little.
- **Bug fixes in conversations:** "New words below" shows only when the newest words are really out of sight, and a long conversation no longer brings a second scroll bar that could scroll the whole page away into empty space.
- **Bug fix, live answers that broke off:** a long spoken answer was cut off in the middle of a sentence. It now has room to finish, and a very long one ends with a whole sentence and asks whether to go on.
- **Many small annoyances gone:** typed words stay when a screen refreshes or sending fails, presses on a busy screen are no longer missed, Enter sends in the Workspace too, and the keys you expect (Ctrl+S, Ctrl+F, Ctrl+W, Delete, Escape, arrow up for earlier commands) work in more places.
- **Bug fix, a big model on several PCs:** when another model had only just stopped, Atlas could say there was not enough graphics memory. It now looks again for a moment before it says no.
- **Copy and paste with the right mouse button:** in the window of Atlas, a right click in a box for text offers Cut, Copy, Paste and Select all, and on selected text, on a link or on a picture it offers Copy.
- **Bug fix, the Settings screen:** on a wide window, saying yes to one setting could throw the whole page about, so that the setting was gone from sight. Every setting now stays where it is.
- **Live conversation:** press the microphone on Home, on Try it or in the Workspace and talk with Atlas, and it talks back. It answers when you pause, with no button to press in between, begins to speak while the model is still writing, and is quiet as soon as you talk over it. Listening and speaking work on the processor, so the graphics card is free for the model that answers. In the Workspace it says what it will do and begins, takes along what you say meanwhile, and ends when you say "stop". Questions that need a yes are still answered with the buttons.
- **54 voices, all open source:** hear each one first and choose the one you like, in the conversation or under Voice on Abilities. They are one more download of about 350 MB and speak English, some with an accent. They are free to use for anything. Answers in another language are read by a voice of your computer, and you can choose one of those for English too. An earlier voice, which came with rules for its use, is gone, and Atlas deletes its files.
- **Web addresses said aloud:** Atlas puts together an address that you say or spell. When it is not sure, it shows what it understood before it opens anything, and you press the right one, type it or say it again. "No, it's..." corrects the last one.
- **It waits for you:** after "um", while you spell, and when a sentence stops in the middle, Atlas waits longer before it answers. Under Voice you choose how long.
- **Choose the microphone:** a list of all microphones, each with a bar that moves when it hears you. When Windows or a button keeps a microphone silent, Atlas says so and what to do.
- **Atlas opens the website you name:** it reads the page first and answers from it, and when a page cannot be opened it says the real reason. It no longer says that it looked when it did not.
- **Atlas asks when something is off:** when tools or the way to the internet are turned off and your request needs them, a question comes in the conversation on Home, on Try it and in the Workspace. After your yes it goes on by itself. "Let Atlas use tools" can also be switched during a live conversation on Try it.
- **Atlas knows itself:** ask what it can do, or how to set something up, and it answers with the real screens and buttons.
- **A primary and a backup model for coding:** in the Workspace, press "Primary and backup" and choose two models for all your projects. The primary, a fast one, does the work. When a check failed, the work ended early or nobody could check it, Atlas loads the backup, a stronger one, which looks at the work and repairs it. You can also let it look after every task, or only when you press the button, and choose yourself what is repaired. Atlas says whether each model fits your PC, and unloads one before the other when both do not fit on the card. You can undo what the backup changed. The backup is never a model on the internet.
- **Second opinion on coding work:** if you set it up for a project, a stronger model, for example one on the internet, looks at finished work once more and names what is wrong. Before anything is sent you see which files go, to which company and about what it costs, and you can take files out. You choose what is repaired, and the model on your PC repairs and checks it. You can also let Atlas send and repair by itself, with a limit in dollars a month. Without this setting, nothing is sent for a second opinion.
- **Delete several files at once:** in the files of the Workspace, hold Ctrl (Cmd on a Mac) to choose files and folders one by one, or Shift for a whole row of them, and press Delete, the button or the key. Atlas asks once, says how many there are, and keeps a copy of each under "Kept versions".
- **Not tried for real yet:** a long spoken answer after the repair with a large model, the pair of a primary and a backup model with two real models, and the new right-click menu and Delete key on a Mac. They were tested with stand-ins, or on Windows or Linux only.

## 0.1.0-beta.10 (2026-12-31)

- **Bug fix, models that loaded over and over:** when other programs hold the graphics card and a big model is waiting for room, a smaller model that fits is no longer loaded and thrown out over and over. And when a model's engine stops right after starting, Atlas tries it three times, then stops and says why.
- **Bug fix, changes to files that kept failing:** when a model gives the whole path on the PC or a web address for a file of the project, Atlas takes the file it means, and otherwise tells it which files there are. After a second change that did not work, the model may name the lines by number instead of copying them.
- **Bug fix, files that a model deleted:** also where Atlas may work freely, it now asks you before a file or folder that was there before your request is deleted, unless you named it for deleting. That counts for commands such as `rm`, `del` and `git clean` too, but Atlas cannot see what a script does inside. While an answer is still going on, the list of files says "Deleted" instead of "Changed" when a file is gone.
- **Bug fix, the update window:** in the window of a new version, the list of what changed no longer jumps back to the top with every percent.
- **Bug fixes in the screens:** the form for a reminder fits in a smaller window, a routine at set times shows its name in the list of reminders, and the button beside a model from the internet names the page it opens.
- **Stop a waiting request, or clear the queue:** every request under "Waiting in line" on the Dashboard has its own button to stop it, and **Clear queue** removes them all after a warning. Running work goes on. Both also work while Atlas is paused or on hold. A request for a model that needs nearly the whole graphics card, and finds no room for ten minutes, ends by itself and says that the model is too large.
- **Every coding task ends with a short report:** Atlas itself says what changed, what passed, what failed and what nobody checked, and whether all tests ran or only some. When a repair did not work out, it says which test kept failing and what was tried.
- **Project notes in the Workspace:** see, correct or begin the notes that Atlas reads before every task, with a warning when they are too long to be read whole.
- **One model on several PCs, easy to find:** Brains has a new page, Across PCs. Tick which linked PCs run a big model together, one or several, see how much room each has, and see what they can run. The Models screen can list only those models. Lending your own card stands there too.
- **Ask another PC to share:** press "Ask to share" beside a linked PC and ask for its graphics card, or that it takes your requests. Its owner sees who asks for what at the top of their Atlas, with Decline and Allow, and lends the card for 1 hour, 8 hours or always. Both PCs need this version.
- **Several models on one graphics card:** on the Dashboard and on Brains, "Keep models loaded" lets you choose models that stay on the card side by side and work at the same time. Atlas shows whether they fit, divides the memory between them, and loads them again after something else needed the room.
- **Close Atlas in the middle of a coding task and pick it up again:** at the next start the Workspace shows the task and waits. Resume it, review its changes, restore the files to how they were before it, or leave it as it is. A command that was cut off is not repeated by itself, and Atlas asks for permission anew.
- **Your own edits stay:** when you changed a file after a task did, restoring leaves your version alone unless you choose otherwise, and then a copy of it is kept.
- **Undo works after a restart, and for commands too:** Atlas now remembers what an answer changed after it was closed, and also undoes files of the project that a command changed. It names what it cannot restore.
- **Talk to Atlas in the Workspace too:** press the microphone beside Send, say what you want, check the words and send them. A spoken yes never starts a plan.
- **Speech to text of its own:** press Download once (about 490 MB) and Atlas writes down what you say in 25 languages of Europe. It works on the processor, so the model you work with stays loaded. No sound leaves your PC.

## 0.1.0-beta.9 (2026-12-31)

- **Every page is in the menu:** open Home, Tools, Settings or another screen, and its pages stand under its name at the left. With the menu folded they are a clear bar above the title.
- **The home assistant can do much more.** Home has a new tab, Abilities, where each of these is set up and turned off again:
  - **Your browser:** ask it to look something up or do a small job on a website, in a window you can watch. It asks before each new site and before it sends, buys, posts or deletes. You type passwords and card numbers yourself. If you allow it, scheduled requests may look at sites on your list.
  - **It remembers:** write "remember that the bins go out on Tuesday", and later answers take it into account until you delete it. A fact can be for you or for the whole household.
  - **By itself:** a summary of your day at the time you choose, and a list of things to keep an eye on. It speaks up only when something fits.
  - **Routines:** teach it a job once in your own words, then run it by name or at set times. Six ready-made ones are there to start from.
  - **Your smart home:** lights, plugs, heating and scenes through the Home Assistant app (home-assistant.io) on your network. Locks, doors and alarms are hidden until you choose otherwise, and always ask.
  - **Voice:** talk to it with your microphone and have answers read aloud. Speech is written down by a model on this PC and goes nowhere else. A spoken yes never answers a question from Atlas.
- **Photos and documents in the Home chat:** attach, paste or drop a picture, a PDF or a text file and ask about it. Reminders made from a document are shown to you first.
- **Telegram and Discord, beside Matrix:** under People, Chat. Both are off until you make a bot of your own. Neither is encrypted from end to end, so your private things stay out of them. See [docs/CHAT-APPS.md](https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/blob/main/docs/CHAT-APPS.md).
- **Work in steps in the Workspace:** choose "Build something", "Fix a problem", "Tidy the code", "Write tests", "Review my changes" or "Explain this project". Atlas makes a plan first, you change it or say go, and then you see each step and who does it. Small wishes are done without a plan.
- **Stronger models from the internet, only if you allow it:** with your own key you can add Claude, GPT, Gemini, Grok or a model from OpenRouter under Brains. Under "Who does what" in the Workspace you choose which model plans, builds, checks and helps with hard questions. Atlas names the model and the company and asks before anything of a project goes out. One yes counts for that piece of work, and you can take it back while the model is busy.
- **Tests in the Workspace:** run the tests of your project with one button, see what failed with the lines of code, and have Atlas repair it.
- **Review what Atlas changed:** go through the changes of an answer file by file, and put back what you do not want.
- **Find your way in the code:** Ctrl+P opens a file by a few letters of its name, Ctrl+Shift+P lists all you can do, and you can go to where a name is defined or used.
- The columns of the Workspace stay side by side in smaller windows and with larger letters.
- **A made-up mouse event no longer counts as proof** that something on a page can be dragged or clicked: the model has to try it with a real mouse, like a person.
- **Tests written from your request alone are now off:** in nine finished jobs where such tests failed, they led to no repair and once to a page of results that was right before and wrong after.
- **The README counts:** before its first step in a workspace, a model is told what the project's README says about how the program must behave. Rules that stand only there were often missed.
- **Long jobs are checked and repaired:** when the steps of a long coding job run out, its work is still checked, and it gets some more steps to repair what the check found. It no longer spends its last steps on taking out tests.
- **Less waiting for tests that never end:** when every test has ended but the program goes on, for example because a server was left open, Atlas stops it after 5 seconds instead of 30 seconds or more, and tells the model why. Worked out on saved coding jobs, this takes away about a third of that waiting.
- **Failing tests do not quietly disappear:** when a model takes away a test that failed, Atlas asks it to put the test back or to say why, and tells you. When a repair keeps failing, Atlas lists for the model what was already tried and where to look instead.
- **Asked again after reading from outside:** when Atlas has read a web page, a GitHub issue or anything else from outside, "Yes, for this session" no longer counts for commands in that answer. Atlas asks about each one and says why, because such a text could try to talk a model into something.
- **Atlas is simpler: CodeForge and the Training Academy are gone.** Pick a model, open a project and start: there are no training screens and no repair switches any more. Atlas still runs your project's tests itself and has the model repair what fails. The coding comparisons that stood under CodeForge are gone with it. Nothing on your PC was deleted: trained adapters, results and downloads stay in Atlas's data folder.
- **Adapters moved:** an adapter that was in use stays in use. Adding one, or turning one on or off, is now under **Brains**, folded shut at the end of the screen. Atlas no longer tests whether an adapter helps, so your own yes is enough to turn one on.
- **Not tried for real yet:** voice with a real microphone, a real smart home, real Telegram and Discord bots, and models on the internet with a real key. They were tested with stand-ins only.

## 0.1.0-beta.8 (2026-12-30)

- **A new look for the phone:** the conversation now has the whole screen. The bar at the top and the box for your message are one slim line each, and everything else is in a menu. Answers show real headings, lists, tables and code. The conversation is still there after you close the app, and an answer that was cut off comes back by itself. The Overview fits on one screen. The app's own start page is new too, and on Android the back gesture leads to your PCs. The new look comes from the PC, so both the PC and the phone app need this version. It was tried on simulated phones only.
- **"May Atlas do this?" where you are, with more answers:** the question now stands in the conversation it belongs to, on the PC and on the phone. Elsewhere on the PC it is a small card in the corner, and nothing is covered any more. Besides No and Yes you can say **Yes, for this session** (this kind of thing in this workspace, until Atlas closes or for 12 hours at most) or **Always**. The question says exactly what that covers. You can take both back: on the Tools screen, or on the phone under **What Atlas may do without asking**. Sending email, scheduling requests and models on other PCs still ask every time.
- **Do more from your own phone:** have Atlas work in one of your workspaces, see which files an answer changed and undo it, send photos, open earlier chats (they stay on the phone), and start an overnight training. Where a PIN is set, the phone asks for it before anything is changed. In a folder where Atlas may work freely, it still asks about what you ask from the phone. People you invite get none of this, except the earlier chats.
- **Notifications on Android, if you turn them on:** the app tells you when Atlas needs your answer, and when longer work or a training has finished. It keeps its own encrypted or VPN line to your PC, with no service in between, so the phone has to reach the PC. How much battery that takes was not measured yet. iPhones do not allow this.
- Repaired: when you allowed one of your own tools always and removed it, a new tool with the same name was allowed as well.
- **Training Academy, better full-stack practice (experimental):** lessons now follow one feature through the screen, the server and the database. Every exercise counts the same, and a step that would hurt is tried again smaller before it is dropped. Each topic you chose is checked before a version is kept. After the coding test, a separate check of 64 full-stack tasks shows what got better or worse. That check cannot turn an adapter on: the coding test and your yes still decide.

## 0.1.0-beta.7 (2026-12-30)

- **Manage Atlas from your own phone:** in the Atlas app or the browser of your phone, see what is running, the helpers at work, the Training Academy, tests and downloads. Say yes or no when Atlas asks for permission, stop work, and pause Atlas or a training. You let the phone in with a code from **People, Your own phone** on the PC. People you invite never get this page. At home it needs only your Wi-Fi: press **Use my home Wi-Fi** there. Away from home it needs Tailscale or a VPN. There are no notifications yet: the phone shows a question while the page is open. Both the PC and the phone app need this version. It was tried on simulated phones, not on a real one yet. [How it works](https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/blob/main/docs/SHARING.md#your-own-phone)
- Repaired: after signing in with ChatGPT, its models can be chosen. Atlas refused OpenAI's list because it was larger than expected.
- **Every model is fitted to your PC:** Atlas works out from the graphics card and the memory how much a model can keep in mind, and leaves room for your other programs. When nobody is using a new model, it tests it once: how fast it is, whether it still remembers everything when it is full, how much memory stays free, and whether it can use tools. If a size is too much, it takes a smaller one. On the Brains screen, "Fitted to this PC" shows the result in plain words. You can choose the sizes yourself there, or turn the testing off.
- **Models from Ollama and LM Studio get the right size:** Atlas asks these servers how much a model can keep in mind instead of guessing. With Ollama it now sets the size itself, because Ollama's own is often so small that long work was cut off without a word.
- **CodeForge (experimental), if you turn it on:** a second way to repair code in the Workspace. It has a switch beside "Answered by" and is remembered for each brain. When tests of your project still fail at the end, or the same ones fail three times in a row, CodeForge tries repairs against your tests instead of Atlas, and puts the files back if none passes. It works with brains on this PC, where Atlas may run the tests without asking. This is version 2.0.0-alpha.10. It is off at first, because it is not yet proven to be better. The new CodeForge tab on the Tools screen turns the whole of it on or off, and has a **Second look**: when all tests pass, the model solves new code once more without seeing its first version, and where the two give different results you see both and choose. Your files stay as they are until you press "Use the second version".
- **Adapters for models on this PC, if you turn them on:** an adapter is a small add-on file that changes how a model answers. Under Tools, CodeForge, you can add one, keep several versions, compare their test results, go back to an earlier version, export and delete. A new adapter is always off. It can only be turned on after it did clearly better in a test on your PC, with that model and at that strength, and after you said yes. The model's own file is never changed. Atlas makes no adapters itself.
- **Training Academy (experimental):** on a Windows PC with an NVIDIA RTX card, Atlas can train a small adapter for the Qwen4 35B A3B model overnight, for 2 to 12 hours. You choose a goal, such as full-stack work. It keeps the best version, tests it against the original on coding questions, and shows a report in the morning. The model itself is never changed, nothing leaves your PC, and an adapter is only used after a clear win and your yes. It needs Python with NumPy. Its screen and some new texts in the Workspace are in English for now. How it works: `docs/training-academy.md` on the branch `research/codeforge-academy`
- **See what CodeForge and adapters really bring, if you turn it on:** under Tools, CodeForge, a model on your PC does the same new coding tasks as it is, with code repair, with an adapter, and with both. Settings and limits are the same each time, and Atlas checks the work with tests the model never sees. You see how much was solved, at the first try and in all, what got better and worse, the tokens, the time, and what it took from the PC. Something is only called better when enough tasks show it, and the short comparison never recommends anything. It waits while you use a model, and you can stop it and go on later. Nothing from it is used to train or teach a model.
- **Atlas closes at once:** when a helper was waiting for its turn, closing Atlas could hang.
- **Atlas sees what a failing program was doing:** when a test of a JavaScript or Python project fails, the model is shown the values the code held at the place where it stopped, not only the error. It can also ask what is in a variable at any line while a command runs.
- **Atlas finds its way in a project:** at the start of a job the model is shown the files that matter for your request, and how they hang together. After it changes a function, it hears who else uses it. Two things with the same name are kept apart.
- **Hard work gets more thought, easy work less:** Atlas looks at how much a request asks for, and gives the model more or less room to think. When an attempt fails, the next one gets more. The helpers go by the work they are for, so a check of small work is not longer than the work.
- **A second pair of eyes that has not seen the code:** a helper writes tests from your request alone, and Atlas runs them on the finished work. What fails goes back to be repaired. The tests do not stay in your project. It can start your program too, and one test that must not run no longer spoils the others.
- **Atlas can learn what worked, if you turn it on:** a solution that was proven to work is kept on this PC, with your request, the lines that changed, and the attempt that failed before it. It is looked up again when you ask for something like it. In the Workspace, "What Atlas learned" shows each one before it is used. You can delete them there, and name projects that nothing is saved from. Passwords, keys, mail addresses, phone numbers and card numbers are taken out. Only models on this PC see them. What earlier test versions had saved stays, and waits there for you.
- **Projects in folders with a space in the name:** when a test failed, the place where it failed was left out. Now it is named there too.
- **Coding work is tested before it counts as finished:** when an answer in the Workspace changed code of a project that has tests, Atlas runs all of them itself at the end. If some fail, the model sees which ones and why, and tries again, a few times. Below the answer Atlas says how the tests stood. In a folder where Atlas asks before each command, it does not start them by itself, but still sends work back when the model saw a test fail.
- **For your own models:** a small add-on (LoRA) can be laid over a built-in model (there is no button for it yet), and a mixture-of-experts model that comes in several files can now be shared between the graphics card and ordinary memory.
- **Atlas can use your browser:** Brave, Chrome, Edge, Vivaldi or Chromium. Atlas opens a window of its own that you can watch, reads pages, clicks and types, on websites you sign in to there. It asks before each new site and before it sends, buys, posts or deletes anything. No extension is needed. Turn it on under Tools, "Your browser".
- **Atlas checks itself every night:** its own files, settings, people and keys, its database, the free space on the disk, and searches or reminders that do not work. In the morning it tells the owner, and only the owner, what is different. On the Safety screen, or with `.check`. It looks after Atlas only, not after the PC.
- **Reminders that fit real life:** on the days you choose, every other week, every few days, hours or minutes, until a date or a number of times, with a first word ahead of time. For another person or for everyone in the room, each in their own time zone.
- **Your calendar, read only:** give Atlas the private address of your calendar, and `.calendar` says what is on. It never changes anything in it. `.packages` says what is on its way, from your email.
- **Facebook Marketplace, if you choose it:** with a key of your own for ScrapeCreators, searches, watched cars and events also look on Facebook. It is off until you add the key, has a daily limit, and the Home screen says beside it that Facebook's rules do not allow programs to collect its pages.
- **Pages that Atlas cannot read:** with a key of your own, Firecrawl opens a shop's page when the shop does not answer Atlas or the page shows no price. It also searches the web when Brave Search has no key or does not answer.
- **Credits do not run out unnoticed:** Atlas shows what is left at Firecrawl and ScrapeCreators, and warns the owner once before it is gone.
- **The weather**, with the official warnings in the United States: `.weather Austin`. Plain words set a time for it: "every weekday at 6:30am give me the weather for Austin".
- **Used things and sellers:** with keys of your own, `.find` and car searches also ask eBay. Up to four things at once, new or used, near you. A car comes with its title, a check of its VIN, its recalls, and near misses marked as such. A source that falls silent is reported.
- `.watchlist changes`, `.watchlist find 2`, `.car list`, and `.events` for several towns, free ones, for kids, more about one, or a plan for a day.
- **Chat rooms have settings and a voice:** choose for each room whether Atlas answers everything or only when called, what is off there, and how it sounds. On the People screen under Chat, or with `.room`.
- **Web answers in chat:** with a key for Brave Search, Atlas looks things up for ordinary questions, and names the pages it really read and when. `.file` sends an answer as a file. `.menu` and `.help` show what works for you there, and an answer that a restart interrupted still arrives.
- **Games:** trivia written from web pages with the source, and `.dispute` when an answer is wrong. The price game and polls end by themselves. `.paper why AAPL` and `.paper ideas` explain and suggest; they never trade.
- **Research with sources:** ask with `.research` on the Home screen or in a chat room. Atlas searches, reads up to six pages and answers with the sources. A fact counts only when its words really stand on the page.
- **What is on near you:** `.events in Austin this weekend` lists events with their day, place and price, as the pages of the events give them. With `.schedule` Atlas does that, and other commands, every week by itself.
- **Watch one page:** give Atlas the address of a product, and it tells you when the price changes, when it is sold out and when it is there again. No key needed.
- Reminders can be paused and renamed. In chat rooms there are also `.recap` (a summary of what was said) and `.chatter` (now and then a joke or a riddle), both off until the owner turns them on, and `.stats`, `.ask` and `.pic`.
- **Polls and bets:** ask the household something and let everyone vote, and bet play money on who wins a game. On the Home screen under Games, or in a chat room with `.poll` and `.bet`.
- **Paper trading:** buy and sell stocks with $100,000 of pretend money at real prices, and see who in your home is doing best. On the Home screen, or in a chat room with `.paper`. It needs a free key from Alpaca for the prices. No real order can be sent.
- **The coding agent is judged on ordinary apps:** to-do lists, calculators, games, reports, small servers and repairs, not on one kind of page. Checks that only fitted pages with lights are gone.
- **An app's clock stands still while Atlas looks at it:** a game or a stopwatch used to run on while pictures were taken, so right programs failed their checks. A wait is now exactly as long as it says, and trying an ordinary page takes seconds less.
- **Fewer false alarms:** Atlas understands checks such as "revenue $21,252.15, 72 orders", "an empty task is not added" and "there is a text box", reads long pages to the end, replaces the text of a field instead of typing behind it, and says what a value really was when it is not the expected one.
- **Less waiting:** the coding agent sends only the lines of its list that change, and trying a small server takes a few seconds instead of half a minute.
- **Tests that never end no longer eat the time:** a test run that falls silent for 30 seconds is stopped, and the coding agent hears which test it hangs in and which ones had passed or failed. Before, one such test could cost minutes each time and hid the results of all others.
- **Long work goes faster:** when a long job fills a brain's memory, Atlas now makes room in one go instead of a little every round. The brain no longer reads the whole conversation anew each time.
- **The checker looks for forgotten cases:** the helper that checks finished work now tries the hardest case of each thing you asked for, not only the usual one. It works out the right results from your request before it looks at the code. Work that Atlas ticked by itself gets one more round for the hard cases.
- **Failed tests are always seen in full:** a brain often cut the output of tests down to the last lines and then guessed why they had failed. Atlas now lists each failure with its file, line and code, and `npm` works in a brain's commands on Windows as it is.
- **The coding agent uses an app the way you do:** when it tries a page, it can now drag things, double click, right click, point at a menu, choose from a list and press keys together, such as Ctrl+Z. Before, it could only make up such events with a script, and missed faults you would run into.
- **The coding agent has a debugger:** it can watch the values at any line of a page while the page runs, and errors the page hides. A page that hangs is no longer just "could not be opened": Atlas names the line of the endless loop and the values there.
- **The coding agent stops going in circles:** when it does the same thing again with the same result, Atlas says so and has it look for the cause somewhere else. The same goes for one trial after the other while nothing in the work itself changes. It can no longer tick its list before it has done anything, and it is held back once when it wants to change or delete tests that were there before it.
- **A test that did not run no longer looks like one that passed:** when the coding agent asks for a test by a name that no test has, the test program often reports success. Atlas now says that nothing ran, and which names come nearest. The coding agent also can't throw tests away with a command any more.
- **New code comes with its own tests:** in a project that has tests, a repair or a new feature is sent back once when no test was added for it, and finished tests are not tidied away. Long work that is still moving no longer stops after 40 steps when it has no list.
- **A brain remembers why it did something:** a built-in brain that thinks before it acts now keeps its own thoughts from one step to the next. Before, they were thrown away after every step. Qwen4 also runs with the settings its makers recommend.
- **Three times the memory for long work:** a brain that can keep more in mind at little cost, such as Qwen4 35B, now gets up to 98,304 tokens instead of 32,768 on a computer with 32 GB of ordinary memory.
- **Large brains no longer crash while loading:** a brain that shares the graphics card with ordinary memory often crashed at the start, because the engine loaded its own code last, when the card was full. Now it does that first. If a brain still stops without a reason, the fast way is tried once more before a slower one.
- **A large brain leaves other programs more room:** where memory is short, a brain that shares the card with ordinary memory no longer locks its parts in place. On a computer with 32 GB, Windows can take back 12 GB more when another program needs it. Answers come about a tenth slower.
- **Longer commands:** a brain's command of up to 4,000 letters can run. You see all of it below the question; before, everything over 400 letters was refused.
- **Atlas speaks 25 languages:** every screen, the menu beside the clock and the page for people you invite are now translated into 24 more languages, the same as the website. Atlas starts in the language of your computer. Choose another one at the top of every screen, or on the first page of the setup. Arabic and Hebrew run from right to left.

## 0.1.0-beta.6 (2026-12-25)

- **Lights that hang in the air are found:** Atlas measures whether the lights a page draws sit on the roof, the tree or the windows, tells the coding agent which ones do not, and does not tick the line until they do.
- **Long repairs keep the page in mind:** in long work the coding agent filled its memory with remains of old steps and lost the page it had just read, so it read it again and again and changed it from memory. Old steps are now one short line each, and the page stays.
- A change is also found when the model used 3 spaces where the file has 2.
- On a busy PC, a button or light that is covered by another one no longer goes unnoticed when Atlas tries a page.
- **Email:** connect your mailbox under Tools, Email. A brain can then find and read your email, sum up a conversation, and write drafts.
  Atlas looks each draft over for gaps, wrong weekdays, promised attachments and prices nobody mentioned.
- **More kinds of downloads:** an `.rpm` for Fedora and openSUSE, a Flatpak, and files to unpack anywhere without installing, for Windows and Linux.
- **Your phone:** the release page also has the iPhone app for people who sign apps themselves, and the Android app once it is signed. F-Droid's own scanner looks through every build for anything of Google.
- pnpm can start and install Atlas too, and Atlas then says the right line for a new version.
- **Sending email is locked three times:** you turn it on for a mailbox, you list the addresses you trust, and you read and approve each email.

## 0.1.0-beta.5 (2026-12-25)

- **Use Atlas in other programs on your PC:** the Connectors screen can connect your mail program, or any program that takes an "OpenAI-compatible" address, to your own models. Each program gets its own key, and what it sends stays on this PC.
- **Atlas for Macs:** one file for Apple chips and one for Intel processors, from macOS 13.3. It is not signed with Apple yet, so the first start needs a yes under System Settings, Privacy & Security. Nobody has used it on a real Mac at home yet.
- **Atlas for arm64:** Windows on Snapdragon, and Linux, each with engines for NVIDIA, for other cards and for the processor.
- **Atlas on npm:** `npx atlas-ai-command@next` starts it on a computer with Node.js 24.
- Every file is now tried on its own kind of computer before a version comes out. If one check fails, nothing comes out.
- **Atlas has a phone app:** it connects an Android phone or an iPhone to your own Atlas PC, to ask, make pictures and save files. It is not in the stores yet.
- **The link for people can be encrypted on a home network:** when you invite someone, press "Encrypt the link". Their browser warns the first time that it does not know your PC, which is expected.
- The red warning about browsers is only there when you invited a person. It no longer shows when you only linked PCs, which are always encrypted.
- **The coding agent wastes less of your time:** a round of hidden thinking that runs away is stopped and asked again without it, and trying a page is faster, because steps that only read a value no longer compare pictures.
- **Twinkling stars and snow no longer count as a change:** Atlas ticked number keys that did nothing, because stars had moved meanwhile.
- When a test step written by the model has a mistake in it, Atlas names the mistake instead of saying that the page does not work.
- **A page that breaks no longer passes a check:** when the lights vanish because the page crashed, Atlas says so instead of counting it as a change.
- After each later small change Atlas presses the keys and buttons you named once more, and tells the model at once when the page breaks.
- The coding agent no longer asks you to save a version in a folder that has no version history.
- Atlas now notices that lights have stopped also on a page where snow keeps falling.
- When a page plays a well known tune, Atlas compares its notes with the right ones and tells the coding agent which are wrong.
- **The coding agent finishes sooner:** when Atlas has confirmed every line of the list itself, no helper goes over the same things again.
- After each change to a page Atlas runs the checks of the list again by itself, so the coding agent sees at once what works now and what does not.
- A line that Atlas confirmed stays confirmed while the code stays the same, even when the coding agent sends a check that cannot be read.
- Atlas runs every check the coding agent sends, also when it forgets to mark the line as done, and lines Atlas confirmed stay on the list.
- A click on a lamp only counts when something changes where it was clicked, and the coding agent can reload a page to see whether it kept its settings.
- A check that can never be right is no longer blamed on the page, and checks written in a sloppy way are understood more often.
- The coding agent is told beforehand when a file is too long to be written anew in one go, and a page that breaks while it opens is reported at once.
- **Atlas can tell one running light pattern from another:** on a page where all lights move, working number keys were called dead. It now compares how each spot looks on average over two seconds, and says so when it cannot tell.
- **A check with a remark behind it is understood:** the coding agent often writes "value changed: speed is 1 before and 2.5 after". Atlas refused such checks, so working things stayed open and repairs ran out of steps.
- **The coding agent may take up to 100 steps** instead of 40, as long as its list has open lines and it really changes something.
- When the lights go on moving after the key that should stop them, Atlas says so.
- When the coding agent reads the same unchanged lines again and again, Atlas tells it to make the change or go on.
- Atlas checks a well known tune by its notes also when the list has a line of its own for that.
- **Lights stay on the tree:** the sheet for drawing a scene now shows how lights sit on a tree as well as on a roof, and Atlas names the sheets that fit a request and tells the coding agent their most important rules straight away.
- **The coding agent keeps checking to the end:** after a few failed repairs Atlas stopped running the checks of its list, so the model worked on without knowing what works. The checks now go on after every change, and old copies of a page no longer fill the model's memory.
- **Less waiting when you are away:** when nobody answers a question of the coding agent, its next questions wait 1 minute instead of 5, until you answer one.
- Lights that stand still after Play no longer count as lights that follow the music.
- After each small change Atlas looks at the page within a few seconds and compares the tune too. Before, a long look could end without a word.
- In a longer repair the coding agent is asked for its list right after the first change.
- **Careful commands work on Linux computers that have Docker:** there Atlas said that this system does not allow them.
- A script with dozens of small comments in a row no longer makes Atlas stand still while it looks for mistakes.

## 0.1.0-beta.4 (2026-12-24)

- **Atlas Proof finds more of its own wrong checks:** before an exam is sealed, Atlas makes sample answers and lets them take it. A check that they all fail is looked at once more, and it stays only if the agreed list really says so. Writing an exam takes a few minutes longer. A wrong check can still slip through, and you can take it out as before.
- Repaired: in Atlas Proof a page that opens slowly on a slow computer is waited for as long as it still answers, and is no longer called frozen after six seconds.
- **The coding agent finishes sooner:** when Atlas cannot check a line of its list, it now tells the model so and how to go on, instead of refusing the same line again and again.
- **Long work keeps the file in mind:** when a model's memory gets full, Atlas now first leaves out what it read twice, and the file it is working on last. Before, a model forgot the file and read it again and again.
- **Atlas understands more of the checks a model writes:** remarks beside a check no longer make it unreadable, falling snow and "needs no internet" can be checked, and a check that would be right on every page no longer counts.
- Before a repair, Atlas takes enough time to try the number keys you name, and after several changes in a row it tries the page once instead of after each.
- Repaired: Atlas no longer calls a key dead when two light patterns that both run all the time look alike.
- **Home, an assistant for the household:** a new item in the menu with a chat, your reminders, searches and games. Everything in it also works in a Matrix chat room, with the same words.
- **Reminders in plain words:** "remind me tomorrow at 9am to call Sam", in the chat on the Home screen or on your phone. The Reminders tab moved from Tools to Home.
- **Looking for things and used cars at your price:** once, or every few hours, and Atlas tells you when something new turns up or gets cheaper. This needs your own keys for Brave Search and MarketCheck, and a safety setting that allows the internet. Without them Atlas gives you links with the search filled in.
- **Trivia and "Guess the price":** alone or together, with points for everyone.
- Known: the searches were tested with stand-ins for both services and for the shops, not yet with real keys. The cars are those of dealers in the United States. Not yet tried in a real Matrix room.

## 0.1.0-beta.3 (2026-12-24)

- **Link two PCs with one button:** press "Link another PC" on both PCs, on the Dashboard, the Mesh screen or the Pool tab. One of them shows who asks, on whatever screen you are, and Accept there sets up and saves everything. No links or codes to copy. Nothing on your network can reach Atlas before you press the button.
- **After a link, one box says what is still missing:** no model on the other PC yet, or work that is not sent there yet, with the buttons beside it. Undo takes the link away on both PCs.
- PCs you linked with a code stay linked.
- **A link that fails says why:** the other PC is not ready, is on another network, is not on your Tailscale, or its firewall keeps yours out, and what to do about it. On Windows, Atlas can let itself through the firewall after you say yes to Windows.
- Known: linking was tested between copies of Atlas on one computer, and not yet between two real PCs.
- **Atlas updates itself:** "Look for a new version" at the bottom of every screen shows what is new, downloads it, checks it and installs it, each after your press. Once a day by itself only if you say yes. Beta 1 and 2 do not have it yet, so this version is installed by hand once more.
- **Sign in with ChatGPT:** use your own ChatGPT plan as a brain, without an API key. You sign in on OpenAI's page, and Atlas adds it only after your clear yes, because that work leaves this PC.
- **Sign in with Grok:** use your own SuperGrok or X Premium subscription as a brain, through Grok Build, xAI's own program, which you install first. The same clear yes is needed.
- **Shared Model Split:** a model that is too big for one PC runs on the graphics cards of several PCs in your pool together. Both owners must say yes, and the owner of a lent card can take it back at any moment.
- Repaired: the report of a helper is no longer lost when the other helpers need much longer.
- Repaired: when Atlas tries out a page, dates, times and colors are filled in correctly.
- Known: Shared Model Split was tested with the real engine on processors on one computer, and not yet with two real graphics cards or over a real network.
- Known: signing in with ChatGPT and Grok was tested with stand-ins for OpenAI and xAI, and not yet with a real account.

## 0.1.0-beta.2 (2026-12-24)

- **Atlas Proof:** say what you want made and agree once on what "done" means. Atlas writes a sealed exam from that, and hands over only work that passed it, with a card that says what was checked and what was not.
- **Point at it:** click a thing in the live preview to talk about it, and let Atlas fix the faults a page ran into.
- **Pictures in a request:** paste, drop or choose a picture in Ask Atlas, for a model that can see.
- **Project tests:** a model can run a project's own tests and sees what failed and where.
- **Know-how sheets:** short tested notes a model reads before it writes games, music, drawings and scripts. A project can add its own.
- **Lines about a web page are checked by Atlas itself** on a freshly opened page before they are ticked.
- **Atlas tries a page before it repairs it:** the keys, the space bar and the buttons you name are tried first, so the model starts with what is really broken. After each new version Atlas tries them again.
- **Hidden buttons are noticed:** a try says which clickable things lie behind others and cannot be clicked.
- Repaired: falling snow, or a button that only looks pressed, no longer passes for lights that changed.
- Repaired: on a graphics card with 8 GB, a model of about 9B gets enough memory to work on files, so it can help from a second PC.
- Repaired: running a project's tests works on Windows where scripts are not allowed.
- Repaired: saving a file keeps the capitals in its name.
- Safety, Linux and macOS: a folder that was swapped for a new one is noticed before the background service gets access to it.
- Known: Atlas Proof can still write a check that is itself wrong, and then turn down work that is fine. A repair is being made for the next beta.

## 0.1.0-beta.1 (2026-12-24)

- The first version that installs from one file: a Setup file for Windows, a `.deb` and an AppImage for Linux, with the engines for NVIDIA, AMD, Intel and no card inside.
- `atlas-server` for a Linux computer without a screen, used from a browser on another computer over SSH.
