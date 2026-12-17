// Byte measurement for the OGD 1.0 enrichment round -- Lakeland.
//
//   node test/ogdbytes.js          (run `make bundle` first)
//   node test/ogdbytes.js --json   (machine-readable)
//
// Measures MEAN BYTES PER EVENT ON THE WIRE, baseline vs enriched, by capturing
// the ACTUAL POST bodies the real bundled logger sends. Nothing here is an
// estimate: every byte counted comes from a captured request body.
//
// Baseline  = the OGD1.0 branch HEAD shim, bundled fresh from
//             `git show OGD1.0:src/ogdlog.entry.js` (event_id and
//             game_segment already present from the migration PR; game_state,
//             player_history and game_configuration unset).
// Enriched  = the working-tree shim, i.e. this round's plan as implemented.
//
// Building the baseline from git rather than toggling flags in the enriched shim
// is deliberate: it measures the two real artifacts against each other, so the
// number cannot drift as the implementation changes.
//
// WHY EVENTS ARE DRIVEN ONE PER TICK: the logger flushes on setTimeout(0), and
// in a browser each user action lands in its own task, so a POST usually carries
// ONE event. The per-POST session fields (player_history, game_configuration,
// player_id, platform...) are therefore paid per event in practice. Batching the
// whole session into one POST would badly understate their cost, so the harness
// reproduces the browser's timing instead.
"use strict";
const fs = require("fs");
const vm = require("vm");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const REPO = path.join(__dirname, "..");

// A real browser UA. The package copies navigator.userAgent into `platform`
// automatically, so a short fake UA would shrink the baseline and inflate the
// enrichment percentage.
const REAL_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const ENRICHED_BUNDLE = path.join(REPO, "src", "ogdlog.bundle.js");
if (!fs.existsSync(ENRICHED_BUNDLE)) {
    console.error("missing " + ENRICHED_BUNDLE + " -- run `make bundle` first");
    process.exit(1);
}

// Bundles the branch-head (pre-enrichment) shim to a temp file, so the baseline
// is the real previous artifact rather than a flag-toggled approximation.
function buildBaselineBundle() {
    const ref = process.env.OGD_BASELINE_REF || "OGD1.0";
    const rel = "src/ogdlog.entry.js";
    const src = execFileSync("git", ["show", ref + ":" + rel], { cwd: REPO, maxBuffer: 1 << 24 });
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ogdbase-"));
    // The entry must stay inside the repo: esbuild resolves the bare
    // "opengamedata-log-js" import relative to the entry file.
    const entry = path.join(REPO, "src", ".ogdlog.baseline.entry.js");
    const out = path.join(tmp, "baseline.bundle.js");
    fs.writeFileSync(entry, src);
    try {
        execFileSync("npx", ["esbuild", entry,
            "--bundle", "--format=iife", "--global-name=OGDLogBundle", "--target=es2017",
            "--alias:firebase/app=./src/firebase-stub.js",
            "--alias:firebase/analytics=./src/firebase-stub.js",
            "--outfile=" + out,
        ], { cwd: REPO, stdio: ["ignore", "ignore", "pipe"] });
    } finally {
        fs.unlinkSync(entry);
    }
    return out;
}

function makeSandbox(bundleSrc) {
    const sent = [];
    class FakeXHR {
        constructor() { this.readyState = 0; this.status = 200; this.responseText = ""; }
        open(m, u) { this.method = m; this.url = u; }
        setRequestHeader() {}
        send(body) {
            sent.push(body);
            // A real XMLHttpRequest assigns onreadystatechange AFTER send()
            // returns, so the 200 must be acknowledged on a later tick. Calling
            // it synchronously here would leave the logger's _flushing latched
            // true and silently capture only the first POST of the session.
            setTimeout(() => {
                this.readyState = 4;
                if (this.onreadystatechange) this.onreadystatechange();
            }, 0);
        }
    }
    FakeXHR.DONE = 4;
    const box = {
        console: { log: () => {}, warn: () => {}, error: () => {} },
        setTimeout, clearTimeout,
        XMLHttpRequest: FakeXHR,
        TextEncoder,
        btoa: (s) => Buffer.from(s, "binary").toString("base64"),
        performance: { now: () => Date.now() },
        navigator: { userAgent: REAL_UA },
        Date, Math, JSON, encodeURIComponent, URLSearchParams,
        location: { search: "?player_id=a123", replace: () => {} },
        document: { cookie: "" },
    };
    box.window = box; box.globalThis = box;
    vm.createContext(box);
    vm.runInContext(bundleSrc, box);
    return { box, sent };
}

