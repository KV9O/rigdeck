# Changelog

What changed in each version of RigDeck, newest first. RigDeck is a beta: see the README for what has and has not been tested on real radios.

## [0.10.30](https://github.com/KV9O/rigdeck/releases/tag/v0.10.30) (December 29, 2026)

- **The audio waterfall adjusts itself.** In the Audio view, static no longer washes the waterfall out into a white stripe. RigDeck measures the noise and keeps it dark, so voices and signals stand out, whether the band is quiet or loud and the filter wide or narrow.
- **RigDeck tells you when a new version is out.** An **Update** button appears at the top, with a short message. Click it to open the download page, or skip that version. RigDeck asks github.com once a day, sends nothing about you or your radio, and never installs anything by itself. You can turn it off in Settings, **New versions**.
- **Change frequency, and you are back in analog.** Tune more than 1 kHz away while in FreeDV and RigDeck switches to analog SSB by itself, on the usual sideband for the band. It stays in FreeDV when you click a station or frequency on the FreeDV page.

Tested with simulated radios, not yet on a real one. If the waterfall looks too dark or too bright on yours, please say so with **Send feedback**.

## [0.10.29](https://github.com/KV9O/rigdeck/releases/tag/v0.10.29) (December 29, 2026)

- **A welcome, and an invitation.** The first time you start this version, a short welcome note links to our Discord and Facebook. It shows once, there is nothing you have to join, and both links stay on the **About RigDeck** page in Settings.
- **Have a radio nobody has tried yet?** RigDeck now has a "Tell us how it works" link for it, which opens Discord. Reports like yours are how a radio gets marked as tested.

## [0.10.28](https://github.com/KV9O/rigdeck/releases/tag/v0.10.28) (December 27, 2026)

- **Connect your other software: the new CAT port.** Rig control and logging programs can now control your radio through RigDeck, even if they don't support TCI. RigDeck emulates a Kenwood TS-2000 over the network, so any program on the same computer that can connect to one that way should work, whatever radio you own. There are no virtual COM ports to set up. Turn it on in Settings, **CAT port**. Programs can't transmit until you check **CAT can transmit**.
- **QSO forwarding.** RigDeck can now send each contact you log as plain ADIF text, which many logbooks can receive. Choose it when you set up the log, or in Settings, **Logging program**. The usual port is 2333.
- **TCI connects with more programs.** RigDeck now accepts programs that give their own name when they connect, and ones that use this computer's IPv6 address. If it turns something away, it says so.

## [0.10.26](https://github.com/KV9O/rigdeck/releases/tag/v0.10.26) (December 27, 2026)

- **Receive only.** Check the new box in a radio's setup and RigDeck is set not to transmit with it, from its own buttons or for other programs. Don't rely on it as your only protection. It's off unless you check it.
- **Receive-only stations are shown as such.** If RigDeck can only receive with your radio, the FreeDV list now says so, so nobody waits for you to answer.

## [0.10.25](https://github.com/KV9O/rigdeck/releases/tag/v0.10.25) (December 27, 2026)

- **RigDeck asks for your call sign.** It asks right after the first start, and again when you turn on FreeDV without one, because FreeDV sends it inside your signal. If you only listen, you can go on without it.
- **Filter width on the FT-710.** Receive, Filter has a Width slider: 300 Hz to 4 kHz on sideband, and 50 Hz to 4 kHz in CW, PSK and data. It says Normal while the radio uses its own usual width. AM and FM are fixed on this radio. Tested on a real FT-710.
- **See the antenna tuner work on the FT-710.** Tune antenna counts the seconds until the radio says it is done, then shows the SWR it reached. Tested on a real FT-710.
- **Fixed: the ANALOG / FREEDV button stuck on FREEDV.** It stopped changing once 15 minutes had passed since the last FreeDV station you heard, although clicking it still switched the radio. The FreeDV signal panel stayed open for the same reason.
- **The stations you heard clear by themselves.** Each one drops off ten minutes after you last heard it, and the list starts again when you change frequency, just like the stations that heard you.
- **Spot other RigDeck users.** A little tower with a flashing light stands beside them on the FreeDV map and in the station list. Point at it and it says "Using RigDeck!" They show up when they have put themselves on the map, and so do you.

## [0.10.24](https://github.com/KV9O/rigdeck/releases/tag/v0.10.24) (December 27, 2026)

