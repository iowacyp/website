# CYP Arcade

One signup page, one installable app, and every CYP game inside it. All games share one Courage Coin wallet and per-child profiles, and every game except Load Limit uses the shared question bank. Each child's monthly play is sent to cyp-admin for program reporting.

- Signup page: `/arcade/` (`src/pages/arcade.njk`)
- Arcade screen and games: `/arcade/game/` (behind the signup)
- Question bank review page: `/arcade/game/questions.html` (behind the signup, not linked)

## Files

| Path | What it is |
| --- | --- |
| `src/pages/arcade.njk` | Public signup page. Same form as the other games, plus a required checkbox to share each child's first name for program records. |
| `netlify/functions/arcade.js` + `netlify/lib/arcade-access.js` | Signup, access cookie, installed-app sign-in, and serving the private pages. Like `game-access.js`, but the cookie also carries the family's cyp-admin contact id. |
| `netlify/functions/arcade-play.js` | Receives play records from the arcade (`/arcade/play`), checks the family cookie, and forwards them to cyp-admin, signed like signups. |
| `netlify/private/arcade/` | The private pages: `index.html` (arcade screen), one HTML file per game, `questions.html`, `manifest.webmanifest`. |
| `src/arcade-app/` | Public static files, copied to `/arcade/game/`: `arcade-core.js`, `questions.js`, `sw.js`, the arcade icons, and each game's icons. |
| `netlify.toml` | Routes for `/arcade/game/...` and `/arcade/play`. |

CYP Arcade is the entry point from Home, Resources, and the site navigation. The previous Hold Steady and Mission READY signup and game links redirect to the arcade. Build Your Future is linked from the signup page and inside the arcade.

## How a game joins the arcade

1. Put the game page in `netlify/private/arcade/<game>.html` and its icons in `src/arcade-app/<game>/`.
2. In the page, load the shared files: `<script src="../arcade-core.js"></script><script src="../questions.js"></script>`.
3. Use `window.CYPArcade` for questions, coins, and saving (see the comments at the top of `arcade-core.js`). Calling `CYPArcade.loadGame('<gameKey>')` or `CYPArcade.markPlayed('<gameKey>')` once when the game opens records the monthly play.
4. Remove the game's own `<link rel="manifest">` and Install button, register `../sw.js` instead of its own worker, and add a "Back to the Arcade" link (`href="../"`) on its title screen.
5. Add the page to `PAGES` in `arcade-access.js`, the page-name pattern in `pageFor()` and the trailing-slash check, a `[[redirects]]` rule in `netlify.toml`, the game key to `GAMES` in `arcade-play.js`, and a tile to `GAMES` in `netlify/private/arcade/index.html`.
6. Bump `VERSION` in `src/arcade-app/sw.js`.

Game keys in use: `holdSteady`, `missionReady`, `worryStorm`, `braveQuest`, `outerReach`, `bridgeWorks`, `lightFingers`, `farBeacon`.

**Arcade names.** Inside the arcade the games use names chosen to appeal to kids and teens. File names, web addresses, game keys, and saved progress keep the original names, so nothing breaks and no progress is lost.

| Arcade name | Was | Page / folder | Game key |
| --- | --- | --- | --- |
| Hold Steady | Hold the Line (arcade), Hold Steady before that | `hold-steady` | `holdSteady` |
| Pop Squad | Mission READY | `mission-ready` | `missionReady` |
| Storm Breaker | Worry Storm | `worry-storm` | `worryStorm` |
| Deeper Still | Loot Legends (arcade), Brave Quest before that | `brave-quest` | `braveQuest` |
| Farstar Drift | Outer Reach | `outer-reach` | `outerReach` |
| Load Limit | Bridge Works | `bridge-works` | `bridgeWorks` |
| Light Fingers | (same) | `light-fingers` | `lightFingers` |
| Far Beacon | (same) | `far-beacon` | `farBeacon` |

On phones, the games open with a landscape prompt and offer a portrait option. Pop Squad, Light Fingers and Far Beacon open directly in portrait. The arcade launcher follows the device orientation.

