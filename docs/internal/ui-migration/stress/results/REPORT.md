# Stress eval: before / after

CPU throttled 4× (before) / 4× (after); median of 3 / 3 reps.
Before: 2026-12-06T14:30:03.400Z. After: 2026-12-06T15:19:24.361Z.

## What changed (frontend, PR branch perf/frontend-smooth)

Both passes were measured on branch UI-redesign at 85a09dc8 (before: that commit; after: these changes on top of it), before the rebase onto main.

1. Runs table windows its rows past 30 (overscan 16). A 200-run page was ~57k DOM nodes; every sort, poll and hover hit-test laid them all out.
2. `useRunView`: `?item` / `?trace` are no longer part of the view key, so opening an item does not rebuild the view, ctx and defs.
3. `DeferredRunData` (RunContext.tsx): the report sections read a deferred, identity-stable copy of the run data. An item's details merged into the payload (`lib/detailsMerge.ts`) change no score, so the charts keep what they computed. `ReportSections` is memoized.
4. DataTable spacer rows stay mounted and are `visibility: hidden` (the huge-run scroll CLS of 2.6 was the spacer collapsing). The Items table overscan is 24.
5. Skeleton shimmer runs on the compositor (`transform` on `::after`), not `background-position` repaints.
6. (Measured, then left out of the PR.) A page-shaped `RunSkeleton` shown at once on a deep link and as the lazy-chunk fallback. main has since shipped its own page-shaped run skeleton (Round 25, `RunPageSkeleton`), which the PR keeps.
7. `RunHero` chip groups memoized (a layout effect forced a layout on every render).

## Reading the regressions

- nav-storm and shell-tab-hops: frame p95, jank and fps look worse because the before build froze for 8 s in single frames (few frames were sampled at all); blocking time fell 9x and 17x. DOM nodes at the end are higher because the after build finishes rendering the page.
- huge-section-jumps INP 80 -> 160 ms: one interaction, 3 reps; blocking time fell 3x.
- huge-mouse-scribble blocking time 3.1 -> 4.4 s is an open item: the larger Items overscan (24 rows) is the likely cause (more rows to hover and hit-test). Not fixed in this round.

## Backend (separate worktree perf/heavy-runs, not merged, not in these numbers)

Server-side, 5,000-item compact core 13.9 s -> 3.8 s warm (3.6x); runs list 90 -> 21 ms warm; compare 5,000 vs 1,000 21.7 s -> 3.5 s; peak RSS 652 -> 579 MB. Same parsed values.

## How to re-run

See `../measure/` (seed.mts, stress.mts, compare.mts, profile.mts, shifts.mts). Platform on a seeded stress DB, then
`STRESS_SEED=seed.json STRESS_OUT=results/x.json node --experimental-strip-types stress.mts [scenario...]`.

## Headline (geometric mean across scenarios)

| metric | factor | scenarios |
|---|---:|---:|
| total blocking time | **6.0×** | 13 |
| worst frame | **3.8×** | 13 |
| worst interaction | **1.6×** | 13 |
| janky frames | **1.9×** | 13 |
| frame time p95 | **1.5×** | 13 |

## runs-cold-load

| metric | before | after | factor |
|---|---:|---:|---:|
| skeleton shown | 519 ms | 448 ms | **1.2×** |
| first rows | 3,262 ms | 1,337 ms | **2.4×** |
| blank screen | 167 ms | 167 ms | **1.0×** |
| total blocking time | 3,628 ms | 858 ms | **4.2×** |
| long tasks | 12 | 10 | 1.2× |
| worst task | 2,157 ms | 353 ms | **6.1×** |
| worst frame (LoAF) | 2,416 ms | 387 ms | **6.2×** |
| worst interaction (INP) | 0 ms | 0 ms | **1.0×** |
| frame time p95 | 400 ms | 133 ms | **3.0×** |
| frame time p99 | 450 ms | 417 ms | **1.1×** |
| janky frames (>33 ms) | 50 % | 15.4 % | **3.2×** |
| average fps | 11.7 | 26.7 | **2.3×** |
| layout shift (CLS) | 0 | 0 | **1.0×** |
| React commits | 17 | 17 | 1.0× |
| DOM nodes at the end | 57,266 | 10,304 | 5.6× |
| JS heap at the end | 78.6 MB | 42.7 MB | 1.8× |