- **See at a glance whether you are in analog or FreeDV.** The top bar shows ANALOG in amber or FREEDV in green, so silence between FreeDV signals does not look like a fault. Click it to switch. Going back to analog returns the radio to the mode you had.
- **The frequency is on the graph itself.** Each line on the spectrum graph now has its number in kHz at the top, in the Audio and the Band view, as well as below the waterfall.

## [0.10.23](https://github.com/KV9O/rigdeck/releases/tag/v0.10.23) (December 27, 2026)

- **Frequencies on the spectrum are clear.** The Audio view now marks the audio you hear from 0 to 4 kHz (or 2 or 8), with a line up the graph at each mark. The radio frequency is below it. Both are in kHz, and so is the Band view.

## [0.10.22](https://github.com/KV9O/rigdeck/releases/tag/v0.10.22) (December 27, 2026)

- **The FT-710 is tested on a real radio,** so it no longer shows a warning.
- **Fixed: Tune antenna on the FT-710.** It now works on a real one.
- **Says when a Yaesu or Kenwood refuses to tune.** RigDeck tries a second time, then tells you. Before, the button went back to normal without a word.
- **Connect your logging program.** The first time you open the log, RigDeck asks which program you use, shows what to turn on in it, and can check the connection. Or keep your contacts in RigDeck only.
- **Clearer about sound.** You hear the radio through your computer, so a tip under **AF gain** says that you can turn down the radio's own volume. Point at **Microphone** to see how to talk with the one on your computer.

## [0.10.21](https://github.com/KV9O/rigdeck/releases/tag/v0.10.21) (December 27, 2026)

- **A more complete no-liability notice.** It now names injury and any other property, says that it covers faults in RigDeck too, and has a link to the full wording. You are asked to accept it once more.
- **The Windows installer shows the same notice** as RigDeck itself, with all the credits.

## [0.10.20](https://github.com/KV9O/rigdeck/releases/tag/v0.10.20) (December 27, 2026)

- **A clearer no-liability notice** when RigDeck starts for the first time. It says plainly what the makers are not liable for, and you tick a box and press **Accept**. If you accepted the earlier one, you are asked once more.
- **Free and open source,** now said plainly in that notice, on the About page and on RigDeck's GitHub page.

## [0.10.18](https://github.com/KV9O/rigdeck/releases/tag/v0.10.18) (December 26, 2026)

- **Signal to noise looks like the button it is.** Click it for a graph and more signal details.
- **Tidier while you transmit.** Your own entry on the FreeDV page lines up again and keeps its arrow, and no label in the RADE row is cut off.
- **The icon is on the air:** the same red tower, now glowing.
- **CW decoder** is the new name for the CW reader. It works the same.

## [0.10.17](https://github.com/KV9O/rigdeck/releases/tag/v0.10.17) (December 26, 2026)

- **Clipping light.** While you transmit, **CLIP** next to ON AIR turns red if your microphone, Mic level or a TCI program is too loud. Point at it to see which, or click it for the levels.
- **See who is on a frequency.** The number of stations is now a button under each frequency on the FreeDV page. Click it to open the list.

## [0.10.16](https://github.com/KV9O/rigdeck/releases/tag/v0.10.16) (December 26, 2026)

- **FreeDV level.** A slider sets how strongly the FreeDV signal drives your radio, and each radio keeps its own setting. It is under **Transmit levels** on the FreeDV page, and on the Transmit page.
- **Automatic microphone level,** for FreeDV and for normal voice. A quiet or loud voice is brought to the right level, without raising the room between words. Choose **By hand** to set it yourself. Sound from TCI programs is never changed.
- **The map opens by itself** when you turn on RADE or open the FreeDV page. ✕ brings the spectrum back, and RigDeck remembers it if you prefer that. Turning RADE off also brings the spectrum back.
- **Point at a station on the map** to see its frequency and mode, along with how far away it is.

## [0.10.15](https://github.com/KV9O/rigdeck/releases/tag/v0.10.15) (December 26, 2026)

- **Fixed: garbled speech from a RADE V2 station that is off frequency.** From about 94 Hz off, RigDeck showed it as locked, but on the wrong part of the signal, so the speech was nonsense. Near 31 Hz off, the lock came and went. RigDeck now notices, moves to the right place, and reads the start again. It works up to about 220 Hz off. Tested with simulated signals, not yet on the air.
- **Take me off the map** is now a proper button.
- **A shorter FreeDV list.** Every frequency stays closed until you click its arrow. Before, one of them was always open.