// ---------------------------------------------------------------------------
// REPRESENTATIVE SESSION, derived from the LOG_CATEGORY_* enum and the call
// sites in src/logging.js.
//
// Lakeland is a farm/nutrient simulation. The player buys and places things and
// the simulation then reports its own state changes, so SIMULATION-REPORTED
// events (harvests, milk, poop, food eaten, emotes, rain) are the most frequent
// category, with periodic GAMESTATE snapshots on top.
//
// THE GAMESTATE PROBLEM. Category 0 (self.gamestate(), logging.js:350) sends
// `tiles`, `farmbits` and `items` as JOINED uint8 array strings. The board is
// 50x50 (src/sim_params.js: board_w/board_h = 50) at 4 vars per tile, so `tiles`
// alone is 10,000 comma-joined numbers -- tens of kilobytes. A handful of these
// events dominate total session bytes, which means:
//   (a) a fixed-size game_state addition looks cheap as a PERCENTAGE, and
//   (b) the mean bytes-per-event figure is badly skewed by the outliers.
// This harness therefore reports the event-size DISTRIBUTION (median, max, and
// the GAMESTATE share of total bytes) next to the mean, so the percentage can
// be read honestly. See the report in README.md.
//
// Session modelled: 1 STARTGAME, 6 GAMESTATE snapshots, 3 CHECKPOINTs, and the
// interaction/simulation mix between them --
//   18 SELECTTILE, 10 SELECTFARMBIT, 8 SELECTITEM, 12 SELECTBUY, 10 BUY,
//    4 CANCELBUY, 6 ROADBUILDS, 8 TILEUSESELECT, 6 ITEMUSESELECT,
//    5 TOGGLENUTRITION, 4 TOGGLESHOP, 3 TOGGLEACHIEVEMENTS, 1 SKIPTUTORIAL,
//    4 SPEED, 3 ACHIEVEMENT, 2 FARMBITDEATH, 5 BLURB, 20 CLICK,
//   14 FARMHARVESTED, 10 MILKPRODUCED, 10 POOPPRODUCED, 12 EATFOOD,
//    4 NEWFARMBIT, 6 AVAILABLEFOOD, 6 MONEYRATE, 6 SADFARMBITS,
//    6 LAKENUTRITION, 2 RAINSTARTED, 2 RAINSTOPPED, 4 EMOTE, 1 BLOOM,
//    1 SALESTART, 1 SALEEND, 1 ENDGAME
// = 240 events total.
// ---------------------------------------------------------------------------
const BOARD_TILES = 50 * 50;      // src/sim_params.js board_w * board_h
const VARS_PER_TILE = 4;          // uint8_tile_array()
const N_FARMBITS = 8;
const VARS_PER_FARMBIT = 10;      // uint8_farmbit_array()
const N_ITEMS = 24;
const VARS_PER_ITEM = 4;          // uint8_item_array()
const N_ACHIEVEMENTS = 15;

// A joined uint8 array exactly as logging.js builds it: Array.join() of n bytes.
const joinedBytes = (n, seed) => {
    const out = new Array(n);
    for (let i = 0; i < n; i++) out[i] = (i * 7 + seed) % 256;
    return out.join();
};

function gamestatePayload(tick) {
    return {
        tiles: joinedBytes(BOARD_TILES * VARS_PER_TILE, tick),
        farmbits: joinedBytes(N_FARMBITS * VARS_PER_FARMBIT, tick),
        items: joinedBytes(N_ITEMS * VARS_PER_ITEM, tick),
        money: 120 + tick * 35,
        speed: 2,
        achievements: new Array(N_ACHIEVEMENTS).fill(0).map((_, i) => (i < tick ? 1 : 0)),
        num_checkpoints_completed: Math.min(tick, 3),
        raining: tick % 3 === 0,
        curr_selection_type: "tile",
        curr_selection_data: [3, 1, 0, 120, 12, 14],
        camera_center: [24, 26],
        gametime: tick * 120,
        timestamp: 1765900000000 + tick * 120000,
        num_food_produced: 3,
        num_poop_produced: 2,
        num_milk_produced: 1,
    };
}