Worst frame's top script: before `Response.text.then index-DNyPlNaN.js 26 ms`, after `TimerHandler:setTimeout query-Zlw8dEiK.js 353 ms`.

## runs-scroll-fling

| metric | before | after | factor |
|---|---:|---:|---:|
| blank screen | 0 ms | 0 ms | **1.0×** |
| total blocking time | 11,841 ms | 4,473 ms | **2.6×** |
| long tasks | 68 | 27 | 2.5× |
| worst task | 812 ms | 306 ms | **2.7×** |
| worst frame (LoAF) | 739 ms | 287 ms | **2.6×** |
| worst interaction (INP) | 0 ms | 0 ms | **1.0×** |
| frame time p95 | 283 ms | 200 ms | **1.4×** |
| frame time p99 | 383 ms | 283 ms | **1.4×** |
| janky frames (>33 ms) | 26.8 % | 15 % | **1.8×** |
| average fps | 14.4 | 27.8 | **1.9×** |
| layout shift (CLS) | 0 | 0 | **1.0×** |
| React commits | 43 | 70 | ⚠ 0.61× |
| DOM nodes at the end | 57,290 | 11,478 | 5.0× |
| JS heap at the end | 77.5 MB | 54.6 MB | 1.4× |

Worst frame's top script: before `DIV.onscroll index-DNyPlNaN.js 668 ms`, after `DIV.onscroll index-D2LjUSM5.js 137 ms`.

## runs-hover-storm

| metric | before | after | factor |
|---|---:|---:|---:|
| blank screen | 0 ms | 0 ms | **1.0×** |
| total blocking time | 26,461 ms | 8 ms | **3308×** |
| long tasks | 188 | 1 | 188× |
| worst task | 248 ms | 58 ms | **4.3×** |
| worst frame (LoAF) | 160 ms | 54.8 ms | **2.9×** |
| worst interaction (INP) | 0 ms | 0 ms | **1.0×** |
| frame time p95 | 217 ms | 16.8 ms | **13×** |
| frame time p99 | 233 ms | 33.4 ms | **7.0×** |
| janky frames (>33 ms) | 52.3 % | 0.9 % | **58×** |
| average fps | 10.2 | 57.7 | **5.7×** |
| layout shift (CLS) | 0 | 0 | **1.0×** |
| React commits | 69 | 54 | 1.3× |
| DOM nodes at the end | 57,290 | 10,304 | 5.6× |
| JS heap at the end | 93.4 MB | 46.3 MB | 2.0× |

## runs-click-storm

| metric | before | after | factor |
|---|---:|---:|---:|
| blank screen | 0 ms | 0 ms | **1.0×** |
| total blocking time | 27,366 ms | 1,900 ms | **14×** |
| long tasks | 144 | 37 | 3.9× |
| worst task | 1,140 ms | 277 ms | **4.1×** |
| worst frame (LoAF) | 1,801 ms | 306 ms | **5.9×** |
| worst interaction (INP) | 1,120 ms | 240 ms | **4.7×** |
| interaction p75 | 1,120 ms | 240 ms | **4.7×** |
| frame time p95 | 33.3 ms | 16.8 ms | **2.0×** |
| frame time p99 | 200 ms | 16.8 ms | **12×** |
| janky frames (>33 ms) | 4 % | 0.6 % | **6.7×** |
| average fps | 40.5 | 58.2 | **1.4×** |
| layout shift (CLS) | 0.1 | 0 | **100×** |
| React commits | 42 | 39 | 1.1× |
| DOM nodes at the end | 57,379 | 10,387 | 5.5× |
| JS heap at the end | 74.1 MB | 30.5 MB | 2.4× |

Worst frame's top script: before `TimerHandler:setTimeout query-Zlw8dEiK.js 862 ms`, after `TimerHandler:setTimeout query-Zlw8dEiK.js 253 ms`.

## nav-roundtrip

