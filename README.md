# 🪔 Manmastishka and Jyoti

A live *bauddhik* (intellectual) game for adults. Up to **20 players** play at the same time on their phones after scanning a QR code.

**Manmastishka (मन-मस्तिष्क)**, the mind arranges the shloka → **Jyoti (ज्योति)**, the light of knowledge is shared

## ▶ Play

- **Host / projector:** https://ankushparit1.github.io/mune-mastishk-jyoti/host.html
- **Players:** scan the QR code shown on the host screen

## How to play

1. The organiser opens **`host.html`** on a laptop connected to a projector or TV. A phone also works.
2. Players scan the QR code, type their name and join. No app or login is needed.
3. The organiser presses **Start**. Each shloka appears on every phone with its lines shuffled.
4. Players drag the lines (or use ▲▼) into the correct order and press **Submit**.
   - A wrong answer means a 5-second wait before trying again.
5. The **first correct answer wins the round**. Every phone shows 🚩 *"X arranged the shloka!"* along with the shloka and its meaning, and **the winner reads the meaning aloud**.
6. **Oil is poured into the diya** after each shloka, and the flame grows.
7. After the last shloka the diya is full: **तमसो मा ज्योतिर्गमय**. The light of knowledge is shared with everyone.

## Adding your shlokas

Edit [`data/shlokas.json`](data/shlokas.json). Each shloka looks like this:

```json
{
  "source": "Bhagavad Gita 2.47",
  "lines": ["first pada", "second pada", "third pada", "fourth pada"],
  "meaning": { "mr": "मराठी अर्थ", "hi": "हिन्दी अर्थ", "en": "English meaning" }
}
```

- Write `lines` in the **correct order**. They become the tiles, and the game shuffles them.
- `meaning` can be plain text, or one or more languages (`mr`, `hi`, `en`, `sa`).
- With any number of shlokas, the diya fills to 100% at the end.
- `settings` controls: `roundSeconds` (default 90), `wrongCooldownSeconds` (5), `maxPlayers` (20), and `showSourceHint` (shows the source as a hint).

## How it works

- Static site on **GitHub Pages** with no server to run.
- Live sync uses a free public **MQTT over secure WebSocket** relay (HiveMQ, with EMQX and Mosquitto as fallbacks).
- The **host browser is the referee**. It alone knows the correct order, checks every answer, and decides who was first, in the order answers arrive. Phones only receive the shuffled tiles, so nobody can read the answer from the page code.
- If the host page is refreshed, the game resumes. If a player's phone is refreshed, the player rejoins with their wins kept.
- Testing options: `host.html?time=30` sets a 30-second round. `?broker=wss://…` uses your own MQTT broker.

## Files

```
index.html        player (phone) screen
host.html         host / projector screen
js/common.js      realtime connection, diya lamp, bell sound
js/host.js        game referee logic
js/player.js      phone UI (drag & drop)
css/style.css     styles
data/shlokas.json shlokas + meanings + settings
vendor/           mqtt.js, Sortable.js, qrcode.js (bundled)
```
