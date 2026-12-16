# Chess

Open the same published site on two devices. Players who arrive are paired automatically. A lone player can tap a white piece to preview its moves while waiting. The game waits for another human, with no computer opponent, accounts, chat, or codes.

## Publish on GitHub Pages

1. Extract the ZIP. Open [GitHub’s new repository page](https://github.com/new?name=chess), name the repository **chess**, select **Public**, and create it.
2. In the empty repository, choose **uploading an existing file**. If the repository already has a file, use **Add file → Upload files**.
3. Drag in the eight code files from the extracted folder. You can include this guide if you like. Keep `index.html` at the top level alongside the scripts and stylesheet. Commit to the default branch.
4. Go to **Settings → Pages**. Choose **Deploy from a branch**, then **main** (or the branch you just committed to) and **/(root)**. Select **Save**.
5. Once GitHub finishes publishing, choose **Visit site** in Pages. The usual address is `https://YOUR-USERNAME.github.io/chess/`. Give other players the same link.

There is no build command, package installation, server setup, or API key. The game has eight code files and this guide. Only the board and its icons appear during play.

## The symbols

| What you see | What it means |
| --- | --- |
| Person, moving dots and magnifying glass | The game is looking for another player. Two people indicate a connection in progress. |
| Crossed-out connection | The game will retry automatically. |
| Green light along the lower edge | Your move. The top light means the other player is choosing. |
| Green squares and arrows | Legal moves for your selected piece. Tap a destination or drag onto it. Tap the piece again to cancel. |
| Gold squares | The last move. |
| Red king square | Check. |
| Four pieces | Pick a queen, rook, bishop, or knight to promote a pawn. |
| Scales | Offer or accept a draw. The green check confirms and the red cross cancels. |
| Gold scales | A draw can be claimed. If it depends on an intended move, the board shows qualifying moves. Tap the scales again to cancel this selection. |
| Flag | Resign after confirming. |
| Trophy beside a king | The king’s colour won. Scales beside a shrinking ring mean a draw. |

Games are untimed. The first colours are chosen with an even random draw, and each player sees their own side at the bottom. The circular countdown lasts 10 seconds. If both players stay, they swap colours and start again. Closing the page leaves the match. If an opponent disconnects, the game starts looking for someone else after a short connection check. Refreshing ends your current session.

With a keyboard, use Tab to reach the board, the arrow keys to move focus, Enter or Space to select and move, and Escape to cancel. Screen-reader labels give square and piece names without putting text on the board.

## How matching works

PeerJS Cloud introduces two browsers visiting the same site. Each game uses its own WebRTC data connection. Each browser checks moves independently. The first player’s browser puts simultaneous requests into order. There is no central referee or stored match history. The shared waiting spot becomes available for more players as soon as a pair starts. Two tabs in the same browser may also pair locally when signaling is unavailable.

The public signaling service and the players’ networks affect whether a match can connect. A direct WebRTC connection can reveal a public IP address to the other player. The game does not use a microphone or camera. Try testing first with a computer and a phone using the same site link. For a second test, put the phone on a different network.

## Chess rules

The game checks legal movement, pins, king safety, castling rights and attacked transit squares, en passant, all promotion choices, checkmate and stalemate. To castle, move the king two squares. To capture en passant, move onto the empty highlighted target square.

After each side has moved, the players may agree to a draw. Threefold repetition and 50 moves per side without a capture or pawn move allow a claim, including by indicating an intended legal move. Fivefold repetition and 75 such moves per side end the game automatically. Checkmate takes priority. The game also checks dead positions, including sealed positions with material remaining. A resignation gives a draw if the opponent cannot possibly mate.

These rules cover untimed online play. Physical tournament procedures and chess clocks are outside this format. In a browser that blocks WebAssembly, the game uses simpler checks for insufficient material, blocked pawns, and forced dead endings. Those checks can miss unusual positions.

## Included software

- [PeerJS 1.5.5](https://peerjs.com/) handles connections.
- [chess.js 1.4.0](https://github.com/jhlywa/chess.js) generates legal moves.
- [CHA-Solver 3.0.0](https://github.com/miguel-ambrona/chasolver) checks whether a checkmate is possible by any legal sequence. Its WebAssembly build is embedded in `endings.js`.
- Third-party notices are included in the corresponding files.

[GitHub Pages instructions](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) · [PeerJS connection FAQ](https://peerjs.com/client/faq) · [WebRTC privacy](https://www.w3.org/TR/webrtc/#revealing-ip-addresses) · [FIDE Laws of Chess](https://handbook.fide.com/chapter/E012023)