| metric | before | after | factor |
|---|---:|---:|---:|
| header painted | 3,101 ms | 493 ms | **6.3×** |
| overview cards | 3,101 ms | 505 ms | **6.1×** |
| first rows | 3,101 ms | 505 ms | **6.1×** |
| back to the list | 6,985 ms | 609 ms | **11×** |
| blank screen | 0 ms | 0 ms | **1.0×** |
| total blocking time | 750 ms | 258 ms | **2.9×** |
| blocking time on back | 10,042 ms | 408 ms | **25×** |
| long tasks | 7 | 3 | 2.3× |
| worst task | 263 ms | 187 ms | **1.4×** |
| worst frame (LoAF) | 9,134 ms | 514 ms | **18×** |
| worst interaction (INP) | 7,568 ms | 536 ms | **14×** |
| interaction p75 | 608 ms | 96 ms | **6.3×** |
| frame time p95 | 100 ms | 66.8 ms | **1.5×** |
| frame time p99 | 333 ms | 217 ms | **1.5×** |
| janky frames (>33 ms) | 19.1 % | 11.2 % | **1.7×** |
| average fps | 27.2 | 37.1 | **1.4×** |
| layout shift (CLS) | 0 | 0 | **1.0×** |
| React commits | 34 | 35 | ⚠ 0.97× |
| DOM nodes at the end | 1,867 | 2,626 | ⚠ 0.71× |
| JS heap at the end | 100 MB | 50.3 MB | 2.0× |

Worst frame's top script: before `MessagePort.onmessage react-DV3KY1zv.js 10 ms`, after `MessagePort.onmessage react-DV3KY1zv.js 5 ms`.

## nav-storm

| metric | before | after | factor |
|---|---:|---:|---:|
| blank screen | 0 ms | 0 ms | **1.0×** |
| settled after the storm | 96,740 ms | 17,448 ms | **5.5×** |
| total blocking time | 68,180 ms | 7,474 ms | **9.1×** |
| long tasks | 108 | 67 | 1.6× |
| worst task | 7,383 ms | 433 ms | **17×** |
| worst frame (LoAF) | 7,939 ms | 470 ms | **17×** |
| worst interaction (INP) | 712 ms | 432 ms | **1.6×** |
| interaction p75 | 648 ms | 64 ms | **10×** |
| frame time p95 | 133 ms | 333 ms | ⚠ 0.40× |
| frame time p99 | 700 ms | 483 ms | **1.4×** |
| janky frames (>33 ms) | 14 % | 21.8 % | ⚠ 0.64× |
| average fps | 21.6 | 19.3 | ⚠ 0.89× |
| layout shift (CLS) | 0 | 0 | **1.0×** |
| React commits | 146 | 199 | ⚠ 0.73× |
| DOM nodes at the end | 3,517 | 3,521 | ⚠ 1.00× |
| JS heap at the end | 190 MB | 65.6 MB | 2.9× |

Worst frame's top script: before `MessagePort.onmessage react-DV3KY1zv.js 4092 ms`, after `MessagePort.onmessage react-DV3KY1zv.js 438 ms`.

## huge-cold-load

| metric | before | after | factor |
|---|---:|---:|---:|
| skeleton shown | 485 ms | 350 ms | **1.4×** |
| header painted | 711 ms | 499 ms | **1.4×** |
| overview cards | 2,135 ms | 1,697 ms | **1.3×** |
| first rows | 2,135 ms | 1,331 ms | **1.6×** |
| blank screen | 317 ms | 217 ms | **1.5×** |
| total blocking time | 959 ms | 336 ms | **2.9×** |
| long tasks | 12 | 7 | 1.7× |
| worst task | 427 ms | 193 ms | **2.2×** |
| worst frame (LoAF) | 460 ms | 203 ms | **2.3×** |
| worst interaction (INP) | 0 ms | 0 ms | **1.0×** |
| frame time p95 | 83.3 ms | 50 ms | **1.7×** |
| frame time p99 | 300 ms | 133 ms | **2.3×** |
| janky frames (>33 ms) | 9.3 % | 7.7 % | **1.2×** |
| average fps | 34.9 | 45.8 | **1.3×** |
| layout shift (CLS) | 0 | 0 | **1.0×** |
| React commits | 27 | 29 | ⚠ 0.93× |
| DOM nodes at the end | 1,867 | 2,634 | ⚠ 0.71× |
| JS heap at the end | 23.5 MB | 25.2 MB | ⚠ 0.93× |

Worst frame's top script: before `MessagePort.onmessage react-DV3KY1zv.js 421 ms`, after `MessagePort.onmessage react-DV3KY1zv.js 193 ms`.

