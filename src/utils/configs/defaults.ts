import type { BoardModes } from '$Types/ChessStructs';

if (import.meta.env.DEV) (window as any).USER_CONFIG = {
  "flipPgn": false,
  "mirror": true,
  "showDests": true,
  "showCoordinates": true,
  "disableAltLineArrows": false,
  "singleClickMove": true,
  "animationTime": 200,
  "handicap": 1,
  "autoAdvance": false,
  "timerAdvance": false,
  "storePgnPath": true,
  "strictScoring": false,
  "acceptVariations": true,
  "playBothSides": false,
  "timer": 1000,
  "increment": 1000,
  "randomOrientation": false,
  "analysisTime": 10,
  "analysisLines": 3,
  "muteAudio": false,
  "frontText": false,
  "showPuzzleComments": true,
  "aiMoveTime": 1,
  "aiElo": 2700,
  "aiEval": true,
  "lightMode": false,
  "pieceTheme": "merida",
  "boardTheme": "wood",
  "addonEngineIndex": -1,
  "maxBoardSize": 1000,
  "playerBars": true,
  "batchEngineIndex": -2,
  "batchMoveTime": 0.4,
  "addonEngineAiIndex": -1,
  "userName": "TowelSniffer",
  "shortcuts": true,
  "webInspector": false,
  "injectDom": true,
};

const overrides = typeof window !== 'undefined' ? (window as any).DEV_OVERRIDES || {} : {};

overrides.clearStorage = 'true';
// overrides.mirrorState = 'invert_mirror';

export const devBoardMode: BoardModes = overrides.boardMode || 'Viewer';