**Farstar Drift** (`outer-reach.html`): open-world space RPG. Brave Questions appear as signal decoding at ports, lantern codes in the story, and some encounter choices. A play is recorded when a child starts flying, not when the title screen opens. Bonus Courage Coins: 25 per lantern (9 in all), 10 per outpost, 10 per 10 star systems found.

Farstar Drift layout: wide screens put the port, tabs and art beside the content; tall screens stack them. The rules are in the "room to breathe" style block, with separate settings for phones held sideways (`max-height:500px`) and upright. Only the `.body` of a port, story or outpost scrolls. Pop-up messages sit at the foot of open screens.

**Load Limit** (`bridge-works.html`): STEM bridge-building game. **No question bank, by design:** the page doesn't load `questions.js`, and nothing is gated behind a question. Kids learn by designing, testing, reading the report, and rebuilding.

- A play is recorded the first time a child opens a challenge or free build in a visit, not when the title screen opens.
- The physics is a real simulation of pinned pieces under pull and push, including buckling. Materials and vehicles are `MATS` and `VEH`; challenges are `LEVELS`. Strengths, weights and prices are tuned for play, not taken from building codes.
- `BASE` holds the price of a proven working design for each challenge. Budgets and Lean targets come from it, so re-prove a challenge before changing its span, vehicle, or materials.
- Age groups (`EASE`): younger players get bigger budgets and stronger materials, and ages 5–7 start with the road laid.
- Load test: once a design passes, heavier vehicles (`VEH`, up to a 500 t rocket) cross until something breaks. Then cargo is added to the last one that held, to find the limit. The score is the weight on the bridge at one time, so long vehicles on short spans don't inflate it.
- Failures: the first break slows time and zooms in on that piece, then pulls back for the collapse (`cine()`). Tapping skips it, and devices set to reduce motion get no zoom or shake. Pieces that break after the vehicle has fallen are only for show and aren't counted in the report. Test vehicles are described as remote controlled, so no one is inside.
- Records board (`CATS`): nine categories, plus the cheapest bridge and most weight held per challenge. It covers every child on the device, shows their age group, and is never sent anywhere. Each child's top three per category are saved under `games.bridgeWorks.rec`.
- Courage Coins: 15 for passing a challenge, 5 each for the Lean and Safe medals, 10 per achievement. XP, ranks and notebook pages are separate from coins.
- Engagement data is saved per child under `games.bridgeWorks`: challenges passed and medals (`done`), `tests`, `improved`, achievements. Only the monthly play record is sent to cyp-admin.

**Light Fingers** (`light-fingers.html`): logic puzzle. Place each suspect and a stolen gem on a floor plan, one per row and column, to find the thief. Cases come from a code such as `M-4821`; changing the engine block (between `/*ENGINE*/` and `/*END*/`) changes existing codes. A play is recorded when the game opens. Courage Coins: 10, 15, 20 or 25 by level, once per case, plus one optional Brave Question after each paid case.

**Far Beacon** (`far-beacon.html`): turn-based party journey. Choose roads by element, pick four of up to seven companions for each fight, and set up combos between them. Worn-out companions go home (nobody dies) and pass a lesson to someone who stays. A play is recorded when the game opens.

- Rules, art and screens are three script blocks in the page. Tuning: `HEROES`, `FOES`, `LANDS`, `ROADS` and `LEVELS` (the three difficulty settings). The map comes from `makeMap()`.
- Elements (`ELS`): each beats the next, in a loop. `HIT` and `TAKE` set how much matchups matter. Every land has one road that frees a traveler who is strong against its boss.
- Brave Questions: one optional question at each campfire, for one more campfire action. Nothing is locked behind it.
- Courage Coins: 15 per boss, 25 more for reaching the beacon, and 1 per stop (25 at most) when a journey ends.
- Saved under `games.farBeacon`, including a journey in progress.

**Art style.** Storm Breaker and Deeper Still are drawn for all ages: dark, lit scenes and no emoji. Both use the shared icon set in `src/arcade-app/icons.js` (`CYPIcons.html('sword')` in pages, `CYPIcons.draw(ctx, 'sword', x, y, size)` on canvas). Deeper Still' lettering is Cinzel (`src/arcade-app/fonts/`, open license). Its dungeon is darker for older players and brighter for ages 5–7; see `drawLight()` in `brave-quest.html`.

