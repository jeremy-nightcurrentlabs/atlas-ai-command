# Translating Atlas

Atlas speaks 25 languages. English stands in the code. Every other language is one file in `src/ui/words/`, with the English text on
the left and the translation on the right:

```json
"Stop now": "Jetzt stoppen",
"{1} files": { "one": "{1} Datei", "other": "{1} Dateien" }
```

## Correcting a translation

Change the right side in `src/ui/words/<language>.json`, then run:

```sh
node tools/words.ts tidy
```

It checks every translation and brings the short lists for invited people (`src/ui/member/words-<language>.json`) and for the owner's own phone (`src/ui/member/own-<language>.json`) up to date. If
you would rather not use git, open an issue that names the language, the text you saw and what it should say.

## After changing English text

A new English text shows in English until it is translated. Nothing has to be marked in the code.

- `node tools/words.ts` says how much of each language is there.
- `node tools/words.ts todo de` prints what German still needs.
- `node tools/words.ts add de new.json` checks new translations and puts them in.

## Rules for the words

- Write for a person who is not technical: short, plain and friendly sentences, in the way that good programs in your language
  speak. Say what the English means, not what each word says.
- `{1}`, `{2}` are parts that change: a number, a name, or another translated piece. Keep every one. Their order may change.
- A part in braces with a word in it, such as `{town}`, and commands, file names and addresses stay as they are.
- When a number needs several forms, give them by their name in the [plural rules](https://cldr.unicode.org/index/cldr-spec/plural-rules)
  of your language: `one`, `few`, `many`, `other` and so on. The first number in the text decides.
- A changing part cannot be bent to fit a sentence. Write the sentence so that its basic form fits, for example with a colon.
- Names stay: Atlas, Atlas Proof, Hugging Face, GitHub, ChatGPT, Grok, Tailscale, Matrix, and so on. "Mesh" and "Proof" are names of
  screens; translate them when a natural word exists.
- A brain is an AI model that Atlas can use. A person's own brain is not meant, but the picture is.
- A name of a button or screen in quotation marks must be the same as on that button.
- No long dashes, and no exclamation marks.
