'use strict';
// Which call sign did the speaker give as their own? Operators say the other station's call first and
// their own after "this is", or their own at the very end: "W1AW, this is KV9O", "KV9O, clear".
const OWN = /\b(?:this is|this here is|here is|my call(?: ?sign)?(?: is)?|i am|i'm|de)[\s,:]*$/i;
const LAST = /^[\s,.]*(?:here|clear|standing by|listening|monitoring|over|out|back to you|portable|mobile|qrz|73|is clear|and clear)\b/i;
const OTHER = /\b(?:back to|over to|thanks|thank you|hello|hi|hey|calling|for|with|from|is this|was that|copy|go ahead|worked|heard|and|q\s?r\s?z)[\s,]*$/i;
// Takes the pieces from marks(). Returns { call, sure }: sure 2 for "this is", 1 for a weaker hint.
function ownCall(parts) {
  let best = null;
  parts.forEach((p, i) => {
    if (!p.call) return;
    const before = parts[i - 1]?.t ?? '', after = parts[i + 1]?.t ?? '';
    const question = /^\s*\?/.test(after) || /\b(?:is|was) this is\s*$/i.test(before);
    const sure = question ? 0 : OWN.test(before) ? 2 : !OTHER.test(before) && LAST.test(after) ? 1 : 0;
    if (sure && (!best || sure >= best.sure)) best = { call: p.call.split('/')[0], sure };
  });
  return best;
}
// First names. "This is" and "I'm" come before many other words, so there only a known name counts.
const FIRST = new Set('Aaron Abby Abe Adam Adrian Al Alan Albert Alex Alexander Alfred Alice Alicia Allan Allen Amanda Amy Andre Andrea Andrew Andy Angela Anita Ann Anna \
Anne Annie Anthony Antonio Archie Arnold Art Arthur Ashley Barb Barbara Barney Barry Bart Beth Betty Bev Bill Billy Bob Bobby Bonnie Boris Brad \
Brandon Brenda Brent Brett Brian Bruce Bryan Bud Burt Byron Cal Calvin Carl Carla Carlos Carol Caroline Carolyn Cathy Cecil Chad Charles Charlie \
Cheryl Chet Chris Christine Christopher Chuck Cindy Claire Clarence Clark Claude Clay Cliff Clint Clyde Cody Colin Connie Craig Curt Curtis Cynthia \
Dale Dan Dana Daniel Danny Darrell Darren Dave David Dean Deb Debbie Deborah Debra Dennis Derek Diana Diane Dick Dirk Don Donald Donna Doris Dorothy \
Doug Douglas Duane Dustin Dwight Earl Ed Eddie Edgar Edith Edward Edwin Eileen Elaine Eli Elizabeth Ellen Elmer Emily Emma Eric Erik Ernest Ernie \
Ethan Eugene Eva Evan Evelyn Felix Floyd Frances Frank Franklin Fred Freddie Gabe Gail Gary Gene Geoff George Gerald Gerry Gil Gina Glen Glenn Gloria \
Gordon Graham Greg Gregory Gus Guy Hal Hank Hannah Hans Harold Harry Harvey Heather Heidi Helen Henry Herb Herbert Herman Howard Hugh Ian Igor Irene \
Irving Isaac Ivan Jack Jackie Jacob Jake James Jamie Jan Jane Janet Janice Jason Jay Jean Jeff Jeffrey Jennifer Jenny Jeremy Jerome Jerry Jesse \
Jessica Jill Jim Jimmy Joan Joanne Joe Joel John Johnny Jon Jonathan Jordan Jose Joseph Josh Joshua Joyce Juan Judy Julia Julie June Justin Karen Karl \
Kate Kathleen Kathy Katie Keith Kelly Ken Kenneth Kenny Kent Kevin Kim Kirk Kurt Kyle Larry Laura Lauren Lee Len Leo Leon Leonard Leroy Les Leslie \
Lester Lew Lewis Linda Lisa Lloyd Lois Lonnie Lori Lou Louis Louise Lucas Lucy Luis Luke Lynn Mac Manny Marc Marcia Marcus Margaret Maria Marie \
Marilyn Mario Marion Mark Martha Martin Marty Marvin Mary Matt Matthew Maurice Max Mel Melissa Melvin Michael Michelle Mick Miguel Mike Milt Mitch \
Monica Morris Murray Nancy Nathan Neal Ned Neil Nick Nicholas Nicole Nigel Noah Noel Norm Norman Olaf Oliver Oscar Otto Owen Pam Pamela Pat Patricia \
Patrick Patty Paul Paula Pedro Peggy Pete Peter Phil Philip Phillip Phyllis Pierre Rachel Ralph Ramon Randy Ray Raymond Rebecca Reg Rex Rhonda Ricardo \
Rich Richard Rick Ricky Rob Robert Roberta Robin Rod Rodney Roland Roman Ron Ronald Ronnie Rose Ross Roy Ruben Rudy Russ Russell Ruth Ryan Sally Sam \
Samantha Samuel Sandra Sandy Sarah Scott Sean Seth Shane Shannon Sharon Shawn Sheila Sherry Shirley Sid Simon Skip Spencer Stan Stanley Stella \
Stephanie Stephen Steve Steven Stewart Stu Stuart Sue Susan Suzanne Ted Teresa Terry Theodore Theresa Thomas Tim Timothy Tina Toby Todd Tom Tommy Toni \
Tony Tracy Travis Trevor Troy Tyler Vern Vernon Vic Vicki Victor Vince Vincent Virginia Wade Wally Walt Walter Wanda Warren Wayne Wendell Wendy Wes \
Wesley William Willie Woody Yvonne Zach Abdul Ahmed Akira Alejandro Ali Alessandro Amir Anders Andreas Andrzej Anil Antoine Arjun Arun Bjorn Bruno Carmen Claudio Diego Dieter Dmitri Eduardo Emilio Enrique Enzo Fernando Francisco Francois Franz Fritz Giovanni Giuseppe Guido Gunther Hassan Heinz Henrik Hiroshi Ibrahim Ivana Jan Javier Jens Jorge Jorg Juergen Jurgen Kenji Klaus Kumar Lars Luca Luigi Magnus Manfred Manuel Marco Marek Matthias Miroslav Mohamed Mohammed Nikolai Olga Omar Pablo Paolo Pavel Piotr Rafael Raj Rajesh Ramesh Ravi Roberto Rolf Sanjay Santiago Sergei Sergio Stefan Sunil Sven Takashi Tomas Uwe Vijay Vladimir Werner Wolfgang Yuri Yusuf'.split(/\s+/));
const NOT = new Set('Alpha Bravo Delta Echo Foxtrot Golf Hotel India Kilo Lima November Papa Quebec Sierra Tango Uniform Whiskey Yankee Zulu The This That Is In On And Not Very Well Yes No Over Also'.split(' '));
// The word right after these is the speaker's name, unless the name belongs to someone else. A name that is not
// on the list has to be heard twice, because a misheard one, "Dog" for "Bob", looks silly on a label.
const CALLED = /(\w+\s+)?\b(?:name(?: here)?(?:'s| is)|handle(?: here)?(?: is)?|operator(?: here)? is|name here|call me)[\s,:]+(\p{Lu}[\p{L}'-]{1,14})/giu;
const OTHERS = /^(?:your|his|her|their|whose|dog|son|wife|husband|brother|last|middle|street|the station|don't|can't|not|to|who)\s*$/i;
const AM = /(?:^|[.!?,;]\s*|\s)(?:([Ii]s |[Ww]as )?(?:[Tt]his is|[Ii]'m|[Ii] am|[Ii]t's)\s+)(\p{Lu}\p{Ll}+)(?!\p{L}|['\u2019]s\b|\s*\?|\s+(?:and|or)\s+I\b)/gu;
const HERE = /(?:^|[.!?]\s+)(\p{Lu}\p{Ll}+) here\b(?!\s*\?)/gu;
// Which first name did the speaker give as their own? Returns { name, sure }, or null.
function ownName(parts) {
  const text = parts.map((p) => (p.call ? ' , ' : p.said ?? p.t)).join('').replace(/\u2019/g, "'");
  let found = null;
  const take = (w) => { if (!NOT.has(w) && /^\p{Lu}\p{Ll}/u.test(w)) { const name = w.replace(/'s$/, '').replace(/[-']$/, ''); found ??= { name, sure: FIRST.has(name) ? 2 : 1 }; } };
  for (const m of text.matchAll(CALLED)) if (!OTHERS.test(m[1] || '')) take(m[2]);
  for (const m of text.matchAll(AM)) if (!m[1] && FIRST.has(m[2])) take(m[2]);
  for (const m of text.matchAll(HERE)) if (FIRST.has(m[1])) take(m[1]);
  return found;
}
// What the words say about who is talking: the speaker handed over, so someone else comes next, and the speaker
// spoke to these calls and names, so is none of them.
const OVER = /(?:\bover|\bback (?:over )?to you|\bgo ahead|\byour turn|\bhow copy|\bstanding by)[\s.,!?]*$|\b(?:back (?:over )?to|over to|go ahead)\b[^.!?]{1,25}[.!?]?\s*$/i;
const TO = /\b(?:[Tt]hanks|[Tt]hank you|[Hh]i|[Hh]ello|[Hh]ey|[Gg]ood (?:morning|afternoon|evening|night)|to you|[Bb]ack to|[Oo]ver to|[Rr]oger|[Oo]kay|[Oo]k|OK|[Cc]opy|[Gg]o ahead|73),? (\p{Lu}\p{Ll}+)\b(?! here\b)/gu;
function clues(parts, own = ownCall(parts), me = ownName(parts)) {
  const text = parts.map((p) => (p.call ? p.call : p.said ?? p.t)).join(''), calls = new Set(), names = new Set();
  parts.forEach((p, i) => { if (!p.call) return; const c = p.call.split('/')[0]; if (own ? own.call !== c : OTHER.test(parts[i - 1]?.t ?? '')) calls.add(c); });
  for (const m of text.matchAll(TO)) if (FIRST.has(m[1]) && m[1] !== me?.name) names.add(m[1]);
  return { over: OVER.test(text.replace(/\u2019/g, "'")), calls: [...calls], names: [...names] };
}
// What a voice has called itself is added up over the whole conversation. A call needs "this is" once or
// two weaker hints, and a call or name already shown changes only when another was clearly heard more often.
function best(heard, now, enough, lead) {
  const [top] = Object.entries(heard).sort((a, b) => b[1] - a[1]);
  if (!top || top[1] < enough) return '';
  return now && heard[now] && top[1] - heard[now] < lead ? now : top[0];
}
const bestCall = (v) => best(v.calls, v.name, 2, 2), bestName = (v) => best(v.firsts, v.first, 2, 2);
module.exports = { ownCall, ownName, clues, bestCall, bestName };