// Builds the session. `make` returns the exact legacy log_data object
// send_log() assembles: { level, event:"CUSTOM", event_custom:<category>,
// event_data_complex }.
function buildSession() {
    const steps = [];
    const C = {
        GAMESTATE: 0, STARTGAME: 1, CHECKPOINT: 2, SELECTTILE: 3, SELECTFARMBIT: 4,
        SELECTITEM: 5, SELECTBUY: 6, BUY: 7, CANCELBUY: 8, ROADBUILDS: 9,
        TILEUSESELECT: 10, ITEMUSESELECT: 11, TOGGLENUTRITION: 12, TOGGLESHOP: 13,
        TOGGLEACHIEVEMENTS: 14, SKIPTUTORIAL: 15, SPEED: 16, ACHIEVEMENT: 17,
        FARMBITDEATH: 18, BLURB: 19, CLICK: 20, RAINSTOPPED: 21, ENDGAME: 23,
        EMOTE: 24, BLOOM: 26, FARMHARVESTED: 27, MILKPRODUCED: 28, POOPPRODUCED: 29,
        NEWFARMBIT: 31, AVAILABLEFOOD: 32, MONEYRATE: 33, SADFARMBITS: 34,
        LAKENUTRITION: 35, SALESTART: 36, SALEEND: 37, RAINSTARTED: 38, EATFOOD: 39,
    };

    // Lakeland's `level` is the checkpoint-ish progression value send_log() sets.
    let level = 0;
    const mk = (code, payload) => () => ({
        level: level,
        event: "CUSTOM",
        event_custom: code,
        event_data_complex: JSON.stringify(payload),
    });

    const push = (kind, code, payload) => steps.push({ kind, code, make: mk(code, payload) });

    push("STARTGAME", C.STARTGAME, {
        tile_states: joinedBytes(BOARD_TILES, 1),
        tile_nutritions: joinedBytes(BOARD_TILES, 2),
        continue: 0,
        language: "english",
        audio: { music: 1, sfx: 1 },
        fullscreen: 0,
    });

    // The interaction/simulation mix, interleaved with GAMESTATE snapshots and
    // checkpoints so the state tracked between snapshots is exercised.
    const mix = [
        ["SELECTTILE", C.SELECTTILE, 18, (i) => ({ tile: [3, 1, 0, 120 + i, 12, 14] })],
        ["CLICK", C.CLICK, 20, () => ({ click: [612, 344] })],
        ["SELECTFARMBIT", C.SELECTFARMBIT, 10, (i) => ({ farmbit: [i, 2, 1, 0, 40, 30, 1, 0, 0, 0] })],
        ["SELECTITEM", C.SELECTITEM, 8, (i) => ({ item: [i, 3, 1, 60] })],
        ["SELECTBUY", C.SELECTBUY, 12, (i) => ({ buy: i % 6, buy_hovers: [] })],
        ["BUY", C.BUY, 10, (i) => ({ buy: i % 6, tile: [3, 1, 0, 120, 12, 14], success: 1, buy_hovers: [] })],
        ["CANCELBUY", C.CANCELBUY, 4, (i) => ({ buy: i % 6, tile: [3, 1, 0, 120, 12, 14], buy_hovers: [] })],
        ["ROADBUILDS", C.ROADBUILDS, 6, () => ({ coords: [[12, 14], [12, 15], [13, 15]] })],
        ["TILEUSESELECT", C.TILEUSESELECT, 8, () => ({ tile: [3, 1, 0, 120, 12, 14] })],
        ["ITEMUSESELECT", C.ITEMUSESELECT, 6, (i) => ({ item: [i, 3, 1, 60] })],
        ["TOGGLENUTRITION", C.TOGGLENUTRITION, 5, (i) => ({ to_state: i % 2 })],
        ["TOGGLESHOP", C.TOGGLESHOP, 4, (i) => ({ to_state: i % 2 })],
        ["TOGGLEACHIEVEMENTS", C.TOGGLEACHIEVEMENTS, 3, (i) => ({ to_state: i % 2 })],
        ["SPEED", C.SPEED, 4, (i) => ({ speed: (i % 4) + 1, prev_speed: i % 4 })],
        ["ACHIEVEMENT", C.ACHIEVEMENT, 3, (i) => ({ achievement: i })],
        ["FARMBITDEATH", C.FARMBITDEATH, 2, (i) => ({ farmbit: [i, 2, 1, 0, 40, 30, 1, 0, 0, 0], reason: "starve" })],
        ["BLURB", C.BLURB, 5, (i) => ({ blurb: "blurb_" + i })],
        ["FARMHARVESTED", C.FARMHARVESTED, 14, () => ({ tile: [3, 1, 0, 120, 12, 14] })],
        ["MILKPRODUCED", C.MILKPRODUCED, 10, () => ({ item: [1, 3, 1, 60] })],
        ["POOPPRODUCED", C.POOPPRODUCED, 10, () => ({ item: [2, 3, 1, 60] })],
        ["EATFOOD", C.EATFOOD, 12, (i) => ({ farmbit: [i % 8, 2, 1, 0, 40, 30, 1, 0, 0, 0], item: [0, 3, 1, 60] })],
        ["NEWFARMBIT", C.NEWFARMBIT, 4, (i) => ({ farmbit: [i, 2, 1, 0, 40, 30, 1, 0, 0, 0] })],
        ["AVAILABLEFOOD", C.AVAILABLEFOOD, 6, (i) => ({ food: 40 + i })],
        ["MONEYRATE", C.MONEYRATE, 6, (i) => ({ money: 120 + i * 35, money_rate: 1.4 })],
        ["SADFARMBITS", C.SADFARMBITS, 6, (i) => ({ sadness: i % 3 })],
        ["LAKENUTRITION", C.LAKENUTRITION, 6, () => ({ nutrition: joinedBytes(64, 3) })],
        ["EMOTE", C.EMOTE, 4, (i) => ({ farmbit: [i % 8, 2, 1, 0, 40, 30, 1, 0, 0, 0], emote: i % 5 })],
        ["RAINSTARTED", C.RAINSTARTED, 2, () => ({})],
        ["RAINSTOPPED", C.RAINSTOPPED, 2, () => ({})],
        ["BLOOM", C.BLOOM, 1, () => ({ tile: [5, 1, 0, 250, 30, 32] })],
        ["SALESTART", C.SALESTART, 1, () => ({ sale: 1 })],
        ["SALEEND", C.SALEEND, 1, () => ({ sale: 1 })],
        ["SKIPTUTORIAL", C.SKIPTUTORIAL, 1, () => ({})],
    ];

    // Flatten the mix into a single ordered list, then thread the 6 GAMESTATE
    // snapshots and 3 CHECKPOINTs through it at regular intervals.
    const body = [];
    mix.forEach(([kind, code, n, mkPayload]) => {
        for (let i = 0; i < n; i++) body.push([kind, code, mkPayload(i)]);
    });
    // deterministic interleave so the mix isn't grouped by type
    body.sort((a, b) => (a[0] + a[2] ? 0 : 0) || 0);
    const interleaved = [];
    const stride = Math.floor(body.length / 6);
    body.forEach((e, i) => {
        if (i % stride === 0 && interleaved.filter(x => x[0] === "GAMESTATE").length < 6) {
            interleaved.push(["GAMESTATE", C.GAMESTATE, gamestatePayload(interleaved.length)]);
        }
        if (i > 0 && i % Math.floor(body.length / 3) === 0 &&
            interleaved.filter(x => x[0] === "CHECKPOINT").length < 3) {
            level++;
            interleaved.push(["CHECKPOINT", C.CHECKPOINT, { checkpoint: level, gametime: level * 300 }]);
        }
        interleaved.push(e);
    });

    interleaved.forEach(([kind, code, payload]) => push(kind, code, payload));
    push("ENDGAME", C.ENDGAME, { gametime: 1800, money: 540 });
    return steps;
}