## [0.10.14](https://github.com/KV9O/rigdeck/releases/tag/v0.10.14) (December 26, 2026)

- **A new app icon:** the red tower from the opening screen and the map.
- **Log to another computer.** Contacts can go to your whole network by multicast, as WSJT-X does, so a logging program on any computer there can pick them up. Choose it in Settings, **Logging program**.
- **PSK Reporter.** Tick **Report stations I hear to PSK Reporter** on the FreeDV page. A green light shows it is on, with the call signs that are waiting and those sent. It is off until you turn it on.

## [0.10.13](https://github.com/KV9O/rigdeck/releases/tag/v0.10.13) (December 24, 2026)

- **A tower on your own tile** on the FreeDV page: red while others can see you on the map, gray while they can't. The tower on the map does the same.
- **Your tile turns red only while you send FreeDV.** Before, any transmission turned it red.
- **Tiles say what a click does.** Point at one in the FreeDV list and it says **Tune here**, or **Show on map** for a station already on your frequency. Your frequency says **You are here**, and quiet ones are dimmed.
- **Fixed: other transmissions counted as FreeDV.** With RADE on, tuning the antenna or sending from a TCI program drew the red lines on the map and showed you to others as sending RADE.

## [0.10.12](https://github.com/KV9O/rigdeck/releases/tag/v0.10.12) (December 24, 2026)

- **Active frequencies come first in the FreeDV list.** One where somebody talked in the last five minutes is above one with more people where nobody is talking. Among active ones, the most people come first.

## [0.10.11](https://github.com/KV9O/rigdeck/releases/tag/v0.10.11) (December 24, 2026)

- **Hear the first words of a RADE V2 transmission.** A receiver needs a moment to lock on, and what was said until then used to be lost. RigDeck now goes back, decodes it, and catches up within about two seconds. The gain is largest for stations off your frequency and for people who start talking right away. Tested with simulated signals, not yet on the air.
- **See how far you reached, and how far you hear.** When the red lines fade, a faint coral outline on the map shows how far away you were heard, in each direction. A thin gold one shows how far away you heard others. Where gold goes past coral, you hear people who don't hear you. When a station is no longer active, its part fades away over two minutes. Both start again when you change frequency.
- **Your station on the map is a red tower** with your call sign, while you are on the map for others.
- **The FreeDV list puts the most people first.**
- **A new opening screen.** A tower sends Morse, and the signal rolls across the earth and bounces around it. A click or any key skips it.
- **About RigDeck,** in Settings: the version, and the people whose work RigDeck stands on.
- **You can see who is talking.** The frequency and the station light up with a moving voice, and the call sign is named.

## [0.10.10](https://github.com/KV9O/rigdeck/releases/tag/v0.10.10) (December 24, 2026)

- **See every station that heard you, and every one you heard.** Under each list on the map, an arrow opens the rest. A long list scrolls. Stations you have not heard for 15 minutes stay in the list, in gray.

## [0.10.9](https://github.com/KV9O/rigdeck/releases/tag/v0.10.9) (December 24, 2026)

- **RADE V2 comes first.** FreeDV 3.0 dropped V1, and most stations now use V2. The usual frequencies follow the version you are using. V1 is still there.
- **See your signal go out.** While you transmit, red lines run on the map from you to every station hearing you at that moment. They fade when you stop, so the receive lines are clear again.
- **Any other radio.** Choose "Other (sound interface)" for a radio that is not in the list. It works with voice keying, RTS or DTR, and you tune the radio by hand. Not yet tested on a real radio.
- **Log contacts to your own logging program.** One click, nearly everything filled in, sent the way WSJT-X does. Contacts are kept if the logging program is closed, and can be saved as an ADIF file. Not yet tested with a real logging program.
- **Signal details.** Click the signal to noise reading for a five-minute graph, dropouts, frequency drift and how others hear you.
- **First setup asks for your call sign and grid square,** so you are placed on the map. You can skip it, and being seen by others is still your choice.
- **Take me off the map** is now where you joined it. Turning RADE on opens the FreeDV page.
- **Your own card on the FreeDV page opens.** It now has an arrow, and opens in place with your message, who heard you, how strong and how far away, and whether others see you. The separate section at the bottom of the page is gone.
- **Tested on real radios:** receiving and transmitting on the IC-7700 and the FLEX-6000 series.

