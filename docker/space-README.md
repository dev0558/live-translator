---
title: Live Translator
sdk: docker
app_port: 7860
short_description: Live translated captions for talks, on local models
license: other
pinned: false
---

# Live Translator

Live translated captions for talks. Point a phone at the speaker and read along in your own
language.

**Open the app at this Space's own address (`https://<owner>-<space>.hf.space`), not inside this
page:** the app does not allow itself to be framed, and the microphone needs the direct address.

Everything runs inside this Space: whisper.cpp recognizes the speech, Opus-MT and NLLB-200
translate it, and no audio or text goes to any other service. On the free CPU it is slower than on
a GPU, so captions trail the speaker by several seconds or more. The Space sleeps when nobody has
used it for a while and takes a minute or two to wake up.

Source, setup and licences: https://github.com/dev0558/live-translator (see `PROJECT_README.md`).
The NLLB-200 weights are licensed for non-commercial use only.
