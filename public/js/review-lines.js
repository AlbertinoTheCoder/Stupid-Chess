// What Mittens says about a reviewed move: a headline, an eval badge and one remark
// chosen from what the move did on the board.
import { fromFen, sqIndex } from './chess-core.js';

const NAMES = { K:'king', Q:'queen', R:'rook', N:'knight', B:'bishop', P:'pawn' };
const FIGURES = { w:{ K:'♔', Q:'♕', R:'♖', B:'♗', N:'♘' }, b:{ K:'♚', Q:'♛', R:'♜', B:'♝', N:'♞' } };
const VERDICT = { Brilliant:'is brilliant', Great:'is a great move', Tricky:'is tricky', Best:'is best', Good:'is good',
  Inaccuracy:'is an inaccuracy', Mistake:'is a mistake', Blunder:'is a blunder', Forced:'was forced',
  'Coin won':'won the coin flip', 'Coin lost':'lost the coin flip', Variant:'is off the map', 'King available':'missed the king' };

const figurine = (san, color) => san.replace(/^[KQRBN]/, c => FIGURES[color][c] + '\uFE0E');
const square = san => san?.match(/([a-h][1-8])(?:=[QRBN])?[+#]?$/)?.[1];
const mover = san => NAMES[/^[KQRBN]/.test(san) ? san[0] : 'P'];
const mate = cp => Math.abs(cp) > 90000;
// The piece a capture removes. En passant lands on an empty square, so that is a pawn.
function victim(fen, san) {
  const sq = square(san);
  return san?.includes('x') && sq ? NAMES[fromFen(fen).board[sqIndex(sq)]?.[1] || 'P'] : null;
}

// view: 'played' | 'best' | 'solved' | 'retry'
export function headline(r, view) {
  if (view === 'retry') return { title:(r.color === 'w' ? 'White' : 'Black') + ' to move' };
  if (view !== 'played') return { grade:'Best', title:(view === 'solved' ? 'Correct! ' : '') + figurine(r.best, r.color) + ' is best' };
  return { grade:r.grade, title:r.grade === 'Void' ? 'A void turn' : figurine(r.played, r.color) + ' ' + (VERDICT[r.grade] || 'was played') };
}

// White's evaluation as a badge. dark = Black is ahead.
export function evalBadge(r, view) {
  if (view === 'played' && r.played.endsWith('#')) return { score:r.color === 'w' ? '1-0' : '0-1', dark:r.color === 'b' };
  const cp = view === 'played' ? r.afterScore : r.beforeScore;
  if (cp == null) return {};
  return { score:mate(cp) ? (cp < 0 ? '-' : '') + 'M' + (100000 - Math.abs(cp)) : (cp > 0 ? '+' : '') + (cp / 100).toFixed(2), dark:cp < 0 };
}

const SLIP = {
  Inaccuracy:c => [`Not a disaster, just a little soft. ${c.best} kept more.`, `A small slip. ${c.best} was the sharper claw.`, `Playable, but ${c.best} asked harder questions.`],
  Mistake:c => [`This gives ground for no good reason. ${c.best} held things together.`, `A real slip. ${c.best} was the move here.`, `The position sags after this. ${c.best} kept it upright.`],
  Blunder:c => [`This throws away a lot. ${c.best} was right there.`, `I once knocked a glass off a table. This is worse. ${c.best} was the move.`, `Ouch. ${c.best} was sitting on the board the whole time.`],
};

function options(r, next) {
  const { played, reply, best, grade } = r;
  const sign = r.color === 'w' ? 1 : -1, before = sign * r.beforeScore, after = sign * r.afterScore;
  const piece = mover(played), to = square(played), takes = played.includes('x');
  const lost = victim(r.afterFen, reply), back = lost && square(reply) === to;

  if (grade === 'Void') return [`Nothing moved. ${r.reason || 'The turn was lost'}. A whole turn, donated.`, `No move at all. ${r.reason || 'The turn was lost'}. I have seen naps with more ambition.`];
  if (grade === 'Forced') return r.reason?.startsWith('Spawned') ? [`${r.reason}. Pieces from nowhere. I respect the nerve.`]
    : ['That is not how the pieces move. It went on the board anyway. House rules.', 'The rules said no. The board said fine.', 'An illegal move, forced through. Chaos suits this game.'];
  if (grade === 'Coin won') return ['The king was captured, and the coin agreed.', 'King taken, coin flipped, luck delivered.'];
  if (grade === 'Coin lost') return ['The king survived the coin flip and took the attacker. Nine lives.', 'The coin sided with the king. The attacker is gone instead.'];
  if (grade === 'Variant') return ['This position has left normal chess behind. No score I would trust.'];
  if (grade === 'King available') return [`The king was sitting there to be taken. ${best} was on the board.`];
  if (grade === 'Brilliant') return r.sacrifice ? [`A ${piece} offered on purpose. ${r.sacrifice} can take it and the position still holds. I am impressed, which is rare.`,
    `Giving material away and being right about it. ${r.sacrifice} wins nothing. Lovely.`] : [r.insight];
  if (grade === 'Great') return r.alternative ? [`The only move that works. ${r.alternative}, the next best, falls well short.`,
    `Everything else loses ground here. Even ${r.alternative} is far worse. Well found.`] : [r.insight];
  if (grade === 'Tricky') return next?.alternative ? [`A sneaky one. Only ${next.best} holds against it. Even ${next.alternative} falls apart.`,
    `This sets a trap. ${next.best} is the one way out, and it is easy to miss.`] : [r.insight];

  if (SLIP[grade]) {
    if (reply?.endsWith('#')) return [`Oh no. ${reply} is checkmate on the spot. That one stings.`, `This walks straight into ${reply}, and that is mate. I had to look away.`];
    if (r.loss === 'Mate' && mate(before) && before > 0) return [`There was a forced mate here, starting with ${best}. It got away.`, `Mate was on the board with ${best}. A cat never lets the mouse go.`];
    if (mate(after) && after < 0 && reply) return [`This opens the door to a forced mate. ${reply} starts it.`, `Now the king cannot be saved. ${reply} begins the hunt.`];
    if (back && takes) return [`The capture looked tasty, but ${reply} takes back and the trade comes out badly.`, `Wrong thing to grab. After ${reply} the other side is the happy one.`];
    if (back) return [`The ${piece} lands on a square where ${reply} simply takes it.`, `That ${piece} is now a snack. ${reply} picks it up.`];
    if (lost) return [`This leaves the ${lost} in trouble. ${reply} takes it.`, `Something was left behind: ${reply} takes the ${lost}.`, `Eyes off the ${lost} for one move, and ${reply} collects it.`];
    if (reply?.endsWith('+')) return [`${reply} comes with check, and the position gets worse from there.`, `This invites ${reply} with check. Nothing good follows.`];
    return SLIP[grade](r).map(line => line + (reply ? ` Expect ${reply}.` : ''));
  }
  if (grade === 'Good') return ['Solid. Not the very top pick, but nothing is spoiled.', `A fine move. ${best} was a whisker better, and only I would notice.`, 'Perfectly reasonable. The position keeps its shape.'];
  if (grade !== 'Best') return [r.insight || 'I have no opinion on this one. That is unusual for me.'];

  if (played.endsWith('#')) return ['Checkmate. The mouse is caught.', 'Checkmate. Nothing more to add, so I will nap.'];
  if (mate(after)) return after > 0 ? [`Mate in ${100000 - Math.abs(after)} from here, as long as the claws stay out.`, `The king is cornered. Mate in ${100000 - Math.abs(after)} if every move stays this precise.`]
    : ['The best there is, but mate is still coming. Go out with dignity.', 'The right move in a lost cause. I respect the effort.'];
  if (played.includes('=')) return [`A pawn reaches the far side and comes back as a ${NAMES[played.match(/=([QRBN])/)[1]]}. Good trick.`];
  if (played.startsWith('O-O')) return ['King tucked away, rook brought to the party. Sensible.', 'Castling at the right moment. Safety first, mischief after.'];
  const taken = victim(r.fen, played);
  if (taken && back) return [`A fair trade. The ${taken} comes off, ${reply} takes back, and nothing is lost.`, `Pieces come off the board on good terms. ${reply} is the natural recapture.`];
  if (taken) return [`Takes the ${taken}, and it is the right capture.`, `The ${taken} goes in the box. Correct.`, `The ${taken} comes off the board, as it should.`];
  if (played.endsWith('+')) return ['Check, and the right one too.', 'A check with a point behind it. Good.'];
  return ['Exactly what I would have played.', 'The engine and I agree. That is rare, for the engine.', 'Clean and correct. No notes.', 'Top choice. I approve, quietly.']
    .map(line => line + (reply ? ` ${reply} is the best answer.` : ''));
}

// index keeps the choice stable when stepping back to the same move.
export function remark(r, index, next) {
  const lines = options(r, next).filter(Boolean);
  return lines[index % lines.length] || 'Hm.';
}
