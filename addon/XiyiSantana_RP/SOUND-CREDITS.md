# Vehicle sound credits

- Engine start: [CAR-IGNITION, Volkswagen Golf GLE 1.8 1992 Automatic, turning engine on-0001.wav](https://freesound.org/people/JoniHeinonen/sounds/236905/) by JoniHeinonen, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Cropped to 2.16–3.46 s from the public preview, converted to mono, filtered, faded at the edges, and level-matched. A period Volkswagen 1.8 L recording, not a verified Santana 2000 recording.
- Ordinary braking: [car_decel_to_stop.wav](https://freesound.org/people/AndrewAlexander/sounds/369052/) by AndrewAlexander, [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). One continuous excerpt (0.35–3.55 s), mono, high-pass filtered, edge-faded, and level-adjusted.
- Hard braking: [Braking Car.wav](https://freesound.org/people/BlackNeon1234/sounds/348318/) by BlackNeon1234, [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). One continuous excerpt (0.48–2.68 s), same processing. No layered sounds or repeated slices.

Rebuild the three clips with FFmpeg (libvorbis) using `node source/build-recorded-start-brake.mjs`. Run this after the older `build-start-stop-audio.mjs` if rebuilding both sets.