**Enemy behavior.** Every special attack is marked before it lands, and younger age groups get slower, fewer specials.

- Deeper Still: each monster changes its approach (rush, flank, hang back) and has one special. Bosses pick from a move list and add a move below half health. Tuning: `FOE_AGE`, `SPECIAL_RANGE`, `BOSS_MOVES` in `brave-quest.html`.
- Deeper Still pathfinding: monsters and bosses walk around walls, only shoot when they can see the hero, and only wake if they can see the hero or are a short walk away. See `FLOW`, `sense()` and `follow()` in `brave-quest.html`.
- Farstar Drift: drones change range and direction, and each type has a special (mines, lance, shells, star of lances). They are slow and about steering, not reflexes. Tuning: `spMax`, `spWarn`, `spCd` in `AGEM` in `outer-reach.html`.
- Farstar Drift piracy: pays more than trade, with the risk rising each time. Freighters carry bulk, parts or bonded cargo (`HAULS`). Wanted level raises the sale price (`HOT`), the fine, the patrol size and the odds of a decoy. Patrols jam the jump drive, and losing the ship loses every raided crate. Ages 5–7 get smaller patrols and a short jam.
- Farstar Drift events: distance flown triggers them, so there is no fixed place or time. Weights for mid-system and rim are in `EVENTS`, spacing is `nextRoam()`, and half of all systems hide a signal on the rim (`seedRim()`). Encounter text for them is in `ENC` under `drift` and `deep`.
- Hold Steady: stressors dart, stall, and rush, and wave order shuffles after wave 3. Big stressors "rattle" a skill; tapping it in time braces it. Tuning: `RATTLE` and `setPace()` in `hold-steady.html`.

**Deeper Still: risk and reward.** All tuning is in `brave-quest.html`.

