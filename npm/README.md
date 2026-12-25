# Atlas AI Command

Run AI models on your own computer: chat, pictures, and help with your own files. Nothing is sent anywhere unless you choose that.

```sh
npx atlas-ai-command
```

Atlas starts and opens in your browser. Press Ctrl+C in the terminal to stop it. To keep it installed:

```sh
npm install -g atlas-ai-command
atlas-ai-command
```

For the newest beta, write `atlas-ai-command@next` in either line. With pnpm: `pnpm dlx atlas-ai-command`, or `pnpm add -g atlas-ai-command`.

## What you need

- [Node.js](https://nodejs.org) 24 or newer.
- Windows, macOS or Linux, on x64 or arm64.
- Ready-made engines, the parts that run the models, exist for Windows and Linux on x64 and for Macs with an Apple chip. On other computers Atlas works with models that run elsewhere, for example in Ollama or on another PC.

The engines are not in this package. Atlas downloads the right one when you use your first model, says so, and checks its fingerprint. This can be a large download, once.

## Options

| Option | What it does |
|---|---|
| `--port N` | The port on this computer. Without it: 4777, or a free one when that is taken. |
| `--data-dir DIR` | Where Atlas keeps its models, chats and settings. |
| `--no-open` | Does not open the browser, and says how to reach Atlas, also from another computer through SSH. |
| `--version`, `--help` | The version, and this list. |

## Good to know

- Atlas listens on `127.0.0.1` only, and every screen needs a sign-in key. The key is in the file `token` in the data folder.
- An installed Atlas app and this package use the same data, one at a time.
- The app with its own window can do two things more: try out web pages that a model made, and the test room of Proof. Get it from [atlasaicommand.com](https://atlasaicommand.com).
- Encrypted chat through Matrix needs a package that fetches its own program when it is installed. Newer versions of npm do not allow that by themselves. If Atlas says that the encryption part is missing, type `npm install -g atlas-ai-command --allow-scripts=@matrix-org/matrix-sdk-crypto-nodejs`.

The source code, the licence (MIT) and how to report a problem: [github.com/jeremy-nightcurrentlabs/atlas-ai-command](https://github.com/jeremy-nightcurrentlabs/atlas-ai-command).