export const devPgn = overrides.pgn || `
[Event "🇪🇸 Ruy Lopez 🇪🇸: Introduction"]
[Date "2021.02.26"]
[Result "*"]
[Variant "Standard"]
[ECO "C60"]
[Opening "Ruy Lopez"]
[StudyName "🇪🇸 Ruy Lopez 🇪🇸"]
[ChapterName "Introduction"]
[ChapterURL "https://lichess.org/study/ZkCxh0nB/AG5rPwvf"]
[Annotator "https://lichess.org/@/LeninPerez"]
[UTCDate "2021.02.26"]
[UTCTime "21:32:28"]
[ChapterMode "gamebook"]

{ Hi! Welcome to my new studio. Today I will tell you about my favorite opening, the Ruy Lopez opening or Spanish Opening. Some time ago I did a study on this opening, but I think it is worth updating it, that is the reason for this study.

Everyone knows the Ruy Lopez opening, it is one of the most popular and oldest openings in chess, it is also one of the favorites of the chess community, and of the best chess players.

This great opening starts with 1.e4 (you can do it now) :) }
1. e4 { 1.e4 must be your first move :D } 1... e5 { Play 2.Nf3 } { [%csl Gf3][%cal Gg1f3] } 2. Nf3 Nc6 { Now play 3.Bb5 } { [%csl Gb5][%cal Gf1b5] } 3. Bb5 { This is the Ruy Lopez! The Ruy Lopez Apertura or Spanish Apertura is one of the favorites of the great chess masters, so it must also be one of your favorites to improve in chess.
This opening has a lot of theory, but don't worry, in this study I'm going to teach you the basics in a simple and fun way so you can win your games. } *


[Event "🇪🇸 Ruy Lopez 🇪🇸: Exchange Variation Mistake"]
[Date "2021.02.26"]
[Result "*"]
[Variant "Standard"]
[ECO "C68"]
[Opening "Ruy Lopez: Exchange Variation"]
[StudyName "🇪🇸 Ruy Lopez 🇪🇸"]
[ChapterName "Exchange Variation Mistake"]
[ChapterURL "https://lichess.org/study/ZkCxh0nB/JKpohOzY"]
[Annotator "https://lichess.org/@/LeninPerez"]
[FEN "r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 1"]
[SetUp "1"]
[UTCDate "2021.02.26"]
[UTCTime "22:03:03"]
[ChapterMode "gamebook"]

1. Bxc6 { I see many Ruy Lopez players who think that they can win a pawn if they eliminate the e4 defender, this is a mistake.
Capture the bishop } 1... dxc6 2. Nxe5 { Apparently the white player has won a pawn, but this is not the case.
Play Qd4 } { [%csl Gd4][%cal Gd8d4] } 2... Qd4 3. Nf3 { Get your pawn back :D } 3... Qxe4+ 4. Qe2 { Change the queen's } 4... Qxe2+ 5. Kxe2 { Now the white king has lost his castling, so you are now better in position. In conclusion, you should never trade your precious bishop and then take the pawn when playing Ruy Lopez, ever! } *


[Event "🇪🇸 Ruy Lopez 🇪🇸: Morphy Defense Closed"]
[Date "2021.02.26"]
[Result "*"]
[Variant "Standard"]
[ECO "C92"]
[Opening "Ruy Lopez: Closed"]
[StudyName "🇪🇸 Ruy Lopez 🇪🇸"]
[ChapterName "Morphy Defense Closed"]
[ChapterURL "https://lichess.org/study/ZkCxh0nB/h3ZBOKnz"]
[Annotator "https://lichess.org/@/LeninPerez"]
[UTCDate "2021.02.26"]
[UTCTime "21:36:47"]
[ChapterMode "gamebook"]

{ Now I will show you the main line of the Ruy Lopez opening or Spanish Opening.

Make the first move pls }
1. e4 { Your first move :) } 1... e5 { Now? } 2. Nf3 { That's! } 2... Nc6 { And now? } 3. Bb5 { Great job! This is the Ruy Lopez :) } 3... a6 { This move (3.a6) is the most common response to the Ruy Lopez opening, so you will probably come across it a lot in your games. This defense is known as "The Morphy Defense."
Your bishop is being attacked, what is the best square for this bishop? } { [%cal Ba7a6] } 4. Ba4 { Very good! Your bishop must continue on the diagonal against the black king! } { [%cal Ga4e8] } 4... Nf6 { Don't worry about Nxe4, just pay attention to the castling } { [%csl Gg1][%cal Ge1g1] } 5. O-O b5 6. Bb3 Be7 { Well now if you should worry Nxe4! Defend your e4 pawn in the best way } 7. Re1 { Excellent! } { [%cal Ge1e4] } 7... O-O { You want to play d4, but you are not ready for this. How do you reinforce the d4 square with a pawn? } 8. c3 { Very good! } { [%csl Bd4][%cal Bd2d4,Bc3d4] } 8... d6 { Now the black player's c8 bishop can annoy you if it reaches g4, how can you block this? } { [%csl Rg4][%cal Rc8g4] } 9. h3 { Very good! This is the main line.
This is all theory, I could teach you more theory, but then your head will explode! I'll just tell you that you can plan to play d4 in the future :) } *


[Event "🇪🇸 Ruy Lopez 🇪🇸: Morphy Defense Open"]
[Date "2021.02.26"]
[Result "*"]
[Variant "Standard"]
[ECO "C83"]
[Opening "Ruy Lopez: Open, Classical Defense"]
[StudyName "🇪🇸 Ruy Lopez 🇪🇸"]
[ChapterName "Morphy Defense Open"]
[ChapterURL "https://lichess.org/study/ZkCxh0nB/ko4l9gQE"]
[Annotator "https://lichess.org/@/LeninPerez"]
[UTCDate "2021.02.26"]
[UTCTime "21:49:03"]
[ChapterMode "gamebook"]

{ Make the first moves :) }
1. e4 e5 2. Nf3 Nc6 3. Bb5 { Great job! } 3... a6 { You already know the Morphy Defense, now play the moves that you already know :) } { [%cal Ba7a6] } 4. Ba4 { Very good! } { [%cal Ga4e8] } 4... Nf6 { What should you do now? } 5. O-O { That's! } 5... Nxe4 { Now that the knight takes the pawn, this is called the Open Morphy Defense. This variation is considered lower for black, but it is not bad, in fact, you will come across this variation many times in your games.
You must respond with 6.d4 } { [%csl Gd4][%cal Gd2d4] } 6. d4 b5 7. Bb3 d5 { Capture the pawn } 8. dxe5 Be6 { Play Nbd2 } { [%csl Gd2][%cal Gb1d2] } 9. Nbd2 Nc5 { Your opponent is threatening to double pawns on the b column, what should you do then? } { [%csl Rb3][%cal Rc5b3] } 10. c3 { Very good! Now the queen defends your bishop } { [%cal Gd1b3] } 10... Be7 { However, your bishop is a bit sad. Can you find a better diagonal for this bishop? } { [%csl Rb3] } 11. Bc2 { Very good! This diagonal is better for your bishop, and now you have one more pawn! This is why the Morphy Open Defense is considered not so good for the black player. } { [%cal Gc2h7,Gc2b1] } *


[Event "🇪🇸 Ruy Lopez 🇪🇸: Marshall Attack"]
[Date "2021.02.26"]
[Result "*"]
[Variant "Standard"]
[ECO "C89"]
[Opening "Ruy Lopez: Marshall Attack, Modern Variation"]
[StudyName "🇪🇸 Ruy Lopez 🇪🇸"]
[ChapterName "Marshall Attack"]
[ChapterURL "https://lichess.org/study/ZkCxh0nB/uflWxSyB"]
[Annotator "https://lichess.org/@/LeninPerez"]
[FEN "r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 0 1"]
[SetUp "1"]
[UTCDate "2021.02.26"]
[UTCTime "22:11:42"]
[ChapterMode "gamebook"]

1... a6 { Morphy defense.
What should you play? } { [%cal Ba7a6] } 2. Ba4 Nf6 { Now? } 3. O-O { That's! } 3... b5 { The black player follows the main line, you know what to do here, right? } 4. Bb3 Be7 { And now? } 5. Re1 { That's! } { [%cal Ge1e4] } 5... O-O { All right, this is the main line.
Now how do you prepare d4? } 6. c3 { Well done! } { [%csl Bd4][%cal Bd2d4,Bc3d4] } 6... d5 { This is the dangerous Marshall Attack.
Every player, whatever level he uses the Ruy Lopez opening, must be prepared to face this attack, since if you play in the right way the black player may be uncomfortable in a bad position, but if not, it may cost you very expensive.
But don't worry, I'll teach you how to stop this attack.
Capture the pawn } { [%cal Bd7d5] } 7. exd5 Nxd5 { How can you win a pawn right now? } 8. Nxe5 { Excellent! } 8... Nxe5 { And now? } 9. Rxe5 { You have won a pawn! } 9... c6 { Your rook is uncomfortable in the center of the board, what is the best square for this tower? } { [%csl Ge5] } 10. Re1 { Very well! } 10... Bd6 { Now how can you take the center? } 11. d4 { Very good! This is how you must play!
If you don't play this way it will cost you dearly, as this attack is very dangerous if you are not prepared to face it. } *


[Event "🇪🇸 Ruy Lopez 🇪🇸: Steinitz Defense"]
[Date "2021.02.26"]
[Result "*"]
[Variant "Standard"]
[ECO "C62"]
[Opening "Ruy Lopez: Steinitz Defense"]
[StudyName "🇪🇸 Ruy Lopez 🇪🇸"]
[ChapterName "Steinitz Defense"]
[ChapterURL "https://lichess.org/study/ZkCxh0nB/67wcw1St"]
[Annotator "https://lichess.org/@/LeninPerez"]
[FEN "r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 0 1"]
[SetUp "1"]
[UTCDate "2021.02.26"]
[UTCTime "22:20:56"]
[ChapterMode "gamebook"]

1... d6 { This is the Steinitz Defense. This defense has this name thanks to Wilhelm Steinitz (the first world champion), since he used this defense many times against the opening Ruy Lopez.
How can you take the center with your pawns? } { [%cal Bd7d6] } 2. d4 { Very good! } 2... Bd7 { How can you attack this knight? } { [%csl Rc6] } 3. d5 { That's! } { [%csl Rc6][%cal Rd5c6] } 3... Nce7 { Capture the bishop } 4. Bxd7+ Qxd7 { What would you play now?
(Psst, your king is in the center) } 5. O-O Nf6 { What is the best way to defend this pawn? } { [%csl Re4][%cal Rf6e4] } 6. Re1 { That's! } { [%cal Ge1e4] } 6... Ng6 { Now reinforce your pawn center with c4 :) } { [%csl Gc4][%cal Gc2c4] } 7. c4 Be7 { Develop your knight } { [%csl Gb1] } 8. Nc3 { Very good! The black player does not feel comfortable in this position } *


[Event "🇪🇸 Ruy Lopez 🇪🇸: Berlin Defense"]
[Date "2021.02.26"]
[Result "*"]
[Variant "Standard"]
[ECO "C67"]
[Opening "Ruy Lopez: Berlin Defense, Rio Gambit Accepted"]
[StudyName "🇪🇸 Ruy Lopez 🇪🇸"]
[ChapterName "Berlin Defense"]
[ChapterURL "https://lichess.org/study/ZkCxh0nB/PqFeXjZs"]
[Annotator "https://lichess.org/@/LeninPerez"]
[FEN "r1bqkb1r/pppp1ppp/2n2n2/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 1"]
[SetUp "1"]
[UTCDate "2021.02.26"]
[UTCTime "22:26:07"]
[ChapterMode "gamebook"]

{ This is the Berlin Defense. This defense became popular in 2000 when Kramnik used this defense to good effect in the world championship match against Kasparov.
The Berlin Defense is reputed to have many games that result in a draw, as it is a defense to play for a draw.

If you want to play the Ruy Lopez opening like a master you must castling here } { [%cal Bg8f6] }
1. O-O Nxe4 { Don't worry, you haven't lost your pawn. How can you attack the knight on e4? } 2. Re1 { That's right! } { [%csl Re4][%cal Re1e4] } 2... Nd6 { Capture the pawn :D } 3. Nxe5 Nxe5 { The black player could not take the bishop, if he was not going to suffer after Nxc6.
What should you do now? } 4. Rxe5+ Be7 { Develop your knight } { [%csl Gb1] } 5. Nc3 { Excellent! } 5... O-O { What is the best square for this bishop? } { [%csl Gb5] } 6. Bf1 { Although it may surprise you, in this square the bishop feels very comfortable and does not hinder any of your pieces. } 6... Ne8 { Play Nd5 } { [%csl Gd5][%cal Gc3d5] } 7. Nd5 Bd6 { What is the best square for your rook? } { [%csl Ge5] } 8. Re1 { Very good! The tower has an open column now :)
Normally the result is usually a draw, you must stay alert and wait for your opponent's mistakes :D } { [%cal Ge1e8] } *


[Event "🇪🇸 Ruy Lopez 🇪🇸: Classical Variation"]
[Date "2021.08.12"]
[Result "*"]
[Variant "Standard"]
[ECO "C65"]
[Opening "Ruy Lopez: Classical Variation, Zukertort Gambit"]
[StudyName "🇪🇸 Ruy Lopez 🇪🇸"]
[ChapterName "Classical Variation"]
[ChapterURL "https://lichess.org/study/ZkCxh0nB/6Xliy3A0"]
[Annotator "https://lichess.org/@/LeninPerez"]
[FEN "r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 0 1"]
[SetUp "1"]
[UTCDate "2021.08.12"]
[UTCTime "05:28:42"]
[ChapterMode "gamebook"]

1... Bc5 { Now let's see the Classical Variation, the most classic way to play against Ruy Lopez, 3.Bc4.
You can now do 2 perfectly logical moves:
a) 4.O-O
b) 4.c3 } { [%cal Bf8c5,Gc2c3,Ge1g1] } 2. c3 { You can go both ways, even 4.O-O is more common, but I will recommend c3, since this move is faster and more direct. } { [%csl Gc3,Gd4][%cal Gc2c3,Gd2d4] } (2. O-O { You can also choose this if you want a quieter game :) } { [%csl Gg1] }) 2... Nf6 { And now? (Psst, look at your king) } { [%csl Re1] } 3. O-O { Yea! :D } { [%csl Gg1] } 3... O-O { How can you now actively play in the center? } 4. d4 { That's! Your game is very dynamic! } { [%csl Gd4,Ge4] } *


[Event "🇪🇸 Ruy Lopez 🇪🇸: Schliemann Defense"]
[Date "2021.08.12"]
[Result "*"]
[Variant "Standard"]
[ECO "C63"]
[Opening "Ruy Lopez: Schliemann Defense"]
[StudyName "🇪🇸 Ruy Lopez 🇪🇸"]
[ChapterName "Schliemann Defense"]
[ChapterURL "https://lichess.org/study/ZkCxh0nB/irLCwNNa"]
[Annotator "https://lichess.org/@/LeninPerez"]
[FEN "r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 0 1"]
[SetUp "1"]
[UTCDate "2021.08.12"]
[UTCTime "05:36:31"]
[ChapterMode "gamebook"]

1... f5 { This is the Schliemann defense, a very aggressive defense from black.
How do you hold the e4 pawn with another? } { [%cal Bf7f5] } 2. d3 { Well, now you have formed a nice chain of pawns! } { [%cal Gc2d3,Gd3e4] } 2... fxe4 3. dxe4 { If he takes our pawn we must recapture.
Regardless of the answer that black chooses, he will always play the moves that I show you now with the red and yellow arrows. } { [%cal Rg8f6,Rf8e7,Ye8g8,Ye7c5] } 3... Nf6 { On the other hand, we must have a game idea very similar to the one I show you with the green and blue arrows.
Usually you will always feel comfortable playing in this position. } { [%cal Gb1c3,Ge1g1,Bc1e3,Be3g5,Bb5c6] } *


[Event "🇪🇸 Ruy Lopez 🇪🇸: Cozio Defense"]
[Date "2021.08.12"]
[Result "*"]
[Variant "Standard"]
[ECO "C60"]
[Opening "Ruy Lopez: Cozio Defense"]
[StudyName "🇪🇸 Ruy Lopez 🇪🇸"]
[ChapterName "Cozio Defense"]
[ChapterURL "https://lichess.org/study/ZkCxh0nB/ficoF2uW"]
[Annotator "https://lichess.org/@/LeninPerez"]
[FEN "r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 0 1"]
[SetUp "1"]
[UTCDate "2021.08.12"]
[UTCTime "05:41:52"]
[ChapterMode "gamebook"]

1... Nge7 { The idea of ​​the Cozio Defense is to avoid damaging Black's pawn structure if Ruy Lopez's player plays Bxc6, since the move 3.Ne7 makes the knights mutually supportive, that is, one supports the other.
What would you play now? } { [%cal Bg8e7] } 2. O-O { Your king's safety first and foremost. } { [%csl Gg1] } 2... g6 { Black can use this idea of ​​development.
How can you prepare d4? } { [%cal Yg7g6,Yf8g7] } 3. c3 { Very good! } { [%csl Gd4][%cal Gc2c3,Gd2d4] } 3... Bg7 { Now? } 4. d4 { That's! } 4... exd4 { Should you take that pawn? } 5. cxd4 { Yes! } 5... d5 { And now? } 6. exd5 { Nice :D } 6... Nxd5 { The e-file is open and the black king is in the center, so you? } { [%cal Ge1e8] } 7. Re1+ { All right, now the black king is a bit uncomfortable. Now you must continue developing your pieces. } { [%cal Ge1e8,Gb5e8] } *


[Event "🇪🇸 Ruy Lopez 🇪🇸: Fianchetto Defense"]
[Date "2021.08.12"]
[Result "*"]
[Variant "Standard"]
[ECO "C76"]
[Opening "Ruy Lopez: Morphy Defense, Modern Steinitz Defense, Fianchetto Variation"]
[StudyName "🇪🇸 Ruy Lopez 🇪🇸"]
[ChapterName "Fianchetto Defense"]
[ChapterURL "https://lichess.org/study/ZkCxh0nB/2synL8MM"]
[Annotator "https://lichess.org/@/LeninPerez"]
[FEN "r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 0 1"]
[SetUp "1"]
[UTCDate "2021.08.12"]
[UTCTime "05:50:54"]
[ChapterMode "gamebook"]

1... g6 { This is the ''Fianchetto Variation'', black wants to play as I explain. This is how he wants to develop his pieces.
Play c3 } { [%csl Gc3][%cal Re8g8,Rg7g6,Yf8g7,Yg8e7,Gc2c3] } 2. c3 { As you can see, you can always try d4, always. } { [%csl Gd4][%cal Gd2d4] } 2... a6 { What is the best square for your bishop? } { [%csl Gb5] } 3. Ba4 { You can stay here while you can :D } { [%cal Ga4e8] } 3... d6 { How can you play in the center? } 4. d4 { Great! } 4... Bd7 { You are developing your pieces well, you are playing in the center, there is only one thing missing ... and it is? } 5. O-O *


[Event "Kasparov - Karpov World Championship Match"]
[Site "Lyon FRA"]
[Date "1990.12.15"]
[Round "20"]
[White "Garry Kasparov"]
[Black "Anatoly Karpov"]
[Result "1-0"]
[Variant "Standard"]
[ECO "C92"]
[Opening "Ruy Lopez: Closed, Flohr System"]
[StudyName "🇪🇸 Ruy Lopez 🇪🇸"]
[ChapterName "Example Game 1"]
[ChapterURL "https://lichess.org/study/ZkCxh0nB/OZrTazIb"]
[Annotator "https://lichess.org/@/LeninPerez"]

{ Now I will show you some of the best games of the Ruy Lopez Apertura or Spanish Apertura! These games will help you understand how to play Ruy Lopez much better.

The first game I will show you is Kasparov with white pieces, who faces Karpov with black pieces. Enjoy this wonderful game :) }
1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3 Bb7 10. d4 Re8 11. Nbd2 Bf8 12. a4 h6 13. Bc2 exd4 14. cxd4 Nb4 15. Bb1 c5 16. d5 Nd7 17. Ra3 f5 18. Rae3 Nf6 19. Nh2 Kh8 20. b3 bxa4 21. bxa4 c4 22. Bb2 fxe4 23. Nxe4 Nfxd5 24. Rg3 Re6 25. Ng4 Qe8 26. Nxh6 c3 27. Nf5 cxb2 28. Qg4 Bc8 29. Qh4+ Rh6 30. Nxh6 gxh6 31. Kh2 Qe5 32. Ng5 Qf6 33. Re8 Bf5 34. Qxh6+ Qxh6 35. Nf7+ Kh7 36. Bxf5+ Qg6 37. Bxg6+ Kg7 38. Rxa8 Be7 39. Rb8 a5 40. Be4+ Kxf7 41. Bxd5+ { 1-0 Black resigns. } 1-0


[Event "New York"]
[Site "New York, NY USA"]
[Date "1918.10.23"]
[Round "1"]
[White "Jose Raul Capablanca"]
[Black "Frank James Marshall"]
[Result "1-0"]
[Variant "Standard"]
[ECO "C89"]
[Opening "Ruy Lopez: Marshall Attack, Original Marshall Attack"]
[StudyName "🇪🇸 Ruy Lopez 🇪🇸"]
[ChapterName "Example Game 2"]
[ChapterURL "https://lichess.org/study/ZkCxh0nB/gLxoIwjZ"]
[Annotator "https://lichess.org/@/LeninPerez"]

{ I am obliged to show you this wonderful game. Capablanca with white pieces faces Marshall with black pieces. This was the first time the Marshall attack was played. Capablanca, brake which for many is "The Greatest Attack in History."

This game will help you defend the Marshall Attack in a more successful way in your games with Ruy Lopez.

Enjoy this game of attacks and defenses :D }
1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 O-O 8. c3 d5 9. exd5 Nxd5 10. Nxe5 Nxe5 11. Rxe5 Nf6 12. Re1 Bd6 13. h3 Ng4 14. Qf3 Qh4 15. d4 Nxf2 16. Re2 Bg4 17. hxg4 Bh2+ 18. Kf1 Bg3 19. Rxf2 Qh1+ 20. Ke2 Bxf2 21. Bd2 Bh4 22. Qh3 Rae8+ 23. Kd3 Qf1+ 24. Kc2 Bf2 25. Qf3 Qg1 26. Bd5 c5 27. dxc5 Bxc5 28. b4 Bd6 29. a4 a5 30. axb5 axb4 31. Ra6 bxc3 32. Nxc3 Bb4 33. b6 Bxc3 34. Bxc3 h6 35. b7 Re3 36. Bxf7+ { 1-0 Black resigns. } 1-0


[Event "🇪🇸 Ruy Lopez 🇪🇸: Conclusion"]
[Date "2021.02.26"]
[Result "*"]
[Variant "Standard"]
[ECO "?"]
[Opening "?"]
[StudyName "🇪🇸 Ruy Lopez 🇪🇸"]
[ChapterName "Conclusion"]
[ChapterURL "https://lichess.org/study/ZkCxh0nB/f2V0NEfq"]
[Annotator "https://lichess.org/@/LeninPerez"]
[FEN "r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 1"]
[SetUp "1"]
[UTCDate "2021.02.26"]
[UTCTime "22:52:52"]
[ChapterMode "gamebook"]

{ I really hope this study has helped you understand the Ruy Lopez opening much better. This is my favorite opening, and I think after seeing this study it is yours too.

Press the heart that is under the study to support me, I am LeninPerez and see you in a next study! }
 *
`;

export const devText = ``;