## huge-scroll-fling

| metric | before | after | factor |
|---|---:|---:|---:|
| blank screen | 0 ms | 0 ms | **1.0×** |
| total blocking time | 1,353 ms | 829 ms | **1.6×** |
| long tasks | 27 | 19 | 1.4× |
| worst task | 233 ms | 216 ms | **1.1×** |
| worst frame (LoAF) | 363 ms | 301 ms | **1.2×** |
| worst interaction (INP) | 16 ms | 16 ms | **1.0×** |
| interaction p75 | 16 ms | 16 ms | **1.0×** |
| frame time p95 | 66.7 ms | 33.4 ms | **2.0×** |
| frame time p99 | 117 ms | 100 ms | **1.2×** |
| janky frames (>33 ms) | 7.3 % | 4.4 % | **1.7×** |
| average fps | 42.6 | 48 | **1.1×** |
| layout shift (CLS) | 2.6 | 0 | **2600×** |
| React commits | 98 | 94 | 1.0× |
| DOM nodes at the end | 12,207 | 12,981 | ⚠ 0.94× |
| JS heap at the end | 47.3 MB | 40.1 MB | 1.2× |

Worst frame's top script: before `MessagePort.onmessage react-DV3KY1zv.js 165 ms`, after `MessagePort.onmessage react-DV3KY1zv.js 104 ms`.

## huge-item-clicks

| metric | before | after | factor |
|---|---:|---:|---:|
| blank screen | 0 ms | 0 ms | **1.0×** |
| total blocking time | 3,298 ms | 1,489 ms | **2.2×** |
| long tasks | 54 | 29 | 1.9× |
| worst task | 353 ms | 189 ms | **1.9×** |
| worst frame (LoAF) | 409 ms | 238 ms | **1.7×** |
| worst interaction (INP) | 224 ms | 224 ms | **1.0×** |
| interaction p75 | 176 ms | 184 ms | ⚠ 0.96× |
| frame time p95 | 133 ms | 117 ms | **1.1×** |
| frame time p99 | 333 ms | 200 ms | **1.7×** |
| janky frames (>33 ms) | 22 % | 15.8 % | **1.4×** |
| average fps | 25.5 | 32.9 | **1.3×** |
| layout shift (CLS) | 0.2 | 0 | **200×** |
| React commits | 274 | 247 | 1.1× |
| DOM nodes at the end | 2,546 | 3,476 | ⚠ 0.73× |
| JS heap at the end | 70.7 MB | 75.2 MB | ⚠ 0.94× |

Worst frame's top script: before `MessagePort.onmessage react-DV3KY1zv.js 65 ms`, after `Response.text.then index-D2LjUSM5.js 29 ms`.

## huge-section-jumps

| metric | before | after | factor |
|---|---:|---:|---:|
| blank screen | 0 ms | 0 ms | **1.0×** |
| total blocking time | 629 ms | 212 ms | **3.0×** |
| long tasks | 8 | 6 | 1.3× |
| worst task | 251 ms | 162 ms | **1.5×** |
| worst frame (LoAF) | 355 ms | 171 ms | **2.1×** |
| worst interaction (INP) | 80 ms | 160 ms | ⚠ 0.50× |
| interaction p75 | 40 ms | 32 ms | **1.3×** |
| frame time p95 | 33.3 ms | 33.3 ms | **1.0×** |
| frame time p99 | 133 ms | 183 ms | ⚠ 0.73× |
| janky frames (>33 ms) | 3.4 % | 4.3 % | ⚠ 0.79× |
| average fps | 46 | 48.1 | **1.0×** |
| layout shift (CLS) | 0 | 0 | **1.0×** |
| React commits | 71 | 74 | ⚠ 0.96× |
| DOM nodes at the end | 11,729 | 11,923 | ⚠ 0.98× |
| JS heap at the end | 60.3 MB | 44 MB | 1.4× |

Worst frame's top script: before `MessagePort.onmessage react-DV3KY1zv.js 139 ms`, after `MessagePort.onmessage react-DV3KY1zv.js 162 ms`.

## huge-mouse-scribble

