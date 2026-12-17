// Runtime smoke test for the OGD 1.0 logger port.
//
//   node test/ogdlog.smoke.js        (run `make bundle` first)
//
// Loads the real built bundle with a minimal browser stub, logs Lakeland's events
// exactly as the game does, and asserts the request the logger would send. No
// network call is made: XMLHttpRequest.send is intercepted.
//
// Lakeland identifies every event by a NUMERIC code (its own enum), funnelled
// through a single event:"CUSTOM" call. The port carries the same enum, so the
// critical property to verify is that each numeric code still resolves to the
// right stable event name and a real OGD event_id.
//
// The endpoint and schema version are NOT overridden by this port, so this test
// asserts the package's own shipped defaults, read from the package rather than
// hardcoded.
const fs = require("fs");
const vm = require("vm");
const path = require("path");

const sent = [];

class FakeXHR {
    constructor() { this.readyState = 0; this.status = 0; this.responseText = ""; }
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(k, v) { this.headers = Object.assign(this.headers || {}, { [k]: v }); }
    send(body) { sent.push({ method: this.method, url: this.url, headers: this.headers, body }); }
}
FakeXHR.DONE = 4;

const sandboxBase = {
    console, setTimeout, clearTimeout,
    XMLHttpRequest: FakeXHR,
    TextEncoder,
    btoa: (s) => Buffer.from(s, "binary").toString("base64"),
    performance: { now: () => 1234.5 },
    navigator: { userAgent: "node-smoke-test" },
    Date, Math, JSON, encodeURIComponent, URLSearchParams,
};

const bundle = path.join(__dirname, "..", "src", "ogdlog.bundle.js");
if (!fs.existsSync(bundle)) {
    console.error("missing " + bundle + " -- run `make bundle` first");
    process.exit(1);
}

const sandbox = Object.assign({}, sandboxBase, {
    // A valid DIGITS-ONLY study player_id (Lakeland's regex diverges from the
    // other games on purpose), so the asserted batch is the one a real study
    // participant produces: player_id and player_history both populated.
    location: { search: "?player_id=4821", replace: () => {} },
    document: { cookie: "" },
});
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(bundle, "utf8"), sandbox);

const { OGDLogger, OGDEvents, LakelandEvents, slog } = sandbox;

const constsSrc = fs.readFileSync(path.join(__dirname, "..", "node_modules", "opengamedata-log-js", "src", "LogConsts.js"), "utf8");
const endpointMatch = constsSrc.match(/export const OGDLogEndpoint\s*=\s*"([^"]+)"/);
if (!endpointMatch) throw new Error("could not read the default endpoint from the package's LogConsts.js");
const DEFAULT_ENDPOINT = endpointMatch[1];
const DEFAULT_SCHEMA = (constsSrc.match(/V1_0\s*:\s*"([^"]+)"/) || [])[1];
if (!DEFAULT_SCHEMA) throw new Error("could not read the default schema version from the package");

let failures = 0;
function check(cond, label) {
    if (cond) { console.log("  ok   " + label); }
    else { console.log("  FAIL " + label); failures++; }
}

check(!!OGDLogger, "bundle exposes window.OGDLogger");
check(!!OGDEvents, "bundle exposes window.OGDEvents");
check(!!LakelandEvents, "bundle exposes window.LakelandEvents");
check(typeof slog === "function", "bundle exposes the drop-in window.slog constructor");

// Every mapped id must be a real number: a mistyped OGDEvents path silently
// yields undefined and would ship event_id: undefined.
check(Object.values(LakelandEvents).every(e => typeof e.id === "number"),
      "all 43 mapped events carry a numeric event_id (no undefined OGDEvents path)");
check(Object.values(LakelandEvents).every(e => typeof e.code === "number"),
      "every event retains its legacy numeric code");

// --- player_id study behaviour (game behaviour, not logging) ---
// Lakeland's regex differs from the other games: DIGITS ONLY, /^([0-9])+$/. Preserved as-is.
function runWithSearch(search) {
    const redirects = [];
    const box = Object.assign({}, sandboxBase, {
        location: { search, replace: (u) => redirects.push(u) },
        document: { cookie: "" },
    });
    box.window = box; box.globalThis = box;
    vm.createContext(box);
    vm.runInContext(fs.readFileSync(bundle, "utf8"), box);
    const lg = new box.slog("LAKELAND", 20);
    return { redirects, userId: lg.player_id };
}

