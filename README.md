# Lakeland

## Logging Events

Lakeland logs through the [opengamedata-log-js](https://github.com/opengamedata/ogd-log-js)
package (`3.0.0-rc1`), emitting the **OpenGameData 1.0 event schema**. The
endpoint and schema version are inherited from the package and are not set by
the game.

Every event still funnels through `send_log()` in `src/logging.js`, and the
`log_data` object is preserved verbatim inside `event_data` as
`event_data_complex`, so every query written against the simplelog era still
resolves. The per-category payload documentation below is unchanged.

### OGD 1.0 data schema

Elements the game populates, beyond the required
`game_id` / `session_id` / `timestamp` / `source_version` / `schema_version` / `log_version`:

| Element | Scope | Value |
| --- | --- | --- |
| `event_id` | per event | Standard catalog code; see [Event Categories](#event-categories) |
| `event_name` | per event | The `LOG_CATEGORY_*` name for the event's index |
| `event_data` | per event | The original `log_data`, verbatim, as `event_data_complex` |
| `game_segment` | per event | `{ "level": <int> }` |
| `game_state` | per event | `{ "m", "sp", "rn", "cp" }` — see below |
| `game_time` | per event | Seconds since session start (set by the package) |
| `session_sequence_index` | per event | Event ordinal within the session (set by the package) |
| `player_id` | per session | The `player_id` URL parameter, when present (see [Study recruitment](#study-recruitment)) |
| `player_history` | per session | `{ "cp": <int>, "ac": <int> }` — see below |
| `platform` | per session | `{ "user_agent": "..." }` (set by the package) |

Not sent: `game_configuration` (Lakeland's language and audio settings are
*player* preferences, not developer-set simulation parameters, so the field
would carry an empty object), `condition`, `instance_id`,
`authoritative_timestamp`, `private_metadata`.

#### `game_state` — how the farm was doing, just before the event

Lakeland's situation is the reverse of the other Yard games: it already sends a
great deal of state, but **only inside the periodic `gamestate` snapshot**
(category 0). Every other event — a buy, a harvest, a click — carried no
indication of how the farm was doing when it happened, so interpreting one meant
joining back to the previous snapshot.

| Key | Type | Meaning |
| --- | --- | --- |
| `m` | int | Money. |
| `sp` | int | Simulation speed. |
| `rn` | 0 \| 1 | 1 while it is raining. |
| `cp` | int | Checkpoints completed. |

**Four scalars, and nothing else.** The `tiles`, `farmbits` and `items` arrays
are deliberately *excluded*: they are already in `event_data`, they are
thousands of characters each, and the standard explicitly warns against object
graphs in `game_state`. A smoke-test assertion enforces this — if any array ever
leaks into `game_state`, the test fails.

The values are read out of the `gamestate` payloads (and the `moneyrate`,
`speed`, `rainstarted` and `rainstopped` events) as they pass through the
logging shim, so `src/logging.js` needed no changes. Between snapshots the
value is the last one the game reported, which is the correct semantics for
`game_state`: the state at the instant before the event, to the precision the
game itself publishes.

#### `player_history` — cumulative progress

| Key | Type | Meaning |
| --- | --- | --- |
| `cp` | int | Checkpoints completed. |
| `ac` | int | Achievements earned. |

#### Measured cost — and why this game needs two numbers

Enrichment was gated on a measurement, not an estimate: `make bytes` replays a
representative session through both the branch-head and the enriched bundle and
sums the real captured POST bodies.

Lakeland's event sizes are extremely skewed, so a single mean is misleading.
Measured distribution over the baseline session:

| | bytes |
| --- | --- |
| median POST | 604 |
| median excluding `gamestate` | 602 |
| smallest / largest POST | 564 / 49,654 |
| **6 `gamestate` events as a share of all session bytes** | **65.21%** |

A handful of enormous snapshots carry two thirds of the traffic. That *flatters*
any fixed-size addition, so two figures are reported:

| | baseline | enriched | delta |
| --- | --- | --- | --- |
| whole session | 456,688 | 483,971 | **+5.97%** |
| **excluding `gamestate` (the typical event)** | 158,898 | 185,461 | **+16.72%** |

**The 20% gate is applied to +16.72%**, the conservative figure, not the
flattering +5.97%. Quoting 5.97% would be true and misleading: it only looks
that cheap because it is diluted by payloads the change does not touch. For the
events an analyst actually reads one at a time, enrichment costs 16.72%.

Per field, probed against the baseline over the whole session: `game_state`
+3.57%, `player_history` +3.10%. `game_configuration` measured +1.28% for an
empty object and was dropped.

Representative session: 1 STARTGAME + 6 `gamestate` snapshots + 3 CHECKPOINT +
the interaction and simulation mix (selects, buys, road builds, harvests, milk
and poop, eating, emotes, rain, achievements, counters) + 1 ENDGAME = 225
events. Simulation-reported events are the most frequent category, as in real
play.

#### Study recruitment

A `player_id` URL parameter is validated against **`/^([0-9])+$/` — digits
only**. This **deliberately diverges** from crystal, waves and jowilder, which
accept `/^([a-zA-Z][0-9]{3})$/`; the divergence is preserved, not normalised,
and a smoke-test assertion checks that a letter-prefixed id valid in those games
is still rejected here. An invalid value **redirects the browser** to
`https://fielddaylab.wisc.edu/studies/lakeland`. This is game behaviour. A valid
value feeds the 1.0 `player_id` element directly — it is not duplicated into
`game_state`.

#### Bugs
1. There would be 'grave' entries from farmbitdeaths that gives nulls. E.g. [0,0,null,null,null]. The bug doesn't come from normal in-game deaths, the last farmbit death or resetting the game.
2. (FIXED) Game resets don't always function as expected and there have been reset logs that are not followed by startgame events.

#### Version Log
Versions:
1. Alpha
2. Original Version
3. Change itemusechange: remove mark, add prev_mark (introduced bug fixed in v9). Also removed mark from selectitem because its already contained in the item data short. (8/13/2019)
4. Remove gzipping. (8/13/2019)
5. Restructure speed logs. Old version only logged manual speed changes. New version logs automatic and manual speed changes with a boolean "manual" as 1 if manually changed and 0 otherwise. (8/14/2019)
6. Add num milk/food/poop produced into the gamestate log. (8/15/2019)
7. Change num milk/food/poop produced from "since beginning of game" to "since last gamestate log". (8/21/2019)
8. Add fields for continue, language, audio, and fullscreen in the gamestart. Also now logs endgame when a player dies in addition to when a player exits the page. (8/22/2019)
9. Fix bug in itemusechange. Previously the itemusechange log did not include a label "item" for the "item" field. Now it does. (9/4/2019)
10. Simple log now sends player_id (if present) from the URL to log.php (9/24/2019)
11. Introduces log indices 24-29. Removes history logs. Changes emote history into separate emote logs. Produced logs now in separate logs. New logs for bloom and farmfail. (10/16/2019)
12. Introduces log index 30, debug. Also fixes an issue where gamestate's curr_selection_data key would not exist. (Detailed_data would not send a return value if the inspector is not open, and the key would not be assigned a value. Now it returns [] if the inpsector is not open). (10/22/2019)
13. Introduces log index 31, newfarmbit. Also now always sends a "gamestate" log immediately after any "startgame" log (10/23/2019)
14. Small typo fix. Previously the fullness desperate emote (I NEED FOOD!) did not match the logging category (I NEED FOOD). For v13 logs, please reassign any null (index=0) emotes to fullness desperate (index=2) emotes. (10/30/2019)
15. Add placement_valid to each buy hover (11/1/2019).
16. For these changes, use v18+. Introduces log indices 32-34: 32. [availablefood](#availablefood), [moneyrate](#moneyrate), and [sadfarmbits](#sadfarmbits). This logs food available, money rate and sadness of the farmbits, respectively (8/12/2020).
17. For these changes, use v18+. Introduces log index 35: [lakenutrition](#lakenutrition).
18. Introduces log indices 36-40: [salestart](#salestart), [saleend](#saleend), [rainstarted](#rainstarted), [eatfood](#eatfood), and [reset](#reset). 36-37: This logs the farmbit selling, the item sold, and the worth. The farmbit and item leave the field during salestart, and the money is added to total money when the farmbit returns without the item at saleend. This fully deprecates emote_sale in [emotes](#Emotes). 38: This event signals when rain has started. 39: This event logs the farmbit eating and the food eaten. 40: This event signals when the game is about to reset, and is followed by a gamestate log (8/14/2020).
19. Changed the field on [moneyrate](#moneyrate) of money to be the actual amount of money of the player instead of the rate. (gg.advisors.money_rate to gg.money). (9/8/2020)
20. Commented out reset (buggy on the layout/positioning). (10/30/2020)
21. Uncommented a line of code in the logging file that removes the reset enum. Also, shifted farmgrowth enum from 42 to 41.
22. Commented out emote logging entirely. (8/5/2025)

### Event Categories

`event_custom` (the index) is the wire value `send_log()` sends; `event_id` is
the standard catalog code the logger attaches. The index order is fixed by the
`LOG_CATEGORY_*` enum in `src/logging.js` and must not be reordered.

> Corrected in the 1.0 round: the previous version of this list omitted
> `count` (41) and therefore mislabelled `farmgrowth` as 41 when the enum
> assigns it 42. The codes below are read directly out of the built bundle.

| index | Event | `event_id` | Standard catalog type |
| --- | --- | --- | --- |
| 0 | [gamestate](#gamestate) | 7304 | SystemAction → SimulationExecution → AdvanceSimulation |
| 1 | [startgame](#startgame) | 1100 | Meta → SessionLifecycle → SessionStarted |
| 2 | [checkpoint](#checkpoint) | 3000 | Segmentation → GlobalGameplaySegments → StartGlobalSegment |
| 3 | [selecttile](#selecttile) | 4200 | PlayerAction → PointAndClick → SelectObject |
| 4 | [selectfarmbit](#selectfarmbit) | 4200 | PlayerAction → PointAndClick → SelectObject |
| 5 | [selectitem](#selectitem) | 4200 | PlayerAction → PointAndClick → SelectObject |
| 6 | [selectbuy](#selectbuy) | 4705 | PlayerAction → InterfaceStructuralNavigation → SelectItem |
| 7 | [buy](#buy) | 4500 | PlayerAction → ResourceManagement → Buy |
| 8 | [cancelbuy](#cancelbuy) | 4707 | PlayerAction → InterfaceStructuralNavigation → CancelSelection |
| 9 | [roadbuilds](#roadbuilds) | 4101 | PlayerAction → PuzzleConstructedResponse → PlaceObjectValid |
| 10 | [tileuseselect](#tileuseselect) | 4205 | PlayerAction → PointAndClick → UseObject |
| 11 | [itemuseselect](#itemuseselect) | 4205 | PlayerAction → PointAndClick → UseObject |
| 12 | [togglenutrition](#togglenutrition) | 4709 | PlayerAction → InterfaceStructuralNavigation → ToggleOverlay |
| 13 | [toggleshop](#toggleshop) | 4709 | PlayerAction → InterfaceStructuralNavigation → ToggleOverlay |
| 14 | [toggleachievements](#toggleachievements) | 4709 | PlayerAction → InterfaceStructuralNavigation → ToggleOverlay |
| 15 | [skiptutorial](#skiptutorial) | 2214 | NarrativeCommunication → Tutorialization → SkipTutorial |
| 16 | [speed](#speed) | 4603 | PlayerAction → Simulation → AdjustParameter |
| 17 | [achievement](#achievement) | 2310 | NarrativeCommunication → PositiveFeedback → StartPositiveFeedback |
| 18 | [farmbitdeath](#farmbitdeath) | 7111 | SystemAction → EntityResourceChanges → RemoveEntity |
| 19 | [blurb](#blurb) | 2010 | NarrativeCommunication → Narration → StartNarration |
| 20 | [click](#click) | 4200 | PlayerAction → PointAndClick → SelectObject |
| 21 | [rainstopped](#rainstopped) | 7601 | SystemAction → SystemSignaling → EndSystemSignal |
| 22 | [history](#history) | 7304 | SystemAction → SimulationExecution → AdvanceSimulation |
| 23 | [endgame](#endgame) | 1103 | Meta → SessionLifecycle → SessionEnded |
| 24 | [emote](#emote) | 7600 | SystemAction → SystemSignaling → StartSystemSignal |
| 25 | [farmfail](#farmfail) | 7602 | SystemAction → SystemSignaling → ChangeSystemSignal |
| 26 | [bloom](#bloom) | 7602 | SystemAction → SystemSignaling → ChangeSystemSignal |
| 27 | [farmharvested](#farmharvested) | 7120 | SystemAction → EntityResourceChanges → IncrementResource |
| 28 | [milkproduced](#milkproduced) | 7120 | SystemAction → EntityResourceChanges → IncrementResource |
| 29 | [poopproduced](#poopproduced) | 7120 | SystemAction → EntityResourceChanges → IncrementResource |
| 30 | [debug](#debug) | 7602 | SystemAction → SystemSignaling → ChangeSystemSignal |
| 31 | [newfarmbit](#newfarmbit) | 7110 | SystemAction → EntityResourceChanges → CreateEntity |
| 32 | [availablefood](#availablefood) | 7122 | SystemAction → EntityResourceChanges → UpdateCounter |
| 33 | [moneyrate](#moneyrate) | 7122 | SystemAction → EntityResourceChanges → UpdateCounter |
| 34 | [sadfarmbits](#sadfarmbits) | 7122 | SystemAction → EntityResourceChanges → UpdateCounter |
| 35 | [lakenutrition](#lakenutrition) | 7122 | SystemAction → EntityResourceChanges → UpdateCounter |
| 36 | [salestart](#salestart) | 7600 | SystemAction → SystemSignaling → StartSystemSignal |
| 37 | [saleend](#saleend) | 7601 | SystemAction → SystemSignaling → EndSystemSignal |
| 38 | [rainstarted](#rainstarted) | 7600 | SystemAction → SystemSignaling → StartSystemSignal |
| 39 | [eatfood](#eatfood) | 7121 | SystemAction → EntityResourceChanges → DecrementResource |
| 40 | [reset](#reset) | 7305 | SystemAction → SimulationExecution → ResetSimulation |
| 41 | [count](#count) | 7122 | SystemAction → EntityResourceChanges → UpdateCounter |
| 42 | [farmgrowth](#farmgrowth) | 7120 | SystemAction → EntityResourceChanges → IncrementResource |

Player-initiated categories map under `PlayerAction`; the simulation's own
reports map under `SystemAction`, which is why the farm's output events
(`farmharvested`, `milkproduced`, `poopproduced`, `farmgrowth`) share
`IncrementResource` and the various counters share `UpdateCounter`.


### Enumerators and Constants
1. [Event Categories](#EventCategories)
1. [Emotes](#Emotes)
1. [Buys](#Buys)
1. [Names](#Names)
1. [Speed](#SpeedConst)
1. [Achievements](#Achievements)
1. [Tutorials](#Tutorials)
1. [Thing Type](#Thing_Type)
1. [Inspector Content](#InspectorContent)
1. [Text Type](#TextType)
1. [Advisor Type](#AdvisorType)
1. [Tile Type](#TileStates)
1. [Tile Type](#TileType)
1. [Job Type](#JobType)
1. [Item Type](#ItemType)
1. [Job State](#JobState)
1. [Farmbit State](#FarmbitState)
1. [Farmbit Need](#FarmbitNeed)
1. [Direction](#Direction)
1. [Mark](#Mark)

### Data Structures
1. [Camera Move](#CameraMove)
1. [Data Short](#DataShort)
1. [Data Matrices](#DataMatrices)

### Built With
1. [Browserify, Pako](#BuiltWith)

<a name="gamestate"/>

## Event Categories
#### gamestate (index=0)
See [parsing data matrices](#ParsingDataMatrices) for an example of how to parse the tiles, farmbits, and items in python.


| Key | Value | Description |
| --- | --- | --- |
| tiles | uint8_tile_array().join() | Tile [data matrix](#DataMatrices). Note: Does not include tx,ty of each tile because all the tiles are sorted by position.   |
| farmbits | uint8_farmbit_array().join() | Farmbit [data matrix](#DataMatrices).   |
| items | uint8_item_array().join() | Item [data matrix](#DataMatrices).  |
| money | gg.money | current money  |
| speed | gg.speed |  current game speed (see [Speed](#SpeedConst)) |
| achievements | achievements |A boolean array of whether the player has gotten the [achievement](#Achievements) at that index.   |
| num_checkpoints_completed | get_num_checkpoints_completed() | Number of tutorials began + number of tutorial ended. Includes tutorials skipped.   |
| raining | gg.b.raining | Boolean - currently raining or not.  |
| curr_selection_type | gg.inspector.detailed_type |Current selection [inspector content](#InspectorContent) index. (Note that because the game currently (as of 7/25) logs gamestate only after buys, this will always be the type of tile.)  |
| curr_selection_data | detailed_data() | SelectFarmbit/SelectItem/SelectTile data, depending on the curr_selection_type. (Warning: Prior to v12, this field will not exist if current_selection_type is 0, i.e. there is nothing selected.)  |
| camera_center | prev_center_txty | Tile that the game is currently centered on.  |
| gametime | time | Metric to count speed-adjusted time. Based on number of ticks. |
| timestamp | now | current client time  |
| num_food_produced | num_food_produced_since_last_gamestate_log | total number of food produced (not bought) since the last gamestate log |
| num_poop_produced | num_poop_produced_since_last_gamestate_log | total number of poop produced (not bought) since the last gamestate log |
| num_milk_produced | num_milk_produced_since_last_gamestate_log | total number of milk produced (not bought) since the last gamestate log |

<a name="startgame"/>

#### startgame (index=1)
Note: In continues, games will first generate farmbits ([newfarmbit](#newfarmbit)) before sending a [startgame](#startgame) log.

| Key | Value | Description |
| --- | --- | --- |
| tile_states | tile_states | 2500 element array of tile state indices.  |
| tile_nutritions | tile_nutritions |   2500 element array of tile nutritions on a scale 0-255. | 
| continue | gg.continue_ls ? 1: 0 | 1/0 boolean to indicate whether the player continued or not |
| language | english, espanol, or deutsche | language of the game  |
| audio | AUDIO ? 1: 0 | 1/0 boolean to indicate whether audio was toggled on or not |
| fullscreen | g.scenes[1].fullscreen_toggle.on ? 1:  | 1/0 boolean to indicate whether the game was toggled into fullscreen whether or not |

<a name="checkpoint"/>

#### checkpoint (index=2)
Checkpoints are the google analytics events. As of 8/14/19 these are always tutorial begins and ends. See [tutorials](#Tutorials).

| Key | Value | Description |
| --- | --- | --- |
| event_category | arguments[2]  | Always (as of 8/14/19) begin or end |
| event_label  |  arguments[2]  | Tutorial name. For example, the name of the tutorial that teaches the player how to build a house is called "build_a_house" |
| event_type  | arguments[1]  | Always (as of 8/14/19) tutorial |
| blurb_history | flush_blurb_history(now) |  List of client time relative to now for each blurb popup. (Blurbs are now logged here instead of the [blurb](#blurb) event.) | 
| client_time | now | current client time  |

<a name="selecttile"/>

#### selecttile (index=3)
Note: Selections may happen automatically by advisors in the tutorials.

| Key | Value | Description |
| --- | --- | --- |
| tile | tile_data_short(t) | Tile information reduced to an array. See [Data Short](#DataShort).  |
| marks | t.marks | Tile [mark indices](#Mark).  | 

<a name="selectfarmbit"/>

#### selectfarmbit (index=4)
Note selections may happen automatically by advisors in the tutorials.

| Key | Value | Description |
| --- | --- | --- |
| farmbit | farmbit_data_short(f) | Farmbit information reduced to an array. See [Data Short](#DataShort).  | 

<a name="selectitem"/>

#### selectitem (index=5)
Note selections may happen automatically by advisors in the tutorials. Mark is no longer necessary to send, as it is contained within item's data_short.

| Key | Value | Description |
| --- | --- | --- |
| item | item_data_short(it) | Item information reduced to an array. See [Data Short](#DataShort).   |
| *deprecated as of v3* mark | it.mark | Item [mark index](#Mark).  | 

<a name="selectbuy"/>

#### selectbuy (index=6)
| Key | Value | Description |
| --- | --- | --- |
| buy | buy | [Buy index](#Buys).   |
| cost | gg.shop.buy_cost(buy) | Cost of buy  |
| curr_money | gg.money | Current money  |
| success | gg.money>=gg.shop.buy_cost(buy) | Boolean. Whether the buy can be selected or not. (Cannot select a buy that cannot be paid for.)  |

<a name="buy"/>

#### buy (index=7)
Note: Buys are logged whether the buy was a success or not.

| Key | Value | Description |
| --- | --- | --- |
| buy | gg.shop.selected_buy | [Buy index](#Buys).  |
| tile | tile_data_short(gg.b.hover_t) | [Data Short](#DataShort) for the tile the buy will be placed on.   |
| success | gg.b.placement_valid(gg.b.hover_tgg.shop.selected_buy) | Boolean. Whether the buy can be put on the tile. If not, buy fails.  |
| buy_hovers | flush_buy_hovers(now) |  List of tile [Data Short](#DataShort) appended with placement_valid (boolean denoting whether player can build in that tile, only sent in logging v15+) and client time before now for each hovered tile since either selectbuy log or the previous buy log. | 
| client_time | now | current client time  |


<a name="cancelbuy"/>

#### cancelbuy (index=8)
| Key | Value | Description |
| --- | --- | --- |
| selected_buy | buy | [Buy index](#Buys).  |
| cost | gg.shop.buy_cost(buy) | Cost of buy.  |
| curr_money | gg.money | Current money.  |
| buy_hovers | flush_buy_hovers(now) |  List of tile [Data Short](#DataShort) appended with client time before now for each hovered tile since either selectbuy log or the previous buy log. | 
| client_time | now | current client time  |

<a name="roadbuilds"/>

#### roadbuilds (index=9)
| Key | Value | Description |
| --- | --- | --- |
| road_builds | flush_road_hovers(now) |  List of tile [Data Short](#DataShort) appended with client time before now for each tile a road was built on. | 
| client_time | now | current client time  |

<a name="tileuseselect"/>

#### tileuseselect (index=10)
Note that this log occurs even when the player selects the current use/mark, i.e. produced corn 1 sell->sell.

| Key | Value | Description |
| --- | --- | --- |
| tile | tile_data_short(t) | Tile information reduced to an array. See [Data Short](#DataShort).  |
| marks | t.marks |  Tile [mark indices](#Mark). | 

<a name="itemuseselect"/>

#### itemuseselect (index=11)
Note that this log occurs even when the player selects the current use/mark, i.e.corn sell->sell.

| Key | Value | Description |
| --- | --- | --- |
| item | item_data_short(it) | Item information reduced to an array. See [Data Short](#DataShort).  |
| prev_mark | self.prev_item_use | Item's previous [mark index](#Mark).  |

<a name="togglenutrition"/>

#### togglenutrition (index=12)
| Key | Value | Description |
| --- | --- | --- |
| to_state | gg.b.nutrition_view | 1 if nutrition view is being turned on, 0 if turned off.  |
| tile_nutritions | nutrition_array() |  2500 element array of tile nutritions on a scale 0-255. | 

<a name="toggleshop"/>

#### toggleshop (index=13)
| Key | Value | Description |
| --- | --- | --- |
| shop_open | gg.shop.open | 1 if the shop view is being opened, 0 if closed.  | 

<a name="toggleachievements"/>

#### toggleachievements (index=14)
| Key | Value | Description |
| --- | --- | --- |
| achievements_open | gg.achievements.open | 1 if the achievement view is being opened, 0 if closed.  | 


<a name="skiptutorial"/>

#### skiptutorial (index=15)
Note: Tutorial checkpoints will be logged regardless of if the tutorial is skipped or not.

| Key | Value | Description |
| --- | --- | --- |
|(none)  |   | Event itself indicates that the player skipped a tutorial (the tutorial skipped is the last tutorial event logged). |

<a name="speed"/>

#### speed (index=16)
| Key | Value | Description |
| --- | --- | --- |
| cur_speed | gg.speed | To [speed](#SpeedConst) index.  |
| prev_speed | speed | From [speed](#SpeedConst) index.  | 
| manual | manual_speed_bool | bool: 1 if speed was manually changed, 0 if not | 

<a name="achievement"/>

#### achievement (index=17)
| Key | Value | Description |
| --- | --- | --- |
| achievement | i | [Achievement](#Achievements) index.  | 

<a name="farmbitdeath"/>

#### farmbitdeath (index=18)
| Key | Value | Description |
| --- | --- | --- |
| farmbit | farmbit_data_short(f) | Dead farmbit's information reduced to an array. See [Data Short](#DataShort). |
| grave | tile_data_short(f.home) | Tile data short of dead farmbit's home. Note that this tile has now changed from type home to type grave (See [tile type](#TileType).)| 

<a name="blurb"/>

#### blurb (index=19)
(not currently implemented. See blurb_history under [checkpoint](#checkpoint).)
Note: a blurb is an utterance from an advisor.

| Key | Value | Description |
| --- | --- | --- |
|(none)  |   | Event itself indicates that the player clicked to the next blurb in a tutorial etc. (the tutorial itself is the last tutorial event logged). |


<a name="click"/>
(not currently implemented)

#### click (index=20)
| Key | Value | Description |
| --- | --- | --- |
|(not currently implemented)  |   |  |


<a name="rainstopped"/>

#### rainstopped (index=21)
| Key | Value | Description |
| --- | --- | --- |
|(none)  |   | Log itself indicates that it was raining and the raining has now stopped. |

<a name="history"/>

#### history (index=22)
**Not included in versions 11+**

| Key | Value | Description |
| --- | --- | --- |
| client_time | now | current client time  |
| camera_history | flush_camera_history(now) | List of [camera moves](#CameraMove) since last history log. |
| emote_history | flush_emote_history(now) | List of 11 element sublists: [[farmbit](#DataShort), [emote index](#Emotes), time before client_time (negative number)] emotes since last history log.  | 

<a name="endgame"/>

#### endgame (index=23)
| Key | Value | Description |
| --- | --- | --- |
|(none)  |   | Log itself indicates the player has left the game page. Seperate history and gamestate logs are sent.  |

<a name="emote"/>

#### emote (index=24) (DEPRECATED)
*Introduced in v11.*
*Removed in v22*

| Key | Value | Description |
| --- | --- | --- | 
| farmbit | farmbit_data_short(t) | Data of the farmbit that made the emote. See [Data Short](#DataShort).  |
| emote_enum | emote_id | See [emotes](#Emotes).  | 

<a name="farmfail"/>

#### farmfail (index=25)
*Introduced in v11.*
Occurs when a growing farm's nutrition turns from pink to black (*nutrition < nutrition_desperate*).

| Key | Value | Description |
| --- | --- | --- | 
| tile | tile_data_short(t) | Farm that failed. See [Data Short](#DataShort).  |
| marks | t.marks | Farm [mark indices](#Mark).  | 

<a name="bloom"/>

#### bloom (index=26)
*Introduced in v11.*
Occurs after rainfall for each lake tile that bloomed during the rain. Blooming is controlled by nutrition and defined as *nutrition > water_fouled_threshhold*, which is when the lake tile turns green.

| Key | Value | Description |
| --- | --- | --- | 
| tile | tile_data_short(t) | Data of the tile that bloomed. See [Data Short](#DataShort).  |
| marks | t.marks | Not relevant to lake tiles. Included for uniformity.  | 

<a name="farmharvested"/>

#### farmharvested (index=27)
*Introduced in v11.*
Occurs when a farmbit harvests a farm (and thus produces 2 corn).

| Key | Value | Description |
| --- | --- | --- | 
| tile | tile_data_short(t) | Farm that produced corn. See [Data Short](#DataShort).  |
| marks | t.marks | Tile [mark indices](#Mark).  | 

<a name="milkproduced"/>

#### milkproduced (index=28)
*Introduced in v11.*
Occurs when a dairy produces milk.

| Key | Value | Description |
| --- | --- | --- | 
| tile | tile_data_short(t) | Dairy that produced milk. See [Data Short](#DataShort).  |
| marks | t.marks | Tile [mark indices](#Mark).  | 

<a name="poopproduced"/>

#### poopproduced (index=29)
*Introduced in v11.*
Occurs when a dairy produces poop.

| Key | Value | Description |
| --- | --- | --- | 
| tile | tile_data_short(t) | Dairy that produced poop. See [Data Short](#DataShort).  |
| marks | t.marks | Tile [mark indices](#Mark).  | 

<a name="debug"/>

#### debug (index=30)
*Introduced in v12.*
Occurs when someone enters "spyparty" on the keyboard.

| Key | Value | Description |
| --- | --- | --- | 
| (none) |  | Event itself means that someone has used "spyparty" to enter debug mode. |

<a name="newfarmbit"/>

#### newfarmbit (index=31)
*Introduced in v13.*
Occurs when a new farmbit enters the game.
Note: In continues, games will first generate farmbits ([newfarmbit](#newfarmbit)) before sending a [startgame](#startgame) log.

| Key | Value | Description |
| --- | --- | --- | 
| farmbit | farmbit_data_short(t) | New farmbit. See [Data Short](#DataShort).  |

<a name="availablefood"/>

#### availablefood (index=32)
*Introduced in v16.*
Occurs every 5 seconds once the player buys food.

| Key | Value | Description |
| --- | --- | --- | 
| food | gg.food | Current amount of food available on board  |
| farmbit | gg.farmbits.length | Current number of farmbits on board  |
| food_perfarmbit | food/gg.farmbits.length \| 0 | number of food per farmbits on the board |

<a name="moneyrate"/>

#### moneyrate (index=33)
*Introduced in v16.*
Occurs every 5 seconds once the player buys a house.

| Key | Value | Description |
| --- | --- | --- | 
| money | gg.money | Money currently accumulated |
| rate | money/permin | Rate of money accumulation  |

<a name="sadfarmbits"/>

#### sadfarmbits (index=34)
*Introduced in v16.*
Occurs every 5 seconds once a farmbit enters the board.

| Key | Value | Description |
| --- | --- | --- | 
| sad | sad | Number of farmbits with joy status of DESPERATE  |
| farmbit | gg.farmbits.length | Current number of farmbits on board  |
| sad_perfarmbit | sad/gg.farmbits.length | Amount of sadness per farmbit  |

<a name="lakenutrition"/>

#### lakenutrition (index=35)
*Introduced in v17.*
Occurs every 5 seconds once rain falls to compute lake nutrition.

| Key | Value | Description |
| --- | --- | --- | 
| lake_pos_tile | gg.lake_nutes.length | Number of lake tiles on the board  |
| total_nutrition | gg.lake_nutes.reduce((a,b) => a + b, 0) | Total nutrition of the lake  |


<a name="salestart"/>

#### salestart (index=36)
*Introduced in v18.*
This logs the farmbit selling, the item sold, and the worth. The farmbit and item leave the field during salestart, and the money is added to total money when the farmbit returns without the item at saleend. This fully deprecates emote_sale in [emotes](#Emotes) (8/14/2020).

| Key | Value | Description |
| --- | --- | --- | 
| farmbit | farmbit_data_short(f) | Farmbit information reduced to an array. See [Data Short](#DataShort) |
| item | item_data_short(it)| Item information reduced to an array. See [Data Short](#DataShort)  |
| worth | worth | monetary value of the item to be sold |


<a name="saleend"/>

#### saleend (index=37)
*Introduced in v18.*
This logs the farmbit selling, the item sold, and the worth. The farmbit and item leave the field during salestart, and the money is added to total money when the farmbit returns without the item at saleend. This fully deprecates emote_sale in [emotes](#Emotes) (8/14/2020).
| Key | Value | Description |
| --- | --- | --- | 
| farmbit | farmbit_data_short(f) | Farmbit information reduced to an array. See [Data Short](#DataShort) |
| item | item_data_short(it)| Item information reduced to an array. See [Data Short](#DataShort)  |
| worth | worth | monetary value of the item sold |

<a name="rainstarted"/>

#### rainstarted (index=38)
*Introduced in v18.*
This logs when rain has started (8/14/2020).

| Key | Value | Description |
| --- | --- | --- | 
| (none)| |The log itself indicates that rain has started. |


<a name="eatfood"/>

#### eatfood (index=39)
*Introduced in v18.*
This logs the farmbit that ate an item. The item then leaves the screen (8/14/2020).

| Key | Value | Description |
| --- | --- | --- | 
| farmbit | farmbit_data_short(f) | Farmbit information reduced to an array. See [Data Short](#DataShort) |
| item | item_data_short(it)| Item information reduced to an array. See [Data Short](#DataShort)  |


<a name="reset"/>

#### reset (index=40)
*Introduced in v18.*
This logs when the player presses "Reset Game", followed by a "yes" confirmation when asked if they are sure. A gamestate log is logged immediately after (8/14/2020). (Currently being pulled out for the Fellowship meeting (10/30/2020))

| Key | Value | Description |
| --- | --- | --- | 
| (none)| |The log itself indicates that the game has recieved the signal to reset. |


<a name="farmgrowth"/>

#### farmfail (index=41)
*Introduced in v20.*
Occurs when a growing farm's nutrition turns from black to pink after in a [farmfail](#farmfail) state. (*nutrition > nutrition_desperate*).

| Key | Value | Description |
| --- | --- | --- | 
| tile | tile_data_short(t) | Farm that regained from a farmfail state. See [Data Short](#DataShort).  |
| marks | t.marks | Farm [mark indices](#Mark).  | 








## Enumerators and Constants

<a name="EventCategories"/>

#### Event Categories 
| Index | Name | Description |
| --- | --- | --- | 
|0| gamestate| |
|1| startgame| |
|2| checkpoint| |
|3| selecttile| |
|4| selectfarmbit| |
|5| selectitem| |
|6| selectbuy| |
|7| buy| |
|8| cancelbuy| |
|9| roadbuilds| |
|10| tileuseselect| |
|11| itemuseselect| |
|12| togglenutrition| |
|13| toggleshop| |
|14| toggleachievements| |
|15| skiptutorial| |
|16| speed| |
|17| achievement| |
|18| farmbitdeath| |
|19| blurb| |
|20| click| |
|21| rainstopped| |
|22| history| |
|23| endgame| |
|24| emote| |
|25| farmfail| |
|26| bloom| |
|27| farmharvested| |
|28| milkproduced| |
|29| poopproduced| |
|30| debug| |
|31| newfarmbit| |
|32| availablefood| |
|33| moneyrate| |
|34| sadfarmbits| |
|35| lakenutrition| |
|36| salestart| |
|37| saleend| |
|38| rainstarted| |
|39| eatfood| |
|40| reset| |
|41| farmgrowth| |

<a name="Emotes"/>

#### Emotes 
| Index | Name | Description |
| --- | --- | --- | 
|0| null | |
|1| fullness_motivated_txt | "i'm hungry" |
|2| fullness_desperate_txt | "i need food" |
|3| energy_desperate_txt | "i need a nap!" |
|4| joy_motivated_txt | "i want to play in the water" |
|5| joy_desperate_txt | "i'm so sad" |
|6| puke_txt | "🤮" |
|7| yum_txt | "😋" |
|8| tired_txt | "😴" |
|9| happy_txt | "🙂" |
|10| swim_txt | "swim" |
|11| sale_txt | "sale", deprecated. See [salestart](#salestart) and [saleend](#saleend). |

<a name="Buys"/>

#### Buys 
| Index | Name | Description |
| --- | --- | --- | 
|0| null | |
|1| home | |
|2| food | |
|3| farm | |
|4| fertilizer | |
|5| livestock | |
|6| skimmer | |
|7| sign | |
|8| road  | |

<a name="Names"/>

#### Names 
| Index | Name | Description |
| --- | --- | --- | 
| 0 | Peter | |
| 1 | Paul | |
| 2 | Mary | |
| 3 | John | |
| 4 | George | |
| 5 | Ringo | |
| 6 | Yoko | |
| 7 | Stevie | |
| 8 | Saanvi | |
| 9 | Nethra | |
| 10 | Meha | |
| 11 | Sidney | |
| 12 | Lucy | |
| 13 | Belden | |
| 14 | Henry | |
| 15 | Alejandro | |
| 16 | Victor | |
| 17 | Richard | |

<a name="SpeedConst"/>

#### Speed 
| Index | Name | Description |
| --- | --- | --- | 
|0| null | |
|1| pause | x0 speed |
|2| play | x1 speed |
|3| fast | x4 speed |
|4| vfast | x16 speed |

<a name="Achievements"/>

#### Achievements 
Achievements is stored as a 16 element boolean array, true if the achievement has been gotten.

| Index | Name | Description |
| --- | --- | --- | 
|0| exist | get a visitor. |
|1| group | 3 workers |
|2| town | a small community |
|3| city | 10 townmembers |
|4| farmer | own a farm! |
|5| farmers | get three farms |
|6| farmtown | 5 farms! |
|7| megafarm | 10 farm industry |
|8| paycheck | $500 |
|9| thousandair | $1000 |
|10| stability | $5000 |
|11| riches | $10000 |
|12| bloom | algae destroys one tile |
|13| bigbloom | algae spreads to 3 tiles |
|14| hugebloom | you have an algae problem |
|15| massivebloom | a whole lake destroyed"|


<a name="Tutorials"/>

#### Tutorials 
There are 26 begins and 26 ends. In the constants for the feature extractor, these tutorials are assigned indices alphabetically. Tutorials may happen in any order, but the tutorials with descriptions tutorial 1-11 must be completed in order, and are considered "tutorial mode". Players cannot achieve a sustainable farm without completing the first 6. Rain does not begin until all 11 are completed.

| Index | Name | Description | Trigger |
| --- | --- | --- |  --- |
|0| another_death| (maybe 2nd death)|  |
|1| another_member| (maybe 2nd farmbit) |  |
|2| bloom| (maybe first bloom) |  |
|3| build_a_farm| tutorial 3 | tut2 end |
|4| build_a_house| tutorial 1  | (None) |
|5| buy_fertilizer| tutorial 7 | tut6 end, exists a farm which has nutrition < nutrition_motivated  |
|6| buy_food| tutorial 2 | tut1 end |
|7| buy_livestock | tutorial 8 |  tut7 end, 2+ farms on map|
|8| death| (maybe doesnt get used) |  |
|9| end_life| (??) |  |
|10| extra_life| (??) |  |
|11| final_death| (maybe game over)|  |
|12| flooded_fertilizer| (maybe after it rains while fertilizer present; i.e. runoff starts) |  |
|13| gross| (maybe first puke emote) |  |
|14| gross_again| (maybe second puke emote)|  |
|15| livestock| tutorial 9 | tut8 end, 1+ livestock on map  |
|16| long_travel| (??) |  |
|17| low_nutrients| (maybe farmfail?)|  |
|18| mass_sadness| (??) |  |
|19| poop| tutorial 10 | tut9 end, 1+ poop on map (distinct from fertilizer) |
|20| rain| tutorial 11 | tut10 end, 1000 (game?) time units passed |
|21| sell_food| tutorial 6 | tut5 end  |
|22| successful_harvest| tutorial 5 | tut4 end, 1+ food on map, 1+ farm on map |
|23| timewarp| tutorial 4 | tut3 end  |
|24| unattended_farm| (??)|  |
|25| unused_fertilizer| (??) |  |


<a name="Thing_Type"/>

#### Thing_Type 
| Index | Name | Description |
| --- | --- | --- | 
|0| null | Default |
|1| tile | Gameboard tiles. Has state, type, and an array of 4 marks. Abbreviated as "t".|
|2| item | Of type water, food, fertilizer, poop, milk. Has mark attribute. Abbreviated as "it".|
|3| farmbit | Has name, state, job type, job state. Abbreviated as "f". |

<a name="InspectorContent"/>

#### Inspector Content
| Index | Name | Description |
| --- | --- | --- | 
|0| null | |
|1| farmbit | |
|2| item | |
|3| tile | |

<a name="TextType"/>

#### Text Type
| Index | Name | Description |
| --- | --- | --- | 
|0| null | |
|1| observe | |
|2| dismiss | |
|3| direct | |

<a name="AdvisorType"/>

#### Advisor Type
| Index | Name | Description |
| --- | --- | --- | 
|0| null | |
|1| mayor | |
|2| business | |
|3| farmer | |

<a name="TileStates"/>

#### Tile States
| Index | Name | Description |
| --- | --- | --- | 
|0| null | |
|1| home_vacant | |
|2| home_occupied | |
|3| land_d0 | |
|4| land_d1 | |
|5| land_d2 | |
|6| farm_unplanted | |
|7| farm_planted | |
|8| farm_grown | |
|9| livestock_eating | |
|10| livestock_digesting | |
|11| livestock_milkable | |

<a name="TileType"/>

#### Tile Type
| Index | Name | Description |
| --- | --- | --- | 
|0| null | |
|1| land | |
|2| rock | |
|3| grave | |
|4| sign | |
|5| lake | |
|6| shore | |
|7| forest | |
|8| home | |
|9| farm | |
|10| livestock | |
|11| road | |

<a name="JobType"/>

#### Job Type
| Index | Name | Description |
| --- | --- | --- | 
|0| null | |
|1| idle | |
|2| wait | |
|3| eat | |
|4| sleep | |
|5| play | |
|6| plant | |
|7| harvest | |
|8| feed | |
|9| fertilize | |
|10| milk | |
|11| export | |

<a name="ItemType"/>

#### Item Type
| Index | Name | Description |
| --- | --- | --- | 
|0| null | |
|1| water | |
|2| food | |
|3| poop | |
|4| fertilizer | |
|5| milk | |

<a name="JobState"/>

#### Job State
| Index | Name | Description |
| --- | --- | --- | 
|0| null | |
|1| get | |
|2| seek | |
|3| act | |

<a name="FarmbitState"/>

#### Farmbit State
| Index | Name | Description |
| --- | --- | --- | 
|0| null | |
|1| dire | |
|2| desperate | |
|3| motivated | |

<a name="FarmbitNeed"/>

#### Farmbit Need
| Index | Name | Description |
| --- | --- | --- | 
|0| null | |
|1| fullness | |
|2| energy | |
|3| joy | |
|4| fulfillment | |

<a name="Direction"/>

#### Direction
| Index | Name | Description |
| --- | --- | --- | 
|0| null | |
|1| r | |
|2| dr | |
|3| d | |
|4| dl | |
|5| l | |
|6| ul | |
|7| u | |
|8| ur | |

<a name="Mark"/>

#### Mark
Each tile contains an array of 4 marks and each item contains one mark.

| Index | Name | Description |
| --- | --- | --- | 
|0| null | |
|1| use | Default mark.|
|2| sell | |
|3| feed | |


## Data Structures
<a name="CameraMove"/>

#### Camera Move 
| Index | Name | Description |
| --- | --- | --- | 
|0| t.tx | center tile tx |
|1| t.ty  |center tile ty |
|2| auto | boolean for whether the move happened automatically (1) or not (0)|
|3| time-now | time before client_time that the move happened (negative number) |
<a name="DataShort"/>

#### Data Short 
These are each uint8 vectors. They are as follows:
1. Tile

| Index | Name | Description |
| --- | --- | --- | 
|0| val/nutrition_max*255 | 0-255 representing a tile type dependent value if exists, 0 otherwise. For example, this refers to growth for farms and remains 0 for homes.|
|1| nutrition/nutrition_max*255 | 0-255 representing nutrition of each tile. |
|2| og_type | Original [tile type](#TileType) index. |
|3| type | Current [tile type](#TileType) index. |
|4| tx | Tile grid x coordinate. *(Not included in [data matrix](#DataMatrices))* |
|5| ty | Tile grid y coordinate. *(Not included in [data matrix](#DataMatrices))* |
2. Farmbit

| Index | Name | Description |
| --- | --- | --- | 
|0| tile.tx | Tile grid x coordinate of associated tile. |
|1| tile.ty | Tile grid y coordinate of associated tile.|
|2| name | Farmbit [name](#Names) index. |
|3| job_state | Current [job state](#JobState) index, (null, get, seek, act). |
|4| job_type | Current [job type](#JobType) index. |
|5| fullness/max_fullness*255 | Measure of hunger from 0-255 |
|6| energy/max_energy*255 |Measure of energy from 0-255 |
|7| joy/max_joy*255 | Measure of joy from 0-255|
|8| fulfillment/max_fulfillment*255 | Measure of fulfillment from 0-255 |
3. Item

| Index | Name | Description |
| --- | --- | --- | 
|0| tile.tx |Tile grid x coordinate of associated tile. |
|1| tile.ty |Tile grid y coordinate of associated tile. |
|2| type | Item [type](#ItemType) index.|
|3| mark | Item [mark](#Mark) index.|

<a name="DataMatrices"/>

#### Data Matrices 
```
Comma delimited string of uint8s. 
Example: "15,3,6,9,12,0,0,2,9,...2,0,0,6"

Meant to be parsed to form 2d arrays like:
[[15,3,6,9],
 [12,0,0,2,9],
 ...
 [2,0,0,6]]
```
See [Parsing Data Matrices](#ParsingDataMatrices) for examples of how to parse these strings.
The gamestate log contains uint8 arrays of all tiles, farmbits, and items. 
These arrays are concatenated data_short arrays, and can be thought of as matrices where the row (farmbit/tile/item instance)
is index//vars_per_entry and the column is index%vars_per_entry.

Note: The gamestate log of all tiles does not contain tile tx,ty. Row of the tile is derivable from 50*ty+tx.

<a name="ParsingDataMatrices"/>

##### Parsing Data Matrices:
Here is an example of how to parse the string data matrices in the gamestate log using python:
``` 
# reformat raw variable functions
def read_stringified_array(arr:str) -> List[int]:
"""Example:
>>> read_stringified_array("1,2,3,4,5,6,7,8")
[1,2,3,4,5,6,7,8]"""
    if not arr:
        return []
    return [int(x) for x in arr.split(',')]
def array_to_mat(num_columns: int, arr: List[int]) -> List[List[int]]:
  """Example:
  >>> array_to_mat(2, [1,2,3,4,5,6,7,8])
  [[1,2],
  [3,4],
  [5,6],
  [7,8]]
  """
    assert len(arr) % num_columns == 0
    return [arr[i:i + num_columns] for i in range(0, len(arr), num_columns)] 
```

We can use the above functions to parse the following raw variables:

``` 
_tiles, _farmbits, _items = event["tiles"], event["farmbits"], event["items"]
# reformat array variables
_tiles = read_stringified_array(_tiles)
_farmbits = read_stringified_array(_farmbits)
_items = read_stringified_array(_items)
tiles = array_to_mat(4, _tiles)
farmbits = array_to_mat(9, _farmbits)
items = array_to_mat(4, _items) 
```

Other helpful utilities include the following to convert the data matrix index to a tile (x,y) coordinate on the 50x50 map where (0,0) is at the top-left and (49,49) is bottom left:
```
def tile_i_to_xy(i):
"""
>>> tile_i_to_xy(1512)
(12,30)
"""
    ty = i//50
    tx = i%50
    return tx,ty
```
Example usage could be to create a `farm_map: Dict[txy_coor, int]` that maps a txy_coor tuple like (12,25) to the type of farm:
```
for i,t in enumerate(tiles):
    type = t[3]
    if type in [9,10]: #farm or livestock
        self.farm_map[tile_i_to_xy(i)] = type
```

<a name="BuiltWith"/>

## Built With
The logging script (logging.js) was bundled (to bundle.js) using Browserify with Pako.
NOTE: These are removed in v4.

* [Browserify](http://browserify.org) - Allows the use of Pako in the browser.
* [Pako](http://github.com/nodeca/pako) - zlib port to javascript used to gzip gamestates.
