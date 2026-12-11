# PoE2 Passive Tree & Weapon DPS

An interactive Path of Exile 2 passive tree (1.0.0 preview data) with an attack DPS calculator.
You allocate nodes on the real tree, enter a weapon by hand or paste it from the game, and see the DPS update. Hovering a node shows how much DPS it would add or remove.

**Live:** https://pjcjonas.github.io/poe2-tree-calc/

Tree data and art come from Grinding Gear Games' [poe2-skilltree-export](https://github.com/grindinggear/poe2-skilltree-export). This is a fan tool and isn't affiliated with or endorsed by Grinding Gear Games.

## Deploy

Every push to `main` (including a merged pull request) runs the tests and publishes `web/` to GitHub Pages; see `.github/workflows/pages.yml`. The site is static, so the generated `web/data/` and `web/assets/` files are committed.

## Run it

```
python scripts/serve.py          # http://127.0.0.1:8765/
```

The page loads JSON with `fetch`, so it must be served over http. Opening `index.html` as a file won't work.

### Refresh the data after a GGG update
```
git clone https://github.com/grindinggear/poe2-skilltree-export ../poe2-skilltree-export   # or git pull
python scripts/build_data.py ../poe2-skilltree-export
```
Without an argument the script looks for the export in `../GAME_poe2_skilltree_export`. Commit the regenerated `web/data/` and `web/assets/` files.

### Tests
```
node tests/calc_test.mjs        # hand-checked damage maths
node tests/build_test.mjs       # pathing, refunds, overrides, save/load
node tests/parse_coverage.mjs   # how many tree stat lines the parser understands (add --show inc|aspd|gain|...)
```

## Using it
- **Tree:**
  - There are 10 playable classes but only 6 start positions; each start is shared by two classes.
    - GGG's data still uses old internal names for them ("SIX" is the Shadow/Monk start). The app labels each start with its playable classes instead.
    - Marauder and Templar share starts with Warrior and Druid, but have no ascendancies in 1.0, so they're left out.
    - Click a start to switch to its class. Click your own start to swap to the other class there.
  - Click a node to allocate the shortest path to it. Click an allocated node to refund it, along with anything that depends on it.
  - Right-click an allocated "+5 to any Attribute" node to cycle Str, Dex and Int. Right-click a variant node to cycle its variants.
  - Like in the game, the selected ascendancy is drawn in the centre circle on top of its art, with its start node next to your class start. **Ascendancy** zooms to it. Abyssal Lich uses the Lich tree with its own node versions.
  - Search highlights matching nodes. Press Enter to jump between them.
  - The build is saved in localStorage. **Copy link** puts the whole build in the URL.
- **Weapon:**
  - Pick a type and a base, or paste the item text (Ctrl+C in game; Ctrl+Alt+C also works).
  - Each modifier field shows its top-tier roll for that weapon type.
  - If the base isn't recognised, the calculator uses the damage numbers shown on the item.
- **Skill:**
  - Enter the gem's *Attack damage % of base* and attack speed multiplier, plus support "more" multipliers (e.g. `30, 25, -10`).
  - Skill tags (melee, projectile, area, strike…) decide which tree modifiers apply. Physical conversion % is also set here.
  - **Extra modifiers:** paste lines from gear, jewels or buffs in game wording. The same parser reads them.
- **Conditions:** every allocated modifier that only applies sometimes ("while Surrounded", "against Bleeding Enemies"…) gets a checkbox.
- **Breakdown / Allocated modifiers:** every step of the calculation, and which tree lines were counted, inactive or ignored.

## Weapon stat groups (from poe2db's 1.0 weapon mod pools)
Martial weapons all share one pool. Flat rolls are larger on two-handed melee weapons and crossbows.

| Affix | Modifier | Top tier (1H / bow vs 2H / crossbow) |
|---|---|---|
| Prefix | Adds # to # Physical Damage (local) | 26–39 to 44–66 vs 37–55 to 63–94 |
| Prefix | #% increased Physical Damage (local) | 170–179 |
| Prefix | Hybrid: #% increased Physical Damage + # Accuracy | 75–79% + 175–200 |
| Prefix | Adds # to # Fire / Cold / Lightning Damage | e.g. Fire 88–101 to 133–154 vs 135–156 to 205–236 |
| Prefix | +# to Accuracy Rating | 451–550 (melee), 551–650 (bow, crossbow) |
| Prefix | #% increased Elemental Damage with Attacks | 87–100 vs 120–139 |
| Suffix | #% increased Attack Speed (local) | 26–28 melee, 17–19 bow / crossbow |
| Suffix | +#% to Critical Hit Chance (local) | 4.41–5 |
| Suffix | +#% to Critical Damage Bonus (local) | 23–25 |
| Suffix | +# to Level of all Melee / Projectile Skills | +4 1H, +5 2H |
| Suffix | Attributes, reduced attribute requirements, leech, life/mana on kill, life on hit, accuracy + light radius, stun, extra bolts/arrows | no effect on hit DPS |

Quality adds increased physical damage on the weapon (default 20%).

## How damage is calculated
1. Weapon local: `phys = (base + added) × (1 + (%phys + quality)/100)`, `APS = base × (1 + %AS)`, `crit = base + flat`.
2. Each damage type is multiplied by the skill's attack damage %, then tree "Adds # to # … to Attacks" is included.
3. Conversion follows physical → lightning → cold → fire → chaos, and is capped at 100% per source. Converted damage only uses modifiers of its new type.
4. Gain as extra is calculated from the converted damage. The extra damage is of the new type.
5. Each final type gets one additive *increased* bucket (generic + attack + weapon + tag + type), then each *more* multiplies separately.
6. Crit: `chance = (weapon + flat) × (1 + inc)`, `bonus = (100 + flat) × (1 + inc)`, average multiplier `1 + chance × bonus`.
7. `DPS = average hit after enemy resistance/penetration × crit multiplier × hit chance × attacks per second`.

Not modelled: ailments (bleed, ignite, poison), dual wielding, gem level scaling, base accuracy from level (you type in your hit chance), the armour formula (you type in a physical reduction %), charges and buffs unless you enter them as extra modifiers.

Assumptions to check against the game:
- Unlock requirements that list several nodes are treated as "any of" them.
- Penetration can take a resistance below 0.
- "Random element" gains are averaged as one third to each element.

## Layout
- `scripts/build_data.py`: slims `GAME_poe2_skilltree_export/data.json` into `web/data/tree.json` and copies the sprite atlases into `web/assets/`.
- `data/weapon_bases.json`: weapon base types scraped from poe2db (1.0 preview), copied to `web/data/weapons.json`.
- `web/js/parse.js`: turns stat text into modifiers. `calc.js`: the damage maths. `build.js`: allocation and pathing. `tree.js`: the canvas renderer. `weapon.js`: weapon mod groups and the paste parser. `app.js`: the UI.

Tree data and art: Grinding Gear Games' official poe2-skilltree-export. Weapon bases and mod rolls: poe2db.tw. This is a fan tool, not affiliated with GGG.
