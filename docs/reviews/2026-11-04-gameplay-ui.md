# Gameplay UI review (2026-11-04)

Mockup: `docs/reviews/gameplay-ui-mockup.html` (open through the local server, e.g. `localhost:4607/docs/reviews/gameplay-ui-mockup.html`).

## Bottom line

The desk reads as a web dashboard: dark panels with small uppercase labels. It doesn't read as a lab bench you could reach into. Most of the problems come from one cause. The layout is a stack of boxes that flex to fit the window, so the part that matters most, the table, gets whatever height is left over. On a 1280x720 laptop that's 66px.

The fix that keeps the game's identity: make the desk one fixed scene that scales as a whole. Put each instrument directly next to the thing it acts on, and bring back the physical materials (the wood desk, taped labels, objects with weight).

## Measured (local, Trick or Toxin)

| Window | Table height | Microscope window bottom vs. wall bottom | Trays height |
|---|---|---|---|
| 1280x720 | **66px** | hangs **62px** onto the table | ~200px |
| 1440x900 | 176px | hangs 16px onto the table | ~200px |
| 1920x1080 | 300px | 2px | ~200px |

Why the microscope overlaps the table: the microscope window is sized from the whole play column (300px picture plus a 22px frame, so 322px). The wall band it sits on is `clamp(260px, 34vh, 320px)`. The window is taller than the wall whenever the screen is shorter than about 950px, so it hangs onto the table and covers the stage you drop slides on.

Where the wood went: the Oct 10 "stain-room" restyle (`d28fab4`) switched it off on purpose. `textures.js` skips `desk.webp` and the CSS draws a gray slate bench instead. The photo is still in `assets/textures/` and one line turns it back on.

## Critique by part

### Microscope (stage plus view)
- **Mapping.** The drop target (stage, 116px, bottom-left of the table) and the result (a large picture, top-left on the wall) are separate objects in different places. Nothing ties them together, and on short screens the picture covers the stage. Good physical UIs put the control right beside what it changes (Norman's "natural mapping").
- **Form.** The view is a plain rectangle with a "SLIDE A" chip. A real microscope shows a round field with dark edges. The round field alone says "microscope" without needing a label.
- **Fix.** Hang a round eyepiece view directly above the stage and keep the two in the same column at every size. Give the microscope a visible body (stage plus arm) on the table.

### Light box and X-ray rail
- **Hierarchy.** The light box is a big, empty white rectangle. It's the brightest thing on screen even when it's doing nothing, so it pulls the eye away from the clues.
- **Rail.** Films hang off a thin line at the right edge and can be cut off at the right side of the screen. The rail and the box read as two separate things even though they're one workflow (take a film down, put it on the box).
- **Fix.** Make them one wall unit: the rail runs across the wall, the box sits at its left end, and films hang from visible clips. Dim the box when it's empty so it only lights up once a film is on it.

### Slide staging
- **Today.** Slides sit on the table among the photos and notes, so a 312x95 glass strip competes with square photos. A new slide "bumps" the old one somewhere near the microscope, so slides drift around.
- **Fix.** Give slides a slide box (a real lab object) beside the microscope. It's their home and the place they go back to when bumped. The table stays for clues you're comparing.

### Table and trays
- **Proportions.** The trays take up about 200px all game long, even though they only matter at the end of each group, while the table shrinks. That's backwards from the task: you spend most of the game on the table.
- **Fix.** One row of four slots per tray, so the trays are shorter. Fixed proportions: wall about 30%, table about 40%, trays about 22%.

### Skeuomorphic feel (the original idea)
- Real materials do most of the work: the wood desk, paper tape labels in handwriting (the game already has a handwriting font for notes), wooden trays, metal clips.
- Keep: the stain palette for the four groups, the real clue textures (notes, photos, Rx, film, glass slides with their faint stain), the header, and the machines themselves.
- Drop: small uppercase dashboard labels ("X-RAY RAIL", "TRAY A") and hard-edged panel borders around every zone.

## How similar games do it

- **Papers, Please:** a fixed scene that scales as a whole. There's a top strip for the world, and the large lower desk is where all the inspection happens. Documents are dragged between zones, and each zone has one clear job.
- **Strange Horticulture:** a top-down desk with shelves above. Tools such as the book and the magnifier sit on the desk next to the work, and the look comes from real materials, not interface chrome.
- **Unpacking:** clear "homes" for objects, which is the idea behind the slide box and films hanging on the rail.
- **Desktop board-game apps** generally lock the board's aspect ratio and letterbox it, rather than reflowing the board. A board that reflows ends up with squashed areas, which is the 66px table problem.

## Suggested order (each is its own publish)

1. **Quick fixes.** Cap the microscope window to the wall's height so it never overlaps the table. Turn the wood back on. Both are small changes.
2. **Fixed scene.** Lay out the desk as one 16:9 scene that scales as a whole (the pieces already have a responsive scale), with the proportions above.
3. **Instruments.** A round eyepiece above the stage, a microscope body, the rail and light box as one unit with an empty-box dim, and the slide box.
4. **Materials.** Tape labels, wooden trays, one-row trays.

Phones: keep the current stacked layout under 760px wide. The fixed scene is for laptops and desktops, which is where people actually play.
