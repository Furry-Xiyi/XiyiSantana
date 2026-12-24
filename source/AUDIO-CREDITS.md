# Sound credits

- Lock and door sounds: [Car Door by Ultra-Edward](https://freesound.org/people/Ultra-Edward/sounds/819669/), CC0. Separate edited effects from the same real recording.
- Ignition and motor: [Chevrolet Lacetti 1.4 interior recording by AlexanderChe](https://freesound.org/people/AlexanderChe/sounds/362942/), CC0. Ignition and repeating motor are consecutive sections of the same source; the single repeating motor clip changes pitch under load. This recording is not a Volkswagen Santana recording.

Trimmed, level-adjusted and encoded in mono Vorbis. No third-party vehicle code or models are bundled.

- Mechanical hazard relay pickup/release: synthesized for this add-on; no external recording.

- Cabin fuel-pump prime: [Starting car from inside by evsecrets](https://freesound.org/people/evsecrets/sounds/170744/), CC0 1.0. Edited from the public preview at 3.31–5.22 s (Daewoo Matiz, not a Santana). Isolated the recorded motor whine, removed much of the low-frequency handling noise, and retained its natural cutoff. It plays only for occupants.
- Engine shutdown: [CAR_Start_Idle_Off.WAV by LOVEBURD](https://freesound.org/people/LOVEBURD/sounds/343389/), CC0 1.0. Edited from the public preview at 57.23–58.80 s and blended with the add-on's existing Lacetti idle. This is a sound composite, not an original Santana recording.
- Rebuild these three clips with FFmpeg (including libvorbis) and `node source/build-start-stop-audio.mjs`. The checked-in edited source excerpts and original startup split are sufficient; no downloads needed when rebuilding.

- Engine start: [CAR-IGNITION, Volkswagen Golf GLE 1.8 1992 Automatic, turning engine on-0001.wav](https://freesound.org/people/JoniHeinonen/sounds/236905/) by JoniHeinonen, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Cropped to 2.16–3.46 s from the public preview, converted to mono, filtered, faded at the edges, and level-matched. A period Volkswagen 1.8 L recording, not a verified Santana 2000 recording.
- Ordinary braking: [car_decel_to_stop.wav](https://freesound.org/people/AndrewAlexander/sounds/369052/) by AndrewAlexander, [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). One continuous excerpt (0.35–3.55 s), mono, high-pass filtered, edge-faded, and level-adjusted.
- Hard braking: [Braking Car.wav](https://freesound.org/people/BlackNeon1234/sounds/348318/) by BlackNeon1234, [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). One continuous excerpt (0.48–2.68 s), same processing. No layered sounds or repeated slices.

Rebuild the three clips with FFmpeg (libvorbis) using `node source/build-recorded-start-brake.mjs`. Run this after the older `build-start-stop-audio.mjs` if rebuilding both sets.


## Active startup and selector recording (.112)
- Engine start: [021024 car start front.wav](https://freesound.org/people/shimsewn/sounds/38682/) by shimsewn, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). 1990 Volkswagen Fox; not a verified Santana recording. One continuous 1.60-second excerpt from the public preview, mono, EQ, level matching and short edge fades. Cabin version low-passed from the same take.
- Gear selector: [Volkswagen Golf GLE 1.8 Automatic gearstick](https://freesound.org/people/JoniHeinonen/sounds/236901/) by JoniHeinonen, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Contiguous 1.34–1.77-second excerpt, mono, high-pass, level and edge fades.
- Fuel-pump prime: [Starting car from inside](https://freesound.org/people/evsecrets/sounds/170744/) by evsecrets, CC0, shortened to 0.90 s with tempo correction. The 0.90+1.60 second cues total the same 2.50 s as vehicle startup lockout.

- Handbrake pull: [Volkswagen Golf GLE 1992 handbrake](https://freesound.org/people/JoniHeinonen/sounds/236900/) by JoniHeinonen, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). One contiguous 0.74–1.09 s excerpt, mono, high-pass, level and edge fades.