## [0.10.8](https://github.com/KV9O/rigdeck/releases/tag/v0.10.8) (December 24, 2026)

- **The RADE map is now flat and true to shape.** Countries keep their shape however close you zoom. It fills the whole pane, and coastlines are much finer up close.
- **It frames what matters by itself:** you, your contacts and the whole path between you, north or south. Drag it to look around, or zoom with the mouse wheel where you point. **Auto** takes over again.
- **Lines show the great circle path** a direct signal takes. An arrow at the edge points to a contact that is out of view.
- **Fixed:** false strips of land in the Arctic, and call signs under the text or the card.

## [0.10.7](https://github.com/KV9O/rigdeck/releases/tag/v0.10.7) (December 22, 2026)

- **FlexRadio: clicking a RADE station now moves both programs.** RigDeck could fall back to the old frequency after a click, because the radio does not always report a change back to the program that made it. SmartSDR's or AetherSDR's panadapter also moves along when the station is out of view.
- **FlexRadio: the band scope** stays on your slice when it is away from the middle of the panadapter.
- **FlexRadio: the Audio view** was solid white inside the bandwidth. It now shows the signals.
- **FlexRadio:** a locked slice now says so when you try to tune it.
- **FlexRadio: the voltage meter** now shows while receiving too, not only while transmitting.

Connecting and the band scope have worked on a real Flex. These fixes have only been tested against a simulated one.

## [0.10.6](https://github.com/KV9O/rigdeck/releases/tag/v0.10.6) (December 22, 2026)

- **FlexRadio: RigDeck now works alongside SmartSDR or AetherSDR** instead of opening a receiver of its own. It follows the slice you select there, tunes it from either program, and puts back what it changed when you disconnect. Open SmartSDR or AetherSDR first, then connect RigDeck.
- **FlexRadio: sound and band scope** now come from the slice and panadapter you already have open, over DAX. RigDeck also tells the radio where to send them in a second way, for radio software that refuses the first, and opens them again after you load a profile. If nothing arrives, RigDeck says whether the firewall is the likely cause.
- **FlexRadio transmit:** the other program gets its microphone and its transmit stream back after every over.
- **FlexRadio with RADE:** the raw signal is muted in SmartSDR or AetherSDR while RADE is on.

AetherSDR's TCI server uses the same port as RigDeck's, 50001. To run both, change one of them.

This has only been tested against a simulated radio, SmartSDR and AetherSDR.

## [0.10.5](https://github.com/KV9O/rigdeck/releases/tag/v0.10.5) (December 21, 2026)

- **FlexRadio.** FLEX-6000 and 8000 series and Aurora, over your network. RigDeck finds the radio by itself, and SmartSDR does not have to be running. Tuning, modes, band scope, meters, split, CW, sound both ways, RADE and TCI all work with it. It has only been tested against a simulated Flex, so start with a dummy load and low power.
- **The map keeps your continent in view.** Zooming in now works like a magnifying lens: the middle grows while the land around you stays in sight, drawn closer together toward the edge.

## [0.10.4](https://github.com/KV9O/rigdeck/releases/tag/v0.10.4) (December 21, 2026)

- **RADE sends your whole last word.** Letting go of Transmit could cut off up to a tenth of a second of speech on V1, less on V2.
- **Quieter fades with RADE.** When a station sinks into the noise, the receiver used to go on babbling. RigDeck now turns the voice down while the signal is gone and back up as it returns. Weak stations that can still be read are nearly always left alone.

Both work with every other RADE station: the signal itself is unchanged.

## [0.10.3](https://github.com/KV9O/rigdeck/releases/tag/v0.10.3) (December 21, 2026)

- **Stations grouped by frequency.** The list on the FreeDV page shows each frequency once, busiest first, with how many stations are there and who is talking. Click it to go there. Yours is blue and open; the arrow opens the others. Each station shows its distance.
- **You are in the list too,** at the top: your status, frequency, software, message, and how many hear you.
- **Fixed: automatic zoom.** The map zoomed in only after somebody had heard you. Now it zooms to the stations in contact with you, or else those on your frequency, or else to where most stations are.
- **Fixed: "heard you" without transmitting.** Any report on FreeDV Reporter with your call sign was counted, even an old or mistaken one. Now a report counts only while you are sending RADE, or in the ten seconds after.

