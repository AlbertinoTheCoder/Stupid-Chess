<div align="center">

<img src="public/assets/wN.png" width="70" alt="White knight">

# Stupid Chess

**The bot remembers playing a queen. You remember taking it.**

[Install for Windows](#install-for-windows) · [Run from source](#run-from-source) · [Pick a matchup](#pick-a-matchup) · [Review a game](#review-a-game) · [Run the tests](#run-the-tests)

</div>

A blindfolded language model gets a color, its conversation, and messages like `White played e4.` It never sees the board, legal moves, or engine evaluation. When it loses track of a piece, the game tries to play its answer anyway.

![A demo review showing Mittens spotting the mate after 3…Nf6](docs/review.png)

> **Try this position** · Pepper just played **3…Nf6**. White can finish with **4.Qxf7#**. Open **Retry move** and find a defense for Black.

## Install for Windows

**Windows x64 · current user only · no separate Node.js or npm install**

Close any existing Stupid Chess tabs or console server first. Paste this single command into PowerShell. It downloads and runs the installer from this project's [latest stable release](https://github.com/AlbertinoTheCoder/Stupid-Chess/releases/latest).

```powershell
& ([scriptblock]::Create(([Net.WebClient]::new().DownloadString('https://github.com/AlbertinoTheCoder/Stupid-Chess/releases/latest/download/install.ps1'))))
```

The installer verifies the game ZIP against GitHub's SHA-256 digest, starts the bundled Node.js server and Stockfish, creates a **Stupid Chess** desktop shortcut, and opens the game. Use that shortcut for automatic updates, including from v1.0.0.

Starting with v1.1.0, first launch sets up Mittens' local Piper voice and Ollama in the background. Stockfish works while downloads run. Existing Ollama installations and chat models are reused; if there are no chat models, the game downloads the approximately 3.4 GB default, `frob/qwen3.5-instruct:4b`. The game shows setup progress. If setup is interrupted or you're offline, it retries on launch. Speech is used only in Game Review.

The ZIP is a launcher payload. GitHub's source archives are for developers.

<details>
<summary><b>Updates, local data and rollback</b></summary>

- The desktop shortcut checks stable releases silently. A running game stays open. Close all game tabs, wait a few seconds and relaunch to apply a pending update. Offline launches use the installed version.
- Saves live in `%LOCALAPPDATA%\StupidChess\data\games.json`. Browser preferences live at `http://localhost:4747` in your browser profile. Keep the same profile and site data. To migrate a source checkout, close the game and copy your existing `data/games.json` into that folder before installing. Back up both files before replacing an existing save.
- Failed verification or startup keeps the last working build. For manual rollback, close the game and run the command below. The shortcut skips the rolled-back version until a newer stable release appears. Repeating the install command explicitly retries the latest release.
- Logs and previous builds are under `%LOCALAPPDATA%\StupidChess`. External AI accounts, Ollama model downloads and optional speech are separate.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\StupidChess\launch.ps1" -Rollback
```

</details>

## Run from source

Use Node.js 18 or newer, npm, and a modern browser.

```sh
git clone https://github.com/AlbertinoTheCoder/Stupid-Chess.git
cd Stupid-Chess
npm ci --ignore-scripts
npm start
```

Open [localhost:4747](http://localhost:4747) if the browser stays closed. On Windows, double-click `start.bat` after installing dependencies to run without a console.

**First game** · Select **Stockfish** and choose a strength. No account or language model is required. For a spectacle, open **Bot Vs Bot** and put **Bad Stockfish** on both sides.

## Pick a matchup

| Player | How it plays |
| --- | --- |
| Stockfish 18 | Sees the board. Native targets from 1320 to 3190 Elo. Lower presets down to 200 mix in legal mistakes and are uncalibrated. |
| Bad Stockfish | Searches each standard continuation to depth 6 and chooses its lowest score. |
| Ollama | Run Ollama with a local chat model installed. Compare thinking on and off. |
| Codex CLI | Sign in with `codex login`. Choose a model and reasoning effort per side. |
| Cursor CLI | Sign in with `agent login`. Each player has its own CLI session. |

CLI providers use your existing account and can consume plan usage. In **Bot Vs Bot**, set the delay, pause the match or step back through its history. Three consecutive void turns by the same bot pause the duel.

### What happens when a bot invents a move?

| Verdict | Result |
| --- | --- |
| **Legal** | The move lands normally. |
| **Forced** | The intended piece moves, even through blockers or onto a teammate. |
| **Ambiguous** | The first matching candidate plays, preferring legal moves. |
| **Void** | The pieces stay put. The bot loses its turn. |

A model can even summon a missing piece, complete with its own animation and sound. You can queue multiple premoves in solo games. Right-click or press Esc to clear the queue.

A provider failure leaves the turn available for retry. When you capture the bot’s king, call a coin toss. Lose and the king takes your attacker. In a duel, the capturing bot calls. Stockfish and malformed calls use a random choice.

## Review a game

Stockfish analyses locally. Jump along the evaluation graph, compare a move with the engine’s choice, or try again on the board. Mittens reacts to the position and celebrates solved retries.

**Review accuracy** estimates how well each side preserved winning chances. **Benchmarks** measure the percentage of legal moves. Filter by mode and compare reasoning settings separately. Analysis uses a limited search. Special positions can be unscored.

<details>
<summary><b>Optional · Give Mittens a voice</b></summary>

Text reviews work without Python. For speech, use a Python environment with Piper and Praat.

```sh
python -m pip install piper-tts praat-parselmouth
python -m piper.download_voices en_US-libritts_r-medium --download-dir server/voices
```

The Windows installer provisions the voice automatically. In a source checkout the worker expects `en_US-libritts_r-medium.onnx` and its matching `.onnx.json` file in `server/voices/`. Set `PIPER_PYTHON` to the Python executable if needed. The model and Python packages stay local. Select **Voice off** for silent review.

</details>

## Keep your games private

The app binds to loopback. Keep the server local. Saved games include full conversations and may include provider errors or reasoning. Keep `data/games.json`, logs, credentials and local model files out of commits. CLI services receive the conversation you choose to play with them.

## Build a Windows release

Run `npm ci --ignore-scripts` on Windows x64, then `./scripts/build-release.ps1 -Version 1.1.0` using the version in package.json. Run `python tests/distribution.py dist` with Python 3.13 to exercise a temporary desktop, loopback release feed, install, upgrade, failure recovery and rollback. Set `SC_BROWSER_TEST=1` with Python Playwright and Chrome installed to also check browser preferences and gameplay.

For maintainers, bump the version in package.json and the lockfile, commit, and push a matching `vX.Y.Z` tag. The Windows release workflow tests the game and installer, then creates a draft with the installer, ZIP and checksum. Inspect the assets before publishing as latest. Manual runs build a test artifact only.

## Run the tests

```sh
npm test
node tests/duel-tests.js
node tests/engines.js
```

These checks exercise rules, provider mocks, the HTTP API, duels and local engine play. The separate live smoke test uses a real provider.

Built with browser JavaScript, Node.js and [Stockfish.js](https://github.com/nmrugg/stockfish.js). The engine is installed separately through npm.