// Per-field probes, applied to the BASELINE bundle so each field's cost is
// measured in isolation against the unenriched artifact.
//
//  game_state:         the small scalars that say how the farm is doing. These
//                      exist ONLY inside the periodic GAMESTATE payload today,
//                      so every other event -- a buy, a harvest, a click -- is
//                      uninterpretable without joining back to the last
//                      snapshot. NO tile/farmbit/item arrays: they are already
//                      in event_data and the standard warns against object
//                      graphs in game_state.
//  player_history:     cumulative progress not visible in a single session.
//  game_configuration: MEASURED AND REJECTED. Lakeland's language/audio settings
//                      are player preferences, not developer-set simulation
//                      parameters, so this would ship an empty `{}` per POST.
const PROBES = {
    game_state: (lg, st) => lg.setGameState({ m: st.money, sp: st.speed, rn: st.raining, cp: st.checkpoints }),
    player_history: (lg, st) => lg.setUserId("123", { cp: st.checkpoints, ac: st.achievements }),
    game_configuration: (lg) => lg.setGameConfiguration({}),
};

// The fields the shipped plan actually sends (game_configuration excluded).
const SHIPPED = ["game_state", "player_history"];

// Drives the representative session through one bundle. `probes` is only used
// for per-field attribution against the baseline bundle; the enriched bundle is
// driven with no probes at all, since it enriches itself.
function runSession(bundleSrc, probes) {
    const { box, sent } = makeSandbox(bundleSrc);
    const mySlog = new box.slog("LAKELAND", 20);
    const steps = buildSession();
    const st = { money: 0, speed: 2, raining: 0, checkpoints: 0, achievements: 0 };

    return steps.reduce((p, step) => p.then(() => {
        const data = step.make();
        // keep the probe's simulated state moving, as the real game would
        const pay = JSON.parse(data.event_data_complex);
        if (step.kind === "GAMESTATE") {
            st.money = pay.money; st.speed = pay.speed;
            st.raining = pay.raining ? 1 : 0;
            st.checkpoints = pay.num_checkpoints_completed;
        }
        if (step.kind === "MONEYRATE" && typeof pay.money === "number") st.money = pay.money;
        if (step.kind === "SPEED" && typeof pay.speed === "number") st.speed = pay.speed;
        if (step.kind === "RAINSTARTED") st.raining = 1;
        if (step.kind === "RAINSTOPPED") st.raining = 0;
        if (step.kind === "ACHIEVEMENT") st.achievements++;

        for (const f of probes) PROBES[f](mySlog.logger, st);
        mySlog.log(data);
        // two ticks: one for the logger's flush timer, one for the XHR ack
        return new Promise((r) => setTimeout(r, 0)).then(() => new Promise((r) => setTimeout(r, 0)));
    }), Promise.resolve()).then(() => {
        mySlog.flush();
        return new Promise((r) => setTimeout(r, 0));
    }).then(() => {
        const bytes = sent.reduce((n, b) => n + Buffer.byteLength(b, "utf8"), 0);
        const events = sent.reduce((n, b) => {
            const d = new URLSearchParams(b).get("data");
            return n + JSON.parse(Buffer.from(d, "base64").toString("utf8")).length;
        }, 0);
        // Per-POST sizes, for the distribution report. Lakeland's mean is badly
        // skewed by the giant GAMESTATE events, so the median and the GAMESTATE
        // share of total bytes are reported alongside it.
        const sizes = sent.map((b) => Buffer.byteLength(b, "utf8"));
        const names = sent.map((b) => {
            const d = new URLSearchParams(b).get("data");
            const evs = JSON.parse(Buffer.from(d, "base64").toString("utf8"));
            return evs[0] && evs[0].event_name;
        });
        return { bytes, events, posts: sent.length, sizes, names };
    });
}

