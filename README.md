<div align="center">

<img src="public/assets/wN.png" width="70" alt="White knight">

# Stupid Chess

**The bot remembers playing a queen. You remember taking it.**

[Play locally](#play-locally) · [Pick a matchup](#pick-a-matchup) · [Review a game](#review-a-game) · [Run the tests](#run-the-tests)

</div>

A blindfolded language model gets a color, its conversation, and messages like `White played e4.` It never sees the board, legal moves, or engine evaluation. When it loses track of a piece, the game tries to play its answer anyway.

![A demo review showing Mittens spotting the mate after 3…Nf6](docs/review.png)

> **Try this position** · Pepper just played **3…Nf6**. White can finish with **4.Qxf7#**. Open **Retry move** and find a defense for Black.

## Play locally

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

The worker expects `en_US-libritts_r-medium.onnx` and its matching `.onnx.json` file in `server/voices/`. Set `PIPER_PYTHON` to the Python executable if needed. The model and Python packages stay local. Select **Voice off** for silent review.

</details>

## Keep your games private

The app binds to loopback. Keep the server local. Saved games include full conversations and may include provider errors or reasoning. Keep `data/games.json`, logs, credentials and local model files out of commits. CLI services receive the conversation you choose to play with them.

## Run the tests

```sh
npm test
node tests/duel-tests.js
node tests/engines.js
```

These checks exercise rules, provider mocks, the HTTP API, duels and local engine play. The separate live smoke test uses a real provider.

Built with browser JavaScript, Node.js and [Stockfish.js](https://github.com/nmrugg/stockfish.js). The engine is installed separately through npm.
