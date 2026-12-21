# The GitHub page before going public

Short design. Raynold picked the direction on 2026-12-21.

## Why

SimpliJutsu goes public as an open-source project in its own right. Most people will find it on GitHub, mainly ComfyUI users skimming many custom nodes. The page has to show what it does within a few seconds and look like a serious, well kept project. Today the README is text only, the repo description still carries the plugin's earlier name and "A SimpliGen plugin", there are no topics and no social preview.

## Goals

- A visitor sees all three modes working before scrolling, with People as the headline.
- Install is two lines, right under the demos.
- The repo looks maintained: badges, topics, description, social preview card, contributing and security notes.

## Non-goals and anti-goals

- No website or docs site; the README is the page.
- No designed banner that has to be remade when anything changes.
- No real person's likeness anywhere: every person shown is AI-made, on both sides of a swap.
- Nothing that oversells: no claim the code or the studio does not back.

## Approaches considered

- **A, Showcase** (picked, with one change): centred logo, one line, badges, then the demos, then install. Answers "what does it do" in seconds, in the order a ComfyUI user decides.
- **B, Product page:** a designed banner and one large demo. Looks like marketing and the banner needs upkeep.
- **C, Tool first:** a studio screenshot and install first, swaps lower down. Honest but does not make anyone stop.

The change from B: People gets one wide loop on top; Things and Motion sit side by side below it.

## The page, top to bottom

1. Logo on a violet to cyan tile (the logo is white on transparent and would vanish on GitHub's light theme), the name, the line "Swap people, things and motion in your videos. Open source, and it runs on your own GPU inside ComfyUI.", and badges: licence Apache 2.0, ComfyUI v0.42+, 100% local, latest release.
2. A wide People loop (source clip beside the result), then Things and Motion loops side by side, each with a one-line caption. The People caption says both people are AI-made.
3. A line of links to the sections below.
4. Install: the two-line git clone, then restart and the page address.
5. What you need: one table, per mode, with model, VRAM, RAM, download size and node packs (values from the current README).
6. How it works: a studio screenshot beside three steps (drop a clip, pick a mode, run) and the "nothing is uploaded" line.
7. Inside SimpliGen: the full `https://` repository link.
8. The consent note as a highlighted quote box.
9. FAQ as collapsible entries.
10. Contributing and licence.

The current README's detail (working folders, uploads, background removal, security notes, build and test) moves below the FAQ or into `docs/`, so nothing written today is lost.

## Media (my calls)

- Every person, thing and picture in a demo is AI-made with SimpliGen. The swaps themselves run through SimpliJutsu, so the demos show the real product. They run in SimpliGen's copy of the plugin, whose engine already has every node pack, so the standalone ComfyUI at C:\ComfyUI is not changed.
- The loops are short GIFs kept in the repo (`docs/media/`), each under a few MB, so they play on GitHub without an upload through the web page. Each loop is a few seconds, cut to the best part.
- The studio screenshot is the real page on a real clip.
- The social preview is a 1280x640 image: the logo tile, the name and one frame from the People demo. GitHub only takes it through the repository settings page.

## Repo metadata (my calls)

- Description: "Swap people, things and motion in your videos. Open source, runs locally inside ComfyUI."
- Topics: comfyui, comfyui-custom-nodes, video-to-video, video-editing, ai-video, generative-ai, open-source. No "face-swap": it undersells the three modes and reads as a deepfake tool.
- Website: left empty until there is a page for it.
- New files: `CONTRIBUTING.md`, `SECURITY.md` (report privately through GitHub's private vulnerability reporting), issue templates for bugs and ideas.

## Constraints

- No em dashes, en dashes or "--" asides anywhere.
- The swaps need GPU time on Raynold's PC; runs over two minutes wait for his go, and he starts People swaps himself.
- The page lands on `port` with the rest and reaches `main` in the same pull request.

## Left to the builder

Exact FAQ answers (from what the code does), GIF sizes and frame rates, badge source (shields.io), the order of the detail sections below the FAQ.
