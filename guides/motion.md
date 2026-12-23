---
family: simplijutsu-motion
name: Motion transfer for a video
version: 5
updated: 2026-12-23
---

# Motion transfer prompting guide

How to bring a picture to life with the moves of a clip: the character, the place and the style of your picture stay, and it moves exactly like the person in your clip.

## In short

- Your picture is the first look of the result: its character, its place and its style all stay.
- The clip only gives the movement and its timing. Nothing else of the clip shows up in the result.
- Say where the character is and what it looks like: `walks down a busy city street`, `dances on a beach at sunset`.
- When your picture already shows a place, a few words about it are enough. On a plain backdrop, your words set the place.
- One clear person in the clip and one character in the picture work best.

## How this card works

The Motion Transfer card runs MiniMax H3 with a motion transfer LoRA. Your clip goes in as a guide from its first frame, and the card reads only its motion from it: every step, every turn and when it happens. Your picture gives everything you see. The card writes the instruction itself: the character from your picture moves exactly as the person in the clip moves, and the face, hair, clothing, place and look of your picture stay. Your words describe the scene.

## Good descriptions

- `a knight walks down a sunny medieval street`
- `walks down a busy city street`
- `dances on a wooden stage under warm spotlights`
- `runs along a beach at sunset, waves in the background`

You do not need to describe the movement. It comes from the clip.

## The picture

Use a picture with one character, seen well, ideally in a pose close to the first frame of your clip. When the picture shows a place, that place stays; when it has a plain backdrop, say where they are. Paintings, drawings and 3D renders keep their style.

## The clip

One clear person, in one continuous shot, works best. The clearer their movement, the better it carries over: dances, walks and gestures read well. Several people in the clip, or a person who is small in the frame, give a weaker result.

## What changes and what stays

The character, the place and the look come from your picture. The movement and its timing come from your clip. The result plays your clip's own sound, so a dance stays in time with its music.

## Speed

On a 32 GB card at 544p, 5 seconds take about 3 to 4 minutes. Longer clips run in parts of 5 seconds, one after another.

## Credits and licence

The motion comes from the Motion Transfer LoRA for MiniMax H3 by Alissonerdx, under the BFS Motion Transfer Community License 1.0. It allows personal and commercial use of the videos you make. It does not allow running the LoRA as a hosted service, which is why this card runs only on your own PC.

Keep people adult, and use pictures of real people only with their consent.