- A trip is `hero.run`. Its gold and everything in the bag are at risk until the hero gets home, by the stairs or a Way-Home Scroll. Banked gold (`hero.gold`), worn gear, levels, talents and the stash are always safe.
- At the stairs the player picks: go deeper (gold and rare-find bonuses grow each floor, and the next floor's `OMENS` entry is shown first) or go home.
- A fall leaves the pack on that floor (`hero.lost`), puts out the waypoints and restarts at Floor 1. Falling again while carrying loot replaces the old pack. Ages 5-7 keep their waypoints, never lose a pack for good, and get free scrolls (`STAKES`).
- Quitting mid-floor is safe: the game reopens on the same floor with the same health. Opened chests and beaten bosses stay that way.
- Loot: `GOODS` are treasures to sell, gear is rarer (`DROPS`), and Legendaries (`UNIQUES`, `POWERS`) each change how the hero plays. The first boss win always drops a Legendary.
- Gold buys from the display case (`CASE_PRICE`), bag slots (`BAG_UP`) and potion slots (`BELT_UP`). Saving for an item locks its price.
- Basic attack strength is `BASIC` and `BASIC_CLS`. Skills use full power.
- Gear art: `drawHero()` and `itemCanvas()` share the same drawings, so the hero wears what the bag shows. Looks run from 0 (rags) to 5 (Legendary).

**Deeper Still: skills.** Also all in `brave-quest.html`.

- Skill tree: `TREE`, five paths per hero, eight nodes each, all the same shape. The two middle nodes are a fork: learning one closes the other. Every node keeps its coping skill or strength. Starting over costs gold (free for ages 5-7).
- Abilities: `TACTICS` holds ten tactical abilities (Slow Time, Decoy, Ice Wall and so on). A hero learns one at each level in `PICK_LVLS`, choosing from three. The first choice always includes Slow Time. Heroes carry three skills at a time (`hero.slots`) and swap outside of fights.
- Leveling: `xpNeed()`, max level 30. Older heroes are converted once in `upgradeSave()`: same experience on the new curve, all points returned.
- Buddy: caged on Floor 7 and below (`DOG_FLOOR`; Floor 6 for ages 5-7) until freed. That opens the Buddy path.
- Controls: `BIND` lists the actions. Changes are saved on the device under `keys`.

## Questions

`src/arcade-app/questions.js` holds every question: `{ id, topic, ages, prompt, correct, wrong, teach, src }`. Never reuse or renumber an id, because missed-question tracking keys on it. 53 questions tagged `src: "new"` still need a content review. The review page at `/arcade/game/questions.html` filters by age, topic, and "new only".

## Program reporting

Each arcade game counts as 1 hour of virtual programming in any month with at least one play record. The hour is per game, regardless of how many children played or how many sessions they logged.

When a child opens a game, the arcade records it on the device. Then it posts new or changed rows to `/arcade/play`:

```json
{ "records": [{ "child_id": "pk3x9a2b1cq", "child_name": "Sam", "age_group": "little", "game": "worryStorm",
                "month": "2026-12", "sessions": 3, "first_played": "2026-12-01T15:02:11.000Z", "last_played": "2026-12-14T21:40:03.000Z" }] }
```

- A row is marked sent only after the server answers `{ "ok": true }`. Rows made offline, or while cyp-admin is down, are sent on a later visit. Only the current and previous month are retried.
- Renaming a child sends that child's rows again with the new name.
- `child_id` is random and stays the same for a child on that device. The same child on two devices shows up as two child ids with the same name under one family.
- Age groups: `little` (5–7), `middle` (8–11), `teen` (12+).

## cyp-admin endpoint

`arcade-play.js` forwards to `ADMIN_ARCADE_PLAY_URL` (default `https://cyp-admin.netlify.app/.netlify/functions/public-arcade-play`).

**Request** (POST, JSON), signed exactly like `public-subscribe`:

- `x-subscribe-source`: e.g. `www.iowacyp.com`
- `x-subscribe-timestamp`: milliseconds since epoch
- `x-subscribe-signature`: `sha256=` + hex HMAC-SHA256 of `` `${timestamp}.${rawBody}` `` with `PUBLIC_SUBSCRIBE_SHARED_SECRET`

```json
{
  "family_id": "<contact_id returned by public-subscribe at signup, or anon-... if none was returned>",
  "source": "www.iowacyp.com",
  "submitted_at": "2026-12-15T13:05:00.000Z",
  "records": [
    { "child_id": "pk3x9a2b1cq", "child_name": "Sam", "age_group": "little", "game": "worryStorm",
      "month": "2026-12", "sessions": 3, "first_played": "...", "last_played": "..." }
  ]
}
```

**How records are saved**

1. Verify the signature, and reject timestamps more than 5 minutes old.
2. Upsert each record on `(family_id, child_id, game, month)`: keep the latest `child_name` and `age_group`, `sessions = max(old, new)`, `first_played = min`, `last_played = max`.
3. Answer `{ "ok": true }`. Any other answer makes the browser try again later.

**Play records table**: `arcade_plays(family_id, child_id, child_name, age_group, game, month, sessions, first_played, last_played, updated_at)`, unique on `(family_id, child_id, game, month)`.

**Monthly reporting**: use the service-only `v_arcade_monthly_programming` view for one row per active game per month. The service-only `arcade_plays` table holds the corresponding child profiles and sessions. CYP Admin’s existing EOM workbook still uses standalone signup data.

## Launch checklist

- [x] Implement the cyp-admin endpoint and monthly reporting view
- [ ] Apply the cyp-admin database migration and deploy the endpoint. Set `ADMIN_ARCADE_PLAY_URL` if it differs from the default.
- [ ] Review the 53 `new` questions
- [x] Add the arcade to the homepage, Resources, and site navigation
- [x] Redirect legacy Hold Steady and Mission READY entry points to the arcade. Families who only signed up for a standalone game need to sign up once for the arcade.
- [ ] Deploy, then test on a phone: sign up, add two kids, play each game, install, and open the installed app
- [ ] Leadership review links (`leadership-review.json`) aren't wired into the arcade yet. Add them if leadership needs a preview link.
