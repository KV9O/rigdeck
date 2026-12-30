# RigDeck

**A tool to enhance your shack and help the systems you already have do more.**

RigDeck works with [many Icom, Yaesu, Kenwood and FlexRadio models](#radios), and with the software you already run. It adds:

**FreeDV digital voice.** Talk to other hams in clear digital voice, and watch a live map light up with the stations hearing you.

**A TCI server.** Programs that support TCI can share the radio, with control and sound in one connection. No virtual COM ports or audio cables.

**Live captions, a CW decoder and AI noise reduction,** to help you hear and follow more of what's on the air.

![RigDeck transmitting in FreeDV, with lines on a world map to the stations hearing it. The call signs are made up.](docs/map.png)

**Free and open source, for Windows and Mac.**

[Download](#download-the-beta) · [Discord](https://discord.gg/pwpyKvhW4e) · [Facebook](https://www.facebook.com/profile.php?id=61598082482268)

## Download the beta

| Your computer | Click to download |
| --- | --- |
| **Windows** 10 or newer | [RigDeck-Setup-0.10.30.exe](https://github.com/KV9O/rigdeck/releases/download/v0.10.30/RigDeck-Setup-0.10.30.exe) |
| **Mac with Apple silicon** (M1 or newer) | [RigDeck-0.10.30-arm64.dmg](https://github.com/KV9O/rigdeck/releases/download/v0.10.30/RigDeck-0.10.30-arm64.dmg) |
| **Mac with Intel** | [RigDeck-0.10.30-x64.dmg](https://github.com/KV9O/rigdeck/releases/download/v0.10.30/RigDeck-0.10.30-x64.dmg) |
| Source code | [RigDeck-0.10.30-source.zip](https://github.com/KV9O/rigdeck/releases/download/v0.10.30/RigDeck-0.10.30-source.zip) |

See [what is new](CHANGELOG.md) in each version. Notes and source code for older versions are under [Releases](https://github.com/KV9O/rigdeck/releases). See [Install](#install) for the warning your computer shows the first time.

## Works with your software

- **Programs with TCI** share the radio's control and sound through RigDeck's [TCI server](#tci).
- **Your program doesn't support TCI?** RigDeck can emulate a Kenwood TS-2000 over the network, so other rig control and logging programs can connect too.
- **Your logbook.** Log a contact in RigDeck and it goes to your existing logbook.

## What it does

### FreeDV digital voice

- **RADE V2 and V1,** receive and transmit, one click from the main window. No audio cables to set up inside the computer.
- **See who hears you, live.** A sleek world map that frames you and your contacts, where stations light up as they hear you, with signal reports.
- **Watch your signal go out.** While you transmit, red lines run across the map from you to every station hearing you at that moment.
- **Hear the first words.** A RADE V2 receiver needs a moment to lock, and what was said until then is normally lost. RigDeck goes back and decodes it.
- **See how far you reached.** After each transmission, a faint coral outline shows how far you were heard in each direction, and a gold one how far away you heard others.
- **See who is here.** The map marks the stations on your frequency, draws a line to the ones you are in contact with, and counts who heard you and whom you heard.
- **Spot other RigDeck users.** A little tower with a flashing light marks them on the map and in the station list. Point at it and it says "Using RigDeck!"
- **Be seen.** Your call sign goes out inside the signal. List your station and others see your message and your signal reports too.
- **Find a contact.** Everyone on the air with RADE is listed by frequency, with who is talking. Frequencies in use come first, then those with the most people. One click takes you there. The arrow beside a frequency opens the stations on it, and a click on someone already with you shows them on the map.
- **Signal details when you want them.** A five-minute graph, dropouts, frequency drift, and how others hear you.

### TCI server

- **Gives your radio TCI,** the connection used by many logging and digital-mode programs, even if its maker never did.
- **Use the software you already have.** RigDeck's TCI server is made for loggers that support TCI, and for digital mode programs that do, such as WSJT-X 3.0 or newer. Not every program has been tested yet, so tell us how yours does.
- **Control and sound through one connection.** Programs set the frequency and mode, transmit, and send and receive audio, with no virtual audio cable.
- **Several programs at once,** while you keep using the radio in RigDeck. A light in the top bar shows when the server is on.
- **You stay in charge.** Programs cannot transmit until you tick **TCI can transmit**. Setup is [below](#tci).

### And the rest of the radio

RigDeck puts your radio on your computer screen, with the meters, controls and scales of the model you own. Listen, tune, talk and record from one window.

- **Smart captioning.** Turns speech on the air into large, easy-to-read text as it is spoken, made with hard-of-hearing operators in mind. Click a call sign to look it up on QRZ.com.
- **Analog or FreeDV at a glance.** A light beside ON AIR shows ANALOG in amber or FREEDV in green, so silence between FreeDV signals does not look like a fault. Click it to switch.
- **Live translation.** Understands 14 languages, shows which one is being spoken, and can turn it into English on the spot.
- **Who is talking.** Captions give each voice its own color, name it after the name and call sign it gives, or the call sign inside a RADE signal, and count the people in the conversation.
- **CW decoder and chat.** Decodes every CW signal you can hear, at any speed from about 5 to 75 words a minute, and matches your sending speed to the other station.
- **AI noise reduction** for voice, CW and AM broadcast stations.
- **A recorder** for the radio or your own voice, with a level meter, and playback on the air.
- **Feeds your logbook.** One click logs a contact with nearly everything filled in and sends it to your existing logbook, by QSO forwarding or the way WSJT-X does.
- **Saved radios.** Keep several, each with its own name, connection and password, and pick one when RigDeck opens. One is connected at a time.
- **An ON AIR light** at the top of the window.

## Radios

| Connection | Radios | Tested on a real radio |
| --- | --- | --- |
| Network | Icom IC-7700 | Yes, receiving and transmitting |
| Wi-Fi, Icom | IC-705 | Yes, receiving |
| Network, Icom | IC-7300MK2, IC-7610, IC-7760, IC-7850 / 7851, IC-9700 | Not yet |
| USB, Icom | IC-705, IC-7100, IC-7200, IC-7300, IC-7300MK2, IC-7600, IC-7610, IC-7760, IC-7850 / 7851, IC-9100, IC-9700 | Not yet |
| USB, Yaesu | FT-710 | Yes: receive, transmit and the antenna tuner |
| USB, Yaesu | FT-991 / 991A, FTDX10, FTDX101D, FTDX101MP | Not yet |
| USB, Kenwood | TS-590S, TS-590SG, TS-890S, TS-990S | Not yet |
| Network, FlexRadio | FLEX-6000 series | Yes, receiving and transmitting |
| Network, FlexRadio | FLEX-8000 series, Aurora | Not yet |
| Sound interface | Any other radio, tuned by hand | Not yet |

The radio menu marks these too. RigDeck asks you to accept a short warning the first time you connect to an untested radio.

**Only the IC-7700, the IC-705 by Wi-Fi, the FT-710 and the FLEX-6000 series have been used for real. Transmitting has been tested on the IC-7700, the FT-710 and the FLEX-6000 series.** Every other radio has been tested only against a simulator built from the same published command lists, so a mistake in those lists would not have shown up. Do the first-session checks before relying on it.

**Have one of the "Not yet" radios?** Tell us how it goes in the **radio-testing** room on [Discord](https://discord.gg/pwpyKvhW4e), even if everything works. That is how a radio gets marked as tested here.

## No warranty, no liability

RigDeck is provided "as is", without warranty of any kind, and you use it at your own risk. To the extent permitted by law, the authors, copyright holders and contributors are not liable for anything that goes wrong from using it, even if a fault in RigDeck causes it. That includes injury to anyone, damage to equipment or any other property, and unintended transmissions. The licensed operator is responsible for the station at all times. The full wording is in `NOTICE.txt` and `LICENSE`.

## What you need

- Windows 10 or newer, 64-bit, or macOS 13 or newer.
- For a USB radio, the radio maker's USB driver if Windows does not find one.
- An amateur radio license to transmit.

## Install

| Computer | File |
| --- | --- |
| Windows, 64-bit | `RigDeck-Setup-0.10.30.exe` |
| Mac, Apple silicon | `RigDeck-0.10.30-arm64.dmg` |
| Mac, Intel | `RigDeck-0.10.30-x64.dmg` |

The installers are not signed with a paid developer certificate, so both systems warn the first time.

- **Windows:** choose More info, then Run anyway.
- **Mac:** drag the app to Applications and open it. When macOS refuses, go to System Settings, Privacy & Security, and choose Open Anyway. Allow the local network for the IC-7700, and the microphone for a USB radio: macOS treats the radio's sound as a microphone.

RigDeck was called TCI Console, and IC-7700 Remote before that. It installs beside them and copies the newest settings it finds, except the radio password, which you type once more. Do not run two at once, because they use the same TCI port; you can delete the older ones.

RigDeck asks for your call sign the first time it starts, and again when you turn on FreeDV without one. You can change it in Settings. RigDeck shows it at the top of the window. RigDeck also uses it for CW messages. It is never sent to the internet unless you turn on "List my station" on the FreeDV page.

## Send feedback

Most of these radios have not been tested with RigDeck, so reports are valuable, including ones that say everything works.

1. Connect to the radio and try tuning, changing mode, listening, transmitting into a dummy load, and the meters. Note what the radio itself shows.
2. Choose **Send feedback** at the top of the window, without disconnecting. If the radio will not connect, do it right after the failed attempt.
3. Fill in the checklist, say what happened if something went wrong, then save the file.
4. Read the file. Then choose **Report a problem** in the same window and drag the file into the form.

**Suggest a feature** opens a form for ideas. Both forms open on GitHub in your browser, with your RigDeck version, radio model and system filled in. You need a free GitHub account, and nothing is sent until you submit the form.

**Questions, or just want to talk it over?** Ask on [Discord](https://discord.gg/pwpyKvhW4e). Use the forms above for problems and features, so they don't get lost in chat.

The report lists every command, how the radio answered, the raw meter readings and the recent conversation with the radio. It leaves out your password, call sign, network addresses, port name and typed CW. RigDeck never sends it anywhere. What you type in the box is saved as you wrote it.

## Remove

Disconnect from the radio and quit RigDeck first. Removing the app leaves your settings behind, in case you install it again.

- **Windows:** open Settings, Apps, Installed apps, and uninstall RigDeck. To delete the settings too, delete the folder `%APPDATA%\RigDeck`.
- **Mac:** drag RigDeck from Applications to the Trash. To delete the settings too, delete the folder `~/Library/Application Support/RigDeck`, and the item `RigDeck Safe Storage` in Keychain Access.

The older versions kept theirs in `TCI Console` and `IC-7700 Remote` in the same places.

RigDeck may have changed settings in the radio, such as where transmit audio comes from. Set "Audio from" back to Mic before you remove it, or change it on the radio.

## Privacy

RigDeck has no accounts, tracking or advertising. Once a day it asks github.com which version is the newest, so it can tell you when there is a new one. That request says it comes from RigDeck and nothing else about you or your radio, though GitHub can see your internet address, as any website can. RigDeck never downloads or installs a new version by itself, and you can turn the check off in Settings, **New versions**. Its Discord and Facebook links open in your browser, and only when you click them. It connects to the radio you choose and to programs that connect to it, by TCI or the CAT port. The CAT port is off until you turn it on, and only programs on the same computer can use it. While the FreeDV page or the map is open, and for up to a minute after, it also connects to qso.freedv.org to get the station list. It joins as an anonymous viewer and sends nothing about you or your radio, though that site can see your internet address, as any website can.

Only if you turn on "List my station", RigDeck also sends that site your call sign, grid square, message, frequency, sideband, RADE version, RigDeck version, operating system, when you transmit, and the strength and call sign of RADE signals you receive. Anyone can see them. It does so only while RADE is on, and never for a simulated radio.

Captions are made on your computer. What you hear is not sent anywhere, and the text is kept only until you press Clear or quit. The description of each voice that RigDeck uses to color the captions stays in memory for that conversation only and is never saved. The one-time speech files come from huggingface.co and github.com, only when you press Download. With Translate on, the files for a language come from Mozilla the first time that language is heard, so Mozilla's site sees a request for that language, but nothing of what was said. Clicking a call sign opens QRZ.com in your browser, so that site sees which one you looked up.

Contacts you log stay on your computer and go only to the logging program address in Settings, which is this computer unless you change it. If you choose your whole network there, anyone on it can receive them.

PSK Reporter is off until you turn it on. While it is on, RigDeck sends pskreporter.info your call sign, grid square and RigDeck version, and the call sign, frequency, signal level and time of each FreeDV station your radio hears. That site shows them to everyone.

Your settings stay on your computer. Network passwords are stored encrypted by Windows or the Mac keychain, and only if you choose to remember them.

Icom's network connection only scrambles the password and does not encrypt the audio, so anyone on the same network could read them. Use it on a network you trust.

## Use it with a FlexRadio, SmartSDR or AetherSDR

RigDeck works alongside SmartSDR or AetherSDR. It adds RADE, captions, the CW decoder, AI noise reduction, recording and TCI to the slice you are using.

1. Open SmartSDR or AetherSDR and connect it to the radio as usual.
2. In RigDeck, choose FlexRadio in the radio menu. It lists the radios it finds on the network. If yours is missing, type its address.
3. Press Connect. There is no password, cable or virtual audio device to set up.

RigDeck follows the slice you select there and opens no slice or window of its own. Tune in either program. The sound and the band scope come over DAX and DAX IQ. RigDeck uses the channels you already chose for that slice, or free ones, which it gives back when you disconnect.

- **Hearing it twice?** Both programs play the slice. Under Receive, set **SDR sound** to Muted. RADE does this by itself while it is on.
- **Transmitting:** RigDeck sends this computer's microphone through DAX, then gives the other program its microphone back after every over. If a program also transmits through DAX, you may have to select its stream again afterwards: TX in the SmartSDR DAX panel, or **TX stream** in AetherSDR.
- **AetherSDR's TCI server** uses the same port as RigDeck's, 50001. To run both, give one of them another port, such as 50002. In RigDeck it is under Settings.
- **No sound or scope?** Allow RigDeck through this computer's firewall, for private and public networks.

Connecting, the band scope, receiving and transmitting have been tested on a real FLEX-6000 series radio. The rest has only been tested against a simulated radio. Connecting over the internet (SmartLink) is not included.

## Connect a USB radio

The computer running RigDeck must be the one the radio is plugged into.

1. Plug in the radio and switch it on. Windows may need the USB driver from the radio maker.
2. Choose the radio, its USB port and speed. If two ports appear, choose the one named Enhanced.
3. Choose the radio's sound devices for both directions. They are often called USB Audio CODEC. Do not choose your speakers.
4. Press Connect. If the port belongs to a different radio or nothing answers, the app says so.

Only one program can use the port, so close others that control the radio. They can reach it through TCI instead.

Settings on the radio:

- **Icom with a band scope (705, 7300, 7300MK2, 7610, 7760, 7850 / 7851, 9700):** set CI-V USB Port to Unlink from [REMOTE] and CI-V USB Baud Rate to 115200. Otherwise the band scope stays blank.
- **Other Icom:** match the CI-V baud rate. On the Transmit page, set "Audio from" to USB.
- **Yaesu:** match CAT RATE. Use Data to send computer audio. Typed CW is sent through the radio's message memory 1 and replaces what is stored there.
- **Kenwood:** match the USB baud rate.

## Connect the IC-7700

The radio needs firmware 2.00 or newer.

1. Open Set, then Others.
2. Turn Network Control on.
3. Under Network User1, set an ID and a password of 8 to 16 characters.
4. Note the radio's IP address, then switch the radio off and on.

Type the address, ID and password into the app. The radio uses UDP ports 50001, 50002 and 50003. To reach it from outside your home, use a VPN; do not open those ports to the internet.

## Connect an IC-705 by Wi-Fi

1. On the radio, open Menu, Set, WLAN Set. Turn WLAN on and join your network.
2. In Remote Settings, turn Network Control on, and set an ID and a password under Network User1.
3. Note the radio's IP address in WLAN Set, then switch the radio off and on.
4. In RigDeck, choose **IC-705 by Wi-Fi**, and type the address, ID and password.

Close other programs that use the radio over Wi-Fi first. To transmit, set "Audio from" to WLAN on the Transmit page. The other Icoms with a network socket work the same way: choose the name that ends in "by network", and look for Network Control under Set, Network.

## Connect any other radio

For a radio that is not in the list, with a sound interface such as a SignaLink or Digirig, choose **Other (sound interface)**.

1. Under **Transmit**, choose how the radio is keyed. **Voice keying** is for interfaces that transmit when they hear sound. **RTS** or **DTR** is for those with a keying port. It starts at receive only.
2. Choose the interface's sound devices, and its USB port if it has a keying port.
3. Connect, and tune the radio yourself to what RigDeck shows. RigDeck cannot read or change anything on the radio.

RADE, the map, captions, the CW decoder, noise reduction, recording, the log and TCI all work. Meters, radio controls and typed CW do not. On a Mac, opening a keying port can key the radio for an instant as you connect, so connect a dummy load the first time. With voice keying, choose the interface only here, never as the computer's normal speaker, or other sounds would go on the air.

## First session

Use a dummy load and low power, and stay where you can reach the radio.

1. Tune, change band and mode, and compare with the radio's display.
2. Key and unkey with the Transmit button.
3. Compare power, SWR and the other meters with the radio's own.
4. Switch AGC between Fast and Slow. On the IC-7700, Icom's manual and Hamlib give opposite codes; this app follows Icom.
5. Set the radio's own transmit time limit. It is the only protection if the computer or RigDeck itself stops while you are transmitting, because a USB radio may stay keyed.

## Saved radios

The first screen lists your radios. Click one and press Connect, or double-click it. Use Add a radio, Edit and Remove below the list. Removing a radio also deletes its saved password.

If you used an earlier version, the radios you had set up are already in the list.

**Only listening?** Check **Receive only** when you add or edit a radio. RigDeck is then set not to transmit with it: not from the Transmit button, Tune antenna, typed CW or a recording, and not for other programs. Don't rely on it as your only protection. The FreeDV list shows you as receive only. The radio's own microphone and key still work.

## AI noise reduction

On the Receive page, choose Standard or Premium, then set the strength. Premium works your computer about twice as hard and is not always better, so try both.

**In AM** the choices are Voice and Broadcast. Broadcast is made for AM stations: it keeps music as well as speech, and removes noise, static and whistles. Voice is for talk and damages music. RigDeck remembers your choice for AM separately. The middle of the Strength slider is the best start. Further right is quieter, but on very weak stations it can cost words.

**AM sound**, below the filter in AM:

- **Steady volume** evens out fading. Gentle lifts fades part way, Strong nearly all the way. It lets go in pauses, so noise is not pulled up. The chart shows the station fading in gray and what you hear in green.
- **Warmth** adds fuller bass, softens harsh highs and adds a little width. Too much bass can bring up hum.

Both change only what you hear, with or without the AI filter.

It switches between its voice and CW filters by itself, and pauses for data modes, which it would damage. You hear the cleaned sound; TCI programs and the spectrum still get the original. It adds about a twentieth of a second of delay. Broadcast adds about a tenth. Heavy static crashes are its weak point.

It runs on the processor, so any supported computer can use it and no graphics card is needed.

## Smart captioning

Follow your local rules when you record or share what you hear.

1. Press **Smart captioning** at the bottom of the main window, or the C key. The first time, RigDeck asks before downloading its speech files, about 1.2 GB in all. That happens once. If you already had captions, press **Sharper captions** in the captions bar to get the 516 MB that is new.
2. Read. Press Smart captioning again to turn it off.

Everything else is automatic. RigDeck reduces noise for the captions, starts a new line when someone stops talking or you retune, and pauses while you transmit. It works in LSB, USB, AM and FM, and with RADE. For Morse, use the CW page.

Words appear about half a second after they are spoken. A second, stronger reader then checks them about once a second, so expect words to correct themselves while the person is still talking, and once more when they stop.

- **Languages.** RigDeck understands Arabic, Chinese, Dutch, English, French, German, Greek, Italian, Japanese, Korean, Polish, Portuguese, Spanish and Vietnamese. The captions bar shows which one is being spoken, or "Unrecognized language" for others.
- **Translate** turns other languages into English as they are spoken. The bar then shows, for example, "Spanish → English", and each translated line has a small tag such as ES. Click the tag to see the original words. The first time a language is heard, RigDeck fetches 15 to 35 MB for it.
- **A+ and A−** change the letter size. **Expand** covers the spectrum with captions. **Copy** copies the text, and **Save** saves it as a file.
- **Call signs** are underlined, also when spoken as "kilo victor nine oscar". Click one to open its QRZ.com page in your browser.
- **Voices.** Each person gets a color and a label, such as Voice 1. When a voice says "my name is Bob" or "this is KV9O", its label changes to Bob, then to Bob KV9O. Click a label to correct it, or to join two labels that are the same person. If two people share a label, click it on the wrong line and press **Split voice**. The "Separate voices" slider in Settings sets how easily a voice counts as someone new. The number of people heard is shown at the top.
- **No call** in gray means no call sign has been heard from that station for ten minutes. It is only for information: RigDeck may have missed it. It goes away when a call is heard, and broadcast stations never get one.
- **Broadcast stations** show a little tower and, once the station says who it is, its name in bold. This works in AM on the broadcast bands, and for the time signals WWV and CHU. It starts over when you change frequency.
- **Swear words** are covered by a cartoon. Click it to see the word that was heard. You can turn this off in Settings. Whoever says them gets a small score beside their name, just for fun.

RigDeck tells voices apart only within one conversation, and forgets them when you tune more than 1.5 kHz away, press Clear, turn captions off or quit. After 15 minutes of silence it forgets them too. It looks at the whole conversation again after every line, so an earlier line can change color as it learns. It needs about 3 seconds of speech to know a voice, so short replies may stay unmarked. Similar voices can be mixed up, and fading can turn one person into two, so a name or the number of people is a good guess, not proof. You can turn voice colors off in Settings.

Captions and translations make mistakes, above all with weak or fading signals, names, numbers and call signs, so check a call sign before you log it. Do not rely on captions for emergencies.

**Speed and memory.** The small graph beside Translate shows how much of the processor the speech engine uses. "Processor use" in Settings lowers it: Light corrects words only when a line ends. Smart captioning uses about 3 GB of memory while on. If your computer gets slow, turn off "Read everything twice for fewer mistakes" in Settings; it then uses about 1 GB, in English only. "Use the graphics card if it is faster" makes RigDeck time your graphics card against the processor and keep the faster one. On many computers that is the processor.

Macs with an Intel processor have the first reader only: English, without translation. On a few Windows computers the second reader needs a free file from Microsoft, the Visual C++ runtime. The **Sharper captions** button then opens the download. Run it, then turn Smart captioning off and on.

To get the disk space back, choose "Delete the speech files" in Settings. Delete them before you remove RigDeck, or delete the `speech` folder inside RigDeck's settings folder.

## Decode and chat in CW

1. Choose CW. Each signal you can hear gets a label on the spectrum showing what it is sending.
2. Open the CW page. It decodes the station on your CW pitch, or the strongest one. To decode another, click its label or its line in the list.
3. Type and press Enter to send. CQ, Answer, Report and 73 fill in the box for you to check first. Stop or Escape ends sending.

**Auto** beside Speed sets your keyer to the speed of the station you are decoding, from 6 to 48 words a minute. It never changes speed while you are sending.

The other station's call sign is filled in when it sends DE and its call. You can also double-click a call in the text, or type it. Check it before you send.

Gray text is still being worked out and may change. Yellow letters are uncertain. RigDeck cannot label signals that your filter removes: widen the filter to decode more at once, or click the band scope to tune to one. Decoding also works in voice modes while the CW page is open, but not while RADE is on.

In tests with made-up signals it made almost no mistakes from 6 to 75 words a minute, even with noise, static and strong neighbors. Deep fading and very uneven hand sending cause errors. Codes such as AR and SK are not shown as such. It decodes what is sent; it does not guess or correct words.

## RADE digital voice

RADE, from the FreeDV project, sends clear speech in a narrow channel and can be understood on weak signals. Both stations need it.

1. Open the FreeDV page and click a station, best one marked Transmitting. RigDeck tunes to it and turns on the right version of RADE. It never transmits by itself.
2. To tune yourself, press **RADE V2** next to the mode buttons on the main window. FreeDV 3.0 uses only V2, and most stations now do. **V1** is there for stations that have not updated. V2 is always on upper sideband. The same button covers receiving and transmitting, and pressing it again turns RADE off. RigDeck sets the radio's mode for you, and puts it back afterward. If you tune more than 1 kHz away, RigDeck goes back to analog SSB by itself, so tune first and then press RADE, or click a station or frequency on the FreeDV page. V2 needs a station within about 90 Hz of your frequency. RigDeck corrects the rest by itself, which can take about 2 seconds, and then plays what it missed meanwhile, a little faster until it has caught up.
3. The strip above the spectrum shows whether it is locked, the signal to noise ratio, tuning error and more. Click **Signal to noise** for the details: a graph of the last five minutes, dropouts, frequency drift, and how others hear you.

The list comes from [qso.freedv.org](https://qso.freedv.org) and needs the internet. Without it, the page says so and reconnects by itself, the usual frequencies still work, and so does the rest of RigDeck.

To be shown there yourself, click your own card on the FreeDV page, turn on "List my station while RADE is on" and type your grid square. It is off to begin with. While you are listed, RigDeck also reports the RADE signals you receive, so those stations can see how well you hear them.

**Who hears you.** While RADE is on, **Heard by** at the right of the status row counts the stations hearing you, and the map opens by itself. Close it with ✕ to see the spectrum, and RigDeck remembers that; click **Heard by** to have it back. If you are not listed yet, type your call sign and grid square there and press **Put me on the map**, and add a message if you like. **Take me off the map** is in the same place. Blue marks the stations on your frequency, and a line goes to those among them that you have heard in the last few minutes. The map frames by itself those in contact with you, with the whole path between you, or else those on your frequency. Drag it to look around, use the mouse wheel to go closer where you point, and press **Auto** to hand it back. Lines follow the great circle, the shortest way around the earth, and an arrow at the edge points to a contact out of view. Point at a station for its distance, frequency and mode. Green is who hears you, gold is whom you hear, and a half-and-half dot is both. While you transmit, a red line runs to every station reporting that it hears you, with your signal moving along it, and fades when you stop. Then a faint coral outline shows your reach: how far away you were heard, in each direction. It is drawn from the stations that reported you, so an area outside it may only mean that nobody was listening there. A station stops counting over two minutes once it leaves your frequency or goes off the air, and the outline draws back. A thin gold outline shows the same for the stations you heard. Where gold goes past coral, you hear people who don't hear you. Both start again when you change frequency. A red tower with your call sign marks you while you are on the map for others. Other lines fade after a minute without hearing the station and are gone after three. Stations that heard you, and stations you heard, drop off after ten minutes, and both lists start again when you change frequency. Most stations report a signal without saying whose it is, so RigDeck matches each report to the one station transmitting on that frequency. If two are transmitting there, it does not guess. Only stations that report to FreeDV Reporter can appear, so others may hear you too. The map is built into RigDeck and uses no map service.

To transmit, turn on Microphone and press Transmit. Two levels are under **Transmit levels** on the FreeDV page. **Microphone** is your voice, adjusted by itself unless you choose By hand. **FreeDV level** is how strongly the signal drives the radio: lower it until the ALC meter barely moves, or on a FlexRadio, until the Level meter stays below 0 dB. If **CLIP** next to ON AIR turns red, the sound is too loud: point at it to see what to turn down. Your call sign from Settings goes out inside the RADE signal: all through each transmission in V2, and at the end of it in V1, where it can have 8 characters and no slash. Say it too, as your rules require. Call signs read from stations you receive appear under the status row.

**The IC-7700, FT-710 and FLEX-6000 series have been tested on real radios, receiving and transmitting, and the IC-705 on receive.** Other radios, and some newer features, have only been tested with simulated ones. Start with a dummy load and low power.

## Log a contact

RigDeck sends the contacts you log to your existing logbook. Press **Log** at the top of the window, or Ctrl+L (Cmd+L on a Mac). The call sign, grid square, time, frequency, mode and signal reports are filled in as far as RigDeck knows them. Check them and press **Log contact**.

The first time you open the log, RigDeck asks which logging program you use, shows what to turn on in it, and can check the connection without sending a contact. To see that again, press **Logging program** in the log.

The contact goes to your logging program by UDP, in one of two ways. Choose the one your program can receive, and turn it on there too:

- **QSO forwarding:** the contact as plain ADIF text, usually on port 2333. Many logbooks can receive this. Some call it an ADIF or UDP broadcast.
- **WSJT-X messages:** the way WSJT-X sends its contacts, usually on port 2237.

Use only one, or contacts may be logged twice. To change it, open Settings, **Logging program**. If your logging program runs on another computer, choose **Another computer** and type its address, or choose **My whole network** to reach every computer at once by multicast. For multicast, turn it on in the logging program too, with the same address (224.0.0.1 unless you change it) and port. Everyone on your network can then receive the contacts. If one does not arrive, press **Send again**. RADE is logged as DIGITALVOICE with the submode FREEDV, as FreeDV does.

RigDeck also keeps its own copy. If the logging program was closed, the contact waits in the list and **Send** delivers it later. These messages are never answered, so "Sent" means that something was listening, not that it saved the contact. **Save as a log file** makes an ADIF file that most logging programs can import. A check mark beside a station means you have logged it with RigDeck before.

This has been tested with a stand-in for a logging program, not yet with a real one or between two computers.

### PSK Reporter

On the FreeDV page, tick **Report stations I hear to PSK Reporter**. The light turns green, and the call signs appear as they are waiting and then sent. Only call signs that RADE reads from a signal your own radio receives are reported, never those from the internet list or the captions. PSK Reporter takes one message every five minutes, and a station is reported again only after an hour or on another band. It never answers, so "Sent" means that the message left your computer. This has not been tried with the real site yet.

## Record and play back

Follow your local rules when you record or share what you hear.

On the Record page, "Record the radio" keeps what you hear, and your own side when you transmit through RigDeck. "Record my voice" makes a message to send later. For quick use, **Record**, **Listen** and **Play on air** are also beside the frequency. Listen plays the last recording to you alone, and Play on air transmits it. The meter shows the level, and the top bar shows REC while recording.

"Play on air" keys the transmitter, sends the recording and returns to receive by itself. Escape or Stop sending ends it early. Recordings are ordinary WAV files, up to 30 minutes each, and stay on your computer. Follow your country's rules on recording and retransmitting other stations.

## TCI

In the other program, use address `127.0.0.1` and port `50001`. To let it transmit, tick "TCI can transmit". That box is cleared each time the app starts.

If a program freezes while it is transmitting, RigDeck puts the radio back to receive after about 5 seconds.

TCI has no password, so the server accepts only this computer unless you change that in Settings.

### Programs on another computer

1. Click `TCI port 50001` in the top bar, tick "Accept other computers on the network" and save. Anyone on your network can then control the radio, so use this only on a network you trust.
2. The top bar now shows the address instead of only the port, such as `192.168.1.20:50001`. Click it to copy it. Settings lists every address if the computer has more than one.
3. Enter that address in the other program. If Windows or the Mac firewall asks, allow RigDeck on private networks.

The address can change when the router restarts. To keep it, reserve an address for this computer in the router's settings. Do not open the port to the internet.

TCI here covers frequency, mode, filter, split, transmit, drive, CW text, meters and audio. It does not provide IQ, so programs that draw a panadapter from IQ will show nothing.

### WSJT-X 3.0 or newer

Settings, Radio: Rig `TCI Client RX1`, TCI Server `127.0.0.1:50001`, TCI Audio on, PTT Method CAT, Mode Data/Pkt, Split Operation None. In RigDeck, on an Icom, set "Audio from", Data mode to USB, or to Net on the IC-7700. Then restart WSJT-X.

### Your logger, or any other program with TCI

Look for TCI in its radio or CAT settings. It may be listed under SunSDR or Expert Electronics, who created TCI. Use address `127.0.0.1` and port `50001`, or `ws://localhost:50001` if it asks for one address. If the program is set to port `40001`, which older TCI software uses, change it to `50001`, or change RigDeck's port in Settings. Connect RigDeck to the radio first. Tell us on [Discord](https://discord.gg/pwpyKvhW4e) which programs work for you.

### Programs that don't use TCI: the CAT port

Many rig control and logging programs can connect to a radio over the network. RigDeck can emulate a Kenwood TS-2000 for them, whatever radio you really have, with no virtual COM ports to install.

1. In RigDeck, open Settings, **CAT port**, and check **Let other programs control the radio**.
2. Connect RigDeck to your radio.
3. In the other program, choose a **Kenwood TS-2000** on a network or TCP connection, at `127.0.0.1` port `2001`. Some programs want that as one address: `tcp://127.0.0.1:2001`.

The program can then read and set the frequency, mode, VFO, split, RIT and power, and read the signal meter. Other TS-2000 settings are not passed on. FlexRadio's split can be read but not changed. It carries no sound, so digital modes still need TCI or a sound connection.

To let programs transmit this way, check **CAT can transmit** at the bottom of the window. It is cleared each time RigDeck starts, and **Receive only** always overrides it. The radio uses its own microphone or line input. Only programs on the same computer can use the CAT port. CAT port verified working with a real program.

## What differs between radios

- **Temperature** appears only on the FTDX101D and FTDX101MP, in °F. Its scale comes from Hamlib and is not confirmed. The IC-7700 does not report one; Settings has a check for unlisted readings.
- **Band scope** appears on the Icom radios listed above. Others show a spectrum of the receive audio.
- **TS-590 and FT-991** only report the mode of the VFO in use.
- **IC-7200** has no command for typed CW.

## Build from source

Needs Node.js. Simulated radios are built in: choose a radio, then "Try it without a radio".

```
npm install
npm start
npm test
npm run dist:win
npm run dist:mac
```

`src/dsp/engine.wasm` holds the RADE and noise reduction code. `engine/build.sh` rebuilds it from source. FreeDV's call sign code is in `engine/text`. `engine/map.py` makes the map outline. The Broadcast filter is `src/dsp/am.wasm`, rebuilt by `engine/build-am.sh`, and what it learned is in `src/dsp/am.bin`. The scripts that trained it are in `engine/am-training`.

## Where it came from

RigDeck began as a modern way for KV9O to control an Icom IC-7700 remotely, and grew from there into FreeDV, TCI and live captions, for radios from four makers. It is under the GNU GPL version 3: anyone can use it, see how it works, change it and share it.

## Licence and credits

RigDeck is licensed under the GNU GPL, version 3 only. The source code is in `RigDeck-0.10.30-source.zip`; anyone who shares the installers must offer it with them. Credits are in `NOTICE.txt`.

The FlexRadio connection follows [FlexRadio's published protocol](https://github.com/flexradio/smartsdr-api-docs/wiki), checked against Hamlib. Commands and meter scales for the others come from [Hamlib](https://github.com/Hamlib/Hamlib) and [wfview](https://gitlab.com/eliggett/wfview), and Icom's IC-7700 manual. The network login follows wfview. USB ports use [serialport](https://serialport.io). The map outline is from [Natural Earth](https://www.naturalearthdata.com). RADE and the call signs inside it come from [FreeDV](https://freedv.org), its speech coder from [Opus](https://opus-codec.org), the noise reduction from WDSP by Warren Pratt, NR0V, the CW decoder from [DeepCW](https://github.com/e04/deepcw-engine) by e04, and captions from [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) with the [Nemotron speech model](https://huggingface.co/nvidia/nemotron-speech-streaming-en-0.6b) by NVIDIA and Cohere Transcribe by Cohere, run by [ONNX Runtime](https://onnxruntime.ai). Translation comes from [Firefox Translations](https://github.com/mozilla/translations) by Mozilla. Not affiliated with Icom, Yaesu, Kenwood, FlexRadio or Expert Electronics. Other product names belong to their owners, and naming them doesn't mean they endorse RigDeck.