## [0.10.2](https://github.com/KV9O/rigdeck/releases/tag/v0.10.2) (December 21, 2026)

- **The map zooms in by itself** on the stations that hear you, and shows the whole world until someone does. The mouse wheel, + and − take over at any time and go much closer than before; **Auto** hands it back.
- **Miles on hover.** Point at a station on the map or in a list to see how far away it is.
- **Here with you is blue** everywhere: the count, the map, the station card and the station list.
- **Lines on the map are contacts.** A line goes only to a station on your frequency that you have heard. It fades after a minute without hearing them, is gone after three, and waits while you talk. Others who hear you still light up.
- **Captions know who is talking.** With RADE, the call sign inside the signal names the voice in Smart captioning by itself, and keeps two stations apart however alike they sound. V2 can name them while they talk, V1 when their over ends.
- **Software shown.** The station list and the station card show the program each station uses. Your own is listed as RigDeck with its version.
- **Stations that heard you** start again from zero when you change frequency, and each one drops off 10 minutes after it last heard you.
- **Fixed: the radio could stay transmitting** if you pressed Transmit again while a RADE over was still closing, or while RigDeck was setting the other VFO, and let go at once. It stayed on until you pressed stop or the time limit was reached.
- Fixed: two very quick presses could open the microphone twice and garble your audio, and a quick second RADE over could go out silent.
- Fixed: TCI programs heard sound at the wrong speed after changing to a radio with a different audio rate, until they were restarted.
- Fixed: listening to a long recording held up the radio link for several seconds.
- Fixed: turning off "TCI can transmit" now also stops Morse a TCI program is still sending. Clicks in the map's lists no longer get lost.

## [0.10.1](https://github.com/KV9O/rigdeck/releases/tag/v0.10.1) (December 21, 2026)

- **RADE V2 locks on more easily.** V2 stayed silent when a station was more than about 30 Hz off your frequency. RigDeck now corrects stations up to about 90 Hz off by itself.
- **Record, Listen, Play on air** are now all beside the frequency. Play on air transmits the last recording and returns to receive by itself.
- **Here with you.** The map shows the stations on your frequency in bright white, with a count. Stations elsewhere are small and gray. A station that heard you and that you also heard is half green, half gold. **Tune here** no longer appears for a station already on your frequency.

## [0.10.0](https://github.com/KV9O/rigdeck/releases/tag/v0.10.0) (December 21, 2026)

- **See who hears you.** With RADE on, the status row shows how many stations are hearing you, live as you talk. Click it for a map of the world centered on you, where stations light up as they hear you, with signal levels, distance and heading. Stations you hear show in gold. Click a station to read its message or tune to it.
- **You show up for others.** Your call sign now travels inside the RADE signal, V1 and V2, and RigDeck reads the call signs of stations you receive. If you list your station, others also see your message and how well you hear them.
- **Messages in the station list.** What each station has written is shown in the list, not hidden behind the mouse pointer.
- **Voice meter for RADE.** Your voice while you talk, theirs while you listen.
- **Two totals, kept apart.** The map counts the stations that heard you, in green, and the stations you heard, in gold, since you opened RigDeck.
- **Quick Record and Play** beside the frequency. Play repeats the last recording. The Record page keeps everything else.
- **TCI server light.** The top bar says when the TCI server is on, and glows when a program is connected.

## [0.9.4](https://github.com/KV9O/rigdeck/releases/tag/v0.9.4) (December 17, 2026)

- **Steady volume for AM.** Evens out fading, so a station no longer swells and sinks. Gentle or Strong, on the Receive page under AM sound. It lifts the quiet parts only, and lets go in pauses so noise is not pulled up. In tests with speech fading by up to 20 dB, the swings were cut from about 17 dB to 11 (Gentle) or 10 (Strong).
- **A fading chart.** Under Steady volume, a small chart shows the station as it fades (gray) and what you hear (green), with the lift in dB.
- **Warmth for AM.** Fuller bass, softer harsh highs, a touch of tube sound and a little stereo width. It cannot add highs the station never sent.
- Both work with or without the AI filter, and change only what you hear. TCI programs and recordings do not get them.

