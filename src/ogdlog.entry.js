// Entry point bundled to src/ogdlog.bundle.js by `npm run build:log` (esbuild).
//
// Lakeland loads its scripts as plain <script> tags, so the ES module package
// opengamedata-log-js cannot be imported by the game directly. This entry
// bundles it to an IIFE and re-publishes a `slog` constructor on window with
// the SAME signature the hand-rolled src/simplelog.js had, so the call site in
// src/logging.js (`self.mySlog = new slog("LAKELAND", 20)`) and its single
// send_log() path keep working unchanged.
//
// NOTE ON LAYOUT: unlike the other Yard games, Lakeland has no src/utils/ --
// it carries src/simplelog.js (the transport, replaced here) and src/logging.js
// (the game's own event model, left alone). This file therefore lives at
// src/ogdlog.entry.js, not src/utils/.
//
// This is a transport swap, not a redesign. Lakeland funnels EVERY event
// through one call shaped as:
//     { level, event: "CUSTOM", event_custom: <category>, event_data_complex }
// where the category is an index into logging.js's LOG_CATEGORY_* enum. That
// index is the only thing identifying the event, so this shim carries the same
// enum and uses it to recover a stable event NAME plus a real numeric event_id
// from the OpenGameData event standard. The payload is passed through untouched.
//
// The logging endpoint and schema version are deliberately NOT set here: the
// module's shipped defaults are used as-is (per David's ruling, OGD1.0 migration).
import { OGDLogger, OGDEvents } from "opengamedata-log-js";

// Carried over verbatim from the call site: new slog("LAKELAND", 20).
const LOG_VERSION = "1";

const E = OGDEvents;

// Lakeland's LOG_CATEGORY_* enum, in declaration order, mapped onto the
// OpenGameData event standard. The index IS the wire value of event_custom, so
// this table must stay in the same order as the enum in src/logging.js.
//
// Lakeland is a farm simulation: the player selects and buys things, and the
// simulation then reports its own state changes. Player-initiated categories map
// under PlayerAction; simulation-reported ones under SystemAction.
const LAKELAND_CATEGORY_TABLE = [
    /*  0 */ ["GAMESTATE",          E.SystemAction.SimulationExecution.AdvanceSimulation],
    /*  1 */ ["STARTGAME",          E.Meta.SessionLifecycle.SessionStarted],
    /*  2 */ ["CHECKPOINT",         E.Segmentation.GlobalGameplaySegments.StartGlobalSegment],
    /*  3 */ ["SELECTTILE",         E.PlayerAction.PointAndClick.SelectObject],
    /*  4 */ ["SELECTFARMBIT",      E.PlayerAction.PointAndClick.SelectObject],
    /*  5 */ ["SELECTITEM",         E.PlayerAction.PointAndClick.SelectObject],
    /*  6 */ ["SELECTBUY",          E.PlayerAction.InterfaceStructuralNavigation.SelectItem],
    /*  7 */ ["BUY",                E.PlayerAction.ResourceManagement.Buy],
    /*  8 */ ["CANCELBUY",          E.PlayerAction.InterfaceStructuralNavigation.CancelSelection],
    /*  9 */ ["ROADBUILDS",         E.PlayerAction.PuzzleConstructedResponse.PlaceObjectValid],
    /* 10 */ ["TILEUSESELECT",      E.PlayerAction.PointAndClick.UseObject],
    /* 11 */ ["ITEMUSESELECT",      E.PlayerAction.PointAndClick.UseObject],
    /* 12 */ ["TOGGLENUTRITION",    E.PlayerAction.InterfaceStructuralNavigation.ToggleOverlay],
    /* 13 */ ["TOGGLESHOP",         E.PlayerAction.InterfaceStructuralNavigation.ToggleOverlay],
    /* 14 */ ["TOGGLEACHIEVEMENTS", E.PlayerAction.InterfaceStructuralNavigation.ToggleOverlay],
    /* 15 */ ["SKIPTUTORIAL",       E.NarrativeCommunication.Tutorialization.SkipTutorial],
    /* 16 */ ["SPEED",              E.PlayerAction.Simulation.AdjustParameter],
    /* 17 */ ["ACHIEVEMENT",        E.NarrativeCommunication.PositiveFeedback.StartPositiveFeedback],
    /* 18 */ ["FARMBITDEATH",       E.SystemAction.EntityResourceChanges.RemoveEntity],
    /* 19 */ ["BLURB",              E.NarrativeCommunication.Narration.StartNarration],
    /* 20 */ ["CLICK",              E.PlayerAction.PointAndClick.SelectObject],
    /* 21 */ ["RAINSTOPPED",        E.SystemAction.SystemSignaling.EndSystemSignal],
    /* 22 */ ["HISTORY",            E.SystemAction.SimulationExecution.AdvanceSimulation],
    /* 23 */ ["ENDGAME",            E.Meta.SessionLifecycle.SessionEnded],
    /* 24 */ ["EMOTE",              E.SystemAction.SystemSignaling.StartSystemSignal],
    /* 25 */ ["FARMFAIL",           E.SystemAction.SystemSignaling.ChangeSystemSignal],
    /* 26 */ ["BLOOM",              E.SystemAction.SystemSignaling.ChangeSystemSignal],
    /* 27 */ ["FARMHARVESTED",      E.SystemAction.EntityResourceChanges.IncrementResource],
    /* 28 */ ["MILKPRODUCED",       E.SystemAction.EntityResourceChanges.IncrementResource],
    /* 29 */ ["POOPPRODUCED",       E.SystemAction.EntityResourceChanges.IncrementResource],
    /* 30 */ ["DEBUG",              E.SystemAction.SystemSignaling.ChangeSystemSignal],
    /* 31 */ ["NEWFARMBIT",         E.SystemAction.EntityResourceChanges.CreateEntity],
    /* 32 */ ["AVAILABLEFOOD",      E.SystemAction.EntityResourceChanges.UpdateCounter],
    /* 33 */ ["MONEYRATE",          E.SystemAction.EntityResourceChanges.UpdateCounter],
    /* 34 */ ["SADFARMBITS",        E.SystemAction.EntityResourceChanges.UpdateCounter],
    /* 35 */ ["LAKENUTRITION",      E.SystemAction.EntityResourceChanges.UpdateCounter],
    /* 36 */ ["SALESTART",          E.SystemAction.SystemSignaling.StartSystemSignal],
    /* 37 */ ["SALEEND",            E.SystemAction.SystemSignaling.EndSystemSignal],
    /* 38 */ ["RAINSTARTED",        E.SystemAction.SystemSignaling.StartSystemSignal],
    /* 39 */ ["EATFOOD",            E.SystemAction.EntityResourceChanges.DecrementResource],
    /* 40 */ ["RESET",              E.SystemAction.SimulationExecution.ResetSimulation],
    /* 41 */ ["COUNT",              E.SystemAction.EntityResourceChanges.UpdateCounter],
    /* 42 */ ["FARMGROWTH",         E.SystemAction.EntityResourceChanges.IncrementResource]
];