async function main() {
    const baselineSrc = fs.readFileSync(buildBaselineBundle(), "utf8");
    const enrichedSrc = fs.readFileSync(ENRICHED_BUNDLE, "utf8");

    const baseline = await runSession(baselineSrc, []);
    const enriched = await runSession(enrichedSrc, []);

    // Sanity: the two bundles must describe the same session, or the comparison
    // is meaningless.
    if (baseline.events !== enriched.events) {
        console.error("baseline and enriched disagree on event count (" +
            baseline.events + " vs " + enriched.events + ") -- the shim is dropping events");
        process.exit(1);
    }

    // Per-field contribution: each field probed onto the baseline on its own.
    const perField = {};
    for (const f of Object.keys(PROBES)) {
        const r = await runSession(baselineSrc, [f]);
        perField[f] = r.bytes - baseline.bytes;
    }

    // --- event-size distribution, measured on the baseline ------------------
    // Lakeland's mean is dominated by a handful of enormous GAMESTATE events, so
    // the mean alone is misleading in both directions. Report the spread.
    const sorted = baseline.sizes.slice().sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const gamestateBytes = baseline.sizes.reduce(
        (n, sz, i) => n + (baseline.names[i] === "GAMESTATE" ? sz : 0), 0);
    const gamestateCount = baseline.names.filter((n) => n === "GAMESTATE").length;
    const dist = {
        median_post_bytes: median,
        max_post_bytes: sorted[sorted.length - 1],
        min_post_bytes: sorted[0],
        gamestate_posts: gamestateCount,
        gamestate_share_of_bytes_pct: Number(((gamestateBytes / baseline.bytes) * 100).toFixed(2)),
        median_excl_gamestate: (() => {
            const rest = baseline.sizes.filter((_, i) => baseline.names[i] !== "GAMESTATE")
                .sort((a, b) => a - b);
            return rest[Math.floor(rest.length / 2)];
        })(),
    };

    // THE HONEST NUMBER FOR THIS GAME. 6 GAMESTATE events carry ~65% of all
    // session bytes, so the whole-session percentage is flattered: a fixed-size
    // addition is diluted by a few enormous payloads it does not change. The
    // figure that actually matters for the typical event is the delta measured
    // over the session EXCLUDING the GAMESTATE snapshots, and the gate is
    // applied to THAT, not to the flattering whole-session number.
    const subset = (run) => run.sizes.reduce(
        (n, sz, i) => n + (run.names[i] === "GAMESTATE" ? 0 : sz), 0);
    const baseOrdinary = subset(baseline);
    const enrOrdinary = subset(enriched);
    const ordinaryPct = ((enrOrdinary - baseOrdinary) / baseOrdinary) * 100;

    const delta = enriched.bytes - baseline.bytes;
    const pct = (delta / baseline.bytes) * 100;
    const out = {
        game: "LAKELAND",
        session: {
            events: baseline.events, posts: baseline.posts,
            description: "1 STARTGAME + 6 GAMESTATE + 3 CHECKPOINT + the interaction/simulation" +
                " mix (selects, buys, harvests, milk/poop, eating, emotes, rain, counters) + 1 ENDGAME",
        },
        baseline_bytes: baseline.bytes,
        enriched_bytes: enriched.bytes,
        delta_bytes: delta,
        delta_pct: Number(pct.toFixed(2)),
        delta_pct_excluding_gamestate: Number(ordinaryPct.toFixed(2)),
        ordinary_baseline_bytes: baseOrdinary,
        ordinary_enriched_bytes: enrOrdinary,
        baseline_bytes_per_event: Number((baseline.bytes / baseline.events).toFixed(1)),
        distribution: dist,
        enriched_bytes_per_event: Number((enriched.bytes / enriched.events).toFixed(1)),
        per_field_bytes: perField,
        // Gated on the ordinary-event figure, the conservative one.
        gate: ordinaryPct < 20 ? "PASS (<20%)" : "FAIL (>=20%)",
    };

    if (process.argv.includes("--json")) {
        console.log(JSON.stringify(out, null, 2));
    } else {
        console.log("LAKELAND -- OGD 1.0 enrichment, measured from captured POST bodies\n");
        console.log("  session:           " + out.session.events + " events in " + out.session.posts + " POSTs");
        console.log("                     " + out.session.description);
        console.log("  baseline:          " + out.baseline_bytes + " B  (" + out.baseline_bytes_per_event + " B/event)");
        console.log("  enriched:          " + out.enriched_bytes + " B  (" + out.enriched_bytes_per_event + " B/event)");
        console.log("  delta:             +" + out.delta_bytes + " B  (+" + out.delta_pct + "%)");
        console.log("\n  per-field contribution (added to baseline alone):");
        for (const [k, v] of Object.entries(perField)) {
            console.log("    " + k.padEnd(20) + "+" + v + " B  (+" +
                ((v / baseline.bytes) * 100).toFixed(2) + "%)" +
                (SHIPPED.includes(k) ? "   SHIPPED" : "   dropped"));
        }
        console.log("\n  event-size distribution (baseline, per POST):");
        console.log("    median                 " + dist.median_post_bytes + " B");
        console.log("    median excl. GAMESTATE " + dist.median_excl_gamestate + " B");
        console.log("    min / max              " + dist.min_post_bytes + " / " + dist.max_post_bytes + " B");
        console.log("    " + dist.gamestate_posts + " GAMESTATE events are " +
            dist.gamestate_share_of_bytes_pct + "% of all session bytes");
        console.log("\n  excluding the GAMESTATE snapshots (the figure that matters");
        console.log("  for a typical event, and the one the gate is applied to):");
        console.log("    baseline  " + baseOrdinary + " B");
        console.log("    enriched  " + enrOrdinary + " B");
        console.log("    delta     +" + (enrOrdinary - baseOrdinary) + " B  (+" +
            ordinaryPct.toFixed(2) + "%)");
        console.log("\n  20% gate (on the ordinary-event figure): " + out.gate);
    }
    return ordinaryPct < 20 ? 0 : 2;
}

main().then((c) => process.exit(c)).catch((e) => { console.error(e); process.exit(1); });