## [0.9.3](https://github.com/KV9O/rigdeck/releases/tag/v0.9.3) (December 17, 2026)

- **Broadcast filter for AM.** A new AI filter made for AM stations. It keeps music as well as speech, and removes noise, static and whistles. Tune to a station in AM, open the Receive page and choose **Broadcast**. RigDeck remembers the choice for AM.
- **Tested before release.** On recordings made to sound like AM reception, it came out cleaner than no filter on weak and strong stations alike, and speech was as easy to recognize as before. The older filters damage music.
- **Strength.** The middle of the slider is the best start. Further right is quieter, but on very weak stations it can cost words.
- **IC-705 by Wi-Fi works for receiving** on a real radio. Transmitting has not been confirmed.

## [0.9.2](https://github.com/KV9O/rigdeck/releases/tag/v0.9.2) (December 16, 2026)

- **Less work for the processor.** The second reader now reads only the newest words instead of the whole line again and again. In a lab test it worked about a quarter less. Finished captions were exactly as accurate; words still being spoken had slightly more mistakes (22.3% instead of 21.5%) until the line was done.
- **More ways of spelling a call sign.** "Kilowatt Victor Nine Ocean", "K as in Kilo", single letters and numbers in Spanish, German, French and Italian now become call signs too. Ordinary speech is left alone: no false call signs in 20,000 words.
- **Listens to the conversation to tell people apart.** "Back to you", "over" and "thanks Bob" are clues to who is talking. They count for less than the sound of the voice.
- **One person's words stay together.** Parts of a line by one person are shown as one, and two voices with the same call sign are more readily joined.
- **Split voice.** If two people share a name, click the name on the wrong line and press Split voice. Lines that sound like it move too.
- **Separate voices.** A slider in Settings. Move it left if one person gets several names, right if different people share one.
- **Save.** Saves the captions as a text file with times, names and the frequency.

## [0.9.1](https://github.com/KV9O/rigdeck/releases/tag/v0.9.1) (December 16, 2026)

- **Voices are told apart again.** Version 0.9.0 often took different people for one person, above all in clear or wide sound such as AM and strong signals. In 180 test conversations across six kinds of radio sound, it missed 23 of 432 people; 0.9.1 misses 3.
- **IC-705 by Wi-Fi.** Choose "IC-705 by Wi-Fi" in the radio list and type its address, user ID and password. The IC-7300MK2, IC-7610, IC-7760, IC-7850 / 7851 and IC-9700 can connect by network in the same way. None of these has been tried on a real radio yet.
- **Usage graph.** A small graph beside Translate shows how much of the processor the speech engine uses. Point at it for details.
- **Processor use.** In Settings, choose Full, Medium or Light. Light corrects the words only when a line ends, with far less work.

## [0.9.0](https://github.com/KV9O/rigdeck/releases/tag/v0.9.0) (December 16, 2026)

- **Any of 14 languages, in English.** Smart captioning now understands Arabic, Chinese, Dutch, French, German, Greek, Italian, Japanese, Korean, Polish, Portuguese, Spanish and Vietnamese as well as English. Press **Translate** to read them in English while the person is still talking. Click the small tag on a line to see the original words.
- **See what language it is.** The captions bar names the language being spoken, and shows "Spanish → English" while it translates. If it is a language RigDeck cannot read, it says so.
- **Far fewer wrong words.** Words still appear about half a second after they are spoken. Now a second, stronger reader checks them about once a second and corrects them on the spot. In a test with recordings of real people, wrong words fell from 14% to 4% with light radio noise, and from 45% to 25% with moderate noise.
- **One person, one voice.** RigDeck is much less likely to split one person into several voices. In 20 test conversations it made up 2 extra voices, down from 6.
- **Swear score.** Someone who swears gets a small count and symbol beside their name. All in fun.
- **No call.** If a station has not been heard giving a call sign for ten minutes, a small gray "no call" appears next to its name, and goes away when one is heard. It is only for information, since RigDeck may have missed it. Broadcast stations never get one.
- **Graphics card option.** In Settings. RigDeck times your graphics card against the processor and keeps the faster one.
- The Captions button is now called **Smart captioning**.

## [0.8.0](https://github.com/KV9O/rigdeck/releases/tag/v0.8.0) (December 16, 2026)