const LakelandEvents = Object.freeze(LAKELAND_CATEGORY_TABLE.reduce((acc, [name, id], code) => {
    acc[name] = Object.freeze({ id, name, code });
    return acc;
}, {}));

const LAKELAND_BY_CODE = Object.freeze(LAKELAND_CATEGORY_TABLE.map(([name, id], code) =>
    Object.freeze({ id, name, code })));

// Fail loudly rather than shipping `event_id: undefined`: a mistyped OGDEvents
// path silently yields undefined.
LAKELAND_BY_CODE.forEach((evt) => {
    if (typeof evt.id !== "number") {
        throw new Error("[lakeland] category " + evt.name + " (code " + evt.code + ") has no numeric event_id");
    }
});

// Drop-in replacement for the old `slog` constructor.
function slog(app_id, app_version) {
    const self = this;

    // --- study recruitment behaviour, preserved verbatim from simplelog.js ---
    // This is GAME behaviour, not logging. NOTE: Lakeland's regex differs from
    // crystal/waves/jowilder -- it accepts digits only, /^([0-9])+$/ -- and that
    // difference is preserved rather than normalised.
    const urlparams = new URLSearchParams(window.location.search);
    self.player_id = urlparams.get("player_id");
    if (self.player_id && !/^([0-9])+$/.test(self.player_id)) {
        window.location.replace(
            "https://fielddaylab.wisc.edu/studies/" + encodeURIComponent(String(app_id).toLowerCase()));
        self.player_id = null;
    }
    // ------------------------------------------------------------------------

    self.logger = new OGDLogger(String(app_id), String(app_version), LOG_VERSION);
    self.events = LakelandEvents;
    self.eventsByCode = LAKELAND_BY_CODE;

    if (self.player_id) {
        self.logger.setUserId(self.player_id);
    }

    // Lakeland identifies events only by the numeric category code.
    self.resolveEvent = function (data) {
        if (typeof data.event_custom === "number") {
            return self.eventsByCode[data.event_custom] || null;
        }
        if (typeof data.event_custom === "string" && self.events[data.event_custom]) {
            return self.events[data.event_custom];
        }
        return null;
    };

    self.log = function (data) {
        const evt = self.resolveEvent(data);
        if (!evt) {
            console.warn("[lakeland] unmapped log event, dropped:", data.event, data.event_custom);
            return;
        }

        if (data.level !== undefined && data.level !== null) {
            self.logger.setGameSegment({ level: data.level });
        }

        const event_data = {};
        for (const k of Object.keys(data)) {
            if (k === "event" || k === "event_custom" || k === "level") continue;
            event_data[k] = data[k];
        }

        self.logger.logEvent(evt.id, evt.name, event_data);
    };

    self.flush = function () {
        self.logger.flush();
    };
}

window.OGDLogger = OGDLogger;
window.OGDEvents = OGDEvents;
window.LakelandEvents = LakelandEvents;
window.slog = slog;