| metric | before | after | factor |
|---|---:|---:|---:|
| blank screen | 0 ms | 0 ms | **1.0×** |
| total blocking time | 3,119 ms | 4,361 ms | ⚠ 0.72× |
| long tasks | 24 | 19 | 1.3× |
| worst task | 395 ms | 646 ms | ⚠ 0.61× |
| worst frame (LoAF) | 330 ms | 260 ms | **1.3×** |
| worst interaction (INP) | 0 ms | 0 ms | **1.0×** |
| frame time p95 | 16.8 ms | 16.8 ms | **1.0×** |
| frame time p99 | 350 ms | 283 ms | **1.2×** |
| janky frames (>33 ms) | 3.6 % | 3.3 % | **1.1×** |
| average fps | 43.9 | 41.4 | ⚠ 0.94× |
| layout shift (CLS) | 0.3 | 0.3 | **1.0×** |
| React commits | 245 | 249 | ⚠ 0.98× |
| DOM nodes at the end | 11,156 | 11,923 | ⚠ 0.94× |
| JS heap at the end | 40.3 MB | 53.4 MB | ⚠ 0.75× |

Worst frame's top script: before `MessagePort.onmessage react-DV3KY1zv.js 136 ms`, after `MessagePort.onmessage react-DV3KY1zv.js 112 ms`.

## wide-cold-load

| metric | before | after | factor |
|---|---:|---:|---:|
| skeleton shown | 469 ms | 325 ms | **1.4×** |
| header painted | 680 ms | 486 ms | **1.4×** |
| overview cards | 1,323 ms | 1,247 ms | **1.1×** |
| first rows | 1,323 ms | 794 ms | **1.7×** |
| blank screen | 433 ms | 200 ms | **2.2×** |
| total blocking time | 920 ms | 421 ms | **2.2×** |
| long tasks | 15 | 10 | 1.5× |
| worst task | 497 ms | 234 ms | **2.1×** |
| worst frame (LoAF) | 545 ms | 256 ms | **2.1×** |
| worst interaction (INP) | 0 ms | 0 ms | **1.0×** |
| frame time p95 | 133 ms | 66.7 ms | **2.0×** |
| frame time p99 | 583 ms | 233 ms | **2.5×** |
| janky frames (>33 ms) | 17 % | 8.9 % | **1.9×** |
| average fps | 27.5 | 40.7 | **1.5×** |
| layout shift (CLS) | 0 | 0 | **1.0×** |
| React commits | 23 | 25 | ⚠ 0.92× |
| DOM nodes at the end | 3,991 | 5,412 | ⚠ 0.74× |
| JS heap at the end | 16.7 MB | 19.2 MB | ⚠ 0.87× |

Worst frame's top script: before `TimerHandler:setTimeout query-Zlw8dEiK.js 515 ms`, after `MessagePort.onmessage react-DV3KY1zv.js 5 ms`.

## shell-tab-hops

| metric | before | after | factor |
|---|---:|---:|---:|
| blank screen | 0 ms | 0 ms | **1.0×** |
| tab hop (median) | 1,444 ms | 321 ms | **4.5×** |
| tab hop (worst) | 30,338 ms | 1,120 ms | **27×** |
| total blocking time | 16,952 ms | 976 ms | **17×** |
| long tasks | 31 | 11 | 2.8× |
| worst task | 7,776 ms | 446 ms | **17×** |
| worst frame (LoAF) | 8,305 ms | 481 ms | **17×** |
| worst interaction (INP) | 680 ms | 64 ms | **11×** |
| interaction p75 | 184 ms | 64 ms | **2.9×** |
| frame time p95 | 33.4 ms | 83.4 ms | ⚠ 0.40× |
| frame time p99 | 83.3 ms | 350 ms | ⚠ 0.24× |
| janky frames (>33 ms) | 4.5 % | 13.4 % | ⚠ 0.34× |
| average fps | 45.9 | 32.3 | ⚠ 0.70× |
| layout shift (CLS) | 0.1 | 0 | **100×** |
| React commits | 89 | 88 | 1.0× |
| DOM nodes at the end | 580 | 10,328 | ⚠ 0.06× |
| JS heap at the end | 130 MB | 30.5 MB | 4.2× |

Worst frame's top script: before `MessagePort.onmessage react-DV3KY1zv.js 7777 ms`, after `MessagePort.onmessage react-DV3KY1zv.js 5 ms`.
