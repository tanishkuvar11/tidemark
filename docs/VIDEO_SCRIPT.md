# Demo video

The finished film is `video/tidemark-demo.mp4` (3 min 54 s, 1080p). It is generated from code, so any scene can be redone:

| File | What it does |
|---|---|
| `video/src/lines.json` | The narration, line by line, with its captions |
| `video/src/voice.py` | Speaks the lines (Kokoro, an open-source voice that runs offline) |
| `video/src/scenes.js`, `film.html`, `engine.js` | Every scene, graphic, camera move and callout, as a function of time |
| `video/src/render.mjs` | Draws each frame in headless Chromium and encodes the video |
| `video/src/audio.py` | The original music, sound effects and final mix |
| `video/src/finish.py` | The captions file |

App scenes are real captures of Tidemark running in Jira and the Jira Service Management portal on the development site. The
cursor, zooms and callouts are drawn on top. Screen captures and generated media are not in git.

Sections: introduction, the problem, compare the contracts, see every single day, answer the customer, act before it costs,
connected to the Teamwork Graph, built on Forge, close.
