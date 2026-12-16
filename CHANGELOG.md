# Changelog

What changed in each version of RigDeck, newest first. RigDeck is a beta: see the README for what has and has not been tested on real radios.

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
