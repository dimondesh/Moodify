/**
 * Guards the m4a migration's Deezer title match (backfill-m4a): feat/remaster
 * spelling must not matter, version tags must.
 *
 *   cd backend && node src/lib/integrations/trackTitleKey.selfcheck.js
 */
import assert from "assert/strict";
import { trackTitleKey as k } from "./deemixDownload.service.js";

const same = [
  ["Starshot (feat. Wavy Jone$)", "Starshot"],
  ["Starshot (feat. Wavy Jone$)", "Starshot (ft. Wavy Jone$)"],
  ["All I Know (with Future)", "All I Know (feat. Future)"],
  ["Song [feat. A & B]", "Song (Featuring A, B)"],
  ["Song feat. A", "Song (feat. A)"],
  ["Song - feat. A", "Song"],
  ["Песня (при уч. Артист)", "Песня (feat. Артист)"],
  ["Savior - Remastered 2011", "Savior (2011 Remaster)"],
  ["Savior - 2006 Remaster", "Savior"],
  ["Savior (Remastered)", "Savior"],
  ["F.O.D.", "FOD"],
  ["Worth It.", "worth it"],
];
const differ = [
  ["Rust", "Rust (El Huervo Version 2)"],
  ["Easier to Run", "Easier to Run (Live LP Underground Tour 2003)"],
  ["Song", "Song (Remix)"],
  ["Song", "Song - Acoustic"],
  ["Song", "Song (Sped Up)"],
  ["Song", "Song (Radio Edit)"],
  ["Without Me", "Me"],
  ["Ghost", "Ghost (Gecki Remix)"],
  ["Stay With Me", "Stay"],
  ["Lift Me Up", "Lift"],
  ["Left Behind", "Left"],
];
for (const [a, b] of same) assert.equal(k(a), k(b), `should match: "${a}" vs "${b}"`);
for (const [a, b] of differ) assert.notEqual(k(a), k(b), `should differ: "${a}" vs "${b}"`);
assert.equal(k("With You"), k("with you"), "a title starting with 'With' is kept");
assert.notEqual(k("With You"), "", "title not stripped to empty");
console.log("trackTitleKey selfcheck OK");
