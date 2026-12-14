# RigDeck

**Remote control and TCI server for Icom, Yaesu and Kenwood radios. A KV9O project.**

## Download the beta

| Your computer | Click to download |
| --- | --- |
| **Windows** 10 or newer | [RigDeck-Setup-0.4.0.exe](https://github.com/KV9O/rigdeck/releases/download/v0.4.0/RigDeck-Setup-0.4.0.exe) |
| **Mac with Apple silicon** (M1 or newer) | [RigDeck-0.4.0-arm64.dmg](https://github.com/KV9O/rigdeck/releases/download/v0.4.0/RigDeck-0.4.0-arm64.dmg) |
| **Mac with Intel** | [RigDeck-0.4.0-x64.dmg](https://github.com/KV9O/rigdeck/releases/download/v0.4.0/RigDeck-0.4.0-x64.dmg) |
| Source code | [RigDeck-0.4.0-source.zip](https://github.com/KV9O/rigdeck/releases/download/v0.4.0/RigDeck-0.4.0-source.zip) |

Older versions are under [Releases](https://github.com/KV9O/rigdeck/releases). See [Install](#install) for the warning your computer shows the first time.

## What it does

Gives your radio a TCI server, so logging and digital-mode programs can control it and share its audio through one connection. It also works as a control panel, with meters, controls and scales that match the radio you choose.

It also has:

- **Saved radios.** Keep several, each with its own name, connection and password, and pick one when RigDeck opens. One is connected at a time.
- **AI noise reduction** for voice and CW.
- **RADE digital voice,** receive and transmit, with live signal readings.
- **A recorder** for the radio or your own voice, with a level meter, and playback on the air.
- **An ON AIR light** at the top of the window.

## Radios

| Connection | Radios | Tested on a real radio |
| --- | --- | --- |
| Network | Icom IC-7700 | Receive only |
| USB, Icom | IC-705, IC-7100, IC-7200, IC-7300, IC-7300MK2, IC-7600, IC-7610, IC-7760, IC-7850 / 7851, IC-9100, IC-9700 | Not yet |
| USB, Yaesu | FT-991 / 991A, FT-710, FTDX10, FTDX101D, FTDX101MP | Not yet |
| USB, Kenwood | TS-590S, TS-590SG, TS-890S, TS-990S | Not yet |

The radio menu marks these too. RigDeck asks you to accept a short warning the first time you connect to an untested radio.

**Only the IC-7700 has been used with a real radio, and even there transmitting has not been confirmed.** Every USB radio has been tested only against a simulator built from the same published command lists, so a mistake in those lists would not have shown up. Do the first-session checks before relying on it.

## No warranty, no liability

RigDeck is provided "as is", without warranty of any kind, and you use it at your own risk. To the extent permitted by law, the authors are not liable for any damage or loss from using it, including damage to equipment and unintended transmissions. The licensed operator is responsible for the station at all times. The full wording is in `NOTICE.txt` and `LICENSE`.

## What you need

- Windows 10 or newer, 64-bit, or macOS 13 or newer.
- For a USB radio, the radio maker's USB driver if Windows does not find one.
- An amateur radio license to transmit.

## Install

| Computer | File |
| --- | --- |
| Windows, 64-bit | `RigDeck-Setup-0.4.0.exe` |
| Mac, Apple silicon | `RigDeck-0.4.0-arm64.dmg` |
| Mac, Intel | `RigDeck-0.4.0-x64.dmg` |

The installers are not signed with a paid developer certificate, so both systems warn the first time.

- **Windows:** choose More info, then Run anyway.
- **Mac:** drag the app to Applications and open it. When macOS refuses, go to System Settings, Privacy & Security, and choose Open Anyway. Allow the local network for the IC-7700, and the microphone for a USB radio: macOS treats the radio's sound as a microphone.

RigDeck was called TCI Console, and IC-7700 Remote before that. It installs beside them and copies the newest settings it finds, except the radio password, which you type once more. Do not run two at once, because they use the same TCI port; you can delete the older ones.

Type your call sign in Settings to show it at the top of the window. It is only a label and is never sent anywhere.

## Send feedback

Most of these radios have not been tested with RigDeck, so reports are valuable, including ones that say everything works.

1. Connect to the radio and try tuning, changing mode, listening, transmitting into a dummy load, and the meters. Note what the radio itself shows.
2. Choose **Send feedback** at the top of the window, without disconnecting. If the radio will not connect, do it right after the failed attempt.
3. Fill in the checklist, say what happened if something went wrong, then save the file.
4. Read the file, then send it to whoever gave you RigDeck.

The report lists every command, how the radio answered, the raw meter readings and the recent conversation with the radio. It leaves out your password, call sign, network addresses, port name and typed CW. RigDeck never sends it anywhere. What you type in the box is saved as you wrote it.

## Remove

Disconnect from the radio and quit RigDeck first. Removing the app leaves your settings behind, in case you install it again.

- **Windows:** open Settings, Apps, Installed apps, and uninstall RigDeck. To delete the settings too, delete the folder `%APPDATA%\RigDeck`.
- **Mac:** drag RigDeck from Applications to the Trash. To delete the settings too, delete the folder `~/Library/Application Support/RigDeck`, and the item `RigDeck Safe Storage` in Keychain Access.

The older versions kept theirs in `TCI Console` and `IC-7700 Remote` in the same places.

RigDeck may have changed settings in the radio, such as where transmit audio comes from. Set "Audio from" back to Mic before you remove it, or change it on the radio.

## Privacy

RigDeck has no accounts, tracking, advertising or update checks. It connects only to the radio you choose and to TCI programs that connect to it. Your settings stay on your computer. Network passwords are stored encrypted by Windows or the Mac keychain, and only if you choose to remember them.

Icom's network connection only scrambles the password and does not encrypt the audio, so anyone on the same network could read them. Use it on a network you trust.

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

## AI noise reduction

On the Receive page, choose Standard or Premium, then set the strength. Premium works your computer about twice as hard and is not always better, so try both.

It switches between its voice and CW filters by itself, and pauses for data modes, which it would damage. You hear the cleaned sound; TCI programs and the spectrum still get the original. It adds about a twentieth of a second of delay. Heavy static crashes are its weak point.

It runs on the processor, so any supported computer can use it and no graphics card is needed.

## RADE digital voice

RADE, from the FreeDV project, sends clear speech in a narrow channel and can be understood on weak signals. Both stations need it.

1. Tune to a RADE signal. Activity is listed at [qso.freedv.org](https://qso.freedv.org).
2. On the Receive page, set RADE to V2. If you hear nothing, try V1, which some stations still use. RigDeck sets the radio's mode for you, and puts it back when you turn RADE off.
3. The strip above the spectrum shows whether it is locked, the signal to noise ratio, tuning error and more.

To transmit, turn on Microphone and press Transmit. Set the power so the ALC meter barely moves. RigDeck does not yet send or show call signs inside the RADE signal, so say yours.

**RADE transmit has been tested only with the simulator, not on the air.** Start with a dummy load and low power.

## Record and play back

On the Record page, "Record the radio" keeps what you hear, and your own side when you transmit through RigDeck. "Record my voice" makes a message to send later. The meter shows the level, and the top bar shows REC while recording.

"Play on air" keys the transmitter, sends the recording and returns to receive by itself. Escape or Stop sending ends it early. Recordings are ordinary WAV files, up to 30 minutes each, and stay on your computer. Follow your country's rules on recording and retransmitting other stations.

## TCI

In the other program, use address `127.0.0.1` and port `50001`. To let it transmit, tick "Let TCI programs transmit". That box is cleared each time the app starts.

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

### MacLoggerDX

Radio prefs: Port Type `SunSDR ANAN Thetis TCI`, Port `ws://localhost:50001`.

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

`src/dsp/engine.wasm` holds the RADE and noise reduction code. `engine/build.sh` rebuilds it from source.

## Licence and credits

RigDeck is licensed under the GNU GPL, version 3 only. The source code is in `RigDeck-0.4.0-source.zip`; anyone who shares the installers must offer it with them. Credits are in `NOTICE.txt`.

Commands and meter scales come from [Hamlib](https://github.com/Hamlib/Hamlib) and [wfview](https://gitlab.com/eliggett/wfview), and Icom's IC-7700 manual. The network login follows wfview. USB ports use [serialport](https://serialport.io). RADE comes from [FreeDV](https://freedv.org), its speech coder from [Opus](https://opus-codec.org), and the noise reduction from WDSP by Warren Pratt, NR0V. Not affiliated with Icom, Yaesu, Kenwood or Expert Electronics.