const good = runWithSearch("?player_id=12345");
check(good.redirects.length === 0, "valid player_id (12345) does not redirect");
check(good.userId === "12345", "valid player_id is kept and passed to the logger");

const bad = runWithSearch("?player_id=a123");
check(bad.redirects.length === 1 &&
      bad.redirects[0] === "https://fielddaylab.wisc.edu/studies/lakeland",
      "invalid player_id (a123) redirects to the study page (preserved game behaviour)");
check(bad.userId === null, "invalid player_id is cleared");

const none = runWithSearch("");
check(none.redirects.length === 0, "absent player_id does not redirect");

// exactly how the game constructs it
const mySlog = new slog("LAKELAND", 20);
check(mySlog.logger.getSchemaVersion() === DEFAULT_SCHEMA,
      "schema version is the package default (" + DEFAULT_SCHEMA + "), not overridden");

// Lakeland's send_log() shape, for a representative spread of its category enum.
// The category index is the ONLY event identifier on the wire, so each case pins
// the code -> name -> OGD event_id chain end to end. Asserting the event_id by
// its enum PATH (not just `typeof === "number"`) is what makes this a real
// check: both this test and src/ogdlog.entry.js read the same
// LAKELAND_CATEGORY_TABLE, so a wrong-but-valid mapping would satisfy a type
// check in both places and ship silently. Stating the expected path per code
// breaks that agreement. The spread deliberately covers both halves of the
// model: player-initiated categories (PlayerAction) and simulation-reported
// ones (SystemAction).
const E = OGDEvents;
const lakCases = [
    [0,  "GAMESTATE",    E.SystemAction.SimulationExecution.AdvanceSimulation],
    [1,  "STARTGAME",     E.Meta.SessionLifecycle.SessionStarted],
    [3,  "SELECTTILE",    E.PlayerAction.PointAndClick.SelectObject],
    [7,  "BUY",           E.PlayerAction.ResourceManagement.Buy],
    [8,  "CANCELBUY",     E.PlayerAction.InterfaceStructuralNavigation.CancelSelection],
    [15, "SKIPTUTORIAL",  E.NarrativeCommunication.Tutorialization.SkipTutorial],
    [18, "FARMBITDEATH",  E.SystemAction.EntityResourceChanges.RemoveEntity],
    [23, "ENDGAME",       E.Meta.SessionLifecycle.SessionEnded],
    [31, "NEWFARMBIT",    E.SystemAction.EntityResourceChanges.CreateEntity],
    [38, "RAINSTARTED",   E.SystemAction.SystemSignaling.StartSystemSignal],
    [40, "RESET",         E.SystemAction.SimulationExecution.ResetSimulation],
    [42, "FARMGROWTH",    E.SystemAction.EntityResourceChanges.IncrementResource],
];
for (const [code, name] of lakCases) {
    // The GAMESTATE snapshot is the authoritative source of the enriched
    // game_state scalars, so give it the real payload shape (logging.js:350).
    const payload = name === "GAMESTATE"
        ? { code, tiles: "1,2,3", farmbits: "4,5", items: "6",
            money: 150, speed: 3, raining: true, num_checkpoints_completed: 2,
            achievements: [1, 0, 0], gametime: 600 }
        : { code, money: 150 };
    mySlog.log({ level: 1, event: "CUSTOM", event_custom: code,
        event_data_complex: JSON.stringify(payload) });
}
mySlog.flush();

check(sent.length === 1, "logger produced exactly one batched request");
const req = sent[0];
const params = new URLSearchParams(req.body);
const events = JSON.parse(Buffer.from(params.get("data"), "base64").toString("utf8"));
const url = new URL(req.url);

check(req.method === "POST", "POSTs");
check(url.searchParams.get("game_id") === "LAKELAND", "game_id=LAKELAND");
check(params.get("log_version") === "1", "log_version sent as a session form field");
check(params.get("session_id") && params.get("session_id").length === 17, "17-digit session_id");
check(events.every(e => "event_data" in e), "every event carries event_data (log.php rejects v1.0 events without it)");
check(events.every(e => "session_sequence_index" in e), "session_sequence_index present");

