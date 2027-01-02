## Changelog

> **Updating:** The template comes with the [Companion Add-on](https://ankiweb.net/shared/info/1300975327), so updating the add-on in Anki (Tools > Add-ons > Check for Updates) updates the template too. Without the add-on, import the new `.apkg` file from the [releases page](https://github.com/TowelSniffer/Anki-Chess-2.0/releases).

### Version 1.4.05

A stability release. Most of the code behind puzzles, the engine and the PGN editor was reworked, which fixed a lot of bugs along the way.

**Important**

* Fixed the config menu overwriting the settings of another card or note type when you deleted one. *If you have deleted any before, check the settings of the ones you kept.*
* Fixed saving a note in the PGN editor emptying a chapter that has a mistake in its PGN.

**New**

* `Single Click Move` now opens the promotion picker when promoting a pawn is the only way to reach the square.
* The engine can now be turned off while it is still starting.

**Puzzles**

* Fixed the score not being saved for the back side after `View Solution`, when flipping right after a mistake, or when time ran out with `Strict Scoring` and `Timer Advance` on.
* Fixed the last card's position showing on the next card after a wrong move.
* Fixed single clicks not working after solving a puzzle.
* Fixed the timer not stopping and `Auto Advance` not working with `Play Both Sides`.
* Fixed the timer increment carrying over to the next card.
* Fixed the back side showing the solved position with `Save Position` off.
* Fixed the border not flashing when a card got the same score as the one before.

**Board**

* Fixed the board ignoring your next move after cancelling a promotion.
* Fixed pieces landing on the wrong squares when stepping back right after a promotion.
* Fixed the promotion sound playing twice.
* Fixed the evaluation bar showing the wrong side if you flipped the board before the engine had a score.

**Engine**

* Fixed engine arrows showing on the next card, and the engine running on in the background after leaving a card.
* Fixed the engine not restarting after a crash, or getting stuck when it stopped answering.
* Fixed positions sometimes not being analysed after stopping or changing the engine.
* Fixed `Analyse PGN` skipping the last move.
* Fixed `Build Adaptive Tree` carrying on after it was cancelled, or into the next card.

**Chapters and the PGN editor**

* Fixed an "Invalid move: O-O" error when switching chapters with `Mirror` on.
* Fixed `New Game` doing nothing when the board already had the same PGN.
* Fixed choosing a different flashcard on a Basic note being undone.
* Fixed `Make mainline` and `Promote variation` jumping to another move, and losing or misplacing comments, arrows and evaluations.
* Fixed the chapter list showing an old position for the chapter you just left.

### Version 1.2.23

* Fixed render issues for anki mobile which could cause misaligned piece when trying to select.

### Version 1.2.22

* Updated Stockfish to stockfish 18
* Separate stockish into it's own zip file to make updating faster with addon (Stockfish typically isn't updated but was downloading every time).
* Added UI feedback when updating in the addon.
* New addon now cleans old unused files in the media folder after updating. 

### Version 1.2.20
* Fixed a bug when trying to navigate backwards by clicking on the first move.
* Added board and piece themes under new appearance config section
* Added a light mode option.

### Version 1.2.11
* Fixed a Bug with border colour when mirror is enabled (Thanks Leugim).
* Fixed player colour with random Orientation.
* Redesigned setting menu button. Now positioned as a subtle hamburger menu top left of the board. This solves the issue of accessing from front side, while being less intrusive than the previous button approach. 
* Improved the documentation styling. 
* Added embedded shapes to mirroring logic.
* Improved the help menu styling, especially for mobile. 

### Version 1.2.10
* Fixed PGN and FEN validation breaking some PGNs, and added a popup when trying to load bad PGNs.
* Fixed broken Game comments.
* Viewer now loads the same position as Puzzle. Set `Save Position` to false to default to the starting position.
* Backside now uses Anki's `{{FrontSide}}` field to avoid having to save config options for both sides.
* Added a method to control settings on the Front Side (Toggle with `Anki Template > Front Settings`). *Note: I will probably add an option in the future to instead use touch gestures and keyboard shortcuts.*
* Added a help menu to show documentation and interactive examples.
* Some performance improvements.

### Version 1.2.04
* Some changes to the look of the border that I like.
* Changed the scoring colors to ones that will work better with dark and light themes (Light theme coming soon). Customizing these will be allowed eventually. *Perfect* color is now magenta. Gold looked like yellow, and blue wasn't great as it's already used for alt line arrows.
* Added colors to some NAGs in the Viewer.
* Fixed crash with sequential comments on PGN.
* Added support for different config options on multi-sided note templates.

### Version 1.2.03
* Fixed a bug with last update's engine buffer preventing multi-PV lines from rendering.
* Fixed gestures activating on board interactions. *(Note: On AnkiDroid, gestures can't be prevented unless you switch to the new study screen, but this currently doesn't support the JS API, so auto-advance won't work).*
* Fixed out-of-time logic triggering when the timer is disabled. No more red flash on load.
* User can now set handicap to `0` to disable it.
* Fixed perfect vs. correct scoring logic. **Perfect (Magenta):** No mistakes and timer not out of time. **Correct (Green):** Mistakes were under handicap value, or timer ran out. If both timer and handicap are disabled, it will just be green or red on any mistake.
