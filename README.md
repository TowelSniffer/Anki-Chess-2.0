# Anki Chess Note Template

#### Features:

- Works on desktop and ankidroid/anki mobile
- Robust PGN functionality, including multi line support, and embedded shapes. 
- Local stockfish analysis for back side.
- Built in configuration menu to design cards of many types.
  - Puzzle mode: Solve a tactic defined by a PGN.
  - Study mode: Play both sides of a given PGN.
  - Engine cards: play a position against the engine. Mark an empty chapter as one in the PGN editor, or use a FEN as the PGN.
- A [Companion Addon](https://ankiweb.net/shared/info/1300975327) that installs and updates the template, and adds editing and configuration tools

![Demo Gif](./Gifs/demo.gif)

# installation

**With the [Companion Addon](https://ankiweb.net/shared/info/1300975327) (recommended):** install it from AnkiWeb with code `1300975327` and restart Anki. The add-on includes the template and installs it for you.

**Without the add-on:** download the apkg in [releases](https://github.com/TowelSniffer/Anki-Chess-2.0/releases) and import to anki.

Either way the template's files sync to AnkiDroid / AnkiMobile, which don't need the add-on.

## Updating 

**With the add-on:** the template ships inside the add-on, so it updates whenever Anki updates the add-on from AnkiWeb (Tools > Add-ons > Check for Updates). Nothing else to do.

**Without the add-on:** watch for new releases and import the new apkg.


## Help

Refer to configuration tool tips or 'About' menu for information on config options, and helpful information for using the chessRs note template. 

![paste](images/tooltips.png)

> Join the [discord](https://discord.gg/YPj4Pz2Qzw).

# Table of Contents

- [Companion Addon](src/assets/docs/_CompanionAddon.md)
- [Board Modes](src/assets/docs/_BoardModes.md)
- [Config Options](src/assets/docs/_ConfigOptions.md)
- [Support](src/assets/docs/_Support.md)
- [Recent Changelog](src/assets/docs/_ChangeLog.md)

# Build

```bash
npm install
npm run build
```

## build chessRs note template (apkg file/media files)

[uv](https://docs.astral.sh/uv/getting-started/installation/) is required for building the apkg file

```bash
uv venv
uv pip install genanki
```

Then run:
```bash
npm run build:anki
```

Build media only (no uv requirement)
```bash
npm run build:anki-media
```


files generated in 'dist-anki':

- `chessRs.apkg`: the template for users without the add-on
- `addon-template/`: the template for the companion add-on, which copies it in when it is built (see the add-on's README)