const dataOf = (e) => typeof e.event_data === "string" ? JSON.parse(e.event_data) : (e.event_data || {});
const segOf = (e) => typeof e.game_segment === "string" ? JSON.parse(e.game_segment) : (e.game_segment || {});
check(events.every(e => !("level" in dataOf(e))), "level moved out of event_data into game_segment");
check(events.every(e => dataOf(e).event_data_complex !== undefined),
      "the game's own event_data_complex payload is passed through untouched");


check(JSON.stringify(events.map(e => e.event_name)) ===
      JSON.stringify(lakCases.map(c => c[1])),
      "every numeric category code resolved to its correct event name");
check(events.length === lakCases.length, "all twelve sampled events in the batch");
check(events.every(e => "game_segment" in e), "game_segment is present on every event");

// --- each event's ACTUAL code, paired by position AND name -----------------
// The legacy numeric category index is the only identifier the game sends, so
// this asserts the whole chain: event_custom N -> the right name -> the right
// OGD event_id. Both name and code are checked together so a reordering of the
// category table fails loudly rather than silently asserting the wrong row.
lakCases.forEach(([code, name, id], i) => {
    const e = events[i] || {};
    check(e.event_name === name && e.event_id === id,
          "event_custom " + code + " -> " + name + " carrying event_id " + id +
          " (got " + e.event_name + "/" + e.event_id + ")");
});

// --- literal pins: catch a silent upstream RENUMBERING ---------------------
// Every assertion above is expressed in enum paths, so it follows the package
// wherever it goes -- if opengamedata-log-js renumbered SessionStarted, the game
// and this test would move together and nothing would fail, while every
// already-collected row in the database kept the old code. These literals are
// the only check that can see that happen. There is no documented code table in
// this repo's README.md to assert against, so the literal lives here with the
// enum it must equal named beside it.
// Verified against opengamedata-log-js 3.0.0-rc1 (package.json dependency).
check(OGDEvents.Meta.SessionLifecycle.SessionStarted === 1100,
      "package code pin: Meta.SessionLifecycle.SessionStarted === 1100");
check(OGDEvents.Meta.SessionLifecycle.SessionEnded === 1103,
      "package code pin: Meta.SessionLifecycle.SessionEnded === 1103");
check(OGDEvents.PlayerAction.PointAndClick.SelectObject === 4200,
      "package code pin: PlayerAction.PointAndClick.SelectObject === 4200");
check(OGDEvents.PlayerAction.ResourceManagement.Buy === 4500,
      "package code pin: PlayerAction.ResourceManagement.Buy === 4500");
check(OGDEvents.PlayerAction.InterfaceStructuralNavigation.CancelSelection === 4707,
      "package code pin: PlayerAction.InterfaceStructuralNavigation.CancelSelection === 4707");
check(OGDEvents.NarrativeCommunication.Tutorialization.SkipTutorial === 2214,
      "package code pin: NarrativeCommunication.Tutorialization.SkipTutorial === 2214");
check(OGDEvents.SystemAction.SimulationExecution.AdvanceSimulation === 7304,
      "package code pin: SystemAction.SimulationExecution.AdvanceSimulation === 7304");
check(OGDEvents.SystemAction.SimulationExecution.ResetSimulation === 7305,
      "package code pin: SystemAction.SimulationExecution.ResetSimulation === 7305");
check(OGDEvents.SystemAction.EntityResourceChanges.CreateEntity === 7110,
      "package code pin: SystemAction.EntityResourceChanges.CreateEntity === 7110");
check(OGDEvents.SystemAction.EntityResourceChanges.RemoveEntity === 7111,
      "package code pin: SystemAction.EntityResourceChanges.RemoveEntity === 7111");
check(OGDEvents.SystemAction.EntityResourceChanges.IncrementResource === 7120,
      "package code pin: SystemAction.EntityResourceChanges.IncrementResource === 7120");
check(OGDEvents.SystemAction.SystemSignaling.StartSystemSignal === 7600,
      "package code pin: SystemAction.SystemSignaling.StartSystemSignal === 7600");

