# Atlas Proof: work that has to pass a sealed exam before you get it

First published: 24 December 2026, by NightCurrent Labs LLC, together with the code that does it. This document describes the
method in enough detail that somebody else can build it, and the variations we thought of. It is meant as a public disclosure.
Most of the parts are older than this. [What this builds on](#what-this-builds-on) names them, with sources.

## The problem

A model that runs on a home computer can say "done" about work that does not work. Asking the same model to look at its own
work may not help: it can make the same mistake twice, or simply agree with itself. A person then finds out by trying.

Computer time at home, on the other hand, costs little. A model can try many times during the night. What is needed
is something that can tell a good try from a bad one, that the working model cannot talk its way past, and that leaves evidence
somebody else can check.

## The method in short

1. **Agree once.** The owner's wish is turned into a short list of what "done" means, in plain sentences, with a name for every
   part. The owner reads it, can change the sentences, and says yes.
2. **An exam, before the work.** A model writes checks from the agreed list alone. It is never shown any of the tries.
3. **The exam is tried out itself**, so that checks which prove nothing, or that the examiner answers differently the second time,
   are thrown away. Sample answers take it too, and a check that they all fail has to be borne out by the plan. This finds many wrong checks, not all.
4. **Sealed.** The exam gets a fingerprint before the first try. An exam that is changed later no longer fits that fingerprint.
5. **Mostly secret.** The working model is shown about a third of the checks as examples. It is never told what the rest are, how
   many there are, or how they went.
6. **Many tries.** Each try is opened in a closed test room, and program code (not a model) marks it.
7. **Only what passes everything gets a card.** The signed card says what was checked, what was not, and who did what. When nothing
   passes, the owner is told so and can still look at the best try, without a card.
8. **Anyone can check again.** The file holds the work, the exam and the card. Another Atlas checks the signature and the
   fingerprints and runs the same exam once more on its own computer.

## Each step in detail

### 1. The agreed list

The plan is data: a title, the kind of work (a web page in one file, or a set of JavaScript functions in one file), up to 12
sentences that say when it is done, and the names of up to 24 parts. A name says what the part is (button, field, choice, output,
area, function) and what it means, for example `count (output): how many books are lent, only the number, starts at 0`. A plan for a
page needs at least one output or area, or nobody could see a result.

Before the owner sees it, the model follows its plan step by step, from the start to every way it can end, and corrects what does not fit
together. A corrected plan is followed once more. We added this after a plan for a brick breaking game said both that Start sets everything back and
that Start goes on after a lost ball. The game did the first, the exam had no check about it, and the work passed.

On our screen the owner can change, add and remove sentences. The names are shown in the Detailed view and cannot be changed there.

The names are what makes it possible for two models to work apart. The one that writes the exam and the one that does the work
never speak to each other. What they share is the agreed list with its names: on a page the names are the ids of the elements, in a
file of functions the names of the functions. The working model also gets the owner's own words and the open checks (step 5). The
examiner gets neither the owner's words nor any of the tries. For a check that its own samples fail (step 3) it is told what the sample showed.

### 2. Checks are data, never program code

A check is one plain sentence for the owner and a list of steps from a short, fixed list:

| Does something | Looks |
|---|---|
| click a part, or a thing in an area (by its place or the words on it), once or several times | a part, or the page, shows these words (or does not). Upper and lower case count as the same. Or a part is empty |
| type in a field (replaces what is there) | the first number in a part is equal to (within 0.005), more or less than a value |
| choose from a list | how many things (child elements) are in a part: equal, more or less |
| press a key, several times, or hold it | a part looks different than when this check last looked at it, or began (or does not) |
| double click, or click with the right button | a part moved since then: left, right, up, down or anywhere (or did not) |
| drag a part onto another, or a slider to a share of its width | |
| close the page and open it again | |
| wait, at most 5 seconds | |

For functions there is one step: call this function with these values, and the answer must be this. Values are JSON, and numbers may
differ by one part in a billion.

Because a check cannot hold code, an exam written by a model, or sent by a stranger, can do nothing except these steps, inside the
test room. Each check starts with the work freshly opened and nothing stored, so checks do not depend on each other. A check has at most 16 steps, and
its waits and presses may add up to 60 seconds. A look that fails is tried again for about a second, as a person looks twice. A look can
also be told to wait up to 30 seconds until something is so (`see lives = 2 within 15 s`), for what comes by itself.

When a check closes the page and opens it again, what it stored (local storage, IndexedDB, cookies) is still there and what it only
had in mind is gone, so "it remembers my list" can be checked. Right after that, "looks different" is measured from the moment before
the page was closed. As soon as something is done there, waiting included, it is measured from the moment it was opened again.

The model writes one line for each step (`click lend x2`, `see count = 2`) instead of a data format. In our first pilot most page
exams a small model wrote in a data format could not be read. We have not measured the lines on small models. A line that is broken
costs one check instead of the whole answer. When an answer is cut off, the checks before the cut are kept, and the last one only if
what is there of it can be read. A step that could mean two things drops its check.

The reader is strict once the steps have begun: a line it does not know drops the check, because without that line the check would mean
something else. Talk is allowed before the first step, and from an empty line until the next step. There an unknown step is only known by a list of usual
words (`scroll`, `select`, `repeat` and others). A number over a limit drops the check too: `wait 9000` is not made into 5000. Some lines
can still be read in another way than they were meant, for example `see state = playing or over`, which looks for exactly these words.
The filters below come after the reader and may catch it.

### 3. The exam is examined

An exam with one wrong check turns all good work away, and an exam that checks nothing lets all bad work through. So before the
exam is sealed, its checks go through these steps:

- **Working first.** The model is told to write out what the plan says will happen, with every sum, before it writes the expected
  value. It is asked for 12 checks.
- **Rules without a model.** A check that uses a part that was not agreed or never looks at anything is thrown away. On a page, so is
  one that does nothing before it looks (only waiting counts when it looks for a change), and one that counts things in an area the
  plan calls a canvas or drawn.
- **The work that does nothing.** Atlas makes, without a model, a page that has every agreed part and does nothing (outputs show 0),
  or functions that give nothing back. A check that this passes proves nothing and is thrown away.
- **The page as it is at the start.** The model says, from the plan, what every part shows when the page has just been opened, and Atlas
  makes a page that shows this and does nothing. A check that this passes looks only at something that stays as it was. An exam may have
  three of those, and at least three of the other kind. We added this after a brick breaking game whose exam would have passed a game with
  dead arrow keys. For things that move by themselves the plan must now also say what surely happens, and by when, if nobody steers.
- **Two answers.** The checks are turned into questions, without the sentence of the check. The same model, in a new conversation,
  works out from the plan what must be seen. A check stays only if both answers are the same. For exact numbers, counts and the
  answers of functions the expected value is taken out. For words, "more", "less" and "changed" the question is yes or no
  (`Does message show "Write a book first"? yes or no`), so it still names what is looked for and is a weaker test.
- **Does it do what it says?** The owner reads the sentence of a check, not its steps. So the model is asked for each check whether the
  steps bring about what the sentence speaks of. "Start works after the game is over" is thrown away when no step makes the game end.
- **Sample answers.** A model makes a sample answer from the agreed list alone and it takes the checks. A second one takes those that the
  first one failed. Samples are never shown to the working model, are never handed over and get no card. A check that a sample passes stays. For one that no
  sample passes, the model is asked, in a new conversation, who is right: it gets the plan, the steps, what the check expects and what the
  sample showed, as A and B in random order, without being told which is which. The check stays only if the plan bears it out. If the plan leaves it open, or bears out the sample, it is thrown
  away. A failed sample alone is never the reason, because samples can be wrong too. A sample that does not open or passes nothing is not counted, and if none
  can be made the exam goes on without this step.
- **A stricter round.** Once there are 6 checks or more, the model is asked one last time. It picks the four sentences
  that are easiest to get wrong, names how somebody could get them wrong without noticing (a limit that is passed, something done a second time, an old value that stays), and
  writes 4 checks that such work fails. These go through the same filters.

Each check also names the sentences of the plan it is about. That is the examiner's own word and is not tested. The stricter round is
told which sentences have none yet, and those that still have none in the end are listed on the card as not checked. If the examiner
left the sentences out of any check, the card says nothing about this.

What was thrown away goes back to the model with the reason, and it writes others, up to four times. Fewer than 6 usable checks is no
exam. The most is 24.

None of this makes an exam right. A model can give the same wrong answer twice, and one wrong check in the secret part turns away
every good try. That is why the owner can read the exam afterwards and take a check out (step 8).

We worked out one more filter on paper and do **not** use it: dropping checks that no try passes. In our first experiment that would
have handed over six results, five of them wrong. Bad tries fail the good checks too. The sample answers above differ in this: what they fail
is only a reason to ask the plan again.

### 4. The seal

The exam holds the fingerprint of the plan, the checks, which of them are open, and a random number of 24 bytes. Its SHA-256
fingerprint, over a fixed way of writing JSON, is recorded before the first try and shown on the screen. The random number is there so
that the fingerprint can be shown at once without giving anything away: nobody can guess checks and compare fingerprints.

The record is kept on the owner's own PC, together with the time. It keeps the exam and the work honest against each other, and Atlas
refuses to go on with an exam that does not fit it. Somebody who can change Atlas's files or program could make a new exam and a new
record. Only a fingerprint that was given to somebody else before the work shows more (see Variations).

### 5. What the working model gets to know

Open checks, about a third and at least two, picked at random, are shown to it with their steps. The rest is secret. Two rules keep
it that way:

- **Marking in two rounds.** In the first round the test room is given only the open checks. Whatever goes wrong there (errors of the
  page, failed checks, what was seen instead) may be given back to the model to mend its work. Only work that passes this round is
  marked with the whole exam, and that ends the try, whatever comes out.
- **No trace in the prompts.** That secret checks failed is not told either. For the same open checks and the same answers of
  the model, every prompt is the same, to the letter, with 4 secret checks or with 12, passed or failed. A test in the code holds us to
  that. One thing remains: about a third of an exam is open, so a model that knew this could guess its size from the number of open checks.

Without this, a model could write work that satisfies the checks instead of the wish. The secrecy is towards the model. After the
tries have ended the owner sees the whole exam, and a card holds all of it, so an exam is used for one piece of work only.

### 6. Tries

A try is a fresh answer and up to two mends. Each try starts from nothing, so that one bad idea does not spoil the rest. The
temperature goes through a fixed row of eight different values. Tries go on until one passes everything, or until the number or the
hours the owner allowed are used up (at most 200 tries and 24 hours at a time), or the owner stops it. A try that is under way when the time ends is
finished. A model or test room that fails three times in a row ends the run. Tries are ordinary jobs with a low priority, so the
owner's other waiting work goes first.

The five best tries are kept. When the tries end without a pass, those of the three best that never got to the whole exam are marked
with it, so that the owner sees how far they came. No model is told.

When three tries in a row fail the same one or two checks and pass the others they took, Atlas stops and asks the owner to look. Either
the work has a stubborn fault or the check is wrong. Atlas does not decide that by itself, and the working model is told nothing. If the
owner says to keep trying, Atlas does not stop for the same checks again.

Besides the exam every page has to pass five basics that need no model: it opens without errors, something can be seen, it does not
freeze, it needs nothing from the internet, and every agreed part is there. Functions have four: all but "something can be seen".

### 7. The test room

The work is taken to be hostile. It runs in a program of its own (Chromium in Electron) with the browser's sandbox on, a fresh
session in memory for every check, and no way to the network, files, permissions, downloads or other windows. The room first tries
itself: if the sandbox is not on, no work is opened and Atlas says why. [SECURITY.md](../SECURITY.md) says what was tested on which system.

Clicks, dragging, typing and keys are real input events of the browser, not calls of the page's functions. Date, colour and slider fields and
choices in a list are set directly, with the events a page expects. What the page shows is read from a separate world inside the
browser, with functions kept from before the page ran, so a page cannot fake what is read by changing the browser's own functions.
Expected values stay outside: they are compared in the room's own program and never sent into the page.

A page that does not answer for 4 seconds, uses more than 700 MB, or keeps more than 1.6 processor cores busy for
twelve seconds in a row is closed, and the check fails. It runs with a lower priority than the rest of the PC.

What the room does not stop, as built now:

- Work can find out that it is in the test room, for example from the address it is opened at, and behave differently there.
- Words of a message box (`alert`) count as shown on the page, although no box comes up in the test room.
- Text in the colour of its background, or too small to read, counts as shown.
- Functions are called in the work's own world, and their answers are turned into JSON there. Work that changes `JSON.stringify` can
  change the answer that is compared. It does not learn the expected value.
- A page that keeps the processor busy only now and then stays under the limit above.

So the room protects the PC, and it makes cheating harder. It does not make cheating impossible.

### 8. The card

The card holds the wish in the owner's words, the plan, the whole exam, the fingerprints of the exam and of the work, when the exam
was sealed and when the first try began, how many tries there were and which one won, which models wrote the work and the exam and on
which PC, the result of every check, and what was **not** checked. It is signed with an Ed25519 key that each Atlas makes for itself.

The list of what was not checked always says that nobody judged the looks, that only the listed checks were made, and that
nobody looked for bad intentions in the code. It also says that a model wrote the exam and can be wrong or, if the same model or one
of the same family wrote the exam and the work, that one mistake can be in both. Atlas works these sentences out again when it reads a
card, and refuses a card that says something else. They follow from what the card says about models, PCs and checks taken out. A
dishonest sender can state other facts there and sign them.

If the owner finds that a check is wrong, the check can be taken out after the tries have ended without a pass. At least one has to
stay. The sealed exam stays as it is, the kept tries are marked again without asking a model, and the card names what was taken out
and that the owner did it. A try that now passes all the rest gets the card. On our screen only checks that none of the kept tries
passed can be taken out.

### 9. How closely the exam looks

An exam that lets everything through looks just like a good one on the card. So once work has passed, Atlas breaks copies of it on purpose, by
rule and without a model: a + becomes a -, a limit moves by one step, a number is one off, a condition is turned round, "and" becomes "or", a step is left out, a
button does nothing. Each copy has one such fault. Up to 20 copies take the same exam in the test room, each only until something fails, for two
minutes at most in all. The card then says for example "Atlas broke copies of the finished work in 20 small ways. The exam noticed 15."

Copies that do not parse do not count, and neither does one that could not be finished in time. With fewer than 5 copies nothing is said.
Nobody waits for this: the work and its card are handed over first, and the card is signed again when the number is known. If it is
stopped or fails, the card says that it was not measured. The number never reaches a model, and it never counts against the work.

It is a rough sign and not a share of the truth. Some of these faults change nothing anybody could see, so an exam need not notice them all, and
noticing them all does not mean that it would notice every mistake a model makes.

### 10. Checking somebody else's proof

A proof file is read strictly: every field is rebuilt from the known ones inside fixed limits. Then Atlas checks the signature, that the
work and the exam have the fingerprints on the card, that the exam belongs to the plan and, by the times on the card, that it was
sealed before the first try. Then it runs the exam again in its own test room, without the checks that were taken out.

The signature shows which key signed the card. No name is tied to a key: whoever receives it has to know whose key it is. Anyone can
change a piece of work and sign a new card with a key of their own. The signature does not show that the PC was honest: the
times, the number of tries, the models and that the exam was secret are that PC's own word. The part that needs no trust in the sender
is reading the exam and running it again.

### Exact forms, for building it

- **JSON for fingerprints and signatures:** no spaces, the keys of every object in order, fields without a value left out, UTF-8.
  A fingerprint is the SHA-256 of that text as hexadecimal.
- **Exam:** `v`, `planPrint`, `seal` (the random number), `checks` (each with `id`, `says`, `steps` and perhaps `of`), `open` (ids).
- **Fingerprint of the work:** over `{ kind, content }`, so the kind counts too.
- **Signature:** Ed25519 over the JSON of the whole card without `sig`. The card holds the public key, so it is covered as well.
- **Proof file** (`.atlasproof`): `{ atlasProof: 1, card, work }` as JSON. The work may have 2 MB.
- Every field is in `src/core/proof/types.ts`, every prompt in `src/core/proof/exam.ts`.

## What we measured

We wrote thirty small jobs with correct solutions made by hand, two quietly broken versions of each, and truth checks no model saw
(`tools/proof/`). The first two runs used ten of them each. Nine jobs were the same in both.

| | First run: Qwen 3B working, Gemma 4B examining | Second run: Qwen4 35B doing both, with the lines and the two answers |
|---|---|---|
| Jobs | 10 | 10 |
| Right with the very first answer | 1 of 10 | 10 of 10 |
| Checks that fail a known correct solution | 74 of 104 | 0 of 108 |
| Got a card | 0 of 10 | 10 of 10 |
| Got a card although wrong | none to count | 0 of 10 |
| Right work turned away | 1 of 10 | 0 of 10 |
| Broken versions that no correct check catches | 17 of 20 | 6 of 20 |
| Checks thrown away: the work that does nothing passes | 8 | 11 |
| Checks thrown away: two different answers | not used yet | 5, of which 3 were really wrong |

Read this with care.

- These are few and small jobs, with one seed and plans settled by hand. 0 of 10 can still mean up to 28 in 100 (95% range).
- The two runs differ in the models *and* in the method and settings. In the first the engine forced the exam into the data format, a
  try had one mend and an answer 2500 tokens. In the second it was two mends and 12000 tokens, with thinking. So they do not show
  what made the difference. The work that does nothing was used in both.
- In the second run every first answer was right, so it does not show that many tries help. No run has shown that yet.
- The stricter round was added because of the 6 of 20 and is not in these numbers. It was written after seeing those faults, so the same jobs
  would not be a fair test of it.

### Twenty more jobs

After that the method was changed many times, so the same ten jobs were no longer a fair test. The other twenty of the thirty had not been used since, except one in the very first run. They ran on one
version from start to finish: Qwen4 35B for the exam and the work, thinking on, 12000 tokens for an answer, one seed. The exams took 135 minutes, the tries 16.

| | Twenty new jobs |
|---|---|
| Right with the very first answer | 17 of 20 |
| Right after the repairs inside the first try | 19 of 20 |
| Got an exam | 17 of 20 |
| Got a card | 16 of 20 |
| **Got a card although wrong** | **1 of 16** |
| Right work that ended without a card | 4 of 20 |
| Checks that fail a known correct solution | 4 of 204, in 3 exams |
| Broken versions that no correct check catches | 7 of 34 |

What this says, plainly:

- **On small jobs a good model was right most of the time without an exam.** 17 of 20 first answers were right, though the worker had seen the open checks before it
  answered. The exams held back more right work (4 jobs) than wrong work, and they took most of the time.
- **The checks helped with repairs.** Two of the three wrong first answers were put right after the model was told what failed.
- **The wrong card** was a snake game that says "Game over" before the first game has begun. The plan did not say what it shows then, and no check looked.
- **The four without a card:** for three jobs the examiner never wrote enough usable checks. Proof itself stops there and starts no work. For these three the experiment
  asked for the work once anyway, without any checks, to compare, and those answers were right. In the fourth two wrong checks turned away five right tries.
- 1 of 16 is a small sample. The true share of wrong cards can be anything from 1 to 28 in 100 (95% range).
- Nobody has measured yet whether an exam pays off on larger jobs, where a first answer is wrong more often. That is where we expect it to, but this is a guess.

Three things were changed because of this run and are not in its numbers: a second answer that was cut off is asked again in smaller parts, the stricter round
is shorter (it was cut off in most jobs), and a check fills in every field again before each press.

Four of the jobs that had trouble were then tried again. This is no fair test, because the changes were made for them. The two wrong checks about a tip calculator
and the one about a shopping list were gone, and both got a card. One job still got no exam. The guessing game got worse: 12 of its 16 checks were wrong, because one new rule in the prompt was badly
worded. With better words, in one more run of four jobs, it was 2 of 12 there and 3 of 57 over all four; three of the four got a card, all on right
work. The two in the guessing game could not be passed by any work. Atlas now throws that kind away by itself. So how a prompt is worded
still decides a lot, and a wrong check that the model believes twice is not noticed.

### Sample answers before the seal

We looked at 41 real first answers to these exams. Whenever right work failed a check, the check was wrong. So sample answers now take the exam
before it is sealed, and the plan settles what they fail (step 3). Both parts were tried with Qwen4 35B on the same graphics card.

**Settling alone.** 143 disputes between a check and a page, whose right side we know (`tools/proof/disputes.ts`). We wrote most of them ourselves:

| The right side is | Decided rightly |
|---|---|
| the check | kept 76 of 83 |
| the work, so the check is wrong | thrown out 29 of 30 |
| neither, the plan leaves it open | thrown out 28 of 30 |

Six of the seven right checks that were lost were in two answers that ran out of room and settled nothing. Atlas now asks such cases again, two at a time. That was
added after this test, and these two questions were not asked again.

**Whole exams.** Six jobs that had made trouble before, once each: guess, clock-text, hangman, slide-row, tip-page and shopping. All six got a card on the first try and all six
results are right by the hand-written truth. Of 83 checks one was wrong: with 0 people the tip page should show nothing, says the check, and the plan
does not say so. The settling went wrong on just this point. In these six exams the new step threw away a single check, and that one was wrong. It costs time: an exam took 2½ to 7 minutes.
Two of twelve broken versions got through, both of hangman, whose exam never plays until the game is lost.

These are few jobs, run once, and the step was made with their faults in mind. They show that it does no harm there. How much it helps on new jobs is not measured yet.

### Whole jobs, from one sentence to the card

Qwen4 35B did everything here, on one PC with one graphics card: it planned, wrote the exam and made the page. Each wish was one or two sentences.
Afterwards the page was played or used by hand, with a real mouse and keys.

| | Time | Checks | Card | What we found by hand |
|---|---|---|---|---|
| Snake | 9 minutes | 13 | first try | Plays well. No check looked at eating. |
| Bricks | 9 minutes | 11 | first try | **Wrong:** one missed ball started the whole game again. The plan contradicted itself there, and no check looked. |
| Memory cards | 7 minutes | 12 | first try | Works. No check found a pair or won. |
| Budget planner | 5 minutes | 10 | first try | Works with the mouse. **Wrong:** Enter always counts as Add, even on a Delete button. No check pressed Delete. |

After that the plan got a second look, and the test room learned to wait for things and to press "Delete in the second line". Then we tried two again, one of them twice.
This is not a fair test of the changes, because they were made for just these faults:

| | Time | Checks | Card | What we found by hand |
|---|---|---|---|---|
| Bricks | 16 minutes | 8 | first try | Right now. But the exam was nearly empty: no check broke a brick or lost a life. |
| Budget planner | 9 minutes | 15 | first try | Four checks press Delete, and it takes out the right line. Enter is still wrong, and 0 and minus amounts are taken. |
| Bricks, once more | 28 minutes | 8 | first try, after two repairs | The best one: played by hand to a win. The exam broke bricks, lost a life, and made the model repair a real fault. After Start, Space or Enter still begins again by mistake. |

We then broke that last game by hand in three ways and gave it the same exam. It noticed that a lost ball cost no life. It did not notice
that the arrow keys did nothing, nor that the game never ended. So checks can now also see which way a part moved, and wait longer.

With that, and with the shorter stricter round, bricks was made one last time: 27 minutes, 13 checks, a card on the third try. It was won by hand
with the arrow keys and we found no fault. The same three broken copies were made of it, and its exam noticed all three. The first of the two tries turned away was
turned away unfairly, because a check counted the bricks half a second after the start, and one was already gone. (It was a poor game anyway: over in two seconds.)

So a card did not always mean that everything was right. What went wrong in the first seven runs was always something the exam did not look at.

How closely an exam looks (step 9), tried with the correct solutions of all thirty jobs and their hand-written truth checks as the exam
(`tools/proof/strength.ts`), once, on a shared computer with four cores:

| | 12 jobs with functions | 18 jobs with pages |
|---|---|---|
| Faults noticed | 184 of 193 | 276 of 340 |
| Time for one job, middle and longest | 10 and 16 seconds | 44 and 120 seconds |

We looked by hand at 15 of the 73 that were not noticed. Five change nothing anybody could see, one makes a stopwatch wrong by a
thousandth, and nine are real faults that the hand-written checks miss, for example a game that is over after the first apple. The three games that
move by themselves did worst: 7 of 16, 11 of 20 and 11 of 20.

## What it does not do

- It does not prove that work is right. It shows that the work passed these checks.
- Anything nobody thought of is not checked. How it looks is not judged.
- With one model for the exam and the work, one misunderstanding can be in both.
- An exam can hold a wrong check. Then good work is turned away until the owner takes that check out.
- It does not stop work that is made to cheat the test room (step 7).
- It works for things that can be tried out. It does not work for a letter or a picture.

## What this builds on

We do not claim that any single part is new, and we have not made a full search. This is what we found and read about, and what is
different here.

- **Tests before code, tests for models.** Giving a model the tests with the task helps it: *Test-Driven Development for Code Generation*
  (Mathews and Nagappan, 2024, [arXiv 2402.13521](https://arxiv.org/abs/2402.13521v2)). Here only a third is given, on purpose.
- **Models that write the tests.** *CodeT: Code Generation with Generated Tests* (Chen and others, 2022,
  [arXiv 2207.10397](https://arxiv.org/abs/2207.10397v2)) picks among many answers with tests the model wrote. *AgentCoder* (Huang and
  others, 2023, [arXiv 2312.13010](https://arxiv.org/html/2312.13010v3)) has a separate tester that is not shown the code, and gives
  failures back to the programmer. Here failures of the secret checks are never given back.
- **Agreeing on what is meant.** *Interactive Code Generation via Test-Driven User-Intent Formalization* (Lahiri and others, 2022,
  [arXiv 2208.05950](https://arxiv.org/abs/2208.05950v2)) asks the person about generated tests. Here the person agrees to plain sentences.
- **Which generated tests are wrong.** *Toward Automated Validation of Language Model Synthesized Test Cases using Semantic Entropy*
  (Taherkhani and others, 2024, [arXiv 2411.08254](https://arxiv.org/html/2411.08254v2)) uses how sure the model was. *Consistency Meets
  Verification* (Taherkhani and others, 2026, [arXiv 2602.10522](https://arxiv.org/abs/2602.10522)) asks several times and keeps the most
  common test. Our second answer is a relative of these: the same steps as a question, without the first answer where that can be done.
- **Held-out tests.** *EvilGenie: A Reward Hacking Benchmark* (Gabor, Lynch and Rosenfeld, 2025,
  [arXiv 2511.21654](https://arxiv.org/html/2511.21654v1)) keeps some tests back that the agent is not told about. *SpecBench* (Zhao and
  others, 2026, [arXiv 2605.21384](https://arxiv.org/abs/2605.21384)) measures the gap between seen and held-out tests. Programming
  contests have long done it too: first a part of the tests, the full set after the round ([Codeforces, explained by a
  user](https://codeforces.com/blog/entry/133094)). Those measure models or people. Here it decides about one piece of work for one owner.
- **Many tries and a judge.** *Training Verifiers to Solve Math Word Problems* (Cobbe and others, 2021,
  [arXiv 2110.14168](https://arxiv.org/abs/2110.14168v1)) makes many answers and takes the one a trained model ranks highest. Here the judge is
  a program that runs checks, and it can say that none is good enough.
- **Tests that must fail bad work.** Mutation testing measures tests by faults put in on purpose: *Mutation Testing Advances: An Analysis
  and Survey* (Papadakis and others, 2017, [PDF](https://mutationtesting.uni.lu/survey.pdf)). The work that does nothing is one very simple case of it.
- **Properties and random values.** *QuickCheck: a lightweight tool for random testing of Haskell programs* (Claessen and Hughes, 2000,
  [entry](https://researchr.org/publication/ClaessenH00)). Not used here: our checks are single examples.
- **Commit first, show later.** *Practical and Provably-Secure Commitment Schemes from Collision-Free Hashing* (Halevi and Micali, 1996,
  [page](https://people.csail.mit.edu/shaih/pubs/hm96.html)). Our seal is the plain everyday form, a hash with a random number inside,
  not their scheme. A [page on sealed commitments](https://falsify.dev/answers/sealed-commitment-confidential-criteria-public-timestamp/)
  (falsify.dev, 2026) describes sealing the criteria of an evaluation by hash, and adding a public time stamp, which we do not have.
- **Sealed tests with certificates.** The closest we found is *Certificate Transparency for ML Benchmarks* (Shan and others, December 2026,
  [arXiv 2612.10314](https://arxiv.org/abs/2612.10314)): a hidden benchmark is committed to before the run, and the result gets a
  certificate in a public log, from protected hardware. That is stronger about who ran what. It rates a model on a benchmark that stays
  hidden. Here a small exam is written for one wish and shown at the end, so that anyone can run it again on an ordinary PC.
- **Records an agent cannot edit.** *Truthgate: Checking Coding Agents Against a Record They Cannot Edit* (Ghosh, 2026,
  [arXiv 2611.23335](https://arxiv.org/html/2611.23335)) signs what an agent really did, outside its sandbox, and runs hidden tests.
- **Signed statements about software.** *in-toto: Providing farm-to-table guarantees for bits and bytes* (Torres-Arias and others, 2019,
  [USENIX Security](https://www.usenix.org/conference/usenixsecurity19/presentation/torres-arias)), whose attestations have a
  [form for test results](https://github.com/in-toto/attestation/blob/v1.0.2/spec/predicates), and [SLSA 1.2](https://slsa.dev/spec/v1.2/onepage)
  (Open Source Security Foundation), about how something was built. Our card is a form of its own. It adds the exam itself and what was not checked, and it has none of
  their rules for keys and build machines.
- **Work that carries its own evidence.** *Proof-Carrying Code* (Necula, 1997, [entry](https://bibtex.github.io/POPL-1997-Necula.html)) and
  *Safe Kernel Extensions Without Run-Time Checking* (Necula and Lee, 1996,
  [PDF](https://web.eecs.umich.edu/~bchandra/courses/papers/Necula_PCC.pdf)): the receiver checks a formal proof that comes with the program. We share the idea that the
  receiver checks for himself. But our "proof" is an exam that was passed. It is not a proof in the mathematical sense.

What Atlas Proof does is put these together for one person at home: an agreed list, an exam as data that is examined itself, a seal,
secrecy that holds in every prompt, a closed room, and a card that says what was not checked and that others can run again.

## Variations

We consider these part of the same idea, and describe them here so that they are free for everyone to use. What is built is said first
in each part. **Everything else in this section is not built.**

**What is asked for.** *Built:* one web page in one file, or one file of JavaScript functions, from a wish in words. *Not built:* a wish given as a
picture, a sketch, speech, an example or an existing program that must be matched. Questions back to the owner before the list is made.
Several lists to choose from. A list that several people agree on. A change to work that exists, with an old exam that must
still pass and a new one for the change.

**Who writes the exam.** *Built:* the owner chooses any text model Atlas has: the same one, one of another family or maker, on another PC, or on the
internet. *Not built:* several examiners whose checks are put together, or kept only when others agree. A person who writes or approves some
checks. An exam taken from a library, or from an earlier proof of similar work. An exam made from a formal description or from a
program that already does it right.

**How an exam is examined.** *Built:* the filters in step 3, and counting how many copies broken by rule the exam notices (step 9). *Not built:* the second
answer by another model, or by several with a vote. Broken versions made by a model, and asking for more checks until enough of them are caught. A known correct small example. Checks compared across several independently written tries. Running each check several
times and dropping those that do not always come out the same. How much of the code the checks reach. A score for each examiner that is
kept over time. A warning before the seal when a check depends on speed or luck.

**What a check can be.** *Built:* the steps in step 2. *Not built:* pictures compared, sounds, how long something takes, how much memory it uses, whether
it can be used with a keyboard or a screen reader, properties that must hold for many random values, relations between two calls when the right
answer is not known, comparing two works with each other, a mathematical proof, checks of files, databases, web services, command line
programs, whole projects, spreadsheets, documents, 3D models, circuits or the moves of a robot, in a fitting closed room or simulator.
A model that looks at pictures as one check among others, named on the card as a judgement. Checks that count for more or less, or a
pass mark below everything, when the card says so.

**Where it is tried.** *Built:* one closed room, Chromium in Electron. *Not built:* a container, a virtual machine, WebAssembly, another browser, a phone, several rooms whose
results must agree, real devices. A room that looks like an ordinary browser to the work. Trap checks that show whether work behaves
differently when it is tested. Marking in protected hardware.

**How secrecy is kept.** *Built:* about a third open, picked at random, the same for every try. *Not built:* any other share, none or all. Checks opened one after another as tries
fail, with new secret ones in their place. Only the kind of fault or only a count given back. Another exam for each try. Checks with
values drawn at random at the time of marking. The exam held by another PC or another person, who marks the work without giving the exam away. The
exam encrypted until the end, for example with a key split between several people or opened by time.

**How it is sealed.** *Built:* SHA-256 with a random number, recorded on this PC, and an Ed25519 signature. *Not built:* any other hash or signature. The fingerprint given to
other PCs, a public log, a time-stamping service, a blockchain or an e-mail before the work starts, so that the time does not rest on one
PC. Every try recorded in a chain, so that none can be left out. A tree of fingerprints, so that single checks can be shown and the others only named. Keys in
the computer's security chip, statements from the hardware about what program ran, and keys tied to a name. The card written in a
common form such as an in-toto statement.

**How tries are made.** *Built:* one after another with one chosen model, on this PC or another. *Not built:* many at once on several PCs. Several different models taking
turns or competing. Going on from the best try so far. Putting together parts of several tries. Cheap models first and larger ones when
those fail. Work by a person, or by any program, marked by the same exam: nothing in the method needs the worker to be a model. A wish split into parts,
each with an exam of its own, and one for the whole.

**What is done with the results.** *Built:* the proof file, checked again by hand on another Atlas. The steps can be started by a program that holds the
owner's key, through Atlas's local address. *Not built:* the card as a condition: for a merge, a payment, a release, or for an agent that may use another agent's
work only with a card. Proofs that build on other proofs. A PC that checks proofs for others, and several of them signing one card. A card that is taken
back or runs out, and exams run again when a browser or a library changes. A card that leaves out names or the wish. Tries and their
marks kept as material to train or choose models with, with the owner's consent. A public place where proofs can be found and checked
again.

## Where it is in the code

`src/core/proof/`: `types.ts` (all the shapes), `exam.ts` (plans, checks and prompts), `run.ts` (writing the exam, tries), `marker.ts` and
`src/marker/room.cjs` (the test room), `card.ts` (signing, reading and checking again), `strength.ts` (breaking copies on purpose),
`proof.ts` (keeping and running proofs). `src/core/parts/proof.ts` holds the addresses the screen uses, and the screen is `src/ui/proof.js`.
The tests are `test/proof-exam.test.ts`, `test/proof-room.test.ts`, `test/proof-six.test.ts` and `test/proof-strength.test.ts`. In `tools/proof/`,
`experiment.ts` is the experiment, `check-tasks.ts` tries out its jobs, `strength.ts` breaks their solutions, and `whole.ts` goes from a wish to a
file with a real model.
