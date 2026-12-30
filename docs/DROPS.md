# Drops: how well it works

Good enough for lights, not for anything that must not misfire. On 17 songs, at
`confidence >= 0.5`:

| | |
|---|---|
| drops found | 22 of 43 |
| false alarms, in the 12 songs marked in full | 5 |

- **What it finds**: bass that disappears and comes back, as in most EDM.
- **What it misses**: rock (every drop of Thunderstruck and Seven Nation Army), drops in the first seconds of a song, and a second drop within 8
  bars of the last one.
- **Read these numbers with care**: 9 of the songs were marked in full only by an
  audio language model, and the rules were chosen on these same songs. Leaving
  out the song being judged, the gain over the previous rules is much smaller
  (F1 0.53 to 0.56).
- **It needs to know how loud the source gets.** With a line input or tab audio it
  assumes mastered music at full volume; if yours plays lower, pass
  `expectedBass` in dBFS. With a microphone that is unknown, so a long build-up
  can look like several drops until the session has heard something loud.

The marks are in [test/drops_reference.json](../test/drops_reference.json); the audio
is not included.