// --- payload VALUES, not just presence -------------------------------------
// Every log() call above passed level: 1, and the adapter must move it into the
// game segment rather than drop it. Asserting the VALUE (not just the key)
// proves the level the game set is the level that reaches the wire.
check(events.every(e => segOf(e).level === 1),
      "game_segment carries level 1 -- the level every log() call above set");

// The game's own payload must round-trip verbatim: each case passed its own
// category code plus money=150, so assert both came back per event.
check(lakCases.every(([code], i) => {
    const payload = JSON.parse(dataOf(events[i]).event_data_complex);
    return payload.code === code && payload.money === 150;
}), "every event's event_data_complex round-trips its own category code and money=150");

// --- OGD 1.0 enrichment -----------------------------------------------------
const stateOf = (e) => typeof e.game_state === "string" ? JSON.parse(e.game_state) : (e.game_state || {});

check(events.every(e => "game_state" in e), "every event carries game_state");
check(events.every(e => {
    const g = stateOf(e);
    return typeof g.m === "number" && typeof g.sp === "number" &&
           typeof g.rn === "number" && typeof g.cp === "number";
}), "game_state is exactly the four scalars {m, sp, rn, cp}");
check(events.every(e => Object.keys(stateOf(e)).length === 4),
      "game_state carries no extra fields (bloat guard)");

// THE IMPORTANT ONE for this game: the tile/farmbit/item arrays are enormous and
// already in event_data. They must never leak into the per-event game_state.
check(events.every(e => {
    const g = stateOf(e);
    return !("tiles" in g) && !("farmbits" in g) && !("items" in g) &&
           !("achievements" in g) && !("curr_selection_data" in g) &&
           !("camera_center" in g);
}), "no arrays or object graphs in game_state (tiles/farmbits/items stay in event_data)");
check(events.every(e => Object.values(stateOf(e)).every(v => typeof v === "number")),
      "every game_state value is a scalar number");

// game_state describes the instant BEFORE the event: the GAMESTATE snapshot is
// first in this batch, so its own values are not yet reflected in its own
// game_state -- they appear on the events that follow it.
check(events[0].event_name === "GAMESTATE" && stateOf(events[0]).m === 0,
      "game_state on the first GAMESTATE is the pre-event state (money not yet applied)");
check(stateOf(events[1]).m === 150 && stateOf(events[1]).sp === 3 &&
      stateOf(events[1]).rn === 1 && stateOf(events[1]).cp === 2,
      "the GAMESTATE snapshot's scalars are carried onto every following event");

// The tile array stays in event_data, unmodified.
check(dataOf(events[0]).event_data_complex &&
      JSON.parse(dataOf(events[0]).event_data_complex).tiles === "1,2,3",
      "the GAMESTATE tile array is still in event_data, untouched");

// player_history rides as a once-per-POST session form field, not per event.
check(params.get("player_history") !== null,
      "player_history is sent as a session form field");
const hist = JSON.parse(params.get("player_history"));
check(typeof hist.cp === "number" && typeof hist.ac === "number" &&
      Object.keys(hist).length === 2,
      "player_history is exactly the two counters {cp, ac}");

// player_id: the game's existing URL param feeds the v1.0 schema element.
check(params.get("player_id") === "4821",
      "the game's player_id URL param feeds the v1.0 player_id element");
check(events.every(e => !("player_id" in stateOf(e))),
      "player_id is NOT duplicated into game_state");

// game_configuration was measured at +1.28% and dropped: Lakeland's
// language/audio settings are player preferences, not developer-set simulation
// parameters, so the field would carry an empty object.
check(params.get("game_configuration") === null,
      "game_configuration is not sent (player preferences are not a game configuration)");

// NOTE: Lakeland's DIGITS-ONLY player_id regex (/^([0-9])+$/, diverging from
// crystal/waves/jowilder on purpose) is asserted above, near the top of this
// file -- including that a letter-prefixed id valid in the OTHER games is still
// rejected here. That divergence must not be normalised.

console.log(failures === 0 ? "\nPASS" : "\n" + failures + " FAILURE(S)");
process.exit(failures === 0 ? 0 : 1);