- **Names on voices.** When a voice says "my name is Bob", its label changes from Voice 1 to Bob, and to Bob KV9O once it gives its call sign. Click a label to change either one.
- **Better at telling voices apart.** RigDeck now looks at the whole conversation again after every line and corrects earlier colors. In a test with recordings of real people and added radio noise, it gave 91% of the words to the right person, up from 81%.
- **Broadcast stations.** A small tower appears in the captions bar on the AM broadcast bands, with the station's name in bold once it is heard. WWV and CHU are recognized by frequency. It starts over when you change frequency.

## [0.7.0](https://github.com/KV9O/rigdeck/releases/tag/v0.7.0) (December 15, 2026)

- **A color for every voice.** Captions show who is talking. Each person in the conversation gets a color of their own, and a label.
- **Call signs attach themselves.** When a voice says "this is KV9O", its label changes to KV9O. Click a label to correct it, or to join two labels that are the same person.
- **How many people.** The captions show how many different voices are in the conversation.
- **Forgotten afterward.** Voices are remembered only for one conversation and never saved. Tuning to another frequency starts a new one.
- **RADE on the main display.** The RADE V1 and V2 buttons are now next to the mode buttons.

## [0.6.0](https://github.com/KV9O/rigdeck/releases/tag/v0.6.0) (December 15, 2026)

- **Live captions.** Press Captions on the main window to read what people are saying, in large letters. Made with hard-of-hearing operators in mind. It works in LSB, USB, AM, FM and RADE, in English, and runs on your own computer. The first time, it asks before downloading a speech file of about 660 MB.
- **Call signs you can click.** Call signs in the captions, also spoken ones such as "kilo victor nine oscar", open that station's page on QRZ.com.
- **Swear words** are covered by a cartoon. Click it to see the word. You can turn this off in Settings.
- **Fixed:** the frequency no longer skips numbers when you scroll over it. One click of the mouse wheel is one step.

## [0.5.0](https://github.com/KV9O/rigdeck/releases/tag/v0.5.0) (December 13, 2026)

- **CW reader and chat.** Labels every CW signal you can hear with what it is sending, at about 5 to 75 words a minute. Click one to read it, then type and press Enter to answer. Auto matches your sending speed to the other station. It uses DeepCW, a neural network that runs on your own computer.
- **FreeDV page.** Shows who is on the air with RADE. Click a station to tune to it. Works calmly without the internet.
- **FreeDV Reporter.** You can choose to list your own station while RADE is on. Off to begin with, because the list is public.
- **Report a problem** and **Suggest a feature** buttons, under Send feedback.
- With RADE on, changing band now picks the right sideband.

## [0.4.0](https://github.com/KV9O/rigdeck/releases/tag/v0.4.0) (December 13, 2026)

- **Saved radios.** Add, edit, remove and choose radios on the opening screen. Radios you set up before are carried over.
- **AI noise reduction** for voice and CW. No graphics card needed.
- **RADE digital voice** (V1 and V2), receive and transmit, with live signal readings. It does not send or show call signs inside the signal yet.
- **Recorder** for the radio or your own voice, with a level meter, and playback on the air.
- **ON AIR light** and a new splash screen.

## [0.3.3](https://github.com/KV9O/rigdeck/releases/tag/v0.3.3) (December 13, 2026)

- The radio menu shows which radios are untested. RigDeck asks you to accept a short warning the first time you connect to one.
- A no-warranty notice to accept the first time RigDeck opens.
- **Send feedback** replaces Report a problem, with a short checklist.
- Click `TCI port 50001` in the top bar to let other computers connect.

## [0.3.2](https://github.com/KV9O/rigdeck/releases/tag/v0.3.2) (December 13, 2026)

- When other computers are allowed to use TCI, the top bar and Settings show the address to enter. Click it to copy.
- The top bar no longer wraps in a small window.

## [0.3.1](https://github.com/KV9O/rigdeck/releases/tag/v0.3.1) (December 13, 2026)

- **Report a problem** saves a file showing how the radio answered, for testers to send.
- The radio returns to receive if a TCI program freezes while transmitting, or if RigDeck has an internal error.
- Messages when settings are damaged or cannot be saved.
- License corrected to GPL version 3 only, with credits to wfview and Hamlib.
